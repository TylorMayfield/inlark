//! Bounded local subprocesses in a private temporary working directory.
use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

pub(crate) struct Workspace(pub(crate) PathBuf);
impl Workspace {
    pub(crate) fn new() -> Result<Self, &'static str> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        for _ in 0..64 {
            let path = env::temp_dir().join(format!(
                "inlark-tool-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            let mut builder = fs::DirBuilder::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            match builder.create(&path) {
                Ok(()) => return Ok(Self(path)),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(_) => break,
            }
        }
        Err("Could not create a private tool workspace.")
    }
}
impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub(crate) struct Output {
    pub(crate) success: bool,
    pub(crate) stdout: String,
    pub(crate) stderr: String,
}
const OUTPUT_MAX: u64 = 256 * 1024;

pub(crate) fn invoke(
    path: &Path,
    args: &[&str],
    input: &str,
    working: &Path,
    timeout: Duration,
) -> Result<Output, &'static str> {
    invoke_with_environment(path, args, input, working, timeout, &[])
}

pub(crate) fn invoke_with_environment(
    path: &Path,
    args: &[&str],
    input: &str,
    working: &Path,
    timeout: Duration,
    extra_environment: &[&str],
) -> Result<Output, &'static str> {
    invoke_inner(
        path,
        args,
        input,
        working,
        timeout,
        extra_environment,
        None,
        None,
    )
}

/// Keep the repository execution lease alive in Unix children. Windows uses a
/// kill-on-close job, attached while the child is suspended, for the same lifetime guarantee.
pub(crate) fn invoke_leased(
    path: &Path,
    args: &[&str],
    input: &str,
    working: &Path,
    timeout: Duration,
    lease: &fs::File,
) -> Result<Output, &'static str> {
    invoke_inner(path, args, input, working, timeout, &[], Some(lease), None)
}

/// Deliver bounded stdout lines on the caller thread while the process is alive.
pub(crate) fn invoke_leased_streamed(
    path: &Path,
    args: &[&str],
    input: &str,
    working: &Path,
    timeout: Duration,
    lease: &fs::File,
    on_line: &mut dyn FnMut(&str) -> Result<(), &'static str>,
) -> Result<Output, &'static str> {
    invoke_inner(
        path,
        args,
        input,
        working,
        timeout,
        &[],
        Some(lease),
        Some(on_line),
    )
}

