use super::model::*;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
#[derive(Clone, Default, Deserialize, Serialize)]
struct Records {
    configurations: HashMap<String, Configuration>,
    runs: Vec<Run>,
}
pub struct Store {
    file: PathBuf,
    records: Mutex<Records>,
    pub(crate) worker: Mutex<Option<(String, Arc<AtomicBool>)>>,
}
impl Store {
    pub fn artifact_root(&self) -> PathBuf {
        self.file
            .parent()
            .unwrap_or_else(|| std::path::Path::new("."))
            .join("repository-artifacts")
    }
    pub fn new(profile: PathBuf) -> Self {
        Self {
            file: profile.join("repository-checks-v1.json"),
            records: Mutex::new(Records::default()),
            worker: Mutex::new(None),
        }
    }
    fn access<T>(&self, save: bool, job: impl FnOnce(&mut Records) -> Result<T>) -> Result<T> {
        let mut guard = self
            .records
            .lock()
            .map_err(|_| "Test history is busy. Try again.")?;
        // Load lazily so an unreadable history remains an error rather than being replaced.
        let exists = match fs::metadata(&self.file) {
            Ok(_) => true,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
            Err(_) => return Err("Could not read test history. The saved file was kept."),
        };
        if guard.configurations.is_empty() && guard.runs.is_empty() && exists {
            let mut bytes = Vec::new();
            fs::File::open(&self.file)
                .and_then(|f| f.take(12 * 1024 * 1024 + 1).read_to_end(&mut bytes))
                .map_err(|_| "Could not read test history. The saved file was kept.")?;
            if bytes.len() > 12 * 1024 * 1024 {
                return Err("Test history is too large to read.");
            }
            *guard = serde_json::from_slice(&bytes)
                .map_err(|_| "Test history could not be read. The saved file was kept.")?;
            for run in &mut guard.runs {
                if active(&run.state) {
                    if let Some(context) = run.docker_context.clone() {
                        let id = run.id.clone();
                        std::thread::spawn(move || {
                            super::runner::cleanup_interrupted(&context, &id)
                        });
                    }
                    run.state = "interrupted".into();
                    run.finished_at = Some(now());
                    run.message =
                        Some("inlark closed before this run finished. Run the check again.".into());
                }
            }
        }
        if !save {
            return job(&mut guard);
        }
        let mut next = guard.clone();
        let result = job(&mut next)?;
        if serde_json::to_vec(&next.configurations)
            .map_err(|_| "Could not encode test settings.")?
            .len()
            > 2 * 1024 * 1024
        {
            return Err("Test settings are too large. Shorten commands or reduce the number of configured checks.");
        }
        for run in &mut next.runs {
            // A single exceptionally verbose report cannot consume the entire history budget.
            let mut shortened = false;
            while serde_json::to_vec(run)
                .map_err(|_| "Could not encode test results.")?
                .len()
                > 2 * 1024 * 1024
            {
                if !run.tests.is_empty() {
                    run.tests.truncate(run.tests.len() / 2);
                } else if let Some(coverage) = &mut run.coverage {
                    if coverage.files.is_empty() {
                        run.coverage = None;
                    } else {
                        coverage.files.truncate(coverage.files.len() / 2);
                    }
                } else {
                    return Err("This test result is too large to save.");
                }
                shortened = true;
            }
            if shortened {
                run.partial = true;
                run.message=Some("This report was very large. Detailed results were shortened to preserve run history.".into());
            }
        }
        if save {
            let parent = self.file.parent().ok_or("Could not save test history.")?;
            fs::create_dir_all(parent).map_err(|_| "Could not save test history.")?;
            let mut data =
                serde_json::to_vec(&next).map_err(|_| "Could not encode test history.")?;
            while data.len() > 12 * 1024 * 1024 && next.runs.len() > 1 {
                let position = next
                    .runs
                    .iter()
                    .take(next.runs.len() - 1)
                    .position(|r| !active(&r.state))
                    .ok_or("Wait for the active check to finish before changing test settings.")?;
                next.runs.remove(position);
                data = serde_json::to_vec(&next).map_err(|_| "Could not encode test history.")?;
            }
            if data.len() > 12 * 1024 * 1024 {
                return Err("This test history could not fit within its storage limit.");
            }
            let mut temp = tempfile::NamedTempFile::new_in(parent)
                .map_err(|_| "Could not save test history.")?;
            temp.write_all(&data)
                .and_then(|_| temp.as_file().sync_all())
                .map_err(|_| "Could not save test history.")?;
            temp.persist(&self.file)
                .map_err(|_| "Could not save test history. Previous results were kept.")?;
        }
        let expired: Vec<_> = guard
            .runs
            .iter()
            .filter(|run| run.maestro.is_some() && !next.runs.iter().any(|kept| kept.id == run.id))
            .map(|run| run.id.clone())
            .collect();
        *guard = next;
        drop(guard);
        let root = self.artifact_root();
        let parent = root.join(".inlark/qa/media");
        let ordinary = [
            root.join(".inlark"),
            root.join(".inlark/qa"),
            parent.clone(),
        ]
        .iter()
        .all(|path| {
            fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink())
        });
        if ordinary {
            for id in expired {
                if id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()) {
                    let _ = fs::remove_dir_all(parent.join(id));
                }
            }
        }
        Ok(result)
    }
    pub fn configuration(&self, repository: &str) -> Result<Option<Configuration>> {
        self.access(false, |r| Ok(r.configurations.get(repository).cloned()))
    }
    pub fn configure(&self, repository: String, config: Configuration) -> Result<()> {
        config.validate()?;
        self.access(true, |r| {
            if r.configurations.len() >= 100 && !r.configurations.contains_key(&repository) {
                return Err("The test configuration limit has been reached.");
            }
            r.configurations.insert(repository, config);
            Ok(())
        })
    }
    pub fn list(&self, repository: &str) -> Result<Vec<Run>> {
        self.access(false, |r| {
            Ok(r.runs
                .iter()
                .filter(|run| run.repository_id == repository)
                .rev()
                .cloned()
                .collect())
        })
    }
    pub fn reserve(&self, run: Run) -> Result<Arc<AtomicBool>> {
        let mut worker = self
            .worker
            .lock()
            .map_err(|_| "A check is already starting.")?;
        if worker.is_some() {
            return Err("A check is already running. Stop it or wait for it to finish.");
        }
        self.access(true, |r| {
            while r.runs.len() >= 40 {
                r.runs.remove(0);
            }
            r.runs.push(run.clone());
            Ok(())
        })?;
        let cancelled = Arc::new(AtomicBool::new(false));
        *worker = Some((run.id, cancelled.clone()));
        Ok(cancelled)
    }
    pub fn update(&self, id: &str, save: bool, change: impl FnOnce(&mut Run)) -> Result<()> {
        self.access(save, |r| {
            let run = r
                .runs
                .iter_mut()
                .find(|r| r.id == id)
                .ok_or("This run is no longer available.")?;
            change(run);
            Ok(())
        })
    }
    pub fn append(&self, id: &str, text: &str) {
        let _ = self.update(id, false, |r| {
            if r.log.len() < 160_000 {
                let remaining = 160_000 - r.log.len();
                r.log.extend(text.chars().take(remaining));
            }
        });
    }
    pub fn cancel(&self, repository: &str, id: &str) -> Result<()> {
        if !self.list(repository)?.iter().any(|r| r.id == id) {
            return Err("This check does not belong to the selected repository.");
        }
        let worker = self.worker.lock().map_err(|_| "Could not stop this run.")?;
        if let Some((running, cancel)) = &*worker {
            if running == id {
                self.update(id, true, |run| {
                    // The worker can still own cleanup after a terminal result was saved.
                    if active(&run.state) {
                        cancel.store(true, Ordering::Relaxed);
                        run.state = "cancelling".into();
                    }
                })?;
                return Ok(());
            }
        }
        Err("This check is no longer running. Refresh the results.")
    }
    pub fn release(&self, id: &str) {
        if let Ok(mut worker) = self.worker.lock() {
            if worker.as_ref().is_some_and(|(current, _)| current == id) {
                *worker = None;
            }
        }
    }
}
