use super::*;
use std::fs;
fn profile() -> Profile {
    Profile {
        id: "unit".into(),
        name: "Unit tests".into(),
        kind: "unit".into(),
        command: "npm test".into(),
        directory: ".".into(),
        report_path: "result.json".into(),
        coverage_path: "coverage/coverage-summary.json".into(),
    }
}
#[test]
fn validates_paths_and_configuration_before_using_docker() {
    for path in [
        "../secret",
        "/etc/passwd",
        "C:/work",
        "a\\b",
        "a/../../b",
        ".git/config",
        "one,,two",
    ] {
        assert!(!model::relative(path, false), "{path}");
    }
    let root = tempfile::tempdir().unwrap();
    let mut config = defaults(root.path());
    assert!(config.validate().is_ok());
    config.profiles[0].report_path = "../../private".into();
    assert!(config.validate().is_err());
}
#[test]
fn detects_project_checks_and_turns_off_doctor_telemetry() {
    let root = tempfile::tempdir().unwrap();
    fs::write(root.path().join("package.json"),r#"{"devDependencies":{"vitest":"1","@playwright/test":"1"},"dependencies":{"expo":"1","react":"1"},"scripts":{"typecheck":"tsc"}}"#).unwrap();
    let config = defaults(root.path());
    assert_eq!(config.profiles.len(), 5);
    assert!(config
        .profiles
        .iter()
        .find(|p| p.id == "react-doctor")
        .unwrap()
        .command
        .contains("--no-telemetry"));
    assert!(config.profiles.iter().any(|p| p.id == "expo-doctor"));
}
#[test]
fn snapshot_excludes_private_ignored_and_external_files() {
    let root = tempfile::tempdir().unwrap();
    let destination = tempfile::tempdir().unwrap();
    let repo = git2::Repository::init(root.path()).unwrap();
    fs::write(
        root.path().join(".gitignore"),
        "ignored.txt\nnode_modules/\n",
    )
    .unwrap();
    fs::write(root.path().join("package.json"), "{}").unwrap();
    fs::write(root.path().join(".env"), "PRIVATE=value").unwrap();
    fs::write(root.path().join("ignored.txt"), "private").unwrap();
    fs::write(root.path().join("new-test.ts"), "test").unwrap();
    let mut index = repo.index().unwrap();
    index.add_path(Path::new("package.json")).unwrap();
    index.add_path(Path::new(".env")).unwrap();
    index.write().unwrap();
    snapshot::copy(root.path(), destination.path()).unwrap();
    assert!(destination.path().join("package.json").exists());
    assert!(destination.path().join("new-test.ts").exists());
    for name in [".env", ".git", "ignored.txt"] {
        assert!(!destination.path().join(name).exists());
    }
}
#[test]
fn snapshot_applies_docker_exclusions_before_size_limits() {
    let root = tempfile::tempdir().unwrap();
    let destination = tempfile::tempdir().unwrap();
    git2::Repository::init(root.path()).unwrap();
    fs::create_dir(root.path().join("deploy")).unwrap();
    fs::File::create(root.path().join("deploy/android-prod.aab"))
        .unwrap()
        .set_len(80 * 1024 * 1024)
        .unwrap();
    fs::write(
        root.path().join(".dockerignore"),
        "deploy\n!deploy/notes.txt\n",
    )
    .unwrap();
    fs::write(root.path().join("deploy/notes.txt"), "keep").unwrap();
    fs::write(root.path().join("package.json"), "{}").unwrap();
    snapshot::copy(root.path(), destination.path()).unwrap();
    assert!(!destination.path().join("deploy/android-prod.aab").exists());
    assert!(destination.path().join("deploy/notes.txt").exists());
    assert!(destination.path().join("package.json").exists());
    fs::write(root.path().join(".dockerignore"), "").unwrap();
    let mut log = String::new();
    assert!(
        snapshot::copy_for_build(root.path(), destination.path(), "Dockerfile", |s| log
            .push_str(s))
        .is_err()
    );
    assert!(log.contains("deploy/android-prod.aab"));
}

#[test]
fn docker_patterns_are_rooted_and_support_recursive_globs_and_exceptions() {
    let root = tempfile::tempdir().unwrap();
    fs::write(
        root.path().join(".dockerignore"),
        "# comment\n/deploy/\n**/*.aab\n!deploy/keep.aab\n./temp/../cache\n",
    )
    .unwrap();
    let rules = dockerignore::Rules::load(root.path(), "Dockerfile").unwrap();
    for path in [
        "deploy/large.bin",
        "one/two/app.aab",
        "app.aab",
        "cache/file",
    ] {
        assert!(rules.excludes(path), "{path}");
    }
    for path in ["src/deploy/file", "deploy/keep.aab", "src/app.ts"] {
        assert!(!rules.excludes(path), "{path}");
    }
    fs::write(root.path().join("Dockerfile.dockerignore"), "other\n").unwrap();
    let rules = dockerignore::Rules::load(root.path(), "Dockerfile").unwrap();
    assert!(!rules.excludes("deploy/large.bin"));
    assert!(rules.excludes("other/file"));
}

#[test]
fn docker_patterns_use_go_classes_escapes_and_embedded_recursive_wildcards() {
    let root = tempfile::tempdir().unwrap();
    for (pattern, included, excluded) in [
        ("**.aab", "app.ts", "nested/app.aab"),
        ("foo**", "bar/file", "foobar/file"),
        ("[^x].txt", "x.txt", "a.txt"),
        #[cfg(not(windows))]
        (r"\*.txt", "a.txt", "*.txt"),
        ("[!x].txt", "a.txt", "!.txt"),
        ("../file", "file", "../file"),
        #[cfg(not(windows))]
        (r"[a\-z].txt", "m.txt", "-.txt"),
    ] {
        fs::write(root.path().join(".dockerignore"), pattern).unwrap();
        let rules = dockerignore::Rules::load(root.path(), "Dockerfile").unwrap();
        assert!(!rules.excludes(included), "{pattern}: {included}");
        assert!(rules.excludes(excluded), "{pattern}: {excluded}");
    }
}

#[cfg(windows)]
#[test]
fn windows_docker_patterns_normalize_backslash_separators() {
    let root = tempfile::tempdir().unwrap();
    fs::write(
        root.path().join(".dockerignore"),
        "deploy\\\nrelease\\*.aab\n",
    )
    .unwrap();
    let rules = dockerignore::Rules::load(root.path(), "Dockerfile").unwrap();
    assert!(rules.excludes("deploy/app.aab"));
    assert!(rules.excludes("release/app.aab"));
    assert!(!rules.excludes("release/app.ts"));
}

#[test]
fn dockerfile_specific_exclusions_keep_build_instructions_and_privacy_rules() {
    let root = tempfile::tempdir().unwrap();
    let destination = tempfile::tempdir().unwrap();
    git2::Repository::init(root.path()).unwrap();
    fs::create_dir(root.path().join(".inlark")).unwrap();
    fs::write(root.path().join(".inlark/Dockerfile.tests"), "FROM node:24").unwrap();
    fs::write(
        root.path().join(".inlark/Dockerfile.tests.dockerignore"),
        "**\n!package.json\n!.env\n",
    )
    .unwrap();
    fs::write(root.path().join("package.json"), "{}").unwrap();
    fs::write(root.path().join(".env"), "secret").unwrap();
    snapshot::copy_for_build(
        root.path(),
        destination.path(),
        ".inlark/Dockerfile.tests",
        |_| {},
    )
    .unwrap();
    assert!(destination.path().join(".inlark/Dockerfile.tests").exists());
    assert!(destination.path().join("package.json").exists());
    assert!(!destination.path().join(".env").exists());
    let ignore = fs::read_to_string(
        destination
            .path()
            .join(".inlark/Dockerfile.tests.dockerignore"),
    )
    .unwrap();
    assert!(ignore.ends_with("**/.pypirc\n"));
}
#[test]
fn docker_run_has_no_host_mounts_and_has_resource_boundaries() {
    let args = runner::container_args("inlark-check-abc", "inlark-check:abc", &profile(), false);
    for flag in [
        "--cap-drop",
        "--security-opt",
        "--memory",
        "--pids-limit",
        "--network",
    ] {
        assert!(args.iter().any(|a| a == flag));
    }
    for flag in [
        "--volume",
        "--mount",
        "--privileged",
        "--device",
        "--publish",
    ] {
        assert!(!args.iter().any(|a| a == flag));
    }
    assert!(args.last().unwrap().contains("npm test"));
    assert!(args.last().unwrap().starts_with("rm -f --"));
}
#[test]
fn history_survives_restart_and_marks_incomplete_runs_interrupted() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::new(root.path().to_owned());
    let run = Run {
        maestro: None,
        partial: false,
        id: "abc".into(),
        repository_id: "one".into(),
        profile: profile(),
        branch: Some("main".into()),
        commit: None,
        state: "building".into(),
        started_at: 1,
        finished_at: None,
        exit_code: None,
        log: "Building".into(),
        message: None,
        tests: vec![],
        coverage: None,
        docker_context: None,
    };
    store.reserve(run).unwrap();
    assert!(store.list("two").unwrap().is_empty());
    let restarted = Store::new(root.path().to_owned());
    assert_eq!(restarted.list("one").unwrap()[0].state, "interrupted");
    assert!(store.cancel("two", "abc").is_err());
    assert!(store.cancel("one", "abc").is_ok());
}
#[test]
fn corrupt_history_is_never_replaced() {
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("repository-checks-v1.json");
    fs::write(&file, "invalid").unwrap();
    let store = Store::new(root.path().to_owned());
    assert!(store
        .configure("one".into(), defaults(root.path()))
        .is_err());
    assert_eq!(fs::read_to_string(file).unwrap(), "invalid");
}
#[test]
fn parses_unit_and_e2e_results_without_inventing_passes() {
    let unit = serde_json::json!({"testResults":[{"name":"/workspace/auth.test.ts","assertionResults":[{"fullName":"sign in succeeds","status":"passed","duration":14},{"title":"rejects a password","status":"failed","failureMessages":["Wrong error"]}]}]});
    let rows = reports::test_cases(&unit);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].file, "auth.test.ts");
    assert_eq!(rows[1].state, "failed");
    let e2e = serde_json::json!({"suites":[{"title":"account","specs":[{"title":"loads","file":"account.spec.ts","tests":[{"expectedStatus":"passed","results":[{"status":"failed"},{"status":"passed","duration":12}]}]}]}]});
    assert_eq!(reports::test_cases(&e2e)[0].state, "passed");
}
#[test]
fn coverage_uses_real_denominators_and_rejects_invalid_totals() {
    let metric = serde_json::json!({"total":4,"covered":3,"pct":100});
    let json = serde_json::json!({"total":{"lines":metric,"statements":metric,"functions":metric,"branches":metric}});
    assert_eq!(reports::coverage(&json).unwrap().total.lines.pct, 75.0);
    assert!(reports::coverage(&serde_json::json!({})).is_none());
}
#[test]
fn gallery_rejects_external_images_and_svg() {
    let root = tempfile::tempdir().unwrap();
    fs::create_dir_all(root.path().join(".inlark/screens")).unwrap();
    let row = serde_json::json!({"version":1,"screens":[{"id":"home","title":"Home","route":"/","file":"../../private.png","width":1280,"height":800,"theme":"dark","capturedAt":"2026-12-06","features":[]}]});
    fs::write(
        root.path().join(".inlark/screens/manifest.json"),
        serde_json::to_vec(&row).unwrap(),
    )
    .unwrap();
    assert!(screens::list(root.path()).is_err());
}

