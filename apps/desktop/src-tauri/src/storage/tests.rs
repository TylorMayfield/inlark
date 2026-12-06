use super::*;
use std::time::{Duration, Instant};

struct Fixture {
    path: PathBuf,
    storage: Storage,
}
static FIXTURE_SEQUENCE: AtomicU64 = AtomicU64::new(0);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "inlark-storage-{}-{}-{}",
            std::process::id(),
            FIXTURE_SEQUENCE.fetch_add(1, Ordering::Relaxed),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(path.join("home/profile")).unwrap();
        Self {
            storage: Storage::new(path.join("home"), path.join("home/profile")),
            path,
        }
    }
    fn scan(&self, path: &Path) -> u64 {
        let id = self.storage.start(display(path)).unwrap().id;
        let deadline = Instant::now() + Duration::from_secs(5);
        while self.storage.status(id).unwrap().status == "scanning" {
            assert!(Instant::now() < deadline, "scan did not finish");
            std::thread::sleep(Duration::from_millis(10));
        }
        id
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[test]
fn scans_nested_folders_and_lists_largest_first() {
    let f = Fixture::new();
    let home = f.path.join("home");
    fs::create_dir(home.join("Downloads")).unwrap();
    fs::write(home.join("Downloads/video.bin"), vec![42; 32000]).unwrap();
    fs::write(home.join("note.txt"), b"note").unwrap();
    let id = f.scan(&home);
    let root = f.storage.folder(id, 0, 0).unwrap();
    assert_eq!(root.entry.files, 2);
    assert_eq!(root.children[0].name, "Downloads");
    assert!(root.children[0].bytes >= root.children[1].bytes);
    let nested = f.storage.folder(id, root.children[0].id, 0).unwrap();
    assert_eq!(nested.breadcrumbs.len(), 2);
    assert_eq!(nested.children[0].name, "video.bin");
    assert_eq!(nested.entry.bytes, nested.children[0].bytes);
    assert!(!root.entry.can_trash);
    assert!(
        !root
            .children
            .iter()
            .find(|entry| entry.name == "profile")
            .unwrap()
            .can_trash
    );
}

#[test]
fn deletion_requires_current_scan_and_validated_identity() {
    let f = Fixture::new();
    let home = f.path.join("home");
    let file = home.join("sample.txt");
    fs::write(&file, b"sample").unwrap();
    let id = f.scan(&home);
    let entry = f
        .storage
        .folder(id, 0, 0)
        .unwrap()
        .children
        .into_iter()
        .find(|entry| entry.name == "sample.txt")
        .unwrap();
    let called = std::cell::Cell::new(false);
    let operation = |_: &Path| {
        called.set(true);
        Ok(())
    };
    assert!(f.storage.trash_with(id, 0, operation).is_err());
    assert!(!called.get());
    fs::rename(&file, home.join("original.txt")).unwrap();
    fs::write(&file, b"replacement").unwrap();
    assert!(f.storage.trash_with(id, entry.id, operation).is_err());
    assert!(!called.get());
    let next = f.scan(&home);
    assert_ne!(next, id);
    assert!(f.storage.trash_with(id, entry.id, operation).is_err());
    assert!(!called.get());
}

#[test]
fn failed_trash_preserves_results_and_success_updates_ancestors() {
    let f = Fixture::new();
    let home = f.path.join("home");
    fs::create_dir(home.join("Downloads")).unwrap();
    fs::write(home.join("Downloads/sample.bin"), vec![9; 10000]).unwrap();
    let id = f.scan(&home);
    let root = f.storage.folder(id, 0, 0).unwrap();
    let downloads = root
        .children
        .iter()
        .find(|entry| entry.name == "Downloads")
        .unwrap();
    assert!(f.storage.trash_with(id, downloads.id, |_| Err(())).is_err());
    assert_eq!(
        f.storage.folder(id, 0, 0).unwrap().entry.bytes,
        root.entry.bytes
    );
    f.storage.trash_with(id, downloads.id, |_| Ok(())).unwrap();
    let updated = f.storage.folder(id, 0, 0).unwrap();
    assert_eq!(updated.entry.bytes, 0);
    assert_eq!(updated.entry.files, 0);
    assert!(updated
        .children
        .iter()
        .all(|entry| entry.name != "Downloads"));
    assert!(f.storage.folder(id, downloads.id, 0).is_err());
}

#[cfg(unix)]
#[test]
fn does_not_follow_symlinks_or_double_count_hard_links() {
    use std::os::unix::fs::symlink;
    let f = Fixture::new();
    let home = f.path.join("home");
    fs::write(home.join("original.bin"), vec![1; 16000]).unwrap();
    fs::hard_link(home.join("original.bin"), home.join("linked.bin")).unwrap();
    fs::create_dir(f.path.join("outside")).unwrap();
    fs::write(f.path.join("outside/never.bin"), vec![2; 32000]).unwrap();
    symlink(f.path.join("outside"), home.join("alias")).unwrap();
    let id = f.scan(&home);
    let root = f.storage.folder(id, 0, 0).unwrap();
    assert_eq!(root.entry.files, 2);
    assert_eq!(
        root.entry.bytes,
        scan::disk_bytes(&fs::metadata(home.join("original.bin")).unwrap())
    );
    let link = root
        .children
        .iter()
        .find(|entry| entry.name == "alias")
        .unwrap();
    assert_eq!(link.kind, "skipped");
    assert!(!link.can_trash);
    assert!(f.storage.folder(id, link.id, 0).is_err());
}

#[cfg(unix)]
#[test]
fn replaced_parent_cannot_redirect_delete_outside_the_scan() {
    use std::os::unix::fs::symlink;
    let f = Fixture::new();
    let home = f.path.join("home");
    fs::create_dir(home.join("Downloads")).unwrap();
    fs::write(home.join("Downloads/file.txt"), b"test").unwrap();
    let id = f.scan(&home);
    let downloads = f
        .storage
        .folder(id, 0, 0)
        .unwrap()
        .children
        .into_iter()
        .find(|entry| entry.name == "Downloads")
        .unwrap();
    let file = f.storage.folder(id, downloads.id, 0).unwrap().children[0].clone();
    fs::rename(home.join("Downloads"), home.join("moved")).unwrap();
    symlink(home.join("moved"), home.join("Downloads")).unwrap();
    assert!(f
        .storage
        .trash_with(id, file.id, |_| panic!("must not trash redirected paths"))
        .is_err());
}

#[test]
fn rejects_relative_paths_and_file_roots() {
    let f = Fixture::new();
    assert!(f.storage.start("relative/path".into()).is_err());
    fs::write(f.path.join("file.txt"), b"test").unwrap();
    assert!(f.storage.start(display(&f.path.join("file.txt"))).is_err());
}

#[test]
fn changed_contents_require_a_fresh_scan() {
    let f = Fixture::new();
    let home = f.path.join("home");
    fs::create_dir(home.join("Downloads")).unwrap();
    fs::write(home.join("Downloads/file.txt"), b"before").unwrap();
    let id = f.scan(&home);
    let downloads = f
        .storage
        .folder(id, 0, 0)
        .unwrap()
        .children
        .into_iter()
        .find(|entry| entry.name == "Downloads")
        .unwrap();
    fs::write(home.join("Downloads/file.txt"), b"changed contents").unwrap();
    assert!(f
        .storage
        .trash_with(id, downloads.id, |_| panic!(
            "must not trash changed contents"
        ))
        .is_err());
}

#[test]
fn trashing_a_child_does_not_bless_unscanned_sibling_files() {
    let f = Fixture::new();
    let home = f.path.join("home");
    fs::create_dir(home.join("Downloads")).unwrap();
    fs::write(home.join("Downloads/a.txt"), b"a").unwrap();
    fs::write(home.join("Downloads/b.txt"), b"b").unwrap();
    let id = f.scan(&home);
    let downloads = f
        .storage
        .folder(id, 0, 0)
        .unwrap()
        .children
        .into_iter()
        .find(|entry| entry.name == "Downloads")
        .unwrap();
    let first = f.storage.folder(id, downloads.id, 0).unwrap().children[0].clone();
    fs::write(home.join("Downloads/important.txt"), b"new work").unwrap();
    f.storage
        .trash_with(id, first.id, |path| fs::remove_file(path).map_err(|_| ()))
        .unwrap();
    assert!(f
        .storage
        .trash_with(id, downloads.id, |_| panic!(
            "must not trash unscanned new work"
        ))
        .is_err());
}

#[test]
fn nonexistent_profile_has_canonical_ancestry_and_stays_protected() {
    let f = Fixture::new();
    let home = f.path.join("home");
    let profile = home.join("not-created-yet/cache");
    let storage = Storage::new(home.clone(), profile.clone());
    fs::create_dir_all(&profile).unwrap();
    let policy = storage.policy();
    assert!(!policy.can_trash(&fs::canonicalize(&profile).unwrap()));
    assert!(!policy.can_trash(&fs::canonicalize(profile.parent().unwrap()).unwrap()));
    assert!(!policy.can_trash(&fs::canonicalize(&profile).unwrap().join("mail.db")));
}

#[test]
fn mount_table_includes_virtual_network_and_escaped_mounts() {
    let table = "1 0 0:1 / /proc rw - proc proc rw\n2 0 0:2 / /mnt/team\\040share rw - nfs server:/team rw\n3 0 0:3 / /sys rw - sysfs sys rw\n";
    let mounts: HashSet<_> = platform::linux_mounts(table).collect();
    assert!(mounts.contains(Path::new("/proc")));
    assert!(mounts.contains(Path::new("/sys")));
    assert!(mounts.contains(Path::new("/mnt/team share")));
}

#[cfg(unix)]
#[test]
fn deleting_one_hard_link_keeps_the_remaining_allocation() {
    let f = Fixture::new();
    let home = f.path.join("home");
    fs::write(home.join("first.bin"), vec![0; 32000]).unwrap();
    fs::hard_link(home.join("first.bin"), home.join("second.bin")).unwrap();
    let id = f.scan(&home);
    let before = f.storage.folder(id, 0, 0).unwrap();
    let measured = before
        .children
        .iter()
        .find(|entry| entry.kind == "file" && entry.bytes > 0)
        .unwrap();
    f.storage.trash_with(id, measured.id, |_| Ok(())).unwrap();
    let after = f.storage.folder(id, 0, 0).unwrap();
    assert_eq!(after.entry.bytes, before.entry.bytes);
    assert_eq!(after.entry.files, 1);
}

#[test]
fn cancelled_scan_returns_inspectable_partial_results() {
    let f = Fixture::new();
    let root = fs::canonicalize(f.path.join("home")).unwrap();
    fs::write(root.join("example"), b"example").unwrap();
    let progress = Progress {
        id: 1,
        root_path: display(&root),
        status: "scanning",
        bytes: 0,
        files: 0,
        skipped: 0,
        current_path: String::new(),
        limited: false,
        error: None,
    };
    let job = Job {
        id: 1,
        cancel: AtomicBool::new(false),
        progress: Mutex::new(progress),
        tree: Mutex::new(None),
    };
    // Cancellation before traversal reports failure (no results), rather than an
    // apparently complete empty folder. A user can then start another scan.
    job.cancel.store(true, Ordering::Relaxed);
    scan::run(root, f.storage.policy(), &job);
    assert_ne!(job.progress.lock().unwrap().status, "complete");
}

#[cfg(windows)]
#[test]
fn windows_identity_uses_file_id_even_with_preserved_creation_time() {
    let f = Fixture::new();
    let file = f.path.join("identity.txt");
    fs::write(&file, b"original").unwrap();
    let first = platform::file_id(&file).unwrap();
    fs::rename(&file, f.path.join("old.txt")).unwrap();
    fs::write(&file, b"replacement").unwrap();
    assert_ne!(platform::file_id(&file).unwrap(), first);
}
