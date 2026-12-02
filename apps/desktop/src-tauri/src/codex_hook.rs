//! The desktop bridge passes only explicit text, never mailbox context.
use serde::Serialize;
use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Mutex, TryLockError,
    },
    thread,
    time::{Duration, Instant},
};

pub struct CodexHook {
    profile: PathBuf,
    operation: Mutex<()>,
}

#[derive(Serialize)]
pub struct Status {
    installed: bool,
    version: Option<String>,
    auth: &'static str,
    update: bool,
}

impl CodexHook {
    pub fn new(profile: PathBuf) -> Self {
        Self {
            profile,
            operation: Mutex::new(()),
        }
    }

    fn preference(&self) -> PathBuf {
        self.profile.join("codex-hook.enabled")
    }

    pub fn enabled(&self) -> Result<bool, &'static str> {
        match fs::read_link(self.preference()) {
            Ok(_) => return Err("Could not read the Codex preference."),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(_) => {}
        }
        match fs::File::open(self.preference()) {
            Ok(file) => {
                let mut setting = String::new();
                file.take(12)
                    .read_to_string(&mut setting)
                    .map_err(|_| "Could not read the Codex preference.")?;
                Ok(setting == "enabled\n")
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(_) => Err("Could not read the Codex preference."),
        }
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, ()>, &'static str> {
        self.operation.try_lock().map_err(|e| match e {
            TryLockError::WouldBlock => "Wait for the current Codex operation to finish.",
            _ => "Codex is unavailable.",
        })
    }

    pub fn set(&self, enabled: bool) -> Result<(), &'static str> {
        let _guard = self.lock()?;
        let path = self.preference();
        if !enabled {
            return match fs::remove_file(path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(_) => Err("Could not disable Codex."),
            };
        }
        fs::create_dir_all(&self.profile).map_err(|_| "Could not open inlark settings.")?;
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(path) {
            Ok(mut file) => file
                .write_all(b"enabled\n")
                .and_then(|_| file.sync_all())
                .map_err(|_| "Could not save the Codex preference."),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && self.enabled()? => Ok(()),
            Err(_) => Err("Could not save the Codex preference."),
        }
    }

    pub fn check(&self) -> Result<Status, &'static str> {
        let _guard = self.lock()?;
        let Some(path) = codex_path() else {
            return Ok(Status {
                installed: false,
                version: None,
                auth: "unchecked",
                update: false,
            });
        };
        status_at(&path)
    }

    pub fn update(&self) -> Result<Status, &'static str> {
        let _guard = self.lock()?;
        let path = codex_path().ok_or("Codex CLI was not found.")?;
        let before = status_at(&path)?;
        if !before.update {
            return Err("In-app updating is unavailable. Use the original Codex installer.");
        }
        let cwd = Workspace::new()?;
        let out = invoke(&path, &["update"], "", &cwd.0, Duration::from_secs(90))?;
        if !out.success {
            return Err(
                "The Codex updater did not confirm success. Check your original installer.",
            );
        }
        status_at(&path)
    }

    pub fn run(&self, prompt: String) -> Result<String, &'static str> {
        let _guard = self.lock()?;
        if !self.enabled()? {
            return Err("Enable Codex in Settings first.");
        }
        let prompt = prompt.trim();
        if prompt.is_empty() || prompt.len() > 4_000 || prompt.contains('\0') {
            return Err("Enter a prompt between 1 and 4,000 bytes.");
        }
        let path = codex_path().ok_or("Codex CLI was not found.")?;
        let cwd = Workspace::new()?;
        let args = [
            "--strict-config", "-a", "never", "--disable", "shell_tool", "--disable", "hooks",
            "--disable", "plugins", "--disable", "apps", "--disable", "browser_use", "--disable", "browser_use_external",
            "--disable", "browser_use_full_cdp_access", "--disable", "computer_use",
            "--disable", "in_app_browser", "--disable", "image_generation", "--disable", "multi_agent",
            "--disable", "multi_agent_v2", "--disable", "skill_search", "--disable", "skill_mcp_dependency_install",
            "--disable", "remote_plugin", "--disable", "unified_exec", "--disable", "unified_exec_tty", "-c", "web_search=\"disabled\"", "-c", "mcp_servers={}",
            "-c", "shell_environment_policy.inherit=\"none\"", "-c",
            "developer_instructions=\"You are a text-only assistant in an isolated inlark command box. Answer only the supplied prompt. You have no mailbox access. Do not access files, run commands, use tools, or take external actions.\"",
            "exec", "--sandbox", "read-only", "--ephemeral", "--ignore-user-config", "--ignore-rules",
            "--skip-git-repo-check", "--color", "never", "--json", "-",
        ];
        let out = invoke(&path, &args, prompt, &cwd.0, Duration::from_secs(60))?;
        if !out.success {
            return Err("Codex did not complete. Check sign-in in Settings or update your CLI.");
        }
        last_response(&out.stdout).ok_or("Codex did not return a response.")
    }
}

