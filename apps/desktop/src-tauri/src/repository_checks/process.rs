use super::model::*;
use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
pub struct Output {
    pub code: i32,
    pub text: String,
    pub bytes: Vec<u8>,
}
/// Container checks use the installed Docker CLI; device checks use a fixed local tool invocation.
pub fn invoke(
    docker: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
    log: impl FnMut(&str),
) -> Result<Output> {
    invoke_tool(docker, args, cwd, timeout, cancel, false, None, &[], log)
}
/// Bounded binary Docker exports may contain current-run screenshots and videos.
pub(super) fn invoke_export(
    docker: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    log: impl FnMut(&str),
) -> Result<Output> {
    invoke_bounded(
        docker,
        args,
        cwd,
        timeout,
        &AtomicBool::new(false),
        false,
        None,
        &[],
        96 * 1024 * 1024,
        log,
    )
}
pub fn invoke_maestro(
    program: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
    lease: Option<&std::fs::File>,
    log: impl FnMut(&str),
) -> Result<Output> {
    invoke_tool(program, args, cwd, timeout, cancel, true, lease, &[], log)
}
#[cfg(test)]
pub fn invoke_android_build(
    program: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
    lease: &std::fs::File,
    java_home: Option<&Path>,
    log: impl FnMut(&str),
) -> Result<Output> {
    let java_home = java_home.map(|home| home.to_string_lossy());
    let mut environment = vec![
        ("EXPO_NO_TELEMETRY", "1"),
        ("EXPO_NO_GIT_STATUS", "1"),
        ("DO_NOT_TRACK", "1"),
        ("npm_config_audit", "false"),
        ("npm_config_fund", "false"),
    ];
    if let Some(home) = &java_home {
        environment.push(("JAVA_HOME", home.as_ref()));
    }
    invoke_tool(
        program,
        args,
        cwd,
        timeout,
        cancel,
        true,
        Some(lease),
        &environment,
        log,
    )
}
fn invoke_tool(
    docker: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
    device: bool,
    lease: Option<&std::fs::File>,
    environment: &[(&str, &str)],
    mut log: impl FnMut(&str),
) -> Result<Output> {
    invoke_bounded(
        docker,
        args,
        cwd,
        timeout,
        cancel,
        device,
        lease,
        environment,
        8 * 1024 * 1024 + 65536,
        &mut log,
    )
}
fn invoke_bounded(
    docker: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
    device: bool,
    lease: Option<&std::fs::File>,
    environment: &[(&str, &str)],
    limit: usize,
    mut log: impl FnMut(&str),
) -> Result<Output> {
    if cancel.load(Ordering::Relaxed) {
        return Err("Check cancelled.");
    }
    let mut command = Command::new(docker);
    command
        .args(args)
        .current_dir(cwd)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for key in [
        "HOME",
        "USERPROFILE",
        "SystemRoot",
        "WINDIR",
        "TEMP",
        "TMP",
        "TMPDIR",
        "APPDATA",
        "LOCALAPPDATA",
        "DOCKER_CONFIG",
    ] {
        if device && key == "DOCKER_CONFIG" {
            continue;
        }
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    let mut paths = crate::local_tools::search_directories();
    if device {
        for key in [
            "JAVA_HOME",
            "ANDROID_USER_HOME",
            "ANDROID_EMULATOR_HOME",
            "ANDROID_AVD_HOME",
            "ADB_SERVER_SOCKET",
            "DEVELOPER_DIR",
        ] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        command
            .env("MAESTRO_CLI_NO_ANALYTICS", "true")
            // Maestro requires Java 17+, which supports native access. Scope this to its launcher.
            .env("MAESTRO_OPTS", "--enable-native-access=ALL-UNNAMED")
            .env("CI", "true")
            .env("NO_COLOR", "1");
        if let Some(sdk) = super::android::sdk() {
            sdk.configure(&mut command, &mut paths);
        }
    }
    if let Some((_, home)) = environment.iter().find(|(key, _)| *key == "JAVA_HOME") {
        // Gradle and its native child tools must resolve the same selected Java runtime.
        paths.insert(0, Path::new(home).join("bin"));
    }
    if let Ok(paths) = std::env::join_paths(paths) {
        command.env("PATH", paths);
    }
    command.envs(environment.iter().copied());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
        if let Some(lease) = lease {
            use std::os::fd::AsRawFd;
            let fd = lease.as_raw_fd();
            unsafe {
                command.pre_exec(move || {
                    let flags = libc::fcntl(fd, libc::F_GETFD);
                    if flags < 0 || libc::fcntl(fd, libc::F_SETFD, flags & !libc::FD_CLOEXEC) < 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                    Ok(())
                });
            }
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000 | if lease.is_some() { 0x00000004 } else { 0 });
    }
    #[cfg(windows)]
    let job = if lease.is_some() {
        Some(crate::local_process_windows::Job::new()?)
    } else {
        None
    };
    let mut child = command.spawn().map_err(|_| {
        if device {
            "Could not start the local device tool. Check Maestro, Java, and the device runtime."
        } else {
            "Could not start Docker. Check its installation and try again."
        }
    })?;
    #[cfg(windows)]
    if let Some(job) = &job {
        if let Err(error) = job.start(&child) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
    }
    let (sender, receiver) = mpsc::sync_channel::<(usize, Vec<u8>)>(32);
    for (stream, reader) in [
        Box::new(child.stdout.take().unwrap()) as Box<dyn Read + Send>,
        Box::new(child.stderr.take().unwrap()) as Box<dyn Read + Send>,
    ]
    .into_iter()
    .enumerate()
    {
        let sender = sender.clone();
        thread::spawn(move || {
            let mut reader = reader;
            let mut buffer = [0; 4096];
            while let Ok(n) = reader.read(&mut buffer) {
                if n == 0 {
                    break;
                }
                if sender.send((stream, buffer[..n].to_vec())).is_err() {
                    break;
                }
            }
        });
    }
    drop(sender);
    let start = Instant::now();
    let mut bytes = Vec::new();
    let mut ended = None;
    let mut closed = false;
    let outcome = loop {
        match receiver.recv_timeout(Duration::from_millis(40)) {
            Ok((stream, chunk)) => {
                log(&String::from_utf8_lossy(&chunk));
                if stream == 0 {
                    if bytes.len() + chunk.len() > limit {
                        break Err("The test tool returned more output than the supported limit.");
                    }
                    bytes.extend_from_slice(&chunk);
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => closed = true,
            _ => {}
        }
        if ended.is_none() {
            ended = child
                .try_wait()
                .map_err(|_| "Could not check the test process.")?;
        }
        if let Some(status) = ended {
            if closed {
                break Ok(Output {
                    code: status.code().unwrap_or(-1),
                    text: String::from_utf8_lossy(&bytes).into_owned(),
                    bytes,
                });
            }
        }
        if cancel.load(Ordering::Relaxed) {
            break Err("Check cancelled.");
        }
        if start.elapsed() > timeout {
            break Err(if device {
                "The Maestro run timed out. Review the device and flow, or increase the time limit."
            } else {
                "The container check timed out. Increase its timeout in Test settings or adjust the command."
            });
        }
    };
    if outcome.is_err() {
        #[cfg(unix)]
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGKILL);
        }
        let _ = child.kill();
        let _ = child.wait();
    }
    outcome
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{collections::HashMap, fs, os::unix::fs::PermissionsExt};

    #[test]
    fn android_build_scopes_java_home_and_path_to_the_selected_jdk() {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("Selected JDK with spaces");
        fs::create_dir_all(home.join("bin")).unwrap();
        let java = home.join("bin/java");
        fs::write(&java, "#!/bin/sh\nprintf 'selected-17\\n'\n").unwrap();
        fs::set_permissions(&java, fs::Permissions::from_mode(0o700)).unwrap();
        let program = root.path().join("fixture-build");
        fs::write(&program, "#!/bin/sh\nprintf 'home=%s\\njava=%s\\n' \"$JAVA_HOME\" \"$(command -v java)\"\njava -version\n").unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
        let lease = fs::File::create(root.path().join("lease")).unwrap();
        let previous = std::env::var_os("JAVA_HOME");
        let output = invoke_android_build(
            &program,
            &[],
            root.path(),
            Duration::from_secs(5),
            &AtomicBool::new(false),
            &lease,
            Some(&home),
            |_| {},
        )
        .unwrap();
        assert_eq!(output.code, 0);
        assert_eq!(
            output.text,
            format!(
                "home={}\njava={}\nselected-17\n",
                home.display(),
                java.display()
            )
        );
        assert_eq!(std::env::var_os("JAVA_HOME"), previous);
        let output = invoke_maestro(
            Path::new("/bin/sh"),
            &["-c".into(), "printf '%s' \"$JAVA_HOME\"".into()],
            root.path(),
            Duration::from_secs(5),
            &AtomicBool::new(false),
            None,
            |_| {},
        )
        .unwrap();
        assert_eq!(output.text, previous.unwrap_or_default().to_string_lossy());
    }

    #[test]
    fn device_process_receives_sdk_and_native_access_without_affecting_container_checks() {
        let root = tempfile::tempdir().unwrap();
        let program = root.path().join("fixture-tool");
        fs::write(&program, "#!/bin/sh\nprintf 'android=%s\\nlegacy=%s\\nopts=%s\\nanalytics=%s\\npath=%s\\n' \"$ANDROID_HOME\" \"$ANDROID_SDK_ROOT\" \"$MAESTRO_OPTS\" \"$MAESTRO_CLI_NO_ANALYTICS\" \"$PATH\"\n").unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
        for device in [true, false] {
            let output = invoke_tool(
                &program,
                &[],
                root.path(),
                Duration::from_secs(5),
                &AtomicBool::new(false),
                device,
                None,
                &[],
                |_| {},
            )
            .unwrap();
            assert_eq!(output.code, 0);
            let values: HashMap<_, _> = output
                .text
                .lines()
                .filter_map(|line| line.split_once('='))
                .collect();
            assert_eq!(
                values["opts"],
                if device {
                    "--enable-native-access=ALL-UNNAMED"
                } else {
                    ""
                }
            );
            assert_eq!(values["analytics"], if device { "true" } else { "" });
            if device {
                if let Some(sdk) = super::super::android::sdk() {
                    assert_eq!(Path::new(values["android"]), sdk.root);
                    assert_eq!(values["android"], values["legacy"]);
                    assert_eq!(
                        std::env::split_paths(values["path"]).next(),
                        Some(sdk.root.join("platform-tools"))
                    );
                }
            } else {
                assert_eq!(values["android"], "");
                assert_eq!(values["legacy"], "");
            }
        }
    }
}
