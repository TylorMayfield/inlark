use super::*;
use std::time::{Duration, Instant};

const MAX_ENTRIES: usize = 500_000;
const MAX_DEPTH: usize = 128;

pub(super) fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0 // Includes junctions and cloud placeholders.
    }
    #[cfg(not(target_os = "windows"))]
    {
        metadata.file_type().is_symlink()
    }
}

pub(super) fn disk_bytes(metadata: &fs::Metadata) -> u64 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        metadata.blocks().saturating_mul(512)
    }
    #[cfg(not(unix))]
    {
        metadata.len()
    }
}

struct Scanner<'a> {
    job: &'a Job,
    policy: Policy,
    tree: Tree,
    progress: Progress,
    updated: Instant,
    #[cfg(unix)]
    files: HashSet<(u64, u64)>,
}

impl Scanner<'_> {
    fn checkpoint(&mut self, path: &Path) {
        if self.updated.elapsed() < Duration::from_millis(120) {
            return;
        }
        self.progress.current_path = display(path);
        if let Ok(mut value) = self.job.progress.lock() {
            *value = self.progress.clone();
        }
        self.updated = Instant::now();
    }

    fn visit(&mut self, path: PathBuf, parent: Option<usize>, depth: usize) -> Option<usize> {
        if self.job.cancel.load(Ordering::Relaxed) {
            return None;
        }
        if self.tree.records.len() >= MAX_ENTRIES {
            self.progress.limited = true;
            return None;
        }
        self.checkpoint(&path);
        // Avoid even stat'ing nested mounts: metadata requests on an unavailable
        // network filesystem can block before read_dir is reached.
        if parent.is_some() && self.policy.mounts.contains(&platform::path_key(&path)) {
            self.progress.skipped += 1;
            if let Some(parent) = parent {
                self.tree.records[parent].entry.skipped += 1;
            }
            return None;
        }
        let metadata = match fs::symlink_metadata(&path) {
            Ok(value) => value,
            Err(_) => {
                self.progress.skipped += 1;
                if let Some(parent) = parent {
                    self.tree.records[parent].entry.skipped += 1;
                }
                return None;
            }
        };
        // Never traverse aliases or other mounted filesystems. They can be scanned separately.
        let skipped = is_link(&metadata);
        let folder = metadata.is_dir() && !skipped;
        let regular = metadata.is_file() && !skipped;
        let own_bytes = if regular { disk_bytes(&metadata) } else { 0 };
        let mut bytes = own_bytes;
        #[cfg(unix)]
        if regular {
            use std::os::unix::fs::MetadataExt;
            if !self.files.insert((metadata.dev(), metadata.ino())) {
                bytes = 0;
            }
        }
        let id = self.tree.records.len();
        let entry = Entry {
            id,
            name: path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| display(&path)),
            path: display(&path),
            kind: if folder {
                "folder"
            } else if regular {
                "file"
            } else {
                "skipped"
            },
            bytes,
            files: u64::from(regular),
            skipped: u64::from(skipped || (!folder && !regular)),
            can_trash: parent.is_some()
                && !skipped
                && (folder || regular)
                && self.policy.can_trash(&path),
        };
        self.progress.bytes = self.progress.bytes.saturating_add(bytes);
        self.progress.files += entry.files;
        self.progress.skipped += entry.skipped;
        self.tree.records.push(Record {
            entry,
            path: path.clone(),
            parent,
            children: Vec::new(),
            identity: Identity::of(&metadata, &path),
            own_bytes,
            modified: metadata.modified().ok(),
            length: metadata.len(),
            removed: false,
        });
        if !folder {
            return Some(id);
        }
        if depth >= MAX_DEPTH {
            self.progress.limited = true;
            self.tree.records[id].entry.skipped += 1;
            self.progress.skipped += 1;
            return Some(id);
        }
        match fs::read_dir(&path) {
            Ok(children) => {
                for child in children {
                    if self.job.cancel.load(Ordering::Relaxed)
                        || self.tree.records.len() >= MAX_ENTRIES
                    {
                        if self.tree.records.len() >= MAX_ENTRIES {
                            self.progress.limited = true;
                        }
                        break;
                    }
                    match child {
                        Ok(child) => {
                            if let Some(child_id) = self.visit(child.path(), Some(id), depth + 1) {
                                let (bytes, files, skipped) = {
                                    let entry = &self.tree.records[child_id].entry;
                                    (entry.bytes, entry.files, entry.skipped)
                                };
                                let node = &mut self.tree.records[id];
                                node.children.push(child_id);
                                node.entry.bytes = node.entry.bytes.saturating_add(bytes);
                                node.entry.files += files;
                                node.entry.skipped += skipped;
                            }
                        }
                        Err(_) => {
                            self.progress.skipped += 1;
                            self.tree.records[id].entry.skipped += 1;
                        }
                    }
                }
            }
            Err(_) => {
                self.progress.skipped += 1;
                self.tree.records[id].entry.skipped += 1;
            }
        }
        Some(id)
    }
}

pub(super) fn run(root: PathBuf, policy: Policy, job: &Job) {
    let Ok(progress) = job.progress.lock().map(|value| value.clone()) else {
        return;
    };
    let mut scanner = Scanner {
        job,
        policy,
        tree: Tree {
            records: Vec::new(),
        },
        progress,
        updated: Instant::now(),
        #[cfg(unix)]
        files: HashSet::new(),
    };
    scanner.visit(root, None, 0);
    scanner.progress.status = if scanner.tree.records.is_empty() {
        "failed"
    } else if job.cancel.load(Ordering::Relaxed) {
        "cancelled"
    } else {
        "complete"
    };
    if scanner.progress.status == "failed" {
        scanner.progress.error =
            Some("Couldn’t read this folder. Check permissions and try again.".into());
    }
    scanner.progress.current_path.clear();
    if let Ok(mut tree) = job.tree.lock() {
        *tree = Some(scanner.tree);
    }
    if let Ok(mut value) = job.progress.lock() {
        *value = scanner.progress;
    }
}