#[test]
fn gallery_preserves_devices_and_reads_legacy_manifests() {
    let root = tempfile::tempdir().unwrap();
    fs::create_dir_all(root.path().join(".inlark/screens")).unwrap();
    let mut row = serde_json::json!({"id":"home","title":"Home","route":"/","file":".inlark/screens/home.png","width":2048,"height":2732,"theme":"dark","capturedAt":"2026-12-06","features":[]});
    let path = root.path().join(".inlark/screens/manifest.json");
    let write = |row: &serde_json::Value| {
        fs::write(
            &path,
            serde_json::to_vec(&serde_json::json!({"version":1,"screens":[row]})).unwrap(),
        )
        .unwrap();
    };
    write(&row);
    assert_eq!(
        screens::list(root.path()).unwrap().screens[0].device_type,
        None
    );
    for device in ["desktop", "phone", "ipad", "tablet"] {
        row["deviceType"] = serde_json::json!(device);
        write(&row);
        let gallery = screens::list(root.path()).unwrap();
        assert_eq!(
            serde_json::to_value(&gallery.screens[0]).unwrap()["deviceType"],
            device
        );
    }
    row["deviceType"] = serde_json::json!("unknown");
    write(&row);
    assert!(screens::list(root.path()).is_err());
}

#[test]
#[cfg(unix)]
fn failed_checks_cannot_reuse_reports_from_the_host_or_image() {
    let root = tempfile::tempdir().unwrap();
    let mut check = profile();
    check.command = "false".into();
    fs::create_dir(root.path().join("coverage")).unwrap();
    fs::write(
        root.path().join("result.json"),
        r#"{"testResults":[{"name":"stale"}]}"#,
    )
    .unwrap();
    fs::write(root.path().join("coverage/coverage-summary.json"), "{}").unwrap();
    let arguments = runner::container_args("test", "image", &check, false);
    let outcome = std::process::Command::new("/bin/sh")
        .args(["-lc", arguments.last().unwrap()])
        .current_dir(root.path())
        .status()
        .unwrap();
    assert!(!outcome.success());
    assert!(!root.path().join("result.json").exists());
    assert!(!root.path().join("coverage/coverage-summary.json").exists());
    assert!(snapshot::excluded("coverage/coverage-summary.json"));
    assert!(snapshot::excluded(".inlark-results/unit.json"));
}

