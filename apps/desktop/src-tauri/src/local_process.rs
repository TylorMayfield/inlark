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
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Could not start the local tool.")?;
    let (sender, receiver) = mpsc::channel();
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
        thread::spawn(move || {
            let mut data = Vec::new();
            let result = reader
                .take(OUTPUT_MAX + 1)
                .read_to_end(&mut data)
                .map(|_| data);
            let _ = sender.send((stream, result));
        });
    }
    drop(sender);
    let mut stdin = child.stdin.take().unwrap();
    let input = input.to_owned();
    thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });
    let deadline = Instant::now() + timeout;
    let mut result = [None, None];
    let outcome = loop {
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