fn invoke_inner(
    path: &Path,
    args: &[&str],
    input: &str,
    working: &Path,
    timeout: Duration,
    extra_environment: &[&str],
    lease: Option<&fs::File>,
    mut on_line: Option<&mut dyn FnMut(&str) -> Result<(), &'static str>>,
) -> Result<Output, &'static str> {
    let script = path.extension().is_some_and(|ext| ext == "js");
    let program = if script {
        crate::local_tools::find_program("node")
            .ok_or("Node.js is needed to run this installation.")?
    } else {
        path.to_owned()
    };
    let mut command = Command::new(program);
    if script {
        command.arg(path);
    }
    command
        .args(args)
        .current_dir(working)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Preserve only runtime paths and OS helpers; never forward API keys, mail
    // credentials, proxy variables, extension configuration, or agent tokens.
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
        "PROGRAMFILES",
        "ProgramFiles",
        "LANG",
        "LC_ALL",
        "XDG_CONFIG_HOME",
        "XDG_DATA_HOME",
        "XDG_RUNTIME_DIR",
        "DBUS_SESSION_BUS_ADDRESS",
    ] {
        if let Some(v) = env::var_os(key) {
            command.env(key, v);
        }
    }
    for key in extra_environment {
        if let Some(value) = env::var_os(key) {
            command.env(key, value);
        }
    }
    // Strip relative PATH elements (including the current working directory).
    let absolute_paths = crate::local_tools::search_directories();
    if let Ok(path) = env::join_paths(absolute_paths) {
        command.env("PATH", path);
    }
    command
        .env("HOMEBREW_NO_ANALYTICS", "1")
        .env("HOMEBREW_NO_ENV_HINTS", "1")
        .env("NONINTERACTIVE", "1");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000 | if lease.is_some() { 0x00000004 } else { 0 });
        // CREATE_NO_WINDOW | CREATE_SUSPENDED
    }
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
    let job = if lease.is_some() {
        Some(crate::local_process_windows::Job::new()?)
    } else {
        None
    };
    let mut child = command
        .spawn()
        .map_err(|_| "Could not start the local tool.")?;
    #[cfg(windows)]
    if let Some(job) = &job {
        if let Err(error) = job.start(&child) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
    }
    let (sender, receiver) = mpsc::channel();
    let (line_sender, line_receiver) = mpsc::sync_channel(32);
    let streaming = on_line.is_some();
    for (stream, reader) in [
        (
            0,
            Box::new(child.stdout.take().unwrap()) as Box<dyn Read + Send>,
        ),
        (
            1,
            Box::new(child.stderr.take().unwrap()) as Box<dyn Read + Send>,
        ),
    ] {
        let sender = sender.clone();
        let line_sender = line_sender.clone();
        thread::spawn(move || {
            let result = if streaming && stream == 0 {
                // read_until on a capped reader bounds a malformed, unterminated event too.
                use std::io::BufRead;
                let mut reader = std::io::BufReader::new(reader.take(4 * 1024 * 1024 + 1));
                let mut total = 0;
                loop {
                    let mut line = Vec::new();
                    match reader.read_until(b'\n', &mut line) {
                        Ok(0) => break Ok(Vec::new()),
                        Ok(count) => {
                            total += count;
                            if total > 4 * 1024 * 1024 {
                                break Err(std::io::Error::other("Output limit"));
                            }
                            if line_sender
                                .send(String::from_utf8_lossy(&line).into_owned())
                                .is_err()
                            {
                                return;
                            }
                        }
                        Err(error) => break Err(error),
                    }
                }
            } else {
                let mut data = Vec::new();
                reader
                    .take(OUTPUT_MAX + 1)
                    .read_to_end(&mut data)
                    .map(|_| data)
            };
            let _ = sender.send((stream, result));
        });
    }
    drop(sender);
    drop(line_sender);
    let mut stdin = child.stdin.take().unwrap();
    let input = input.to_owned();
    thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });
    let deadline = Instant::now() + timeout;
    let mut result = [None, None];
    let outcome = 'process: loop {
        for line in line_receiver.try_iter() {
            if let Some(callback) = on_line.as_mut() {
                if let Err(error) = callback(&line) {
                    break 'process Err(error);
                }
            }
        }
        for (stream, data) in receiver.try_iter() {
            result[stream] = Some(data);
        }
        if result
            .iter()
            .flatten()
            .any(|r| r.as_ref().map_or(true, |v| v.len() as u64 > OUTPUT_MAX))
        {
            break Err("The local tool exceeded the output limit.");
        }
        match child.try_wait() {
            Ok(Some(status)) if result.iter().all(Option::is_some) => {
                for line in line_receiver.try_iter() {
                    if let Some(callback) = on_line.as_mut() {
                        if let Err(error) = callback(&line) {
                            break 'process Err(error);
                        }
                    }
                }
                let [stdout, stderr] = result.map(|v| v.unwrap().unwrap());
                break Ok(Output {
                    success: status.success(),
                    stdout: String::from_utf8_lossy(&stdout).into_owned(),
                    stderr: String::from_utf8_lossy(&stderr).into_owned(),
                });
            }
            Err(_) => break Err("Could not check the local tool process."),
            _ if Instant::now() >= deadline => break Err("The local tool operation timed out."),
            _ => thread::sleep(Duration::from_millis(25)),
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
mod execution_lease_tests {
    use super::*;
    use inlark_tauri_preview::repository_worktree::execution_lock;
    #[test]
    fn unix_descendants_keep_execution_locked_after_the_caller_releases_it() {
        let root = tempfile::tempdir().unwrap();
        let lease = execution_lock(root.path()).unwrap();
        let output = invoke_leased(
            Path::new("/bin/sh"),
            &["-c", "sleep 1 >/dev/null 2>&1 &"],
            "",
            root.path(),
            Duration::from_secs(3),
            &lease,
        )
        .unwrap();
        assert!(output.success);
        drop(lease);
        assert!(execution_lock(root.path()).is_err());
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            if execution_lock(root.path()).is_ok() {
                break;
            }
            assert!(Instant::now() < deadline);
            thread::sleep(Duration::from_millis(20));
        }
    }
}

#[cfg(all(test, unix))]
mod stream_tests {
    use super::*;
    #[test]
    fn delivers_lines_before_process_exit_and_drains_final_line() {
        let root = tempfile::tempdir().unwrap();
        let lease = inlark_tauri_preview::repository_worktree::execution_lock(root.path()).unwrap();
        let start = Instant::now();
        let mut lines = vec![];
        let output = invoke_leased_streamed(
            Path::new("/bin/sh"),
            &["-c", "printf 'first\\n'; sleep 1; printf 'last'"],
            "",
            root.path(),
            Duration::from_secs(4),
            &lease,
            &mut |line| {
                if lines.is_empty() {
                    assert!(start.elapsed() < Duration::from_millis(850));
                }
                lines.push(line.to_owned());
                Ok(())
            },
        )
        .unwrap();
        assert!(output.success);
        assert_eq!(lines, vec!["first\n", "last"]);
    }
}
