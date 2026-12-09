use super::*;
use crate::repositories::Provider;
use git2::{Oid, Repository as GitRepository, Signature};
use std::fs;

struct Fixture {
    root: tempfile::TempDir,
    source: GitRepository,
    upstream: GitRepository,
    work: GitRepository,
    metadata: Repository,
    store: Worktrees,
    remote: String,
}

fn commit_snapshot(fixture: &Fixture) -> CommitSnapshot {
    let status = fixture.store.status("1234").unwrap().unwrap();
    CommitSnapshot {
        expected_head: status.head,
        expected_index: status.index_version,
        expected_branch: status.branch.unwrap(),
    }
}

#[test]
fn commit_message_reads_only_staged_content_without_mutating_git() {
    let fixture = Fixture::new();
    let path = fixture.work.workdir().unwrap();
    fs::write(path.join("README.md"), "staged revision\n").unwrap();
    let mut index = fixture.work.index().unwrap();
    index.add_path(Path::new("README.md")).unwrap();
    index.write().unwrap();
    fs::write(path.join("README.md"), "unstaged secret revision\n").unwrap();
    fs::write(path.join("private.txt"), "untracked secret\n").unwrap();
    let before = fs::read(index.path().unwrap()).unwrap();
    let snapshot = commit_snapshot(&fixture);
    let payload = fixture
        .store
        .commit_context("1234", &snapshot)
        .unwrap()
        .payload()
        .unwrap();
    let context: serde_json::Value = serde_json::from_str(&payload).unwrap();
    assert_eq!(context["total_files"], 1);
    assert!(context["patch"]
        .as_str()
        .unwrap()
        .contains("+staged revision"));
    assert!(!payload.contains("unstaged secret"));
    assert!(!payload.contains("private.txt"));
    assert_eq!(before, fs::read(index.path().unwrap()).unwrap());
    assert_eq!(
        snapshot.expected_head,
        git::head(&fixture.work).map(|id| id.to_string())
    );
    fixture
        .store
        .verify_commit_snapshot("1234", &snapshot)
        .unwrap();
}

#[test]
fn commit_message_rejects_empty_and_outdated_snapshots() {
    let fixture = Fixture::new();
    let snapshot = commit_snapshot(&fixture);
    assert!(fixture.store.commit_context("1234", &snapshot).is_err());
    fs::write(
        fixture.work.workdir().unwrap().join("README.md"),
        "update\n",
    )
    .unwrap();
    let mut index = fixture.work.index().unwrap();
    index.add_path(Path::new("README.md")).unwrap();
    index.write().unwrap();
    assert!(fixture.store.commit_context("1234", &snapshot).is_err());
    assert!(fixture
        .store
        .verify_commit_snapshot("1234", &snapshot)
        .is_err());
    for changed in [
        CommitSnapshot {
            expected_branch: "other".into(),
            ..commit_snapshot(&fixture)
        },
        CommitSnapshot {
            expected_head: None,
            ..commit_snapshot(&fixture)
        },
    ] {
        assert!(fixture.store.commit_context("1234", &changed).is_err());
    }
}

