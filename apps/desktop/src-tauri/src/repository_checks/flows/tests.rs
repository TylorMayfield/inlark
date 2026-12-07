use super::*;
use serde_json::{json, Value};

fn flow() -> Value {
    json!({"id":"draft","title":"Save a draft","goal":"Resume writing later","status":"discovered","platform":"web desktop","sourceCommit":"unknown","updatedAt":"2026-12-06T12:00:00Z","preconditions":["Test mailbox"],"steps":[{"action":"Write and close","expected":"Draft persists"}],"notes":"Not executed","recording":null})
}
fn session() -> Value {
    json!({"id":"session-1","title":"Interrupt a save","charter":"Persistence risks","status":"blocked","platform":"web desktop","sourceCommit":"unknown","updatedAt":"2026-12-06T12:00:00Z","flowIds":["draft"],"summary":"Browser unavailable","cases":[{"title":"Relaunch while saving","outcome":"blocked","notes":"Browser unavailable"}],"findings":[],"recording":null})
}
fn write(root: &Path, flows: Vec<Value>, explorations: Vec<Value>) {
    fs::create_dir_all(root.join(".inlark/flows")).unwrap();
    fs::write(
        root.join(MANIFEST),
        serde_json::to_vec(&json!({"version":1,"flows":flows,"explorations":explorations}))
            .unwrap(),
    )
    .unwrap();
}
fn with_video(root: &Path, bytes: &[u8], extension: &str) {
    let mut row = flow();
    row["recording"] = json!({"file":format!(".inlark/flows/videos/draft.{extension}"),"capturedAt":"2026-12-06T12:00:00Z"});
    write(root, vec![row], vec![]);
    fs::create_dir_all(root.join(".inlark/flows/videos")).unwrap();
    fs::write(
        root.join(format!(".inlark/flows/videos/draft.{extension}")),
        bytes,
    )
    .unwrap();
}

#[test]
fn catalog_preserves_discovery_and_blockers_without_claiming_a_test_passed() {
    let root = tempfile::tempdir().unwrap();
    assert!(list(root.path()).unwrap().flows.is_empty());
    write(root.path(), vec![flow()], vec![session()]);
    let catalog = list(root.path()).unwrap();
    assert_eq!(catalog.flows[0].status, "discovered");
    assert!(catalog.flows[0].recording.is_none());
    assert_eq!(catalog.explorations[0].cases[0].outcome, "blocked");
}

#[test]
fn malformed_and_oversized_catalogs_fail_instead_of_appearing_empty() {
    let root = tempfile::tempdir().unwrap();
    for field in ["status", "updatedAt", "steps"] {
        let mut row = flow();
        row[field] = json!("invalid");
        write(root.path(), vec![row], vec![]);
        assert!(list(root.path()).is_err());
    }
    let mut row = flow();
    row["title"] = json!("a".repeat(201));
    write(root.path(), vec![row], vec![]);
    assert!(list(root.path()).is_err());
    write(root.path(), vec![flow(), flow()], vec![]);
    assert!(list(root.path()).is_err());
    write(root.path(), (0..201).map(|_| flow()).collect(), vec![]);
    assert!(list(root.path()).is_err());
    fs::write(root.path().join(MANIFEST), vec![b' '; 2 * 1024 * 1024 + 1]).unwrap();
    assert!(list(root.path()).is_err());
}

#[test]
fn reports_require_reproduction_steps_and_explicit_outcomes() {
    let root = tempfile::tempdir().unwrap();
    let mut row = session();
    row["findings"] = json!([{"id":"duplicate","title":"Duplicate saved","severity":"high","reproducibility":"reproduced","steps":["Click twice"],"expected":"One save","actual":"Two saves"}]);
    write(root.path(), vec![], vec![row.clone()]);
    assert_eq!(list(root.path()).unwrap().explorations[0].findings.len(), 1);
    row["findings"][0]["steps"] = json!([]);
    write(root.path(), vec![], vec![row]);
    assert!(list(root.path()).is_err());
    let mut row = session();
    row["cases"][0]["outcome"] = json!("unknown");
    write(root.path(), vec![], vec![row]);
    assert!(list(root.path()).is_err());
}

#[test]
fn videos_are_requested_by_entry_identity_with_bounded_matching_media() {
    let root = tempfile::tempdir().unwrap();
    with_video(root.path(), &[0x1a, 0x45, 0xdf, 0xa3, 0], "webm");
    assert!(video(root.path(), "flow", "draft")
        .unwrap()
        .starts_with("data:video/webm;base64,"));
    assert!(video(root.path(), "flow", "other").is_err());
    assert!(video(root.path(), "exploration", "draft").is_err());
    assert!(video(root.path(), "file", "draft").is_err());
    with_video(root.path(), b"\x00\x00\x00\x18ftypisom", "mp4");
    assert!(video(root.path(), "flow", "draft")
        .unwrap()
        .starts_with("data:video/mp4;base64,"));
    with_video(root.path(), b"<html>not a video</html>", "webm");
    assert!(video(root.path(), "flow", "draft").is_err());
    let file = fs::File::create(root.path().join(".inlark/flows/videos/draft.webm")).unwrap();
    file.set_len(VIDEO_LIMIT + 1).unwrap();
    assert_eq!(list(root.path()).unwrap().warnings.len(), 1);
    assert!(video(root.path(), "flow", "draft").is_err());
}

#[test]
fn missing_video_retains_documentation_but_remote_or_traversal_paths_are_rejected() {
    let root = tempfile::tempdir().unwrap();
    let mut row = flow();
    row["recording"] =
        json!({"file":".inlark/flows/videos/missing.mp4","capturedAt":"2026-12-06T12:00:00Z"});
    write(root.path(), vec![row.clone()], vec![]);
    let catalog = list(root.path()).unwrap();
    assert_eq!(catalog.flows.len(), 1);
    assert_eq!(catalog.warnings.len(), 1);
    for path in [
        "https://example.com/clip.mp4",
        ".inlark/flows/videos/../../../secret.mp4",
        "/tmp/clip.mp4",
        ".inlark/screens/clip.mp4",
    ] {
        row["recording"]["file"] = json!(path);
        write(root.path(), vec![row.clone()], vec![]);
        assert!(list(root.path()).is_err());
    }
}

#[cfg(unix)]
#[test]
fn symlinks_and_special_files_never_become_media() {
    use std::ffi::CString;
    use std::os::unix::fs::symlink;
    let root = tempfile::tempdir().unwrap();
    with_video(root.path(), b"\x00\x00\x00\x18ftypisom", "mp4");
    let path = root.path().join(".inlark/flows/videos/draft.mp4");
    fs::remove_file(&path).unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    fs::write(
        elsewhere.path().join("clip.mp4"),
        b"\x00\x00\x00\x18ftypisom",
    )
    .unwrap();
    symlink(elsewhere.path().join("clip.mp4"), &path).unwrap();
    assert!(video(root.path(), "flow", "draft").is_err());
    fs::remove_file(&path).unwrap();
    let name = CString::new(path.to_str().unwrap()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
    assert!(video(root.path(), "flow", "draft").is_err());
    fs::remove_file(root.path().join(MANIFEST)).unwrap();
    symlink(
        elsewhere.path().join("clip.mp4"),
        root.path().join(MANIFEST),
    )
    .unwrap();
    assert!(list(root.path()).is_err());
}
