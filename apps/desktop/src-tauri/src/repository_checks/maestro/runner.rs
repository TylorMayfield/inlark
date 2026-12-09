use super::super::{
    evidence::{self, Evidence},
    flows,
    model::*,
    process, Store,
};
use super::{android_build, apps, container, environment, junit, Request, RunDetails};
use inlark_tauri_preview::repository_worktree::Worktrees;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

pub fn arguments(device: &str, files: &[String], output: &Path) -> Vec<String> {
    let mut args = vec![
        "--no-ansi".into(),
        "--device".into(),
        device.into(),
        "test".into(),
        "--format".into(),
        "junit".into(),
        "--output".into(),
        output.join("report.xml").to_string_lossy().into_owned(),
        "--test-output-dir".into(),
        output.to_string_lossy().into_owned(),
        "--debug-output".into(),
        output.to_string_lossy().into_owned(),
    ];
    args.extend(files.iter().cloned());
    args
}
pub(super) fn valid_device_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && !id.starts_with('-')
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_:.".contains(&c))
}
fn validate(request: &Request) -> Result<()> {
    if !(30..=1800).contains(&request.timeout_seconds)
        || request.files.is_empty()
        || request.files.len() > 100
        || request
            .files
            .iter()
            .any(|file| !environment::flow_file(file))
        || request
            .files
            .iter()
            .collect::<std::collections::HashSet<_>>()
            .len()
            != request.files.len()
        || request
            .flow_id
            .as_ref()
            .is_some_and(|id| id.is_empty() || id.len() > 100)
        || !valid_device_id(&request.device_id)
    {
        return Err("Choose a connected test device, 1–100 repository Maestro flows, and a time limit of 30–1,800 seconds.");
    }
    Ok(())
}
/// Flows generated for one run. They never touch the checkout.
pub struct Probes {
    pub app_id: String,
    pub offline: bool,
    pub files: Vec<(String, String)>,
}
pub fn start(
    store: Arc<Store>,
    local: Arc<Worktrees>,
    repository: String,
    request: Request,
) -> Result<Run> {
    launch(store, local, repository, request, None)
}
pub(super) fn start_probes(
    store: Arc<Store>,
    local: Arc<Worktrees>,
    repository: String,
    request: Request,
    probes: Probes,
) -> Result<Run> {
    launch(store, local, repository, request, Some(probes))
}
fn launch(
    store: Arc<Store>,
    local: Arc<Worktrees>,
    repository: String,
    request: Request,
    probes: Option<Probes>,
) -> Result<Run> {
    validate(&request)?;
    let (path, status, lease) = local.reserve_check_snapshot(&repository)?;
    let env = environment::environment(&path)?;
    let device = env.devices.iter().find(|device| device.id == request.device_id).ok_or("That test device is no longer connected. Refresh QA and choose a running simulator or device.")?;
    if probes.is_none()
        && request
            .files
            .iter()
            .any(|file| !env.scripts.iter().any(|script| &script.file == file))
    {
        return Err("A selected Maestro flow is missing or is not a runnable app flow. Refresh the workflow list.");
    }
    if let Some(id) = &request.flow_id {
        let (mapped, platform) = flows::maestro_target(&path, id)?;
        if request.files.iter().any(|file| !mapped.contains(file)) {
            return Err("The selected Maestro tests do not belong to this user flow.");
        }
        let platform = platform.to_lowercase();
        let ios =
            platform.contains("ios") || platform.contains("iphone") || platform.contains("ipad");
        let android = platform.contains("android");
        if (!ios && !android)
            || (device.platform == "ios" && !ios)
            || (device.platform == "android" && !android)
        {
            return Err("Choose a device that matches this user flow's documented iOS or Android target. Desktop/browser passes cannot verify a native flow.");
        }
    }
    let selected: Vec<_> = env
        .scripts
        .into_iter()
        .filter(|script| request.files.contains(&script.file))
        .collect();
    let android = device.platform == "android";
    let (program, docker_context) = if android {
        if !android_build::supported(&path) {
            return Err("This checkout has no Android app to build. Link the app’s Expo or Android project in Code, then run again.");
        }
        let (docker, context) = container::context(&path)?;
        (docker, Some(context))
    } else {
        (
            environment::program()
                .ok_or("Install the local Maestro CLI before running iOS device tests.")?,
            None,
        )
    };
    if device.platform != "android" {
        apps::check(
            &path,
            device,
            &selected,
            &AtomicBool::new(false),
            Some(&lease),
        )?
        .require_installed()?;
    }
    let mut random = [0; 16];
    getrandom::fill(&mut random).map_err(|_| "Could not create the Maestro run identifier.")?;
    let id: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let run = Run {
        maestro: Some(RunDetails {
            flow_id: request.flow_id.clone(),
            files: request.files.clone(),
            device_id: request.device_id.clone(),
            platform: Some(device.platform.clone()),
            phase: (device.platform == "android").then(|| "preparing".into()),
            artifacts: vec![],
            probe: probes.is_some(),
        }),
        partial: false,
        id: id.clone(),
        repository_id: repository,
        profile: profile(&request, &device.platform, probes.is_some()),
        branch: status.branch,
        commit: status.head,
        state: "preparing".into(),
        started_at: now(),
        finished_at: None,
        exit_code: None,
        log: String::new(),
        message: None,
        tests: vec![],
        coverage: None,
        docker_context,
    };
    let cancel = store.reserve(run.clone())?;
    let saved = run.clone();
    std::thread::spawn(move || {
        let result = execute(
            &store,
            &saved,
            &program,
            &path,
            request.timeout_seconds,
            &cancel,
            &lease,
            probes.as_ref(),
        );
        if let Err(message) = result {
            let _ = store.update(&saved.id, true, |run| {
                run.state = if cancel.load(Ordering::Relaxed) {
                    "cancelled"
                } else {
                    "failed"
                }
                .into();
                run.finished_at = Some(now());
                run.message = Some(message.into());
            });
        }
        store.release(&saved.id);
    });
    Ok(run)
}
fn profile(request: &Request, platform: &str, probe: bool) -> Profile {
    let mut files = request.files.clone();
    files.sort();
    Profile {
        id: if probe {
            format!("probe:{platform}")
        } else {
            format!(
                "maestro:{platform}:{}:{}",
                request.device_id,
                files.join("|")
            )
        },
        name: if probe { "Probe run" } else { "Maestro" }.into(),
        kind: "e2e".into(),
        command: format!(
            "maestro --device {} test {}",
            request.device_id,
            request.files.join(" ")
        ),
        directory: ".".into(),
        report_path: "report.xml".into(),
        coverage_path: String::new(),
    }
}
fn output_directory(store: &Store, id: &str) -> Result<PathBuf> {
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid Maestro run identifier.");
    }
    let root = store.artifact_root();
    fs::create_dir_all(&root).map_err(|_| "Could not create Maestro artifact storage.")?;
    let mut path = root;
    for part in [".inlark", "qa", "media", id] {
        path.push(part);
        if path.exists() {
            let metadata = fs::symlink_metadata(&path)
                .map_err(|_| "Could not inspect Maestro artifact storage.")?;
            if !metadata.is_dir() || metadata.file_type().is_symlink() {
                return Err("Maestro artifact folders must be ordinary directories.");
            }
        } else {
            fs::create_dir(&path).map_err(|_| "Could not create Maestro artifact storage.")?;
        }
    }
    Ok(path)
}
fn artifacts(root: &Path, output: &Path) -> Vec<Evidence> {
    fn visit(
        root: &Path,
        directory: &Path,
        depth: usize,
        visited: &mut usize,
        result: &mut Vec<Evidence>,
    ) {
        if depth > 10 || result.len() >= 8 {
            return;
        }
        let Ok(entries) = fs::read_dir(directory) else {
            return;
        };
        let mut entries: Vec<_> = entries.flatten().take(2000).collect();
        entries.sort_by_key(|entry| {
            (
                !entry
                    .file_name()
                    .to_string_lossy()
                    .to_lowercase()
                    .contains("fail"),
                entry.file_name(),
            )
        });
        for entry in entries {
            *visited += 1;
            if *visited > 4000 || result.len() >= 8 {
                return;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                visit(root, &entry.path(), depth + 1, visited, result);
                continue;
            }
            if !kind.is_file() {
                continue;
            }
            let path = entry.path();
            let extension = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            let (kind, limit) = match extension {
                "png" | "jpg" | "jpeg" | "webp" => ("image", 8 * 1024 * 1024),
                "mp4" | "webm" => ("video", 32 * 1024 * 1024),
                _ => continue,
            };
            let Ok(meta) = path.metadata() else {
                continue;
            };
            if meta.len() > limit || meta.len() < 8 {
                continue;
            }
            let Ok(file) = path.strip_prefix(root) else {
                continue;
            };
            let file = file.to_string_lossy().replace('\\', "/");
            let item = Evidence {
                kind: kind.into(),
                file,
                caption: format!(
                    "{} · {}",
                    if kind == "image" {
                        "Run screenshot"
                    } else {
                        "Run recording"
                    },
                    entry.file_name().to_string_lossy()
                )
                .chars()
                .take(300)
                .collect(),
            };
            if !evidence::valid(std::slice::from_ref(&item))
                || flows::artifact(root, &item.file).is_err()
            {
                continue;
            }
            let mut header = [0; 12];
            let Ok(mut reader) = fs::File::open(&path) else {
                continue;
            };
            let Ok(count) = reader.read(&mut header) else {
                continue;
            };
            let valid = match extension {
                "png" => header.starts_with(b"\x89PNG\r\n\x1a\n"),
                "jpg" | "jpeg" => header.starts_with(&[0xff, 0xd8, 0xff]),
                "webp" => header.starts_with(b"RIFF") && &header[8..12] == b"WEBP",
                "mp4" => count >= 8 && &header[4..8] == b"ftyp",
                "webm" => header.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]),
                _ => false,
            };
            if valid {
                result.push(item);
            }
        }
    }
    let mut result = vec![];
    visit(root, output, 0, &mut 0, &mut result);
    result
}
fn execute(
    store: &Store,
    run: &Run,
    program: &Path,
    root: &Path,
    timeout: u64,
    cancel: &AtomicBool,
    lease: &fs::File,
    probes: Option<&Probes>,
) -> Result<()> {
    let details = run
        .maestro
        .as_ref()
        .ok_or("Missing Maestro run metadata.")?;
    let scripts = environment::scripts(root)?;
    let output = output_directory(store, &run.id)?;
    let report = output.join("report.xml");
    // Each native run owns a new directory. Never import a previous execution's report.
    if report.exists() {
        return Err("This Maestro run output already exists. Start a new run.");
    }
    let result = if details.platform.as_deref() == Some("android") {
        container::execute(
            root,
            details,
            &run.id,
            run.docker_context
                .as_deref()
                .ok_or("Missing Android Docker context.")?,
            &output,
            timeout,
            cancel,
            probes,
            |phase| {
                store.update(&run.id, true, |run| {
                    if run.state != "cancelling" {
                        run.state = if phase == "testing" {
                            "running"
                        } else {
                            "building"
                        }
                        .into();
                    }
                    if let Some(details) = &mut run.maestro {
                        details.phase = Some(phase.into());
                    }
                })
            },
            |chunk| store.append(&run.id, chunk),
        )
    } else {
        if cancel.load(Ordering::Relaxed) {
            return Err("Check cancelled.");
        }
        store.update(&run.id, true, |r| {
            if r.state != "cancelling" {
                r.state = "running".into();
            }
            if let Some(details) = &mut r.maestro {
                details.phase = Some("testing".into());
            }
        })?;
        process::invoke_maestro(
            program,
            &arguments(&details.device_id, &details.files, &output),
            root,
            Duration::from_secs(timeout),
            cancel,
            Some(lease),
            |line| store.append(&run.id, line),
        )
    };
    let captured = artifacts(&store.artifact_root(), &output);
    let parsed: Result<Vec<TestCase>> = (|| {
        if !report.exists() {
            return Err(
                "Maestro did not produce a JUnit report. Review Output and the Java/device setup.",
            );
        }
        let relative = report
            .strip_prefix(store.artifact_root())
            .map_err(|_| "Invalid Maestro report path.")?
            .to_string_lossy()
            .replace('\\', "/");
        let path = flows::artifact(&store.artifact_root(), &relative)?;
        let mut bytes = vec![];
        fs::File::open(path)
            .and_then(|f| f.take(2 * 1024 * 1024 + 1).read_to_end(&mut bytes))
            .map_err(|_| "Maestro did not produce a readable JUnit report. Review its output.")?;
        let mut tests = junit::parse(&bytes)?;
        junit::bind_files(&mut tests, &details.files, &scripts);
        Ok(tests)
    })();
    store.update(&run.id, true, |r| {
        if let Some(details) = &mut r.maestro {
            details.artifacts = captured;
        }
        let code = result.as_ref().ok().map(|out| out.code);
        r.exit_code = code;
        if let Ok(tests) = &parsed {
            r.tests = tests.clone();
        }
        let complete = parsed.is_ok() && !r.tests.is_empty() && details.files.iter().all(|file| r.tests.iter().any(|test| &test.file == file));
        r.partial = !complete || r.tests.iter().any(|test| test.state == "skipped");
        r.state = if cancel.load(Ordering::Relaxed) {
            "cancelled"
        } else if code == Some(0)
            && complete
            && !r.partial
            && r.tests.iter().any(|test| test.state == "passed")
            && r.tests.iter().all(|test| test.state != "failed")
        {
            "passed"
        } else {
            "failed"
        }
        .into();
        r.finished_at = Some(now());
        let unreached = r.tests.iter().filter(|test| test.state == "skipped").count();
        let crashed = r.tests.iter().filter(|test| test.state == "failed").count();
        // A probe that could not reach its screen is inconclusive (`partial`), not a failure.
        if details.probe && !cancel.load(Ordering::Relaxed) && complete && crashed == 0
            && r.tests.iter().any(|test| test.state == "passed")
        {
            r.state = "passed".into();
        }
        r.message = if details.probe && complete && parsed.is_ok() {
            Some(format!(
                "{crashed} of {} probes crashed the app; {unreached} could not finish and prove nothing.",
                r.tests.len()
            ))
        } else if let Err(message) = result {
            Some(message.into())
        } else if let Err(message) = parsed {
            Some(message.into())
        } else if !complete {
            Some("Maestro did not report every selected YAML flow. This run is partial; no full pass was recorded.".into())
        } else if r.tests.iter().all(|test| test.state == "skipped") {
            Some("All reported Maestro tests were skipped. No user flow was verified.".into())
        } else {
            None
        };
    })
}