#[test]
fn commit_message_supports_initial_commits_binary_files_and_bounded_patches() {
    let fixture = Fixture::new();
    fixture
        .work
        .find_reference("refs/heads/main")
        .unwrap()
        .delete()
        .unwrap();
    let path = fixture.work.workdir().unwrap();
    fs::write(
        path.join("large.txt"),
        "a moderately long changed line\n".repeat(6000),
    )
    .unwrap();
    fs::write(path.join("image.bin"), [0, 1, 2, 3]).unwrap();
    let mut index = fixture.work.index().unwrap();
    for file in ["large.txt", "image.bin"] {
        index.add_path(Path::new(file)).unwrap();
    }
    index.write().unwrap();
    let snapshot = commit_snapshot(&fixture);
    assert!(snapshot.expected_head.is_none());
    let context: serde_json::Value = serde_json::from_str(
        &fixture
            .store
            .commit_context("1234", &snapshot)
            .unwrap()
            .payload()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(context["truncated"], true);
    assert!(context["patch"].as_str().unwrap().len() <= 48 * 1024);
    assert!(context["files"]
        .as_array()
        .unwrap()
        .iter()
        .any(|file| file.as_str().unwrap().contains("image.bin")));
}

fn commit_file(repo: &GitRepository, path: &str, contents: &str, message: &str) -> Oid {
    fs::write(repo.workdir().unwrap().join(path), contents).unwrap();
    let mut index = repo.index().unwrap();
    index.add_path(Path::new(path)).unwrap();
    index.write().unwrap();
    let tree_id = index.write_tree().unwrap();
    let tree = repo.find_tree(tree_id).unwrap();
    let parent = repo.head().ok().and_then(|head| head.peel_to_commit().ok());
    let signature = Signature::now("Fixture", "fixture@example.test").unwrap();
    repo.commit(
        Some("HEAD"),
        &signature,
        &signature,
        message,
        &tree,
        &parent.iter().collect::<Vec<_>>(),
    )
    .unwrap()
}

#[test]
fn clone_reports_real_transfer_and_checkout_counters_then_finalizes() {
    let fixture = Fixture::new();
    let parent = fixture.root.path().join("progress-clone");
    fs::create_dir(&parent).unwrap();
    let events = Mutex::new(Vec::new());
    let report = |event| events.lock().unwrap().push(event);
    let path =
        transport::clone_from(&fixture.metadata, &parent, &fixture.remote, None, &report).unwrap();
    let events = events.lock().unwrap();
    assert!(events
        .iter()
        .any(|event| event.stage == CloneStage::Receiving && event.total > 0));
    assert!(events
        .iter()
        .any(|event| event.stage == CloneStage::Checkout
            && event.completed == event.total
            && event.total > 0));
    assert_eq!(events.last().unwrap().stage, CloneStage::Finalizing);
    assert!(events.iter().all(|event| event.completed <= event.total));
    assert_eq!(
        fs::read_to_string(path.join("README.md")).unwrap(),
        "original\n"
    );
    // A retry into an occupied destination fails without reporting completion.
    let events = Mutex::new(Vec::new());
    assert!(transport::clone_from(
        &fixture.metadata,
        &parent,
        &fixture.remote,
        None,
        &|event| events.lock().unwrap().push(event)
    )
    .is_err());
    assert!(events.lock().unwrap().is_empty());
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let upstream = GitRepository::init_bare(root.path().join("upstream.git")).unwrap();
        upstream.set_head("refs/heads/main").unwrap();
        let mut options = git2::RepositoryInitOptions::new();
        options.initial_head("main");
        let source = GitRepository::init_opts(root.path().join("source"), &options).unwrap();
        source
            .config()
            .unwrap()
            .set_str("user.name", "Fixture")
            .unwrap();
        source
            .config()
            .unwrap()
            .set_str("user.email", "fixture@example.test")
            .unwrap();
        source
            .config()
            .unwrap()
            .set_bool("commit.gpgsign", false)
            .unwrap();
        // Keep fixture bytes stable under a runner's global core.autocrlf policy.
        fs::write(
            source.workdir().unwrap().join(".gitattributes"),
            "* -text\n",
        )
        .unwrap();
        let mut index = source.index().unwrap();
        index.add_path(Path::new(".gitattributes")).unwrap();
        index.write().unwrap();
        commit_file(&source, "README.md", "original\n", "Initial commit");
        let remote = url::Url::from_file_path(upstream.path())
            .unwrap()
            .to_string();
        source
            .remote_anonymous(&remote)
            .unwrap()
            .push(&["refs/heads/main:refs/heads/main"], None)
            .unwrap();
        let metadata = Repository {
            provider: Provider::Github,
            id: "1234".into(),
            owner: "owner".into(),
            name: "repo".into(),
            description: None,
            private: false,
            archived: false,
            default_branch: Some("main".into()),
        };
        let folder = root.path().join("clones");
        fs::create_dir(&folder).unwrap();
        let path = transport::clone_from(&metadata, &folder, &remote, None, &|_| {}).unwrap();
        let work = GitRepository::open(&path).unwrap();
        work.remote_set_url("origin", "https://github.com/owner/repo.git")
            .unwrap();
        work.config()
            .unwrap()
            .set_str("user.name", "Fixture")
            .unwrap();
        work.config()
            .unwrap()
            .set_str("user.email", "fixture@example.test")
            .unwrap();
        work.config()
            .unwrap()
            .set_bool("commit.gpgsign", false)
            .unwrap();
        let store = Worktrees::new(&root.path().join("profile"));
        store.attach(metadata.clone(), path).unwrap();
        Self {
            root,
            source,
            upstream,
            work,
            metadata,
            store,
            remote,
        }
    }

    fn status(&self) -> Status {
        self.store.status("1234").unwrap().unwrap()
    }
    fn write(&self, name: &str, contents: &str) {
        fs::write(self.work.workdir().unwrap().join(name), contents).unwrap();
    }
    fn fetch(&self) {
        transport::fetch_from(&self.work, &self.metadata, &self.remote, None).unwrap();
    }
}

#[test]
fn stage_commit_and_diff_preserve_unstaged_work_and_never_run_hooks() {
    let fixture = Fixture::new();
    let marker = fixture.root.path().join("hook-ran");
    fs::write(
        fixture.work.path().join("hooks/post-commit"),
        format!("#!/bin/sh\ntouch '{}'\n", marker.display()),
    )
    .unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            fixture.work.path().join("hooks/post-commit"),
            fs::Permissions::from_mode(0o700),
        )
        .unwrap();
    }
    fixture.write("README.md", "reviewed staged change\n");
    fixture.write("notes.txt", "keep this untracked\n");
    let initial = fixture.status();
    assert_eq!(initial.changes.len(), 2);
    let diff = fixture.store.diff("1234", "README.md", false).unwrap();
    assert!(diff.patch.contains("+reviewed staged change"));
    let staged = fixture
        .store
        .stage("1234", &["README.md".into()], true, &initial.index_version)
        .unwrap();
    assert!(fixture
        .store
        .diff("1234", "README.md", true)
        .unwrap()
        .patch
        .contains("+reviewed staged change"));
    fixture.write("README.md", "newer unstaged change\n");
    let result = fixture
        .store
        .commit(
            "1234",
            Commit {
                message: "Reviewed change".into(),
                author: Author {
                    name: "Fixture".into(),
                    email: "fixture@example.test".into(),
                },
                expected_head: staged.head,
                expected_index: staged.index_version,
                expected_branch: "main".into(),
            },
        )
        .unwrap();
    assert_eq!(result.changes.len(), 2);
    assert!(result.changes.iter().all(|file| file.index.is_none()));
    assert!(!marker.exists());
    let head = fixture.work.head().unwrap().peel_to_commit().unwrap();
    let tree = head.tree().unwrap();
    let entry = tree.get_path(Path::new("README.md")).unwrap();
    assert_eq!(
        fixture.work.find_blob(entry.id()).unwrap().content(),
        b"reviewed staged change\n"
    );
    assert_eq!(
        fs::read_to_string(fixture.work.workdir().unwrap().join("README.md")).unwrap(),
        "newer unstaged change\n"
    );
    assert!(tree.get_path(Path::new("notes.txt")).is_err());
}