fn status_at(path: &Path) -> Result<Status, &'static str> {
    let cwd = Workspace::new()?;
    let version = invoke(path, &["--version"], "", &cwd.0, Duration::from_secs(5))?;
    let version = version
        .stdout
        .lines()
        .find(|l| l.starts_with("codex-cli ") && l.len() < 90)
        .filter(|_| version.success)
        .map(str::to_owned);
    if version.is_none() {
        return Err("Could not read the Codex CLI version.");
    }
    let out = invoke(
        path,
        &["login", "status"],
        "",
        &cwd.0,
        Duration::from_secs(8),
    );
    let auth = out.map_or("unknown", |output| {
        auth_status(output.success, &output.stdout, &output.stderr)
    });
    let update = cfg!(unix)
        && invoke(
            path,
            &["update", "--help"],
            "",
            &cwd.0,
            Duration::from_secs(5),
        )
        .is_ok_and(|v| v.success && v.stdout.contains("Usage: codex update"));
    Ok(Status {
        installed: true,
        version,
        auth,
        update,
    })
}

fn auth_status(success: bool, stdout: &str, stderr: &str) -> &'static str {
    let text = format!("{stdout}\n{stderr}").to_ascii_lowercase();
    if text.lines().any(|line| line.trim() == "not logged in") {
        "signedOut"
    } else if success
        && text
            .lines()
            .any(|line| line.trim().starts_with("logged in using "))
    {
        "signedIn"
    } else {
        "unknown"
    }
}

fn codex_path() -> Option<PathBuf> {
    #[cfg(windows)]
    let name = "codex.exe";
    #[cfg(not(windows))]
    let name = "codex";
    let paths = env::var_os("PATH").unwrap_or_default();
    let mut directories: Vec<_> = env::split_paths(&paths)
        .filter(|p| p.is_absolute())
        .collect();
    #[cfg(unix)]
    directories.extend(
        ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
            .into_iter()
            .map(PathBuf::from),
    );
    if let Some(home) = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        let home = PathBuf::from(home);
        directories.extend([home.join(".local/bin"), home.join(".cargo/bin")]);
    }
    directories
        .into_iter()
        .filter(|dir| dir.is_absolute())
        .find_map(|dir| {
            let path = dir.join(name);
            path.is_file().then_some(path)
        })
}

struct Workspace(PathBuf);
impl Workspace {
    fn new() -> Result<Self, &'static str> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        for _ in 0..64 {
            let path = env::temp_dir().join(format!(
                "inlark-codex-{}-{}",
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
        Err("Could not create a private Codex workspace.")
    }
}
impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct Output {
    success: bool,
    stdout: String,
    stderr: String,
}
const OUTPUT_MAX: u64 = 256 * 1024;

fn last_response(output: &str) -> Option<String> {
    output
        .lines()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .filter(|event| {
            event["type"] == "item.completed" && event["item"]["type"] == "agent_message"
        })
        .filter_map(|event| event["item"]["text"].as_str().map(str::to_owned))
        .filter(|text| !text.trim().is_empty() && text.chars().count() <= 24_000)
        .last()
}

fn invoke(
    path: &Path,
    args: &[&str],
    input: &str,
    working: &Path,
    timeout: Duration,
) -> Result<Output, &'static str> {
    let mut command = Command::new(path);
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
    // Strip relative PATH elements (including the current working directory).
    let absolute_paths = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|path| path.is_absolute())
        .collect::<Vec<_>>();
    if let Ok(path) = env::join_paths(absolute_paths) {
        command.env("PATH", path);
    }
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
        .map_err(|_| "Could not start the Codex CLI.")?;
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
            break Err("Codex exceeded the output limit.");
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
            Err(_) => break Err("Could not check the Codex process."),
            _ if Instant::now() >= deadline => break Err("The Codex operation timed out."),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_off_and_opt_in_persists() {
        let root = Workspace::new().unwrap();
        let hook = CodexHook::new(root.0.clone());
        assert!(!hook.enabled().unwrap());
        assert!(hook.run("fixture".into()).is_err());
        hook.set(true).unwrap();
        assert!(CodexHook::new(root.0.clone()).enabled().unwrap());
        hook.set(false).unwrap();
        assert!(!hook.enabled().unwrap());
    }

    #[test]
    fn only_reports_explicit_auth_success() {
        assert_eq!(auth_status(true, "", "Logged in using ChatGPT"), "signedIn");
        assert_eq!(auth_status(false, "", "Not logged in"), "signedOut");
        assert_eq!(
            auth_status(true, "login configuration loaded", ""),
            "unknown"
        );
        assert_eq!(auth_status(false, "Logged in using ChatGPT", ""), "unknown");
    }

    #[cfg(unix)]
    #[test]
    fn child_is_bounded_and_gets_only_stdin_for_the_prompt() {
        let root = Workspace::new().unwrap();
        let shell = Path::new("/bin/sh");
        let out = invoke(
            shell,
            &["-c", r#"read -r line; printf '%s' "$line""#],
            "--not-a-flag\n",
            &root.0,
            Duration::from_secs(2),
        )
        .unwrap();
        assert!(out.success);
        assert_eq!(out.stdout, "--not-a-flag");
        assert!(invoke(
            shell,
            &["-c", "sleep 10"],
            "",
            &root.0,
            Duration::from_millis(50)
        )
        .is_err());
        assert!(invoke(
            shell,
            &["-c", "head -c 300000 /dev/zero"],
            "",
            &root.0,
            Duration::from_secs(2)
        )
        .is_err());
    }

    #[test]
    fn returns_only_the_final_agent_text() {
        let log = "noise\n{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"first\"}}\n{\"type\":\"item.completed\",\"item\":{\"type\":\"command_execution\",\"text\":\"ignored\"}}\n{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"final\"}}";
        assert_eq!(last_response(log).as_deref(), Some("final"));
    }
}
