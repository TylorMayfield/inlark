//! The notes on this computer. The files are the only copy inlark works with; syncing mirrors them.
use super::{
    page::{find, preview, Links, Match, Page, PAGE_LIMIT},
    Error, Result,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::{Duration, SystemTime},
};

/// Large enough for a long recording, and small enough to send in one piece.
pub const FILE_LIMIT: u64 = 2 * 1024 * 1024 * 1024;
const STEP: f64 = 1024.0;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PageInfo {
    pub id: String,
    pub title: String,
    pub icon: Option<String>,
    pub parent: Option<String>,
    pub order: f64,
    pub starred: bool,
    pub created: String,
    pub updated: String,
    pub deleted: Option<String>,
    pub preview: String,
    /// The pages this one links to.
    pub links: BTreeSet<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPage {
    pub page: PageInfo,
    pub body: String,
    /// What to say when saving, so that a version from another computer is not written over.
    pub rev: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedPage {
    pub page: PageInfo,
    pub rev: String,
    /// The page had changed elsewhere in the meantime, so this was saved as a page of its own.
    pub copied: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewPage {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default)]
    pub body: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PageChange {
    pub title: String,
    pub icon: Option<String>,
    pub body: String,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    /// The name inlark gives it, taken from what is in it.
    pub file: String,
}

struct Known {
    modified: SystemTime,
    length: u64,
    /// Of the whole file.
    hash: String,
    /// Missing when the file can't be shown as a page.
    page: Option<(Page, Links, String)>,
}

type Pages = HashMap<String, Known>;

pub struct Store {
    root: PathBuf,
    pages: Mutex<Pages>,
    incoming: Mutex<HashMap<String, Incoming>>,
}

struct Incoming {
    temp: PathBuf,
    file: File,
    digest: Sha256,
    length: u64,
    extension: String,
}

pub fn hash(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

pub(super) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Names come from the bucket and from links too, so they must not lead out of the folder.
pub fn is_page_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && !id.starts_with(['.', ' '])
        && !id.ends_with(['.', ' '])
        && id.chars().all(|c| {
            !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
}

const KINDS: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("avif", "image/avif"),
    ("heic", "image/heic"),
    ("bmp", "image/bmp"),
    ("svg", "image/svg+xml"),
    ("mp4", "video/mp4"),
    ("m4v", "video/x-m4v"),
    ("mov", "video/quicktime"),
    ("webm", "video/webm"),
    ("pdf", "application/pdf"),
];

pub fn content_type(file: &str) -> Option<&'static str> {
    let (_, extension) = file.rsplit_once('.')?;
    KINDS
        .iter()
        .find(|(known, _)| *known == extension)
        .map(|(_, kind)| *kind)
}

pub fn is_file_name(name: &str) -> bool {
    name.split_once('.').is_some_and(|(stem, _)| {
        stem.len() == 40
            && stem
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    }) && content_type(name).is_some()
}

pub fn now() -> String {
    chrono::DateTime::<chrono::Utc>::from(SystemTime::now())
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}

pub(super) fn random_id() -> Result<String> {
    const LETTERS: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789";
    let mut bytes = [0u8; 14];
    getrandom::fill(&mut bytes).map_err(|_| Error::other("Could not create a page."))?;
    Ok(bytes
        .iter()
        .map(|byte| LETTERS[usize::from(byte % 32)] as char)
        .collect())
}

pub(super) fn write_atomically(target: &Path, bytes: &[u8]) -> io::Result<()> {
    let folder = target.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(folder)?;
    let temp = folder.join(format!(
        ".{}.tmp",
        random_id().map_err(|_| io::ErrorKind::Other)?
    ));
    let result = (|| {
        let mut file = private(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, target)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn private(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

fn unsaved(_: io::Error) -> Error {
    Error::other("Could not save this note. Check that your disk has room.")
}

fn missing() -> Error {
    Error::other("This page no longer exists.")
}

fn info(id: &str, (page, links, plain): &(Page, Links, String)) -> PageInfo {
    PageInfo {
        id: id.into(),
        title: page.title.clone(),
        icon: page.icon.clone(),
        parent: page.parent.clone(),
        order: page.order,
        starred: page.starred,
        created: page.created.clone(),
        updated: page.updated.clone(),
        deleted: page.deleted.clone(),
        preview: preview(plain),
        links: links.pages.clone(),
    }
}

/// A page and everything below it, the page first.
fn branch(pages: &Pages, id: &str) -> Vec<String> {
    let mut found = vec![id.to_owned()];
    let mut at = 0;
    while at < found.len() {
        let above = found[at].clone();
        for (child, known) in pages {
            let parent = known
                .page
                .as_ref()
                .and_then(|(page, ..)| page.parent.as_ref());
            // A loop, as two computers can make one, ends here too.
            if parent == Some(&above) && !found.contains(child) {
                found.push(child.clone());
            }
        }
        at += 1;
    }
    found
}

impl Store {
    pub fn new(root: PathBuf) -> Self {
        // Left behind by an import that never finished.
        let _ = fs::remove_dir_all(root.join("incoming"));
        Self {
            root,
            pages: Mutex::default(),
            incoming: Mutex::default(),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn files_folder(&self) -> PathBuf {
        self.root.join("files")
    }

    fn page_path(&self, id: &str) -> Result<PathBuf> {
        if !is_page_id(id) {
            return Err(missing());
        }
        Ok(self.root.join("pages").join(format!("{id}.md")))
    }

    pub fn file_path(&self, name: &str) -> Result<PathBuf> {
        if !is_file_name(name) {
            return Err(Error::other("This file can’t be opened."));
        }
        Ok(self.files_folder().join(name))
    }

    /// The pages as they are on disk now. Only files that changed are read.
    fn pages(&self) -> Result<MutexGuard<'_, Pages>> {
        let mut pages = self.pages.lock().unwrap_or_else(|e| e.into_inner());
        let failed = |_| Error::other("Your notes can’t be read. Check the folder’s permissions.");
        let entries = match fs::read_dir(self.root.join("pages")) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                pages.clear();
                return Ok(pages);
            }
            Err(error) => return Err(failed(error)),
        };
        let mut seen = BTreeSet::new();
        for entry in entries {
            let entry = entry.map_err(failed)?;
            let name = entry.file_name();
            let Some(id) = name.to_str().and_then(|name| name.strip_suffix(".md")) else {
                continue;
            };
            let about = match entry.metadata() {
                Ok(about) if about.is_file() && is_page_id(id) => about,
                Ok(_) => continue,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(error) => return Err(failed(error)),
            };
            seen.insert(id.to_owned());
            let modified = about.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            // A file changed within the same tick as it was read may look unchanged.
            let settled = modified
                .elapsed()
                .is_ok_and(|age| age > Duration::from_secs(2));
            if settled
                && pages
                    .get(id)
                    .is_some_and(|known| known.modified == modified && known.length == about.len())
            {
                continue;
            }
            let bytes = fs::read(entry.path()).map_err(failed)?;
            pages.insert(id.into(), known(id, &bytes, modified));
        }
        pages.retain(|id, _| seen.contains(id));
        Ok(pages)
    }

    fn write(&self, pages: &mut Pages, id: &str, page: &Page) -> Result<()> {
        let text = page.text();
        if text.len() as u64 > PAGE_LIMIT {
            return Err(Error::other(
                "This page is too long to save. Move some of it to another page.",
            ));
        }
        self.write_bytes(pages, id, text.as_bytes())
    }

    fn write_bytes(&self, pages: &mut Pages, id: &str, bytes: &[u8]) -> Result<()> {
        let path = self.page_path(id)?;
        write_atomically(&path, bytes).map_err(unsaved)?;
        let modified = fs::metadata(&path)
            .and_then(|about| about.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH);
        pages.insert(id.into(), known(id, bytes, modified));
        Ok(())
    }

    pub fn list(&self) -> Result<Vec<PageInfo>> {
        let pages = self.pages()?;
        Ok(pages
            .iter()
            .filter_map(|(id, known)| Some(info(id, known.page.as_ref()?)))
            .collect())
    }

    fn get<'a>(pages: &'a Pages, id: &str) -> Result<&'a (Page, Links, String)> {
        pages
            .get(id)
            .and_then(|known| known.page.as_ref())
            .ok_or_else(missing)
    }

    pub fn read(&self, id: &str) -> Result<OpenPage> {
        let pages = self.pages()?;
        let found = Self::get(&pages, id)?;
        Ok(OpenPage {
            page: info(id, found),
            rev: hash(found.0.body.as_bytes()),
            body: found.0.body.clone(),
        })
    }

    pub fn create(&self, new: NewPage) -> Result<PageInfo> {
        let mut pages = self.pages()?;
        let parent = match new.parent {
            Some(parent) => {
                Self::get(&pages, &parent)?;
                Some(parent)
            }
            None => None,
        };
        let time = now();
        let page = Page {
            order: last_order(&pages, parent.as_deref()) + STEP,
            title: new.title,
            icon: new.icon,
            parent,
            created: time.clone(),
            updated: time,
            body: new.body,
            ..Page::default()
        };
        let id = random_id()?;
        self.write(&mut pages, &id, &page)?;
        Ok(info(&id, Self::get(&pages, &id)?))
    }

    pub fn save(&self, id: &str, rev: &str, change: PageChange) -> Result<SavedPage> {
        let mut pages = self.pages()?;
        let found = pages.get(id).and_then(|known| known.page.as_ref());
        let current = found.map(|(page, ..)| page.clone());
        let same = current
            .as_ref()
            .is_some_and(|page| page.body == change.body || hash(page.body.as_bytes()) == rev);
        let mut page = current.clone().unwrap_or_default();
        page.title = change.title;
        page.icon = change.icon;
        page.body = change.body;
        // Nobody's words are written over: what doesn't belong to this version becomes its own page.
        let target = if same {
            id.to_owned()
        } else {
            page.title = copy_title(&page.title);
            page.deleted = None;
            page.starred = false;
            page.order += 1.0;
            if page.created.is_empty() {
                page.created = now();
            }
            random_id()?
        };
        if !same || current.as_ref() != Some(&page) {
            page.updated = now();
            self.write(&mut pages, &target, &page)?;
        }
        let saved = Self::get(&pages, &target)?;
        Ok(SavedPage {
            page: info(&target, saved),
            rev: hash(saved.0.body.as_bytes()),
            copied: !same,
        })
    }

    fn change(&self, id: &str, change: impl FnOnce(&mut Page)) -> Result<()> {
        let mut pages = self.pages()?;
        let mut page = Self::get(&pages, id)?.0.clone();
        change(&mut page);
        self.write(&mut pages, id, &page)
    }

    pub fn star(&self, id: &str, starred: bool) -> Result<()> {
        self.change(id, |page| page.starred = starred)
    }

    /// Puts a page under `parent`, right before the page `before` or at the end.
    pub fn arrange(&self, id: &str, parent: Option<&str>, before: Option<&str>) -> Result<()> {
        let mut pages = self.pages()?;
        let mut page = Self::get(&pages, id)?.0.clone();
        if let Some(parent) = parent {
            Self::get(&pages, parent)?;
            if branch(&pages, id).iter().any(|below| below == parent) {
                return Err(Error::other("A page can’t be moved into itself."));
            }
        }
        page.parent = parent.map(str::to_owned);
        let siblings = siblings(&pages, parent, id);
        let at = before
            .and_then(|before| siblings.iter().position(|(other, _)| other == before))
            .unwrap_or(siblings.len());
        let below = at.checked_sub(1).map(|at| siblings[at].1);
        let above = siblings.get(at).map(|(_, order)| *order);
        page.order = match (below, above) {
            (None, None) => STEP,
            (Some(below), None) => below + STEP,
            (None, Some(above)) => above - STEP,
            (Some(below), Some(above)) => (below + above) / 2.0,
        };
        let crowded = below.is_some_and(|below| page.order <= below)
            || above.is_some_and(|above| page.order >= above);
        self.write(&mut pages, id, &page)?;
        if crowded {
            // No room left between the two, so all of them are counted again.
            let mut order: Vec<_> = siblings.into_iter().map(|(other, _)| other).collect();
            order.insert(at, id.into());
            for (index, other) in order.iter().enumerate() {
                let mut page = Self::get(&pages, other)?.0.clone();
                page.order = (index + 1) as f64 * STEP;
                self.write(&mut pages, other, &page)?;
            }
        }
        Ok(())
    }

    /// Moves a page and everything in it to the trash.
    pub fn trash(&self, id: &str) -> Result<()> {
        let mut pages = self.pages()?;
        Self::get(&pages, id)?;
        let time = now();
        // From the bottom up: a page that couldn't be moved keeps the ones around it.
        for below in branch(&pages, id).iter().rev() {
            let mut page = Self::get(&pages, below)?.0.clone();
            if page.deleted.is_none() {
                page.deleted = Some(time.clone());
                self.write(&mut pages, below, &page)?;
            }
        }
        Ok(())
    }

    /// Brings back a page and what went to the trash with it.
    pub fn restore(&self, id: &str) -> Result<()> {
        let mut pages = self.pages()?;
        let mut page = Self::get(&pages, id)?.0.clone();
        let Some(time) = page.deleted.take() else {
            return Ok(());
        };
        let parent_gone = page.parent.as_ref().is_some_and(|parent| {
            !Self::get(&pages, parent).is_ok_and(|(page, ..)| page.deleted.is_none())
        });
        if parent_gone {
            page.parent = None;
            page.order = last_order(&pages, None) + STEP;
        }
        self.write(&mut pages, id, &page)?;
        for below in branch(&pages, id).iter().skip(1) {
            let mut page = Self::get(&pages, below)?.0.clone();
            if page.deleted.as_ref() == Some(&time) {
                page.deleted = None;
                self.write(&mut pages, below, &page)?;
            }
        }
        Ok(())
    }

    /// Deletes a page in the trash, and what is in it, for good.
    pub fn remove(&self, id: &str) -> Result<()> {
        let mut pages = self.pages()?;
        if Self::get(&pages, id)?.0.deleted.is_none() {
            return Err(Error::other("Only pages in the trash can be deleted."));
        }
        for below in branch(&pages, id).iter().rev() {
            if Self::get(&pages, below)?.0.deleted.is_some() {
                fs::remove_file(self.page_path(below)?)
                    .map_err(|_| Error::other("Could not delete this page. Try again."))?;
                pages.remove(below);
            }
        }
        Ok(())
    }

    pub fn search(&self, query: &str) -> Result<Vec<Match>> {
        let pages = self.pages()?;
        let mut found: Vec<_> = pages
            .iter()
            .filter_map(|(id, known)| Some((id, known.page.as_ref()?)))
            .filter(|(_, (page, ..))| page.deleted.is_none())
            .filter_map(|(id, (page, _, plain))| {
                let (rank, snippet) = find(&page.title, plain, query)?;
                Some((rank, &page.updated, id, snippet))
            })
            .collect();
        found.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(a.1)).then(a.2.cmp(b.2)));
        Ok(found
            .into_iter()
            .take(100)
            .map(|(_, _, id, snippet)| Match {
                id: id.clone(),
                snippet,
            })
            .collect())
    }

    // Files

    /// Starts taking in a file, which then arrives in parts.
    pub fn begin(&self, name: &str, length: u64) -> Result<String> {
        let extension = name
            .rsplit_once('.')
            .map(|(_, extension)| extension.to_ascii_lowercase())
            .filter(|extension| content_type(&format!("x.{extension}")).is_some())
            .ok_or_else(|| Error::other("Notes can hold pictures, videos and PDFs."))?;
        if length > FILE_LIMIT {
            return Err(Error::other(
                "This file is larger than 2 GB, the most a note can hold.",
            ));
        }
        let id = random_id()?;
        let folder = self.root.join("incoming");
        let temp = folder.join(&id);
        let file = fs::create_dir_all(&folder)
            .and_then(|()| private(&temp))
            .map_err(unsaved)?;
        self.arriving().insert(
            id.clone(),
            Incoming {
                temp,
                file,
                digest: Sha256::new(),
                length: 0,
                extension,
            },
        );
        Ok(id)
    }

    fn arriving(&self) -> MutexGuard<'_, HashMap<String, Incoming>> {
        self.incoming.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn append(&self, id: &str, bytes: &[u8]) -> Result<()> {
        let mut arriving = self.arriving();
        let incoming = arriving
            .get_mut(id)
            .ok_or_else(|| Error::other("This file stopped being added. Try again."))?;
        incoming.length += bytes.len() as u64;
        if incoming.length > FILE_LIMIT {
            return Err(Error::other(
                "This file is larger than 2 GB, the most a note can hold.",
            ));
        }
        incoming.digest.update(bytes);
        incoming.file.write_all(bytes).map_err(unsaved)
    }

    pub fn cancel(&self, id: &str) {
        if let Some(incoming) = self.arriving().remove(id) {
            drop(incoming.file);
            let _ = fs::remove_file(incoming.temp);
        }
    }

    pub fn finish(&self, id: &str) -> Result<Added> {
        let incoming = self
            .arriving()
            .remove(id)
            .ok_or_else(|| Error::other("This file stopped being added. Try again."))?;
        let name = format!(
            "{}.{}",
            &hex(&incoming.digest.finalize())[..40],
            incoming.extension
        );
        let result = incoming
            .file
            .sync_all()
            .map_err(unsaved)
            .and_then(|()| self.keep(&incoming.temp, &name));
        if result.is_err() {
            let _ = fs::remove_file(&incoming.temp);
        }
        result.map(|()| Added { file: name })
    }

    fn keep(&self, temp: &Path, name: &str) -> Result<()> {
        let target = self.file_path(name)?;
        fs::create_dir_all(self.files_folder())
            .and_then(|()| fs::rename(temp, target))
            .map_err(unsaved)
    }

    pub fn file_bytes(&self, name: &str) -> Result<Vec<u8>> {
        let path = self.file_path(name)?;
        let gone = |_| Error::other("This file isn’t on this computer yet.");
        if path.metadata().map_err(gone)?.len() > 300 * 1024 * 1024 {
            return Err(Error::other(
                "This file is too large to show here. Open it in another app.",
            ));
        }
        fs::read(path).map_err(gone)
    }

    // What syncing needs

    /// Every page file by name, with the hash of what is in it.
    pub(super) fn hashes(&self) -> Result<BTreeMap<String, String>> {
        Ok(self
            .pages()?
            .iter()
            .map(|(id, known)| (id.clone(), known.hash.clone()))
            .collect())
    }

    pub(super) fn bytes(&self, id: &str) -> Result<Vec<u8>> {
        let _pages = self.pages()?;
        fs::read(self.page_path(id)?).map_err(|_| missing())
    }

    /// Writes what came from the bucket, unless the page changed since `expected` was read.
    pub(super) fn replace(&self, id: &str, expected: Option<&str>, bytes: &[u8]) -> Result<bool> {
        let mut pages = self.pages()?;
        if pages.get(id).map(|known| known.hash.as_str()) != expected {
            return Ok(false);
        }
        self.write_bytes(&mut pages, id, bytes)?;
        Ok(true)
    }

    /// Keeps the version of this computer as a page of its own, then takes the other one. Returns
    /// the new page, or nothing when the page changed in the meantime.
    pub(super) fn keep_both(
        &self,
        id: &str,
        expected: &str,
        bytes: &[u8],
    ) -> Result<Option<Option<String>>> {
        let mut pages = self.pages()?;
        let Some(known) = pages.get(id).filter(|known| known.hash == expected) else {
            return Ok(None);
        };
        let theirs = std::str::from_utf8(bytes)
            .ok()
            .map(|text| Page::parse(text, id));
        let mut copy = None;
        if let Some((mine, ..)) = &known.page {
            // Pages that only differ in where they are don't need a second one.
            let same = theirs
                .as_ref()
                .is_some_and(|theirs| theirs.body == mine.body && theirs.title == mine.title);
            if !same {
                let mut mine = mine.clone();
                mine.title = copy_title(&mine.title);
                mine.starred = false;
                mine.order += 1.0;
                let new = random_id()?;
                self.write(&mut pages, &new, &mine)?;
                copy = Some(new);
            }
        }
        self.write_bytes(&mut pages, id, bytes)?;
        Ok(Some(copy))
    }

    /// A page that is gone from the bucket. One that was in use goes to the trash rather than away,
    /// so that nothing that happens to the bucket can take notes with it.
    pub(super) fn gone(&self, id: &str, expected: &str) -> Result<()> {
        let mut pages = self.pages()?;
        let Some(known) = pages.get(id).filter(|known| known.hash == expected) else {
            return Ok(());
        };
        match &known.page {
            Some((page, ..)) if page.deleted.is_none() => {
                let mut page = page.clone();
                page.deleted = Some(now());
                self.write(&mut pages, id, &page)
            }
            Some(_) => {
                fs::remove_file(self.page_path(id)?)
                    .map_err(|_| Error::other("Could not delete a page. Try again."))?;
                pages.remove(id);
                Ok(())
            }
            // Not a page inlark can read, so not one to decide about either.
            None => Ok(()),
        }
    }

    /// The files that pages use, also pages in the trash. `None` when a page can't be read, as it
    /// could use any of them.
    pub(super) fn used_files(&self) -> Result<(BTreeSet<String>, bool)> {
        let pages = self.pages()?;
        let mut files = BTreeSet::new();
        let mut complete = true;
        for known in pages.values() {
            match &known.page {
                Some((_, links, _)) => files.extend(links.files.iter().cloned()),
                None => complete = false,
            }
        }
        Ok((files, complete))
    }

    pub(super) fn local_files(&self) -> BTreeSet<String> {
        fs::read_dir(self.files_folder())
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| entry.file_name().into_string().ok())
            .filter(|name| is_file_name(name))
            .collect()
    }

    /// Takes in a file from the bucket. Its name says what must be in it.
    pub(super) fn receive(
        &self,
        name: &str,
        fetch: impl FnOnce(&mut dyn Write) -> Result<()>,
    ) -> Result<()> {
        let folder = self.root.join("incoming");
        let temp = folder.join(random_id()?);
        let result = (|| {
            let mut file = fs::create_dir_all(&folder)
                .and_then(|()| private(&temp))
                .map_err(unsaved)?;
            fetch(&mut file)?;
            file.sync_all().map_err(unsaved)?;
            drop(file);
            let found = file_hash(&temp).map_err(unsaved)?;
            if !name.starts_with(&found[..40]) {
                return Err(Error::other(
                    "A file in the bucket is damaged, so it was left there.",
                ));
            }
            self.keep(&temp, name)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        result
    }

    pub(super) fn discard_file(&self, name: &str) -> Result<()> {
        match fs::remove_file(self.file_path(name)?) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => {
                Err(Error::other("Could not remove an unused file."))
            }
            _ => Ok(()),
        }
    }
}

pub(super) fn file_hash(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut digest = Sha256::new();
    let mut part = vec![0; 256 * 1024];
    loop {
        match file.read(&mut part)? {
            0 => return Ok(hex(&digest.finalize())),
            length => digest.update(&part[..length]),
        }
    }
}

fn known(id: &str, bytes: &[u8], modified: SystemTime) -> Known {
    let page = (bytes.len() as u64 <= PAGE_LIMIT)
        .then(|| std::str::from_utf8(bytes).ok())
        .flatten()
        .map(|text| {
            let page = Page::parse(text, id);
            let (links, plain) = (page.links(), page.plain());
            (page, links, plain)
        });
    Known {
        modified,
        length: bytes.len() as u64,
        hash: hash(bytes),
        page,
    }
}

fn copy_title(title: &str) -> String {
    if title.trim().is_empty() {
        "Untitled (your version)".into()
    } else {
        format!("{title} (your version)")
    }
}

/// The other pages in the same place, in order.
fn siblings(pages: &Pages, parent: Option<&str>, id: &str) -> Vec<(String, f64)> {
    let mut siblings: Vec<_> = pages
        .iter()
        .filter(|(other, _)| *other != id)
        .filter_map(|(other, known)| Some((other, &known.page.as_ref()?.0)))
        .filter(|(_, page)| page.deleted.is_none() && page.parent.as_deref() == parent)
        .map(|(other, page)| (other.clone(), page.order))
        .collect();
    siblings.sort_by(|a, b| a.1.total_cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
    siblings
}

fn last_order(pages: &Pages, parent: Option<&str>) -> f64 {
    siblings(pages, parent, "")
        .last()
        .map_or(0.0, |(_, order)| *order)
}