#[test]
fn rejects_stale_staging_without_committing_or_overwriting_existing_index_entries() {
    let fixture = Fixture::new();
    fixture.write("README.md", "first\n");
    let original = fixture.status();
    let staged = fixture
        .store
        .stage("1234", &["README.md".into()], true, &original.index_version)
        .unwrap();
    fixture.write("other.txt", "staged elsewhere\n");
    let mut index = fixture.work.index().unwrap();
    index.add_path(Path::new("other.txt")).unwrap();
    index.write().unwrap();
    let request = Commit {
        message: "Stale commit".into(),
        author: Author {
            name: "Fixture".into(),
            email: "fixture@example.test".into(),
        },
        expected_head: staged.head.clone(),
        expected_index: staged.index_version.clone(),
        expected_branch: "main".into(),
    };
    assert!(fixture
        .store
        .commit("1234", request)
        .unwrap_err()
        .contains("changed"));
    assert_eq!(fixture.status().head, staged.head);
    assert!(fixture
        .work
        .index()
        .unwrap()
        .get_path(Path::new("other.txt"), 0)
        .is_some());
    assert!(fixture
        .store
        .stage("1234", &["README.md".into()], false, &staged.index_version)
        .is_err());
}

#[test]
fn fast_forward_updates_disk_but_stops_for_local_changes_and_diverged_history() {
    let fixture = Fixture::new();
    let updated = commit_file(
        &fixture.source,
        "README.md",
        "remote update\n",
        "Remote update",
    );
    fixture
        .source
        .remote_anonymous(&fixture.remote)
        .unwrap()
        .push(&["refs/heads/main:refs/heads/main"], None)
        .unwrap();
    fixture.fetch();
    fixture.write("README.md", "local work\n");
    assert!(git::fast_forward(&fixture.work, fixture.work.workdir().unwrap()).is_err());
    assert_eq!(
        fs::read_to_string(fixture.work.workdir().unwrap().join("README.md")).unwrap(),
        "local work\n"
    );
    fixture.write("README.md", "original\n");
    git::fast_forward(&fixture.work, fixture.work.workdir().unwrap()).unwrap();
    assert_eq!(fixture.work.head().unwrap().target(), Some(updated));
    assert_eq!(
        fs::read_to_string(fixture.work.workdir().unwrap().join("README.md")).unwrap(),
        "remote update\n"
    );
    let local = commit_file(&fixture.work, "local.txt", "local\n", "Local work");
    fixture.fetch();
    git::fast_forward(&fixture.work, fixture.work.workdir().unwrap()).unwrap();
    assert_eq!(fixture.work.head().unwrap().target(), Some(local));
    commit_file(
        &fixture.source,
        "remote.txt",
        "remote\n",
        "Different remote work",
    );
    fixture
        .source
        .remote_anonymous(&fixture.remote)
        .unwrap()
        .push(&["refs/heads/main:refs/heads/main"], None)
        .unwrap();
    fixture.fetch();
    assert!(
        git::fast_forward(&fixture.work, fixture.work.workdir().unwrap())
            .unwrap_err()
            .contains("diverged")
    );
    assert_eq!(fixture.work.head().unwrap().target(), Some(local));
}

#[test]
fn pushes_default_branch_commits_without_changing_pending_work() {
    let fixture = Fixture::new();
    let original = git::head(&fixture.work).unwrap();
    for version in 1..=3 {
        commit_file(
            &fixture.work,
            "README.md",
            &format!("committed revision {version}\n"),
            &format!("Commit {version}"),
        );
    }
    fixture.write("README.md", "staged revision\n");
    let mut index = fixture.work.index().unwrap();
    index.add_path(Path::new("README.md")).unwrap();
    index.write().unwrap();
    fixture.write("README.md", "unstaged revision\n");
    fixture.write("notes.txt", "untracked notes\n");
    let before = fixture.status();
    let index_bytes = fs::read(index.path().unwrap()).unwrap();
    assert_eq!(before.ahead, Some(3));
    // The command boundary must reach snapshot validation even with pending work
    // on main. A stale commit is rejected before any network connection is made.
    assert!(fixture
        .store
        .push("1234", &original.to_string(), "main", "fixture-token")
        .unwrap_err()
        .contains("latest commit"));
    transport::push_to(
        &fixture.work,
        &fixture.metadata,
        &fixture.remote,
        before.head.as_deref().unwrap(),
        "main",
        "fixture-token",
    )
    .unwrap();
    let after = fixture.status();
    assert_eq!(after.head, before.head);
    assert_eq!(after.ahead, Some(0));
    assert_eq!(after.behind, Some(0));
    assert_eq!(after.branch.as_deref(), Some("main"));
    assert_eq!(after.index_version, before.index_version);
    assert_eq!(after.worktree_version, before.worktree_version);
    assert_eq!(
        serde_json::to_value(after.changes).unwrap(),
        serde_json::to_value(before.changes).unwrap()
    );
    assert_eq!(fs::read(index.path().unwrap()).unwrap(), index_bytes);
    assert_eq!(
        fs::read_to_string(fixture.work.workdir().unwrap().join("README.md")).unwrap(),
        "unstaged revision\n"
    );
    assert_eq!(
        fs::read_to_string(fixture.work.workdir().unwrap().join("notes.txt")).unwrap(),
        "untracked notes\n"
    );
    let published = fixture
        .upstream
        .find_reference("refs/heads/main")
        .unwrap()
        .peel_to_commit()
        .unwrap();
    assert_eq!(Some(published.id().to_string()), before.head);
    let tree = published.tree().unwrap();
    let readme = tree
        .get_path(Path::new("README.md"))
        .unwrap()
        .to_object(&fixture.upstream)
        .unwrap();
    assert_eq!(
        readme.as_blob().unwrap().content(),
        b"committed revision 3\n"
    );
    assert!(tree.get_path(Path::new("notes.txt")).is_err());
}

