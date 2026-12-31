//! Mirrors the notes to a bucket and back. For each page, what is here, what is there and what both
//! were last time say who changed it. When both did, both versions stay.
use super::{
    page::PAGE_LIMIT,
    s3::{Expect, Object, Put, Remote, Source},
    store::{
        content_type, hash, is_file_name, is_page_id, random_id, write_atomically, Store,
        FILE_LIMIT,
    },
    Error, ErrorKind, Result,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const MARKER: &str = "inlark-notes.json";
/// Unused files stay this long, so that undoing or an older version of a page still finds them.
const KEEP_UNUSED: Duration = Duration::from_secs(30 * 24 * 60 * 60);

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Agreed {
    hash: String,
    etag: String,
}

/// What this computer and the bucket agreed on last time.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Memory {
    pub target: String,
    marker: String,
    pages: BTreeMap<String, Agreed>,
    /// Files that no page uses, and since when, in seconds.
    unused: BTreeMap<String, u64>,
    pub finished: Option<String>,
}

pub struct MemoryFile(pub PathBuf);

impl MemoryFile {
    pub fn read(&self) -> Memory {
        // Without it, everything is compared again and nothing is lost.
        fs::read(&self.0)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }
    fn write(&self, memory: &Memory) -> Result<()> {
        serde_json::to_vec(memory)
            .ok()
            .and_then(|bytes| write_atomically(&self.0, &bytes).ok())
            .ok_or_else(|| {
                Error::other("Could not save where syncing is. Check that your disk has room.")
            })
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// Whether anything on this computer changed.
    pub received: bool,
    /// Pages that were changed in two places, with the page that has this computer's version.
    pub copies: Vec<Copy>,
    /// Something that was left out, while the rest went through.
    pub problem: Option<String>,
    pub finished: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Copy {
    pub id: String,
    pub copy: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Progress {
    pub done: usize,
    pub total: usize,
}

pub struct Sync<'a> {
    pub store: &'a Store,
    pub remote: &'a dyn Remote,
    pub file: &'a MemoryFile,
    pub target: String,
    pub stopped: &'a dyn Fn() -> bool,
    pub progress: &'a dyn Fn(Progress),
}

enum Step {
    Upload(String),
    SendPage { id: String, expect: Option<String> },
    TakePage { id: String, hash: Option<String> },
    Compare { id: String, hash: String },
    PageGone { id: String, hash: String },
    DeletePage(String),
}

fn page_key(id: &str) -> String {
    format!("pages/{id}.md")
}
fn file_key(name: &str) -> String {
    format!("files/{name}")
}
fn seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs())
}

/// Two names that are one file on most disks would overwrite each other forever.
fn clashing<'a>(names: impl Iterator<Item = &'a String>) -> BTreeSet<String> {
    let mut seen: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for name in names {
        seen.entry(name.to_lowercase())
            .or_default()
            .insert(name.clone());
    }
    seen.into_values()
        .filter(|names| names.len() > 1)
        .flatten()
        .collect()
}

