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
/// The only host executable used by checks is the installed Docker CLI. Commands run inside its container.
pub fn invoke(
    docker: &Path,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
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
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    if let Ok(paths) = std::env::join_paths(crate::local_tools::search_directories()) {
        command.env("PATH", paths);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Could not start Docker. Check its installation and try again.")?;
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
                    if bytes.len() + chunk.len() > 8 * 1024 * 1024 + 65536 {
                        break Err("Docker returned more output than the supported limit.");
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
                .map_err(|_| "Could not check the Docker process.")?;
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
            break Err("The container check timed out. Increase its timeout in Test settings or adjust the command.");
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