#[test]
fn push_still_blocks_active_git_operations_and_repository_tasks() {
    let fixture = Fixture::new();
    let status = fixture.status();
    let head = status.head.as_deref().unwrap();
    fs::write(fixture.work.path().join("MERGE_HEAD"), format!("{head}\n")).unwrap();
    assert!(fixture
        .store
        .push("1234", head, "main", "fixture-token")
        .unwrap_err()
        .contains("merge or rebase"));
    fs::remove_file(fixture.work.path().join("MERGE_HEAD")).unwrap();
    let _lease = fixture
        .store
        .reserve_task("1234", &status.path, Some("main"))
        .unwrap();
    assert!(fixture
        .store
        .push("1234", head, "main", "fixture-token")
        .unwrap_err()
        .contains("still running"));
}

#[test]
fn new_branches_keep_changes_and_pushes_never_force_remote_history() {
    let fixture = Fixture::new();
    fixture.write("untracked.txt", "keep me\n");
    fixture
        .store
        .create_branch("1234", "feature/update")
        .unwrap();
    assert_eq!(fixture.status().branch.as_deref(), Some("feature/update"));
    assert!(fixture
        .work
        .workdir()
        .unwrap()
        .join("untracked.txt")
        .exists());
    fs::remove_file(fixture.work.workdir().unwrap().join("untracked.txt")).unwrap();
    let head = commit_file(&fixture.work, "README.md", "feature\n", "Feature commit");
    transport::push_to(
        &fixture.work,
        &fixture.metadata,
        &fixture.remote,
        &head.to_string(),
        "feature/update",
        "fixture-token",
    )
    .unwrap();
    assert_eq!(
        fixture
            .upstream
            .find_reference("refs/heads/feature/update")
            .unwrap()
            .target(),
        Some(head)
    );
    fixture
        .source
        .remote_anonymous(&fixture.remote)
        .unwrap()
        .fetch(
            &["refs/heads/feature/update:refs/heads/feature/update"],
            None,
            None,
        )
        .unwrap();
    fixture
        .source
        .set_head("refs/heads/feature/update")
        .unwrap();
    fixture
        .source
        .checkout_head(Some(git2::build::CheckoutBuilder::new().force()))
        .unwrap();
    let remote_head = commit_file(
        &fixture.source,
        "README.md",
        "remote feature\n",
        "Remote feature",
    );
    fixture
        .source
        .remote_anonymous(&fixture.remote)
        .unwrap()
        .push(
            &["refs/heads/feature/update:refs/heads/feature/update"],
            None,
        )
        .unwrap();
    let different = commit_file(
        &fixture.work,
        "README.md",
        "different feature\n",
        "Different local feature",
    );
    assert!(transport::push_to(
        &fixture.work,
        &fixture.metadata,
        &fixture.remote,
        &different.to_string(),
        "feature/update",
        "fixture-token"
    )
    .is_err());
    assert_eq!(
        fixture
            .upstream
            .find_reference("refs/heads/feature/update")
            .unwrap()
            .target(),
        Some(remote_head)
    );
}

#[test]
fn transferred_checkout_keeps_its_folder_across_restarts_without_rewriting_origin() {
    let fixture = Fixture::new();
    let path = fs::canonicalize(fixture.work.workdir().unwrap()).unwrap();
    fixture
        .work
        .remote_set_url("origin", "git@github.com:former-owner/repo.git")
        .unwrap();
    let origin = Worktrees::origin_reference(&path).unwrap();
    assert!(fixture
        .store
        .attach(fixture.metadata.clone(), path.clone())
        .is_err());
    fixture
        .store
        .attach_verified_origin(
            fixture.metadata.clone(),
            path.clone(),
            origin.clone(),
            fixture.metadata.clone(),
        )
        .unwrap();
    let restarted = Worktrees::new(&fixture.root.path().join("profile"));
    assert_eq!(
        restarted.status("1234").unwrap().unwrap().path,
        path.to_str().unwrap()
    );
    assert_eq!(restarted.repository("1234").unwrap().owner, "owner");
    assert_eq!(
        fixture.work.find_remote("origin").unwrap().url().unwrap(),
        "git@github.com:former-owner/repo.git"
    );

    // A reassigned old URL is a different repository, even with the same name.
    let mut unrelated = fixture.metadata.clone();
    unrelated.id = "9999".into();
    assert!(restarted
        .attach_verified_origin(
            fixture.metadata.clone(),
            path.clone(),
            origin.clone(),
            unrelated
        )
        .is_err());
    // Recheck the actual origin after the API request to reject replacement races.
    fixture
        .work
        .remote_set_url("origin", "https://github.com/someone-else/repo.git")
        .unwrap();
    assert!(restarted
        .attach_verified_origin(
            fixture.metadata.clone(),
            path,
            origin,
            fixture.metadata.clone()
        )
        .is_err());
}

#[test]
fn attaching_saves_the_location_even_when_worktree_status_is_temporarily_unavailable() {
    let fixture = Fixture::new();
    let path = fs::canonicalize(fixture.work.workdir().unwrap()).unwrap();
    let profile = fixture.root.path().join("new-profile");
    let store = Worktrees::new(&profile);
    for i in 0..3001 {
        fs::write(path.join(format!("generated-{i}")), "generated").unwrap();
    }
    assert!(store
        .attach(fixture.metadata.clone(), path.clone())
        .unwrap_err()
        .contains("3,000"));
    let restarted = Worktrees::new(&profile);
    assert_eq!(restarted.repository("1234").unwrap().id, "1234");
    for i in 0..3001 {
        fs::remove_file(path.join(format!("generated-{i}"))).unwrap();
    }
    assert_eq!(
        restarted.status("1234").unwrap().unwrap().path,
        path.to_str().unwrap()
    );
    // Reconnecting a completed clone is safe and does not replace any files.
    restarted
        .attach(fixture.metadata.clone(), path.clone())
        .unwrap();
    assert_eq!(
        fs::read_to_string(path.join("README.md")).unwrap(),
        "original\n"
    );
}