#[test]
fn verbose_history_prunes_by_bytes_and_preserves_the_new_run() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::new(root.path().to_owned());
    for index in 0..12 {
        let run = Run {
            maestro: None,
            partial: false,
            id: format!("run-{index}"),
            repository_id: "one".into(),
            profile: profile(),
            branch: Some("main".into()),
            commit: None,
            state: "passed".into(),
            started_at: index,
            finished_at: Some(index + 1),
            exit_code: Some(0),
            log: "output".repeat(20_000),
            message: None,
            tests: (0..600)
                .map(|i| model::TestCase {
                    name: format!("case {i}"),
                    file: "test.ts".into(),
                    suite: "suite".into(),
                    state: "failed".into(),
                    duration_ms: None,
                    message: Some("x".repeat(2000)),
                })
                .collect(),
            coverage: None,
            docker_context: None,
        };
        let id = run.id.clone();
        store.reserve(run).unwrap();
        store.release(&id);
    }
    let saved = store.list("one").unwrap();
    assert!(saved.len() < 12);
    assert_eq!(saved[0].id, "run-11");
    assert!(
        fs::metadata(root.path().join("repository-checks-v1.json"))
            .unwrap()
            .len()
            <= 12 * 1024 * 1024
    );
}

#[test]
fn coverage_is_enabled_only_when_the_default_command_can_produce_it() {
    let root = tempfile::tempdir().unwrap();
    fs::write(
        root.path().join("package.json"),
        r#"{"devDependencies":{"vitest":"3"}}"#,
    )
    .unwrap();
    assert!(defaults(root.path()).profiles[0].coverage_path.is_empty());
    fs::write(
        root.path().join("package.json"),
        r#"{"devDependencies":{"vitest":"3","@vitest/coverage-v8":"3"}}"#,
    )
    .unwrap();
    let config = defaults(root.path());
    assert!(config.profiles[0]
        .command
        .contains("--coverage.reporter=json-summary"));
    assert!(!config.profiles[0].coverage_path.is_empty());
}