impl Sync<'_> {
    pub fn run(&self) -> Result<Outcome> {
        let mut memory = self.file.read();
        if memory.target != self.target {
            memory = Memory {
                target: self.target.clone(),
                ..Memory::default()
            };
        }
        let mut outcome = Outcome::default();
        let result = self.rounds(&mut memory, &mut outcome);
        if result.is_ok() {
            memory.finished = Some(super::store::now());
        }
        outcome.finished = memory.finished.clone();
        // Also after a failure: what went through needs no comparing next time.
        let saved = self.file.write(&memory);
        result?;
        saved?;
        Ok(outcome)
    }

    fn rounds(&self, memory: &mut Memory, outcome: &mut Outcome) -> Result<()> {
        // Something can change while it is being synced, here or there. That is then looked at anew.
        for _ in 0..3 {
            if self.round(memory, outcome)? {
                break;
            }
        }
        Ok(())
    }

    /// Returns whether everything was settled.
    fn round(&self, memory: &mut Memory, outcome: &mut Outcome) -> Result<bool> {
        let objects = self.remote.list()?;
        self.recognize(memory, &objects)?;
        let mut pages = BTreeMap::new();
        let mut files = BTreeSet::new();
        for Object { key, etag } in objects {
            if let Some(id) = key
                .strip_prefix("pages/")
                .and_then(|key| key.strip_suffix(".md"))
            {
                if is_page_id(id) {
                    pages.insert(id.to_owned(), etag);
                }
            } else if let Some(name) = key.strip_prefix("files/").filter(|name| is_file_name(name))
            {
                files.insert(name.to_owned());
            }
        }
        let here = self.store.hashes()?;
        let clashes = clashing(pages.keys().chain(here.keys()));
        if !clashes.is_empty() {
            outcome.problem = Some(
                "Some pages were left out, because their file names only differ in capital letters."
                    .into(),
            );
        }

        let mut steps = Vec::new();
        let (used, _) = self.store.used_files()?;
        let local = self.store.local_files();
        // Files go first, so that no page arrives elsewhere before what is in it.
        steps.extend(
            used.intersection(&local)
                .filter(|name| !files.contains(*name))
                .cloned()
                .map(Step::Upload),
        );
        let names: BTreeSet<_> = here
            .keys()
            .chain(pages.keys())
            .chain(memory.pages.keys())
            .filter(|name| !clashes.contains(*name))
            .cloned()
            .collect();
        for id in names {
            let agreed = memory.pages.get(&id);
            let changed_here = |hash: &String| agreed.is_none_or(|agreed| agreed.hash != *hash);
            let changed_there = |etag: &String| agreed.is_none_or(|agreed| agreed.etag != *etag);
            match (here.get(&id), pages.get(&id)) {
                (Some(hash), Some(etag)) => match (changed_here(hash), changed_there(etag)) {
                    (false, false) => {}
                    (true, false) => steps.push(Step::SendPage {
                        id,
                        expect: Some(etag.clone()),
                    }),
                    (false, true) => steps.push(Step::TakePage {
                        id,
                        hash: Some(hash.clone()),
                    }),
                    (true, true) => steps.push(Step::Compare {
                        id,
                        hash: hash.clone(),
                    }),
                },
                (Some(hash), None) if changed_here(hash) => {
                    steps.push(Step::SendPage { id, expect: None })
                }
                (Some(hash), None) => steps.push(Step::PageGone {
                    id,
                    hash: hash.clone(),
                }),
                (None, Some(etag)) if changed_there(etag) => {
                    steps.push(Step::TakePage { id, hash: None })
                }
                (None, Some(_)) => steps.push(Step::DeletePage(id)),
                (None, None) => {
                    memory.pages.remove(&id);
                }
            }
        }

        let mut settled = true;
        let total = steps.len();
        for (done, step) in steps.into_iter().enumerate() {
            self.advance(Progress { done, total })?;
            if done % 25 == 24 {
                self.file.write(memory)?;
            }
            match self.take(step, memory, outcome) {
                Ok(fine) => settled &= fine,
                Err(error) => leave_out(error, outcome)?,
            }
        }
        self.download(&files, outcome)?;
        if settled && outcome.problem.is_none() {
            self.clean_up(memory, &files)?;
        }
        Ok(settled)
    }

    fn advance(&self, progress: Progress) -> Result<()> {
        if (self.stopped)() {
            return Err(Error::new(ErrorKind::Stopped, "Syncing was stopped."));
        }
        (self.progress)(progress);
        Ok(())
    }

    /// The bucket carries a note of its own. When that is missing or another one, the bucket was
    /// emptied or replaced, and missing pages say nothing about what the person deleted.
    fn recognize(&self, memory: &mut Memory, objects: &[Object]) -> Result<()> {
        let there = objects.iter().any(|object| object.key == MARKER);
        let read = || -> Result<String> {
            let mut bytes = Vec::new();
            self.remote.get(MARKER, 4096, &mut bytes)?;
            Ok(hash(&bytes))
        };
        let marker = if there {
            read()?
        } else {
            let text = format!("{{\"notes\":\"inlark\",\"id\":\"{}\"}}\n", random_id()?);
            match self.remote.put(
                MARKER,
                "application/json",
                Source::Bytes(text.as_bytes()),
                Expect::Nothing,
            )? {
                Put::Done(_) => hash(text.as_bytes()),
                Put::Changed => read()?,
            }
        };
        if memory.marker != marker {
            memory.pages.clear();
            memory.unused.clear();
            memory.marker = marker;
        }
        Ok(())
    }

    /// Returns false when the page changed in the meantime.
    fn take(&self, step: Step, memory: &mut Memory, outcome: &mut Outcome) -> Result<bool> {
        match step {
            Step::Upload(name) => {
                let path = self.store.file_path(&name)?;
                self.remote.put(
                    &file_key(&name),
                    content_type(&name).unwrap_or("application/octet-stream"),
                    Source::File(&path),
                    // The name stands for the content, so whatever is there is the same.
                    Expect::Anything,
                )?;
            }
            Step::SendPage { id, expect } => {
                let bytes = self.store.bytes(&id)?;
                if bytes.len() as u64 > PAGE_LIMIT {
                    return Err(Error::other("A page is too long to sync."));
                }
                let put = self.remote.put(
                    &page_key(&id),
                    "text/markdown; charset=utf-8",
                    Source::Bytes(&bytes),
                    expect.as_deref().map_or(Expect::Nothing, Expect::Version),
                )?;
                match put {
                    Put::Done(etag) => {
                        memory.pages.insert(
                            id,
                            Agreed {
                                hash: hash(&bytes),
                                etag,
                            },
                        );
                    }
                    Put::Changed => return Ok(false),
                }
            }
            Step::TakePage { id, hash: expected } => {
                let (bytes, etag) = self.fetch(&id)?;
                if !self.store.replace(&id, expected.as_deref(), &bytes)? {
                    return Ok(false);
                }
                outcome.received = true;
                let hash = hash(&bytes);
                memory.pages.insert(id, Agreed { hash, etag });
            }
            Step::Compare { id, hash: mine } => {
                let (bytes, etag) = self.fetch(&id)?;
                let hash = hash(&bytes);
                if hash != mine {
                    let Some(copy) = self.store.keep_both(&id, &mine, &bytes)? else {
                        return Ok(false);
                    };
                    outcome.received = true;
                    if let Some(copy) = copy {
                        outcome.copies.push(Copy {
                            id: id.clone(),
                            copy,
                        });
                        memory.pages.insert(id, Agreed { hash, etag });
                        // The copy still has to go up.
                        return Ok(false);
                    }
                }
                memory.pages.insert(id, Agreed { hash, etag });
            }
            Step::PageGone { id, hash } => {
                self.store.gone(&id, &hash)?;
                outcome.received = true;
                memory.pages.remove(&id);
            }
            Step::DeletePage(id) => {
                self.remote.delete(&page_key(&id))?;
                memory.pages.remove(&id);
            }
        }
        Ok(true)
    }

    fn fetch(&self, id: &str) -> Result<(Vec<u8>, String)> {
        let mut bytes = Vec::new();
        let etag = self.remote.get(&page_key(id), PAGE_LIMIT, &mut bytes)?;
        if std::str::from_utf8(&bytes).is_err() {
            return Err(Error::other(
                "A page in the bucket can’t be read, so it was left there.",
            ));
        }
        Ok((bytes, etag))
    }

    /// Everything the pages use, so that they are complete without a connection.
    fn download(&self, there: &BTreeSet<String>, outcome: &mut Outcome) -> Result<()> {
        let (used, _) = self.store.used_files()?;
        let here = self.store.local_files();
        let wanted: Vec<_> = used
            .intersection(there)
            .filter(|name| !here.contains(*name))
            .collect();
        let total = wanted.len();
        for (done, name) in wanted.into_iter().enumerate() {
            self.advance(Progress { done, total })?;
            let received = self.store.receive(name, |file| {
                self.remote
                    .get(&file_key(name), FILE_LIMIT, file)
                    .map(|_| ())
            });
            match received {
                Ok(()) => outcome.received = true,
                Err(error) => leave_out(error, outcome)?,
            }
        }
        Ok(())
    }

    fn clean_up(&self, memory: &mut Memory, there: &BTreeSet<String>) -> Result<()> {
        let (used, complete) = self.store.used_files()?;
        if !complete {
            return Ok(());
        }
        let here = self.store.local_files();
        let now = seconds();
        let mut unused = BTreeMap::new();
        for name in here.union(there).filter(|name| !used.contains(*name)) {
            let since = memory.unused.get(name).copied().unwrap_or(now).min(now);
            if now - since < KEEP_UNUSED.as_secs() {
                unused.insert(name.clone(), since);
                continue;
            }
            if there.contains(name) {
                self.remote.delete(&file_key(name))?;
            }
            self.store.discard_file(name)?;
        }
        memory.unused = unused;
        Ok(())
    }
}

/// One bad page must not hold up the others. Without a connection or a key, nothing else works
/// either.
fn leave_out(error: Error, outcome: &mut Outcome) -> Result<()> {
    if error.kind == ErrorKind::Other {
        outcome.problem.get_or_insert(error.message);
        Ok(())
    } else {
        Err(error)
    }
}

#[cfg(test)]
impl Memory {
    pub(super) fn age_unused(&mut self, by: Duration) {
        for since in self.unused.values_mut() {
            *since -= by.as_secs();
        }
    }
}
#[cfg(test)]
impl MemoryFile {
    pub(super) fn save(&self, memory: &Memory) {
        self.write(memory).unwrap();
    }
}