#[test]
fn origin_identity_accepts_only_github_repository_urls() {
    for url in [
        "https://github.com/owner/repo.git",
        "git@github.com:owner/repo.git",
        "ssh://git@github.com/owner/repo.git",
    ] {
        let reference = git::origin_reference(url).unwrap();
        assert_eq!(reference.owner, "owner");
        assert_eq!(reference.name, "repo");
    }
    for url in [
        "https://elsewhere.test/owner/repo",
        "https://github.com/owner/repo/issues",
        "https://token@github.com/owner/repo",
        "https://github.com/owner/repo?token=secret",
        "git@github.com:../repo.git",
    ] {
        assert!(git::origin_reference(url).is_none(), "{url}");
    }
}

#[test]
fn clone_and_attach_validate_destinations_remotes_and_persist_across_restarts() {
    let fixture = Fixture::new();
    let parent = fixture.root.path().join("clones");
    let original = fs::read(fixture.work.workdir().unwrap().join("README.md")).unwrap();
    assert!(
        transport::clone_from(&fixture.metadata, &parent, &fixture.remote, None, &|_| {}).is_err()
    );
    assert_eq!(
        fs::read(fixture.work.workdir().unwrap().join("README.md")).unwrap(),
        original
    );
    let reopened = Worktrees::new(&fixture.root.path().join("profile"));
    assert_eq!(
        reopened.status("1234").unwrap().unwrap().path,
        fixture.status().path
    );
    let mut other = fixture.metadata.clone();
    other.id = "9999".into();
    other.name = "different".into();
    assert!(reopened
        .attach(other, fixture.work.workdir().unwrap().to_owned())
        .is_err());
    assert!(reopened.status("9999").unwrap().is_none());
    let source = fixture.root.path().join("rename-source");
    let target = fixture.root.path().join("rename-target");
    fs::create_dir(&source).unwrap();
    fs::create_dir(&target).unwrap();
    assert!(transport::rename_exclusive(&source, &target).is_err());
    assert!(source.exists());
    assert!(target.exists());
}

#[test]
fn validates_paths_binary_diffs_and_detects_updates_to_already_modified_files() {
    let fixture = Fixture::new();
    fixture.write("README.md", "one change\n");
    let one = fixture.status();
    fixture.write("README.md", "another longer change\n");
    let two = fixture.status();
    assert_ne!(one.worktree_version, two.worktree_version);
    assert!(fixture.store.diff("1234", "../outside", false).is_err());
    assert!(fixture.store.diff("1234", ".git/config", false).is_err());
    assert!(fixture.store.diff("1234", "*", false).is_err());
    fs::write(
        fixture.work.workdir().unwrap().join("binary.bin"),
        [0, 1, 2, 0, 3],
    )
    .unwrap();
    assert!(
        fixture
            .store
            .diff("1234", "binary.bin", false)
            .unwrap()
            .binary
    );
    let large = "added line\n".repeat(30_000);
    fixture.write("large.txt", &large);
    let diff = fixture.store.diff("1234", "large.txt", false).unwrap();
    assert!(diff.truncated);
    assert!(diff.patch.len() <= 200 * 1024);
}

fn image_sides(diff: &FileDiff) -> serde_json::Value {
    serde_json::to_value(diff).unwrap()["images"].clone()
}

fn image_url(contents: &str) -> String {
    use base64::Engine;
    format!(
        "data:image/svg+xml;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(contents)
    )
}

#[test]
fn image_diff_uses_head_index_and_worktree_versions_including_deletions() {
    let fixture = Fixture::new();
    let before = "<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>";
    let staged = "<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'/>";
    let after = "<svg xmlns='http://www.w3.org/2000/svg' width='30' height='30'/>";
    commit_file(&fixture.work, "image.svg", before, "Add image");
    fixture.write("image.svg", staged);
    let status = fixture.status();
    fixture
        .store
        .stage("1234", &["image.svg".into()], true, &status.index_version)
        .unwrap();
    fixture.write("image.svg", after);
    let images = image_sides(&fixture.store.diff("1234", "image.svg", true).unwrap());
    assert_eq!(images["before"]["dataUrl"], image_url(before));
    assert_eq!(images["after"]["dataUrl"], image_url(staged));
    let images = image_sides(&fixture.store.diff("1234", "image.svg", false).unwrap());
    assert_eq!(images["before"]["dataUrl"], image_url(staged));
    assert_eq!(images["after"]["dataUrl"], image_url(after));
    fs::remove_file(fixture.work.workdir().unwrap().join("image.svg")).unwrap();
    let images = image_sides(&fixture.store.diff("1234", "image.svg", false).unwrap());
    assert_eq!(images["before"]["dataUrl"], image_url(staged));
    assert!(images["after"].is_null());
    let status = fixture.status();
    fixture
        .store
        .stage("1234", &["image.svg".into()], true, &status.index_version)
        .unwrap();
    let images = image_sides(&fixture.store.diff("1234", "image.svg", true).unwrap());
    assert_eq!(images["before"]["dataUrl"], image_url(before));
    assert!(images["after"].is_null());
}