#[test]
fn tar_reports_are_parsed_in_memory_and_never_follow_links() {
    let value = br#"{"testResults":[]}"#;
    let mut archive = vec![0_u8; 1024];
    archive[..6].copy_from_slice(b"a.json");
    let size = format!("{:011o}\0", value.len());
    archive[124..136].copy_from_slice(size.as_bytes());
    archive[156] = b'0';
    archive[512..512 + value.len()].copy_from_slice(value);
    assert!(runner::report_archive(&archive).is_some());
    archive[156] = b'2';
    assert!(runner::report_archive(&archive).is_none());
}

#[test]
fn shortened_reports_preserve_an_incomplete_evidence_marker() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::new(root.path().to_owned());
    let tests = (0..3000)
        .map(|i| model::TestCase {
            name: format!("case {i}"),
            file: "feature.test.ts".into(),
            suite: "feature".into(),
            state: if i == 2999 { "failed" } else { "passed" }.into(),
            duration_ms: None,
            message: Some("x".repeat(2000)),
        })
        .collect();
    let run = Run {
        maestro: None,
        partial: false,
        id: "large".into(),
        repository_id: "one".into(),
        profile: profile(),
        branch: Some("main".into()),
        commit: None,
        state: "failed".into(),
        started_at: 1,
        finished_at: Some(2),
        exit_code: Some(1),
        log: String::new(),
        message: None,
        tests,
        coverage: None,
        docker_context: None,
    };
    store.reserve(run).unwrap();
    let result = &store.list("one").unwrap()[0];
    assert!(result.partial);
    assert!(result.tests.len() < 3000);
    let raw = serde_json::json!({"testResults":[{"name":"test.ts","assertionResults":(0..5001).map(|_|serde_json::json!({"title":"test","status":"passed"})).collect::<Vec<_>>()}]});
    assert_eq!(reports::test_cases(&raw).len(), 5000);
    assert_eq!(reports::test_count(&raw), 5001);
}

#[test]
fn cancellation_during_cleanup_cannot_overwrite_a_terminal_result() {
    let root = tempfile::tempdir().unwrap();
    let store = Store::new(root.path().to_owned());
    let run = Run {
        maestro: None,
        partial: false,
        id: "finished".into(),
        repository_id: "one".into(),
        profile: profile(),
        branch: Some("main".into()),
        commit: None,
        state: "passed".into(),
        started_at: 1,
        finished_at: Some(2),
        exit_code: Some(0),
        log: String::new(),
        message: None,
        tests: vec![],
        coverage: None,
        docker_context: None,
    };
    let cancelled = store.reserve(run).unwrap();
    store.cancel("one", "finished").unwrap();
    assert_eq!(store.list("one").unwrap()[0].state, "passed");
    assert!(!cancelled.load(std::sync::atomic::Ordering::Relaxed));
}