pub fn evidence(store: &Store, repository: &str, id: &str, index: usize) -> Result<String> {
    let runs = store.list(repository)?;
    let item = runs
        .iter()
        .find(|run| run.id == id)
        .and_then(|run| run.maestro.as_ref())
        .and_then(|details| details.artifacts.get(index))
        .ok_or("This Maestro run has no matching visual evidence.")?;
    evidence::read(&store.artifact_root(), item)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn argv_is_local_device_scoped_and_never_uses_a_shell_or_cloud() {
        let args = arguments(
            "fixture-device",
            &[".maestro/onboarding.yaml".into()],
            Path::new("/tmp/path with spaces/run"),
        );
        assert_eq!(
            &args[..4],
            ["--no-ansi", "--device", "fixture-device", "test"]
        );
        assert!(args.contains(&"junit".to_owned()));
        assert!(args.contains(&"/tmp/path with spaces/run/report.xml".to_owned()));
        assert!(!args
            .iter()
            .any(|arg| matches!(arg.as_str(), "cloud" | "record" | "sh" | "-c")));
        let invalid = Request {
            flow_id: None,
            files: vec![".maestro/../../escape.yaml".into()],
            device_id: "fixture-device".into(),
            timeout_seconds: 900,
        };
        assert!(validate(&invalid).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn failed_local_run_imports_junit_and_actual_screenshot() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join("profile"));
        let root = dir.path().join("repo");
        fs::create_dir_all(&root).unwrap();
        let program = dir.path().join("fixture-maestro");
        fs::write(&program, "#!/bin/sh\nwhile [ $# -gt 0 ]; do case \"$1\" in --output) report=$2; shift 2;; --test-output-dir) artifacts=$2; shift 2;; *) shift;; esac; done\nprintf '%s' '<testsuite><testcase name=\"Save progress\"><failure message=\"Expected success\">Save failed</failure></testcase></testsuite>' > \"$report\"\nprintf '\\211PNG\\r\\n\\032\\nfixture' > \"$artifacts/failure.png\"\nexit 1\n").unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        let run = Run {
            maestro: Some(RunDetails {
                flow_id: Some("save-progress".into()),
                files: vec![".maestro/save.yaml".into()],
                device_id: "fixture-device".into(),
                platform: Some("ios".into()),
                phase: None,
                artifacts: vec![],
                probe: false,
            }),
            partial: false,
            id: "11111111111111111111111111111111".into(),
            repository_id: "repo".into(),
            profile: Profile {
                id: "maestro".into(),
                name: "Maestro".into(),
                kind: "e2e".into(),
                command: "fixture".into(),
                directory: ".".into(),
                report_path: "report.xml".into(),
                coverage_path: "".into(),
            },
            branch: Some("main".into()),
            commit: Some("revision".into()),
            state: "preparing".into(),
            started_at: now(),
            finished_at: None,
            exit_code: None,
            log: "".into(),
            message: None,
            tests: vec![],
            coverage: None,
            docker_context: None,
        };
        let cancel = store.reserve(run.clone()).unwrap();
        let lease = fs::File::create(dir.path().join("lease")).unwrap();
        execute(&store, &run, &program, &root, 30, &cancel, &lease, None).unwrap();
        let saved = store.list("repo").unwrap().remove(0);
        assert_eq!(saved.state, "failed");
        assert_eq!(saved.tests.len(), 1);
        assert_eq!(saved.tests[0].state, "failed");
        assert_eq!(saved.maestro.as_ref().unwrap().artifacts.len(), 1);
        assert!(evidence(&store, "repo", &run.id, 0)
            .unwrap()
            .starts_with("data:image/png;base64,"));
        assert!(evidence(&store, "other-repo", &run.id, 0).is_err());
        store.release(&run.id);

        fs::create_dir_all(root.join(".maestro")).unwrap();
        fs::write(
            root.join(".maestro/save.yaml"),
            "appId: fixture\nname: Save progress\n---\n- launchApp\n",
        )
        .unwrap();
        fs::write(
            root.join(".maestro/relaunch.yaml"),
            "appId: fixture\nname: Relaunch\n---\n- launchApp\n",
        )
        .unwrap();
        let script = fs::read_to_string(&program)
            .unwrap()
            .replace(
                "<failure message=\"Expected success\">Save failed</failure>",
                "",
            )
            .replace("exit 1", "exit 0");
        fs::write(&program, script).unwrap();
        let mut incomplete = run.clone();
        incomplete.id = "22222222222222222222222222222222".into();
        incomplete.maestro.as_mut().unwrap().files =
            vec![".maestro/save.yaml".into(), ".maestro/relaunch.yaml".into()];
        let cancel = store.reserve(incomplete.clone()).unwrap();
        execute(
            &store,
            &incomplete,
            &program,
            &root,
            30,
            &cancel,
            &lease,
            None,
        )
        .unwrap();
        let saved = store.list("repo").unwrap().remove(0);
        assert_eq!(saved.exit_code, Some(0));
        assert_eq!(saved.tests[0].file, ".maestro/save.yaml");
        assert!(saved.partial);
        assert_ne!(saved.state, "passed");
        assert!(saved.message.unwrap().contains("every selected YAML"));
        store.release(&incomplete.id);
    }
}