#[test]
fn image_diff_previews_untracked_png_and_rejects_invalid_or_oversized_images() {
    let fixture = Fixture::new();
    let root = fixture.work.workdir().unwrap();
    fs::write(root.join("screenshot.PNG"), b"\x89PNG\r\n\x1a\nfixture").unwrap();
    let diff = fixture.store.diff("1234", "screenshot.PNG", false).unwrap();
    let images = image_sides(&diff);
    assert!(images["before"].is_null());
    assert!(images["after"]["dataUrl"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    let status = fixture.status();
    fixture
        .store
        .stage(
            "1234",
            &["screenshot.PNG".into()],
            true,
            &status.index_version,
        )
        .unwrap();
    fs::remove_file(root.join("screenshot.PNG")).unwrap();
    assert_eq!(
        image_sides(&fixture.store.diff("1234", "screenshot.PNG", true).unwrap()),
        images
    );
    fixture.write("invalid.png", "not an image");
    let images = image_sides(&fixture.store.diff("1234", "invalid.png", false).unwrap());
    assert!(images["after"]["dataUrl"].is_null());
    assert!(images["after"]["message"]
        .as_str()
        .unwrap()
        .contains("supported image"));
    let file = fs::File::create(root.join("huge.png")).unwrap();
    file.set_len(8 * 1024 * 1024 + 1).unwrap();
    let images = image_sides(&fixture.store.diff("1234", "huge.png", false).unwrap());
    assert!(images["after"]["dataUrl"].is_null());
    assert!(images["after"]["message"]
        .as_str()
        .unwrap()
        .contains("8 MB"));
    let status = fixture.status();
    fixture
        .store
        .stage("1234", &["huge.png".into()], true, &status.index_version)
        .unwrap();
    let images = image_sides(&fixture.store.diff("1234", "huge.png", true).unwrap());
    assert_eq!(images["after"]["bytes"], 8 * 1024 * 1024 + 1);
    assert!(images["after"]["dataUrl"].is_null());
    assert!(images["after"]["message"]
        .as_str()
        .unwrap()
        .contains("8 MB"));
    fixture.write("ordinary.txt", "text diff");
    let diff = fixture.store.diff("1234", "ordinary.txt", false).unwrap();
    assert!(diff.images.is_none());
    assert!(diff.patch.contains("text diff"));
}

#[cfg(unix)]
#[test]
fn image_diff_never_reads_a_symlink_target() {
    let fixture = Fixture::new();
    let secret = fixture.root.path().join("outside.svg");
    fs::write(&secret, "<svg>private image</svg>").unwrap();
    std::os::unix::fs::symlink(secret, fixture.work.workdir().unwrap().join("linked.svg")).unwrap();
    let images = image_sides(&fixture.store.diff("1234", "linked.svg", false).unwrap());
    assert!(images["after"]["dataUrl"].is_null());
    assert!(images["after"]["message"]
        .as_str()
        .unwrap()
        .contains("regular image"));
}

#[test]
fn unstage_restores_only_the_index_and_signed_commit_policy_is_respected() {
    let fixture = Fixture::new();
    fixture.write("README.md", "keep work\n");
    let initial = fixture.status();
    let staged = fixture
        .store
        .stage("1234", &["README.md".into()], true, &initial.index_version)
        .unwrap();
    let result = fixture
        .store
        .stage("1234", &["README.md".into()], false, &staged.index_version)
        .unwrap();
    assert!(result.changes[0].index.is_none());
    assert_eq!(
        fs::read_to_string(fixture.work.workdir().unwrap().join("README.md")).unwrap(),
        "keep work\n"
    );
    fixture
        .work
        .config()
        .unwrap()
        .set_bool("commit.gpgsign", true)
        .unwrap();
    let staged = fixture
        .store
        .stage("1234", &["README.md".into()], true, &result.index_version)
        .unwrap();
    assert!(staged.requires_signing);
    let request = Commit {
        message: "Unsigned".into(),
        author: Author {
            name: "Fixture".into(),
            email: "fixture@example.test".into(),
        },
        expected_head: staged.head,
        expected_index: staged.index_version,
        expected_branch: "main".into(),
    };
    assert!(fixture
        .store
        .commit("1234", request)
        .unwrap_err()
        .contains("signed"));
}

#[test]
fn ignored_local_files_survive_fast_forward_and_branch_switch_collisions() {
    let fixture = Fixture::new();
    commit_file(
        &fixture.source,
        ".gitignore",
        ".env\n",
        "Ignore local configuration",
    );
    fixture
        .source
        .remote_anonymous(&fixture.remote)
        .unwrap()
        .push(&["refs/heads/main:refs/heads/main"], None)
        .unwrap();
    fixture.fetch();
    git::fast_forward(&fixture.work, fixture.work.workdir().unwrap()).unwrap();
    fixture.write(".env", "local private configuration\n");
    let before = fixture.status();
    assert!(before.changes.is_empty());
    commit_file(
        &fixture.source,
        ".gitignore",
        "",
        "Track configuration example",
    );
    let target = commit_file(
        &fixture.source,
        ".env",
        "remote contents\n",
        "Add tracked configuration",
    );
    fixture
        .source
        .remote_anonymous(&fixture.remote)
        .unwrap()
        .push(&["refs/heads/main:refs/heads/main"], None)
        .unwrap();
    fixture.fetch();
    assert!(git::fast_forward(&fixture.work, fixture.work.workdir().unwrap()).is_err());
    assert_eq!(fixture.status().head, before.head);
    assert_eq!(fixture.status().index_version, before.index_version);
    assert_eq!(
        fs::read_to_string(fixture.work.workdir().unwrap().join(".env")).unwrap(),
        "local private configuration\n"
    );
    fixture
        .work
        .branch("target", &fixture.work.find_commit(target).unwrap(), false)
        .unwrap();
    assert!(fixture.store.switch_branch("1234", "target").is_err());
    assert_eq!(fixture.status().branch.as_deref(), Some("main"));
    assert_eq!(fixture.status().head, before.head);
    assert_eq!(fixture.status().index_version, before.index_version);
    assert_eq!(
        fs::read_to_string(fixture.work.workdir().unwrap().join(".env")).unwrap(),
        "local private configuration\n"
    );
}

#[test]
fn mixed_staged_rename_keeps_both_paths_in_diff_and_unstage() {
    let fixture = Fixture::new();
    fs::rename(
        fixture.work.workdir().unwrap().join("README.md"),
        fixture.work.workdir().unwrap().join("RENAMED.md"),
    )
    .unwrap();
    let initial = fixture.status();
    let staged = fixture
        .store
        .stage("1234", &["RENAMED.md".into()], true, &initial.index_version)
        .unwrap();
    fixture.write("RENAMED.md", "new unstaged content\n");
    let changed = fixture.status();
    let renamed = changed
        .changes
        .iter()
        .find(|file| file.path == "RENAMED.md")
        .unwrap();
    assert!(renamed.related_paths.contains(&"README.md".into()));
    let diff = fixture.store.diff("1234", "RENAMED.md", true).unwrap();
    assert!(diff.patch.contains("README.md"));
    assert!(diff.patch.contains("RENAMED.md"));
    fixture
        .store
        .stage("1234", &["RENAMED.md".into()], false, &staged.index_version)
        .unwrap();
    let index = fixture.work.index().unwrap();
    let mut index = index;
    index.read(true).unwrap();
    assert!(index.get_path(Path::new("README.md"), 0).is_some());
    assert!(index.get_path(Path::new("RENAMED.md"), 0).is_none());
    assert_eq!(
        fs::read_to_string(fixture.work.workdir().unwrap().join("RENAMED.md")).unwrap(),
        "new unstaged content\n"
    );
}

#[test]
fn staging_a_renamed_file_does_not_stage_its_recreated_old_name() {
    let fixture = Fixture::new();
    fs::rename(
        fixture.work.workdir().unwrap().join("README.md"),
        fixture.work.workdir().unwrap().join("RENAMED.md"),
    )
    .unwrap();
    let initial = fixture.status();
    fixture
        .store
        .stage("1234", &["RENAMED.md".into()], true, &initial.index_version)
        .unwrap();
    fixture.write("README.md", "unrelated recreated file\n");
    fixture.write("RENAMED.md", "updated renamed file\n");
    let changed = fixture.status();
    let diff = fixture.store.diff("1234", "RENAMED.md", false).unwrap();
    assert!(diff.patch.contains("updated renamed file"));
    assert!(!diff.patch.contains("unrelated recreated file"));
    fixture
        .store
        .stage("1234", &["RENAMED.md".into()], true, &changed.index_version)
        .unwrap();
    let mut index = fixture.work.index().unwrap();
    index.read(true).unwrap();
    assert!(index.get_path(Path::new("README.md"), 0).is_none());
    let entry = index.get_path(Path::new("RENAMED.md"), 0).unwrap();
    assert_eq!(
        fixture.work.find_blob(entry.id).unwrap().content(),
        b"updated renamed file\n"
    );
    assert!(fixture
        .status()
        .changes
        .iter()
        .any(|file| file.path == "README.md" && file.worktree == Some("untracked")));
}

#[test]
fn index_lock_excludes_external_writers_and_literal_unstage_keeps_other_files() {
    let fixture = Fixture::new();
    commit_file(
        &fixture.work,
        "file[1].txt",
        "old\n",
        "Add literal filename",
    );
    commit_file(&fixture.work, "file1.txt", "old\n", "Add matching filename");
    fixture.write("file[1].txt", "new literal\n");
    fixture.write("file1.txt", "other staged\n");
    let initial = fixture.status();
    let lock = super::index::IndexLock::acquire(&fixture.work).unwrap();
    assert!(fixture
        .store
        .stage(
            "1234",
            &["file[1].txt".into()],
            true,
            &initial.index_version
        )
        .is_err());
    assert_eq!(fixture.status().index_version, initial.index_version);
    drop(lock);
    let staged = fixture
        .store
        .stage(
            "1234",
            &["file[1].txt".into(), "file1.txt".into()],
            true,
            &initial.index_version,
        )
        .unwrap();
    let lock = super::index::IndexLock::acquire(&fixture.work).unwrap();
    super::index::update(&fixture.work, lock, |_| {
        assert!(fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(fixture.work.path().join("index.lock"))
            .is_err());
        Ok(())
    })
    .unwrap();
    let current = fixture.status();
    fixture
        .store
        .stage(
            "1234",
            &["file[1].txt".into()],
            false,
            &current.index_version,
        )
        .unwrap();
    let status = fixture.status();
    assert!(status
        .changes
        .iter()
        .find(|file| file.path == "file[1].txt")
        .unwrap()
        .index
        .is_none());
    assert!(status
        .changes
        .iter()
        .find(|file| file.path == "file1.txt")
        .unwrap()
        .index
        .is_some());
    assert!(!fixture.work.path().join("index.lock").exists());
    assert_eq!(staged.head, status.head);
}

#[test]
fn custom_filter_files_require_external_staging_without_changing_the_index() {
    let fixture = Fixture::new();
    fixture.write(".gitattributes", "README.md filter=lfs\n");
    fixture.write("README.md", "large file contents\n");
    let initial = fixture.status();
    let error = fixture
        .store
        .stage("1234", &["README.md".into()], true, &initial.index_version)
        .unwrap_err();
    assert!(error.contains("Git LFS"));
    assert_eq!(fixture.status().index_version, initial.index_version);
    assert_eq!(
        fs::read_to_string(fixture.work.workdir().unwrap().join("README.md")).unwrap(),
        "large file contents\n"
    );
}

#[test]
fn commit_and_push_refuse_a_different_branch_even_at_the_same_commit() {
    let fixture = Fixture::new();
    fixture.write("README.md", "staged content\n");
    let initial = fixture.status();
    let staged = fixture
        .store
        .stage("1234", &["README.md".into()], true, &initial.index_version)
        .unwrap();
    let head = fixture.work.head().unwrap().peel_to_commit().unwrap();
    fixture.work.branch("other", &head, false).unwrap();
    fixture.work.set_head("refs/heads/other").unwrap();
    let request = Commit {
        message: "Wrong branch".into(),
        author: Author {
            name: "Fixture".into(),
            email: "fixture@example.test".into(),
        },
        expected_head: staged.head.clone(),
        expected_index: staged.index_version,
        expected_branch: "main".into(),
    };
    assert!(fixture
        .store
        .commit("1234", request)
        .unwrap_err()
        .contains("branch changed"));
    assert_eq!(fixture.status().head, staged.head);
    assert!(transport::push_to(
        &fixture.work,
        &fixture.metadata,
        &fixture.remote,
        &head.id().to_string(),
        "main",
        "fixture-token"
    )
    .unwrap_err()
    .contains("branch changed"));
    assert!(fixture.upstream.find_reference("refs/heads/other").is_err());
}

#[test]
fn project_task_lease_excludes_mutations_and_validates_checkout_snapshot() {
    let fixture = Fixture::new();
    let status = fixture.store.status("1234").unwrap().unwrap();
    assert!(fixture
        .store
        .reserve_task("1234", "/different", status.branch.as_deref())
        .is_err());
    assert!(fixture
        .store
        .reserve_task("1234", &status.path, Some("different-branch"))
        .is_err());
    let lease = fixture
        .store
        .reserve_task("1234", &status.path, status.branch.as_deref())
        .unwrap();
    assert!(fixture.store.status("1234").unwrap().is_some());
    assert!(fixture.store.create_branch("1234", "blocked").is_err());
    assert!(fixture
        .store
        .stage("1234", &["README.md".into()], true, &status.index_version)
        .is_err());
    assert!(fixture
        .store
        .reserve_task("1234", &status.path, status.branch.as_deref())
        .is_err());
    let reopened = Worktrees::new(&fixture.store.profile);
    assert!(reopened.switch_branch("1234", "main").is_err());
    drop(lease);
    assert!(fixture.store.create_branch("1234", "allowed").is_ok());
}

#[test]
fn task_can_start_with_staged_unstaged_and_untracked_changes_without_changing_them() {
    let fixture = Fixture::new();
    let workdir = fixture.work.workdir().unwrap();
    let head = fixture.work.head().unwrap().target();
    fs::write(workdir.join("README.md"), "Staged work\n").unwrap();
    let mut index = fixture.work.index().unwrap();
    index.add_path(Path::new("README.md")).unwrap();
    index.write().unwrap();
    fs::write(workdir.join("README.md"), "Unstaged work\n").unwrap();
    fs::write(workdir.join("notes.txt"), "Untracked work\n").unwrap();
    let status = fixture.store.status("1234").unwrap().unwrap();
    assert!(fixture
        .store
        .reserve_task("1234", &status.path, Some("wrong"))
        .is_err());
    assert!(fixture
        .store
        .reserve_task("1234", "/different", status.branch.as_deref())
        .is_err());
    let lease = fixture
        .store
        .reserve_task("1234", &status.path, status.branch.as_deref())
        .unwrap();
    assert!(fixture.store.create_branch("1234", "blocked").is_err());
    drop(lease);
    // Starting another turn uses the same validation and accepts the existing work.
    drop(
        fixture
            .store
            .reserve_task("1234", &status.path, status.branch.as_deref())
            .unwrap(),
    );
    let after = fixture.store.status("1234").unwrap().unwrap();
    assert_eq!(after.index_version, status.index_version);
    assert_eq!(after.worktree_version, status.worktree_version);
    assert_eq!(fixture.work.head().unwrap().target(), head);
    assert_eq!(
        fs::read_to_string(workdir.join("README.md")).unwrap(),
        "Unstaged work\n"
    );
    assert_eq!(
        fs::read_to_string(workdir.join("notes.txt")).unwrap(),
        "Untracked work\n"
    );
    let staged = index.get_path(Path::new("README.md"), 0).unwrap();
    assert_eq!(
        fixture.work.find_blob(staged.id).unwrap().content(),
        b"Staged work\n"
    );
}

#[test]
fn task_still_blocks_an_active_git_operation_or_detached_head() {
    let fixture = Fixture::new();
    let status = fixture.store.status("1234").unwrap().unwrap();
    let head = fixture.work.head().unwrap().target().unwrap();
    fs::write(fixture.work.path().join("MERGE_HEAD"), format!("{head}\n")).unwrap();
    assert!(fixture
        .store
        .reserve_task("1234", &status.path, status.branch.as_deref())
        .unwrap_err()
        .contains("finish any Git operation"));
    fs::remove_file(fixture.work.path().join("MERGE_HEAD")).unwrap();
    fixture.work.set_head_detached(head).unwrap();
    assert!(fixture
        .store
        .reserve_task("1234", &status.path, None)
        .unwrap_err()
        .contains("Return to a branch"));
}

#[test]
fn clone_errors_name_the_failure_without_leaking_git_details() {
    use git2::{Error, ErrorClass, ErrorCode};
    use std::time::Duration;
    let explain = |class, message: &str, checking_out, seconds| {
        let error = Error::new(ErrorCode::GenericError, class, message);
        transport::clone_error(&error, checking_out, Duration::from_secs(seconds))
    };
    let status = |code: u16| {
        let message = format!("unexpected http status code: {code}");
        explain(ErrorClass::Http, &message, false, 1)
    };
    assert!(status(403).contains("Contents read permission"));
    assert!(status(404).contains("could not find"));
    assert!(status(429).contains("limiting"));
    assert!(status(503).contains("having trouble"));
    assert!(status(401).contains("sign-in"));
    let credentials = "GitHub credentials are unavailable for this endpoint.";
    assert!(explain(ErrorClass::None, credentials, false, 1).contains("sign-in"));
    assert!(explain(ErrorClass::Ssl, "/private/path", false, 1).contains("secure connection"));
    assert!(explain(ErrorClass::Net, "/private/path", false, 1).contains("interrupted"));
    assert!(explain(ErrorClass::None, "stopped", false, 180).contains("3 minutes"));
    assert!(explain(ErrorClass::Os, "/private/path", false, 1).contains("disk space"));
    assert!(explain(ErrorClass::Checkout, "/private/path", true, 200).contains("downloaded"));
    assert!(!explain(ErrorClass::Odb, "/private/path", false, 1).contains("/private"));
}
