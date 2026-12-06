//! Local disk analysis. The renderer only receives entries from the current scan;
//! filesystem actions use scan IDs and entry IDs rather than arbitrary paths.
mod platform;
mod scan;
#[cfg(test)]
mod tests;

use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Volume {
    name: String,
    path: String,
    total_bytes: u64,
    available_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Locations {
    home_path: String,
    platform: &'static str,
    volumes: Vec<Volume>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: usize,
    name: String,
    path: String,
    kind: &'static str,
    bytes: u64,
    files: u64,
    skipped: u64,
    can_trash: bool,
}

struct Record {
    entry: Entry,
    path: PathBuf,
    parent: Option<usize>,
    children: Vec<usize>,
    identity: Identity,
    own_bytes: u64,
    modified: Option<std::time::SystemTime>,
    length: u64,
    removed: bool,
}

#[derive(Clone, Debug, PartialEq)]
struct Identity {
    created: Option<std::time::SystemTime>,
    directory: bool,
    #[cfg(unix)]
    inode: (u64, u64),
    #[cfg(windows)]
    file_id: Option<(u32, u64)>,
}

impl Identity {
    fn of(metadata: &fs::Metadata, _path: &Path) -> Self {
        Self {
            created: metadata.created().ok(),
            directory: metadata.is_dir(),
            #[cfg(unix)]
            inode: {
                use std::os::unix::fs::MetadataExt;
                (metadata.dev(), metadata.ino())
            },
            #[cfg(windows)]
            file_id: platform::file_id(_path),
        }
    }
}

struct Tree {
    records: Vec<Record>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    id: u64,
    root_path: String,
    status: &'static str,
    bytes: u64,
    files: u64,
    skipped: u64,
    current_path: String,
    limited: bool,
    error: Option<String>,
}

struct Job {
    id: u64,
    cancel: AtomicBool,
    progress: Mutex<Progress>,
    tree: Mutex<Option<Tree>>,
}

#[derive(Serialize)]
pub struct Segment {
    entry: Entry,
    children: Vec<Entry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    entry: Entry,
    breadcrumbs: Vec<Entry>,
    children: Vec<Entry>,
    total_children: usize,
    offset: usize,
    segments: Vec<Segment>,
}

#[derive(Clone)]
struct Policy {
    home: PathBuf,
    profile: PathBuf,
    mounts: HashSet<PathBuf>,
    system: Vec<PathBuf>,
}

impl Policy {
    fn can_trash(&self, path: &Path) -> bool {
        let key = platform::path_key(path);
        let path = key.as_path();
        path.parent().is_some()
            && !self.home.starts_with(path)
            && !self.profile.starts_with(path)
            && !path.starts_with(&self.profile)
            && !self.mounts.iter().any(|mount| mount.starts_with(path))
            && (path.starts_with(&self.home)
                || !self.system.iter().any(|system| path.starts_with(system)))
    }
}

pub struct Storage {
    sequence: AtomicU64,
    job: Mutex<Option<Arc<Job>>>,
    // Serializes scan replacement with destructive actions.
    action: Mutex<()>,
    home: PathBuf,
    profile: PathBuf,
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn volumes() -> Vec<Volume> {
    let Ok(disks) = sysinfo::Disks::new_with_refreshed_list() else {
        return Vec::new();
    };
    let mut seen = HashSet::new();
    disks
        .iter()
        .filter(|disk| disk.total_space() > 0 && seen.insert(disk.mount_point().to_path_buf()))
        .map(|disk| Volume {
            name: disk.name().to_string_lossy().into_owned(),
            path: display(disk.mount_point()),
            total_bytes: disk.total_space(),
            available_bytes: disk.available_space(),
        })
        .collect()
}

fn system_paths() -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    let paths = [
        "/System",
        "/Library",
        "/private",
        "/usr",
        "/bin",
        "/sbin",
        "/dev",
        "/etc",
        "/Applications",
    ];
    #[cfg(target_os = "linux")]
    let paths = [
        "/boot", "/usr", "/etc", "/var", "/bin", "/sbin", "/lib", "/lib64", "/dev", "/proc",
        "/sys", "/run", "/root", "/opt", "/snap",
    ];
    #[cfg(not(target_os = "windows"))]
    return paths.into_iter().map(PathBuf::from).collect();
    #[cfg(target_os = "windows")]
    return ["WINDIR", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .collect();
}

impl Storage {
    pub fn new(home: PathBuf, profile: PathBuf) -> Self {
        Self {
            sequence: AtomicU64::new(0),
            job: Mutex::new(None),
            action: Mutex::new(()),
            home: platform::canonical_location(&home),
            profile: platform::canonical_location(&profile),
        }
    }

    pub fn locations(&self) -> Locations {
        Locations {
            home_path: display(&self.home),
            platform: std::env::consts::OS,
            volumes: volumes(),
        }
    }

    fn policy(&self) -> Policy {
        Policy {
            home: platform::path_key(&platform::canonical_location(&self.home)),
            profile: platform::path_key(&platform::canonical_location(&self.profile)),
            mounts: platform::mounts(volumes().into_iter().map(|v| PathBuf::from(v.path))),
            system: system_paths()
                .into_iter()
                .map(|path| platform::path_key(&platform::canonical_location(&path)))
                .collect(),
        }
    }

    fn job(&self, id: u64) -> Result<Arc<Job>, String> {
        self.job
            .lock()
            .map_err(|_| "Storage is busy. Try again.")?
            .as_ref()
            .filter(|job| job.id == id)
            .cloned()
            .ok_or_else(|| "This scan has expired. Scan the folder again.".into())
    }

    pub fn start(&self, path: String) -> Result<Progress, String> {
        let _guard = self
            .action
            .lock()
            .map_err(|_| "Storage is busy. Try again.")?;
        let input = PathBuf::from(path);
        if !input.is_absolute() {
            return Err("Enter an absolute folder path.".into());
        }
        let root = fs::canonicalize(input)
            .map_err(|_| "Couldn’t access that folder. Check its location and permissions.")?;
        if !root.is_dir() {
            return Err("Choose a folder or drive to scan.".into());
        }
        fs::read_dir(&root).map_err(|_| "inlark doesn’t have permission to read that folder.")?;
        let policy = self.policy();
        let id = self.sequence.fetch_add(1, Ordering::Relaxed) + 1;
        let progress = Progress {
            id,
            root_path: display(&root),
            status: "scanning",
            bytes: 0,
            files: 0,
            skipped: 0,
            current_path: display(&root),
            limited: false,
            error: None,
        };
        let job = Arc::new(Job {
            id,
            cancel: AtomicBool::new(false),
            progress: Mutex::new(progress.clone()),
            tree: Mutex::new(None),
        });
        let mut active = self.job.lock().map_err(|_| "Storage is busy. Try again.")?;
        if let Some(previous) = active.as_ref() {
            previous.cancel.store(true, Ordering::Relaxed);
        }
        *active = Some(job.clone());
        std::thread::Builder::new()
            .name("storage-scan".into())
            .spawn(move || {
                scan::run(root, policy, &job);
            })
            .map_err(|_| "Couldn’t start the scan. Try again.")?;
        Ok(progress)
    }

    pub fn status(&self, id: u64) -> Result<Progress, String> {
        self.job(id)?
            .progress
            .lock()
            .map(|value| value.clone())
            .map_err(|_| "Couldn’t read scan progress.".into())
    }

    pub fn cancel(&self, id: u64) -> Result<(), String> {
        self.job(id)?.cancel.store(true, Ordering::Relaxed);
        Ok(())
    }

    pub fn folder(&self, id: u64, entry_id: usize, offset: usize) -> Result<Folder, String> {
        let job = self.job(id)?;
        let guard = job.tree.lock().map_err(|_| "Couldn’t read the scan.")?;
        let tree = guard.as_ref().ok_or("Wait for the scan to finish.")?;
        let node = tree
            .records
            .get(entry_id)
            .filter(|node| !node.removed && node.entry.kind == "folder")
            .ok_or("That folder is no longer in this scan.")?;
        let mut breadcrumbs = vec![node.entry.clone()];
        let mut parent = node.parent;
        while let Some(id) = parent {
            breadcrumbs.push(tree.records[id].entry.clone());
            parent = tree.records[id].parent;
        }
        breadcrumbs.reverse();
        let sorted = |node: &Record| {
            let mut children: Vec<&Record> = node
                .children
                .iter()
                .map(|id| &tree.records[*id])
                .filter(|node| !node.removed)
                .collect();
            children.sort_unstable_by(|a, b| {
                b.entry
                    .bytes
                    .cmp(&a.entry.bytes)
                    .then_with(|| a.entry.name.cmp(&b.entry.name))
            });
            children
        };
        let children = sorted(node);
        Ok(Folder {
            entry: node.entry.clone(),
            breadcrumbs,
            total_children: children.len(),
            offset,
            children: children
                .iter()
                .skip(offset)
                .take(100)
                .map(|node| node.entry.clone())
                .collect(),
            segments: children
                .iter()
                .take(12)
                .map(|node| Segment {
                    entry: node.entry.clone(),
                    children: sorted(node)
                        .into_iter()
                        .take(8)
                        .map(|child| child.entry.clone())
                        .collect(),
                })
                .collect(),
        })
    }

    // Validate the entire ancestry again: a scanned directory may have been replaced
    // with a symlink/junction while the results were open.
    fn validate(tree: &Tree, id: usize, allow_leaf_link: bool) -> Result<&Record, String> {
        let node = tree
            .records
            .get(id)
            .filter(|node| !node.removed)
            .ok_or("That item is no longer in this scan.")?;
        let mut next = Some(id);
        while let Some(id) = next {
            let record = &tree.records[id];
            let metadata = fs::symlink_metadata(&record.path)
                .map_err(|_| "That item has moved or is no longer accessible. Scan again.")?;
            #[cfg(windows)]
            if record.identity.file_id.is_none() {
                return Err(
                    "Couldn’t verify that item’s identity. Open it in your file manager.".into(),
                );
            }
            if (scan::is_link(&metadata) && !(allow_leaf_link && id == node.entry.id))
                || Identity::of(&metadata, &record.path) != record.identity
            {
                return Err(
                    "That item changed since the scan. Scan again before continuing.".into(),
                );
            }
            next = record.parent;
        }
        let location = if allow_leaf_link {
            node.path.parent().unwrap_or(&node.path)
        } else {
            &node.path
        };
        if fs::canonicalize(location).map_err(|_| "Couldn’t find that item.")? != location {
            return Err("That item’s location changed. Scan again before continuing.".into());
        }
        Ok(node)
    }

    pub fn reveal(&self, id: u64, entry_id: usize) -> Result<(), String> {
        let job = self.job(id)?;
        let guard = job.tree.lock().map_err(|_| "Couldn’t read the scan.")?;
        let tree = guard.as_ref().ok_or("Wait for the scan to finish.")?;
        let node = Self::validate(tree, entry_id, true)?;
        reveal(&node.path).map_err(|_| {
            "Couldn’t open your file manager. Check that the item still exists.".into()
        })
    }

    pub fn trash(&self, id: u64, entry_id: usize) -> Result<(), String> {
        self.trash_with(id, entry_id, |path| {
            #[cfg(target_os = "macos")]
            {
                use trash::macos::{DeleteMethod, TrashContextExtMacos};
                let mut context = trash::TrashContext::new();
                context.set_delete_method(DeleteMethod::NsFileManager);
                context.delete(path).map_err(|_| ())
            }
            #[cfg(not(target_os = "macos"))]
            {
                trash::delete(path).map_err(|_| ())
            }
        })
    }

    fn trash_with(
        &self,
        id: u64,
        entry_id: usize,
        operation: impl FnOnce(&Path) -> Result<(), ()>,
    ) -> Result<(), String> {
        let _guard = self
            .action
            .lock()
            .map_err(|_| "Storage is busy. Try again.")?;
        let policy = self.policy();
        let job = self.job(id)?;
        let mut guard = job.tree.lock().map_err(|_| "Couldn’t read the scan.")?;
        let tree = guard.as_mut().ok_or("Wait for the scan to finish.")?;
        let node = Self::validate(tree, entry_id, false)?;
        if node.parent.is_none() || !node.entry.can_trash || !policy.can_trash(&node.path) {
            return Err(
                "This folder is protected. You can inspect it in your file manager.".into(),
            );
        }
        let mut inspect = vec![entry_id];
        while let Some(id) = inspect.pop() {
            let record = &tree.records[id];
            if record.removed {
                continue;
            }
            let metadata = fs::symlink_metadata(&record.path).map_err(|_| {
                "This folder changed since the scan. Scan it again before moving it to Trash."
            })?;
            if Identity::of(&metadata, &record.path) != record.identity
                || metadata.modified().ok() != record.modified
                || (!metadata.is_dir() && metadata.len() != record.length)
            {
                return Err(
                    "This item changed since the scan. Scan it again before moving it to Trash."
                        .into(),
                );
            }
            inspect.extend(record.children.iter().copied());
        }
        let mut unchanged_ancestors = HashSet::new();
        let mut ancestor = node.parent;
        while let Some(id) = ancestor {
            let record = &tree.records[id];
            if fs::symlink_metadata(&record.path)
                .is_ok_and(|metadata| metadata.modified().ok() == record.modified)
            {
                unchanged_ancestors.insert(id);
            }
            ancestor = record.parent;
        }
        operation(&node.path).map_err(|_| "Couldn’t move that item to Trash. Check permissions and whether the drive supports Trash. Nothing was permanently deleted.")?;
        let skipped = node.entry.skipped;
        let mut parent = node.parent;
        while let Some(id) = parent {
            let record = &mut tree.records[id];
            record.entry.skipped = record.entry.skipped.saturating_sub(skipped);
            if unchanged_ancestors.contains(&id) {
                if let Ok(metadata) = fs::symlink_metadata(&record.path) {
                    record.modified = metadata.modified().ok();
                }
            }
            parent = record.parent;
        }
        let mut pending = vec![entry_id];
        while let Some(id) = pending.pop() {
            tree.records[id].removed = true;
            pending.extend(tree.records[id].children.iter().copied());
        }
        // A remaining hard link inherits its allocation when the previously counted
        // link leaves the scan. Rebuild totals from records without touching the disk.
        #[cfg(unix)]
        let mut counted = HashSet::new();
        for record in tree.records.iter_mut().filter(|record| !record.removed) {
            record.entry.files = u64::from(record.entry.kind == "file");
            record.entry.bytes = if record.entry.kind == "file" {
                #[cfg(unix)]
                {
                    if counted.insert(record.identity.inode) {
                        record.own_bytes
                    } else {
                        0
                    }
                }
                #[cfg(not(unix))]
                {
                    record.own_bytes
                }
            } else {
                0
            };
        }
        for id in (0..tree.records.len()).rev() {
            if tree.records[id].removed {
                continue;
            }
            if let Some(parent) = tree.records[id].parent {
                let bytes = tree.records[id].entry.bytes;
                let files = tree.records[id].entry.files;
                tree.records[parent].entry.bytes =
                    tree.records[parent].entry.bytes.saturating_add(bytes);
                tree.records[parent].entry.files += files;
            }
        }
        Ok(())
    }
}

fn reveal(path: &Path) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    {
        if Command::new("/usr/bin/open")
            .arg("-R")
            .arg(path)
            .status()?
            .success()
        {
            return Ok(());
        }
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(format!("/select,{}", path.display()))
            .spawn()?;
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        let uri = url::Url::from_file_path(path).map_err(|_| std::io::ErrorKind::InvalidInput)?;
        if Command::new("dbus-send")
            .args([
                "--session",
                "--print-reply",
                "--reply-timeout=5000",
                "--dest=org.freedesktop.FileManager1",
                "/org/freedesktop/FileManager1",
                "org.freedesktop.FileManager1.ShowItems",
            ])
            .arg(format!("array:string:{uri}"))
            .arg("string:")
            .output()
            .is_ok_and(|output| output.status.success())
        {
            return Ok(());
        }
        return open::that_detached(path.parent().unwrap_or(path));
    }
    #[allow(unreachable_code)]
    Err(std::io::Error::other("File manager unavailable"))
}
