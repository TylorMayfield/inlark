use super::{model::*, process, reports, snapshot, store::Store};
use crate::local_tools::{find_tool, Tool};
use inlark_tauri_preview::repository_worktree::Worktrees;
use std::{
    fs,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
fn args(values: &[&str]) -> Vec<String> {
    values.iter().map(|s| s.to_string()).collect()
}
pub fn local_context(docker: &Path, cwd: &Path) -> Result<String> {
    let cancelled = AtomicBool::new(false);
    let selected = crate::docker::check_context()?;
    let context = selected.as_str();
    if context.is_empty()
        || context.len() > 200
        || !context
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.+-".contains(&b))
        || context.starts_with('-')
    {
        return Err("Choose a valid local Docker context, then try again.");
    }
    let inspected = process::invoke(
        docker,
        &args(&[
            "context",
            "inspect",
            context,
            "--format",
            "{{.Endpoints.docker.Host}}",
        ]),
        cwd,
        Duration::from_secs(8),
        &cancelled,
        |_| {},
    )?;
    if inspected.code != 0
        || !(inspected.text.trim().starts_with("unix://")
            || inspected.text.trim().starts_with("npipe://"))
    {
        return Err("Checks require a local Docker context. Remote daemons are not used for repository snapshots.");
    }
    Ok(context.to_owned())
}
pub fn container_args(name: &str, image: &str, profile: &Profile, network: bool) -> Vec<String> {
    let directory = if profile.directory == "." {
        "/workspace".to_owned()
    } else {
        format!("/workspace/{}", profile.directory)
    };
    let mut values = args(&[
        "container",
        "create",
        "--name",
        name,
        "--label",
        "com.inlark.check=true",
        "--cpus",
        "2",
        "--memory",
        "2g",
        "--pids-limit",
        "512",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--init",
        "--workdir",
        &directory,
        "--env",
        "CI=true",
        "--env",
        "EXPO_NO_TELEMETRY=1",
        "--env",
        "DO_NOT_TRACK=1",
        "--env",
        "NO_COLOR=1",
        "--entrypoint",
        "/bin/sh",
    ]);
    if !network {
        values.extend(args(&["--network", "none"]));
    }
    // Reports baked into an image or copied from an earlier run cannot become fresh results.
    let quote = |value: &str| format!("'{}'", value.replace('\'', "'\\''"));
    let reports: Vec<_> = [&profile.report_path, &profile.coverage_path]
        .into_iter()
        .filter(|s| !s.is_empty())
        .map(|s| quote(s))
        .collect();
    let command = if reports.is_empty() {
        profile.command.clone()
    } else {
        format!(
            "rm -f -- {} && (\n{}\n)",
            reports.join(" "),
            profile.command
        )
    };
    values.extend(args(&[image, "-lc", &command]));
    values
}
pub fn start(
    store: Arc<Store>,
    local: Arc<Worktrees>,
    repository: String,
    profile_id: String,
) -> Result<Run> {
    let (path, status, lease) = local.reserve_check_snapshot(&repository)?;
    let config = store
        .configuration(&repository)?
        .unwrap_or_else(|| super::defaults(&path));
    config.validate()?;
    let profile = config
        .profiles
        .iter()
        .find(|p| p.id == profile_id)
        .cloned()
        .ok_or("Choose a saved check before running it.")?;
    snapshot::inside(&path, &config.dockerfile).map_err(|_| {
        "Create the test Dockerfile first, using Setup with Codex or the Node starter."
    })?;
    let docker = find_tool(Tool::Docker)
        .ok_or("Install Docker in Settings → Tools before running checks.")?;
    let context = local_context(&docker, &path)?;
    let mut random = [0; 16];
    getrandom::fill(&mut random).map_err(|_| "Could not create the run identifier.")?;
    let run = Run {
        maestro: None,
        partial: false,
        id: random.iter().map(|b| format!("{b:02x}")).collect(),
        repository_id: repository,
        profile,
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
        docker_context: Some(context.clone()),
    };
    let cancel = store.reserve(run.clone())?;
    let task = run.clone();
    std::thread::spawn(move || {
        let outcome = execute(
            &store, &task, &docker, &context, &path, &config, &cancel, lease,
        );
        if let Err(error) = outcome {
            let _ = store.update(&task.id, true, |r| {
                r.state = if cancel.load(Ordering::Relaxed) {
                    "cancelled"
                } else {
                    "failed"
                }
                .into();
                r.finished_at = Some(now());
                r.message = Some(error.into());
                r.log.push_str(&format!("\n{error}\n"));
            });
            cleanup_interrupted(&context, &task.id);
        }
        store.release(&task.id);
    });
    Ok(run)
}
fn execute(
    store: &Store,
    run: &Run,
    docker: &Path,
    context: &str,
    path: &Path,
    config: &Configuration,
    cancel: &AtomicBool,
    lease: fs::File,
) -> Result<()> {
    let temp =
        tempfile::tempdir().map_err(|_| "Could not prepare a private container snapshot.")?;
    let root = temp.path().join("source");
    fs::create_dir(&root).map_err(|_| "Could not prepare a private container snapshot.")?;
    store.append(&run.id, "Preparing the container snapshot…\n");
    snapshot::copy_for_build(path, &root, &config.dockerfile, |text| {
        store.append(&run.id, text)
    })?;
    drop(lease);
    let call = |values: &[String], timeout: Duration, report: bool| {
        let mut fixed = args(&["--context", context]);
        fixed.extend_from_slice(values);
        process::invoke(docker, &fixed, temp.path(), timeout, cancel, |text| {
            if report {
                store.append(&run.id, text);
            }
        })
    };
    store.update(&run.id, true, |r| r.state = "building".into())?;
    store.append(
        &run.id,
        "Building the test image from a private copy of the current working files.\n",
    );
    let image = format!("inlark-check:{}", run.id);
    let name = format!("inlark-check-{}", run.id);
    let build = call(
        &args(&[
            "build",
            "--label",
            "com.inlark.check=true",
            "--tag",
            &image,
            "--file",
            root.join(&config.dockerfile)
                .to_str()
                .ok_or("The Dockerfile path is not supported.")?,
            root.to_str().ok_or("The snapshot path is not supported.")?,
        ]),
        Duration::from_secs(config.timeout_seconds),
        true,
    )?;
    if build.code != 0 {
        return Err("Docker could not build the test image. Review the build output or ask Codex to fix the Dockerfile.");
    }
    let result = (|| {
        let created = call(
            &container_args(&name, &image, &run.profile, config.allow_network),
            Duration::from_secs(20),
            false,
        )?;
        if created.code != 0 {
            return Err(
                "Docker could not create the test container. Check Docker and the test image.",
            );
        }
        store.update(&run.id, true, |r| r.state = "running".into())?;
        store.append(&run.id, &format!("\n$ {}\n", run.profile.command));
        let output = call(
            &args(&["container", "start", "--attach", &name]),
            Duration::from_secs(config.timeout_seconds),
            true,
        )?;
        // Docker attach normally returns the container's exit code; inspect is authoritative.
        let inspected = call(
            &args(&[
                "container",
                "inspect",
                &name,
                "--format",
                "{{.State.ExitCode}}",
            ]),
            Duration::from_secs(10),
            false,
        )?;
        let exit = if inspected.code == 0 {
            inspected.text.trim().parse::<i32>().unwrap_or(output.code)
        } else {
            output.code
        };
        let report = copy_report(
            &call,
            &name,
            &run.profile.directory,
            &run.profile.report_path,
        );
        let coverage = copy_report(
            &call,
            &name,
            &run.profile.directory,
            &run.profile.coverage_path,
        );
        store.update(&run.id,true,|r|{
            r.state=if exit==0{"passed"}else{"failed"}.into();r.exit_code=Some(exit);r.finished_at=Some(now());
            if let Some(value)=report{r.tests=reports::test_cases(&value);r.partial=reports::test_count(&value)>r.tests.len();if r.partial{r.message=Some("This report has more results than can be displayed. Feature evidence is incomplete.".into());}}
            if let Some(value)=coverage{r.coverage=reports::coverage(&value);}
            if r.tests.is_empty() && r.profile.kind!="diagnostic" {r.message=Some("The command finished. No supported JSON test report was produced; its exit code and output are shown below.".into());}
        })?;
        Ok(())
    })();
    // Cancellation also removes the managed container; the user's own containers are never touched.
    let cleanup_cancel = AtomicBool::new(false);
    let cleanup = |a: Vec<String>| {
        let mut fixed = args(&["--context", context]);
        fixed.extend(a);
        let _ = process::invoke(
            docker,
            &fixed,
            temp.path(),
            Duration::from_secs(20),
            &cleanup_cancel,
            |_| {},
        );
    };
    cleanup(args(&["container", "rm", "--force", &name]));
    cleanup(args(&["image", "rm", &image]));
    result
}
fn copy_report(
    call: &impl Fn(&[String], Duration, bool) -> Result<process::Output>,
    container: &str,
    directory: &str,
    report: &str,
) -> Option<serde_json::Value> {
    if report.is_empty() {
        return None;
    }
    let location = if directory == "." {
        format!("/workspace/{report}")
    } else {
        format!("/workspace/{directory}/{report}")
    };
    let output = call(
        &args(&["container", "cp", &format!("{container}:{location}"), "-"]),
        Duration::from_secs(15),
        false,
    )
    .ok()?;
    if output.code != 0 {
        return None;
    }
    report_archive(&output.bytes)
}
/// Read bounded JSON directly from Docker's tar stream. Never extract container paths on the host.
pub fn report_archive(bytes: &[u8]) -> Option<serde_json::Value> {
    let mut offset = 0;
    let mut result = None;
    while offset + 512 <= bytes.len() {
        let header = &bytes[offset..offset + 512];
        if header.iter().all(|b| *b == 0) {
            break;
        }
        let size = usize::from_str_radix(
            std::str::from_utf8(&header[124..136])
                .ok()?
                .trim_matches(['\0', ' ']),
            8,
        )
        .ok()?;
        if size > 8 * 1024 * 1024 {
            return None;
        }
        let start = offset.checked_add(512)?;
        let end = start.checked_add(size)?;
        if end > bytes.len() {
            return None;
        }
        match header[156] {
            0 | b'0' => {
                if result.is_some() {
                    return None;
                }
                result = Some(serde_json::from_slice(&bytes[start..end]).ok()?);
            }
            b'x' | b'g' => {}
            _ => return None,
        }
        offset = start.checked_add(size.checked_add(511)? / 512 * 512)?;
    }
    result
}

/// Startup recovery only targets containers bearing our label, in a verified local context.
pub fn cleanup_interrupted(context: &str, id: &str) {
    if id.len() != 32
        || !id.bytes().all(|b| b.is_ascii_hexdigit())
        || context.is_empty()
        || context.starts_with('-')
        || context.len() > 200
        || !context
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.+-".contains(&b))
    {
        return;
    }
    let Some(docker) = find_tool(Tool::Docker) else {
        return;
    };
    let Ok(work) = tempfile::tempdir() else {
        return;
    };
    let cancel = AtomicBool::new(false);
    let call = |values: Vec<String>| {
        process::invoke(
            &docker,
            &values,
            work.path(),
            Duration::from_secs(15),
            &cancel,
            |_| {},
        )
    };
    let Ok(endpoint) = call(args(&[
        "context",
        "inspect",
        context,
        "--format",
        "{{.Endpoints.docker.Host}}",
    ])) else {
        return;
    };
    if endpoint.code != 0
        || !(endpoint.text.trim().starts_with("unix://")
            || endpoint.text.trim().starts_with("npipe://"))
    {
        return;
    }
    let name = format!("inlark-check-{id}");
    if let Ok(label) = call(args(&[
        "--context",
        context,
        "container",
        "inspect",
        &name,
        "--format",
        "{{index .Config.Labels \"com.inlark.check\"}}",
    ])) {
        if label.code == 0 && label.text.trim() == "true" {
            let _ = call(args(&[
                "--context",
                context,
                "container",
                "rm",
                "--force",
                &name,
            ]));
        }
    }
    let image = format!("inlark-check:{id}");
    if let Ok(label) = call(args(&[
        "--context",
        context,
        "image",
        "inspect",
        &image,
        "--format",
        "{{index .Config.Labels \"com.inlark.check\"}}",
    ])) {
        if label.code == 0 && label.text.trim() == "true" {
            let _ = call(args(&["--context", context, "image", "rm", &image]));
        }
    }
}

#[cfg(test)]
mod integration_tests {
    use super::*;

    #[test]
    #[ignore = "requires Docker and INLARK_CHECK_REPOSITORY pointing at a React checkout"]
    fn react_doctor_runs_in_a_private_container_snapshot() {
        let root = std::path::PathBuf::from(
            std::env::var_os("INLARK_CHECK_REPOSITORY").expect("Set INLARK_CHECK_REPOSITORY"),
        );
        let config = super::super::defaults(&root);
        let profile = config
            .profiles
            .iter()
            .find(|p| p.id == "react-doctor")
            .expect("React project")
            .clone();
        let docker = find_tool(Tool::Docker).unwrap();
        let context = local_context(&docker, &root).unwrap();
        let storage = tempfile::tempdir().unwrap();
        let store = Store::new(storage.path().to_owned());
        let mut random = [0; 16];
        getrandom::fill(&mut random).unwrap();
        let run = Run {
            maestro: None,
            partial: false,
            id: random.iter().map(|b| format!("{b:02x}")).collect(),
            repository_id: "integration".into(),
            profile,
            branch: None,
            commit: None,
            state: "preparing".into(),
            started_at: now(),
            finished_at: None,
            exit_code: None,
            log: String::new(),
            message: None,
            tests: vec![],
            coverage: None,
            docker_context: Some(context.clone()),
        };
        let cancel = store.reserve(run.clone()).unwrap();
        let lease = fs::File::create(storage.path().join("snapshot.lock")).unwrap();
        let result = execute(
            &store, &run, &docker, &context, &root, &config, &cancel, lease,
        );
        let saved = store.list("integration").unwrap().remove(0);
        println!("{}", saved.log);
        assert!(result.is_ok(), "{result:?}");
        assert!(
            saved.exit_code.is_some(),
            "React Doctor must actually execute"
        );
        assert!(
            !saved.log.contains("unknown option"),
            "Check profile flags must be supported"
        );
    }
}
