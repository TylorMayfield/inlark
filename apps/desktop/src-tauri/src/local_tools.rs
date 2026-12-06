//! Local tool discovery and installer selection. The renderer never supplies commands or paths.
use crate::local_process::{invoke, Workspace};
use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    path::{Path, PathBuf},
    time::Duration,
};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Tool {
    Git,
    Codex,
    Docker,
}

impl Tool {
    fn name(self) -> &'static str {
        match self {
            Self::Git => "Git",
            Self::Codex => "Codex",
            Self::Docker => "Docker",
        }
    }
    fn binary(self) -> &'static str {
        match self {
            Self::Git => "git",
            Self::Codex => "codex",
            Self::Docker => "docker",
        }
    }
    fn download(self) -> &'static str {
        match self {
            Self::Git => "https://git-scm.com/downloads",
            Self::Codex => "https://developers.openai.com/codex/cli/",
            Self::Docker => "https://docs.docker.com/get-started/get-docker/",
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    tool: Tool,
    installed: bool,
    version: Option<String>,
    path: Option<String>,
    latest_version: Option<String>,
    update_available: Option<bool>,
    update_error: Option<&'static str>,
    error: Option<&'static str>,
    manager: &'static str,
    action_label: &'static str,
    action_hint: &'static str,
}

#[derive(Serialize)]
pub struct ActionResult {
    pub status: ToolStatus,
    pub message: String,
}

pub fn search_directories() -> Vec<PathBuf> {
    let inherited = env::var_os("PATH").unwrap_or_default();
    let mut paths: Vec<_> = env::split_paths(&inherited)
        .filter(|p| p.is_absolute())
        .collect();
    // Finder and other desktop launchers often supply only the OS paths.
    let split = paths
        .iter()
        .position(|p| p == Path::new("/usr/bin") || p == Path::new("/bin"))
        .unwrap_or(paths.len());
    let mut extra = Vec::new();
    if let Some(home) = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        let home = PathBuf::from(home);
        extra.extend([
            home.join(".local/bin"),
            home.join(".cargo/bin"),
            home.join(".volta/bin"),
            home.join(".docker/bin"),
        ]);
        if let Ok(versions) = fs::read_dir(home.join(".nvm/versions/node")) {
            let mut versions: Vec<_> = versions.flatten().map(|v| v.path().join("bin")).collect();
            versions.sort_by_cached_key(|p| {
                std::cmp::Reverse(
                    p.parent()
                        .and_then(Path::file_name)
                        .and_then(|v| v.to_str())
                        .and_then(version_numbers),
                )
            });
            extra.extend(versions);
        }
    }
    #[cfg(unix)]
    extra.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/home/linuxbrew/.linuxbrew/bin",
            "/Applications/Docker.app/Contents/Resources/bin",
            "/usr/bin",
            "/bin",
        ]
        .map(PathBuf::from),
    );
    #[cfg(windows)]
    {
        if let Some(data) = env::var_os("APPDATA") {
            extra.push(PathBuf::from(data).join("npm"));
        }
        if let Some(data) = env::var_os("LOCALAPPDATA") {
            extra.extend([
                PathBuf::from(&data).join("Microsoft/WindowsApps"),
                PathBuf::from(data).join("Programs/Git/cmd"),
            ]);
        }
        if let Some(programs) = env::var_os("ProgramFiles") {
            extra.extend([
                PathBuf::from(&programs).join("Git/cmd"),
                PathBuf::from(&programs).join("Docker/Docker/resources/bin"),
                PathBuf::from(programs).join("nodejs"),
            ]);
        }
    }
    paths.splice(split..split, extra);
    paths.into_iter().filter(|p| p.is_absolute()).collect()
}

fn executable(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        return fs::metadata(path).is_ok_and(|m| m.permissions().mode() & 0o111 != 0);
    }
    #[cfg(not(unix))]
    true
}

pub fn find_program(name: &str) -> Option<PathBuf> {
    search_directories()
        .into_iter()
        .map(|dir| {
            dir.join(if cfg!(windows) {
                format!("{name}.exe")
            } else {
                name.to_owned()
            })
        })
        .find(|p| executable(p))
}

pub fn find_tool(tool: Tool) -> Option<PathBuf> {
    let found = find_program(tool.binary());
    #[cfg(target_os = "macos")]
    if tool == Tool::Git && found.as_deref() == Some(Path::new("/usr/bin/git")) {
        // /usr/bin/git is an installer stub until Command Line Tools exist. Checking
        // status must never launch an installation prompt.
        let workspace = Workspace::new().ok()?;
        if !invoke(
            Path::new("/usr/bin/xcode-select"),
            &["-p"],
            "",
            &workspace.0,
            Duration::from_secs(4),
        )
        .ok()?
        .success
        {
            return None;
        }
    }
    if found.is_some() {
        return found;
    }
    // npm's Windows shim is a .cmd file. Run its fixed JS entry through Node,
    // avoiding shell interpretation and supporting paths with spaces.
    if tool == Tool::Codex && find_program("node").is_some() {
        return search_directories()
            .into_iter()
            .map(|dir| dir.join("node_modules/@openai/codex/bin/codex.js"))
            .find(|p| p.is_file());
    }
    None
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[allow(dead_code)] // Installers are selected on their respective target platforms.
enum Installer {
    Brew,
    BrewCask,
    Npm,
    Winget,
    Linux,
    Apple,
    Download,
}

fn npm_cli() -> Option<PathBuf> {
    npm_cli_in(&search_directories())
}

fn npm_cli_in(directories: &[PathBuf]) -> Option<PathBuf> {
    #[cfg(unix)]
    if let Some(entry) = directories
        .iter()
        .map(|dir| dir.join("npm"))
        .filter_map(|path| fs::canonicalize(path).ok())
        .find(|path| path.file_name().is_some_and(|name| name == "npm-cli.js"))
    {
        return Some(entry);
    }
    directories
        .iter()
        .flat_map(|dir| {
            [
                dir.join("node_modules/npm/bin/npm-cli.js"),
                dir.join("../lib/node_modules/npm/bin/npm-cli.js"),
            ]
        })
        .find(|p| p.is_file())
}

fn homebrew_installer(location: &str, macos: bool) -> Option<Installer> {
    if location.contains("/Cellar/") {
        Some(Installer::Brew)
    } else if macos && location.contains("/Caskroom/") {
        Some(Installer::BrewCask)
    } else {
        None
    }
}

fn installer(tool: Tool, path: Option<&Path>) -> Installer {
    let canonical = path.and_then(|p| fs::canonicalize(p).ok());
    let location = canonical
        .as_deref()
        .or(path)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    if path.is_some() {
        if find_program("brew").is_some() {
            if let Some(method) = homebrew_installer(&location, cfg!(target_os = "macos")) {
                return method;
            }
        }
        #[cfg(target_os = "macos")]
        if tool == Tool::Docker && location.contains("/Docker.app/") && brew_has_docker() {
            return Installer::BrewCask;
        }
        if tool == Tool::Codex
            && location.contains("/node_modules/@openai/")
            && npm_cli().is_some()
            && find_program("node").is_some()
        {
            return Installer::Npm;
        }
        #[cfg(target_os = "macos")]
        if tool == Tool::Git
            && (location == "/usr/bin/git"
                || location.contains("/Xcode.app/")
                || location.contains("/CommandLineTools/"))
        {
            return Installer::Apple;
        }
        #[cfg(target_os = "linux")]
        if tool == Tool::Git
            && (location == "/usr/bin/git" || location == "/bin/git")
            && linux_manager().is_some()
        {
            return Installer::Linux;
        }
        #[cfg(windows)]
        if tool == Tool::Git
            && location.to_ascii_lowercase().contains("/git/")
            && find_program("winget").is_some()
        {
            return Installer::Winget;
        }
        #[cfg(windows)]
        if tool == Tool::Docker
            && location.to_ascii_lowercase().contains("/docker/docker/")
            && find_program("winget").is_some()
        {
            return Installer::Winget;
        }
        return Installer::Download;
    }
    if find_program("brew").is_some() && (tool == Tool::Git || cfg!(target_os = "macos")) {
        return if tool == Tool::Git {
            Installer::Brew
        } else {
            Installer::BrewCask
        };
    }
    if tool == Tool::Codex && npm_cli().is_some() && find_program("node").is_some() {
        return Installer::Npm;
    }
    #[cfg(target_os = "macos")]
    if tool == Tool::Git {
        return Installer::Apple;
    }
    #[cfg(target_os = "linux")]
    if tool == Tool::Git && linux_manager().is_some() {
        return Installer::Linux;
    }
    #[cfg(windows)]
    if tool != Tool::Codex && find_program("winget").is_some() {
        return Installer::Winget;
    }
    Installer::Download
}

#[cfg(target_os = "macos")]
fn brew_has_docker() -> bool {
    let Some(brew) = find_program("brew") else {
        return false;
    };
    let Ok(workspace) = Workspace::new() else {
        return false;
    };
    invoke(
        &brew,
        &["list", "--cask", "--versions", "docker-desktop"],
        "",
        &workspace.0,
        Duration::from_secs(5),
    )
    .is_ok_and(|out| {
        out.success
            && (out.stdout.starts_with("docker-desktop ") || out.stdout.starts_with("docker "))
    })
}

fn installer_info(
    method: Installer,
    installed: bool,
) -> (&'static str, &'static str, &'static str) {
    let verb = if installed { "Update" } else { "Install" };
    match method {
        Installer::Brew | Installer::BrewCask => ("Homebrew", verb, "Managed with Homebrew. The installed version is checked again when finished."),
        Installer::Npm => ("npm", verb, "Managed with npm. The installed version is checked again when finished."),
        Installer::Winget => ("Windows Package Manager", verb, "Windows may ask permission to install this tool."),
        Installer::Linux => ("System package manager", verb, "Your system may ask for an administrator password. Updates follow your distribution’s available version."),
        Installer::Apple if installed => ("Apple Command Line Tools", "Open Software Update", "Apple provides Git updates through Software Update. Finish there, then check again."),
        Installer::Apple => ("Apple Command Line Tools", "Install", "Opens Apple’s Command Line Tools installer. Finish there, then check again."),
        Installer::Download => ("Official installer", "Open install guide", "Use the official installer for this copy, then return here to check its version."),
    }
}

pub fn status(tool: Tool, updates: bool) -> ToolStatus {
    let path = find_tool(tool);
    let version = path.as_ref().and_then(|p| read_version(tool, p));
    let method = installer(tool, path.as_deref());
    let (manager, action_label, action_hint) = installer_info(method, version.is_some());
    let (latest_version, update_error) = if updates {
        match latest(tool) {
            Ok(value) => (Some(value), None),
            Err(_) => (
                None,
                Some("Couldn’t check the latest release. Check your connection and try again."),
            ),
        }
    } else {
        (None, None)
    };
    let update_available =
        version
            .as_deref()
            .zip(latest_version.as_deref())
            .and_then(|(installed, latest)| {
                Some(version_numbers(latest)? > version_numbers(installed)?)
            });
    let error = (path.is_some() && version.is_none()).then_some(
        "Found an installation, but it couldn’t run. Use the official install guide to repair it.",
    );
    ToolStatus {
        tool,
        installed: version.is_some(),
        version,
        error,
        path: path.map(|p| p.to_string_lossy().into_owned()),
        latest_version,
        update_available,
        update_error,
        manager,
        action_label,
        action_hint,
    }
}

fn read_version(tool: Tool, path: &Path) -> Option<String> {
    let workspace = Workspace::new().ok()?;
    let out = invoke(
        path,
        &["--version"],
        "",
        &workspace.0,
        Duration::from_secs(5),
    )
    .ok()?;
    if !out.success {
        return None;
    }
    let prefix = match tool {
        Tool::Git => "git version ",
        Tool::Codex => "codex-cli ",
        Tool::Docker => "Docker version ",
    };
    out.stdout
        .lines()
        .find_map(|line| line.strip_prefix(prefix))
        .map(|v| v.split(',').next().unwrap_or(v))
        .filter(|v| v.len() < 90 && version_numbers(v).is_some())
        .map(str::to_owned)
}

fn version_numbers(version: &str) -> Option<Vec<u64>> {
    let parts: Vec<_> = version
        .trim_start_matches('v')
        .split('.')
        .take(3)
        .map(|part| {
            part.chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse::<u64>()
                .ok()
        })
        .collect::<Option<_>>()?;
    (parts.len() == 3).then_some(parts)
}

fn latest(tool: Tool) -> Result<String, ()> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("inlark-local-tools")
        .build()
        .map_err(|_| ())?;
    let url = match tool {
        Tool::Git => "https://api.github.com/repos/git/git/tags?per_page=10",
        Tool::Codex => "https://registry.npmjs.org/@openai/codex/latest",
        Tool::Docker => "https://api.github.com/repos/docker/cli/tags?per_page=10",
    };
    let response = client
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|_| ())?;
    // Bound registry and release metadata before parsing.
    use std::io::Read;
    let mut bytes = Vec::new();
    response
        .take(256 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ())?;
    if bytes.len() > 256 * 1024 {
        return Err(());
    }
    let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| ())?;
    let version = match tool {
        Tool::Codex => value["version"].as_str().map(str::to_owned),
        Tool::Git | Tool::Docker => value.as_array().and_then(|tags| {
            tags.iter()
                .filter_map(|tag| tag["name"].as_str())
                .filter(|tag| !tag.contains('-'))
                .filter_map(|tag| {
                    Some((
                        version_numbers(tag)?,
                        tag.trim_start_matches('v').to_owned(),
                    ))
                })
                .max_by_key(|(numbers, _)| numbers.clone())
                .map(|(_, version)| version)
        }),
    }
    .ok_or(())?;
    version_numbers(&version).ok_or(())?;
    Ok(version)
}

fn linux_manager() -> Option<(&'static str, Vec<&'static str>)> {
    if find_program("pkexec").is_none() {
        return None;
    }
    [
        ("apt-get", vec!["install", "-y", "git"]),
        ("dnf", vec!["install", "-y", "git"]),
        ("pacman", vec!["-S", "--needed", "--noconfirm", "git"]),
        ("zypper", vec!["--non-interactive", "install", "git"]),
    ]
    .into_iter()
    .find(|(name, _)| find_program(name).is_some())
}

pub fn manage(tool: Tool) -> Result<ActionResult, &'static str> {
    let before = status(tool, false);
    if before.path.is_some() && !before.installed {
        return Err("The existing tool could not run. Repair it using its original installer, then check again.");
    }
    let path = find_tool(tool);
    let method = installer(tool, path.as_deref());
    let workspace = Workspace::new()?;
    let run = |program: &Path, args: &[&str]| -> Result<(), &'static str> {
        let out = invoke(program, args, "", &workspace.0, Duration::from_secs(300))?;
        if out.success {
            Ok(())
        } else {
            Err("The installer didn’t finish. Check your connection and installer permissions, then try again or use the official install guide.")
        }
    };
    let external = match method {
        Installer::Brew | Installer::BrewCask => {
            let brew = find_program("brew")
                .ok_or("Homebrew is no longer available. Check status again.")?;
            run(&brew, &["update"])?;
            let verb = if before.installed {
                "upgrade"
            } else {
                "install"
            };
            if method == Installer::BrewCask {
                run(
                    &brew,
                    &[
                        verb,
                        "--cask",
                        if tool == Tool::Docker {
                            "docker-desktop"
                        } else {
                            tool.binary()
                        },
                    ],
                )?;
            } else {
                run(&brew, &[verb, tool.binary()])?;
            }
            false
        }
        Installer::Npm => {
            let npm = npm_cli().ok_or("npm is no longer available. Check status again.")?;
            run(
                &npm,
                &[
                    "install",
                    "--global",
                    "@openai/codex@latest",
                    "--no-audit",
                    "--no-fund",
                ],
            )?;
            false
        }
        Installer::Winget => {
            let winget =
                find_program("winget").ok_or("Windows Package Manager is no longer available.")?;
            run(
                &winget,
                &[
                    if before.installed {
                        "upgrade"
                    } else {
                        "install"
                    },
                    "--id",
                    if tool == Tool::Docker {
                        "Docker.DockerDesktop"
                    } else {
                        "Git.Git"
                    },
                    "--exact",
                    "--source",
                    "winget",
                    "--accept-source-agreements",
                    "--accept-package-agreements",
                    "--disable-interactivity",
                ],
            )?;
            false
        }
        Installer::Linux => {
            let (manager, args) =
                linux_manager().ok_or("Your system package manager is unavailable.")?;
            let pkexec = find_program("pkexec").ok_or("Your system installer is unavailable.")?;
            let executable =
                find_program(manager).ok_or("Your system package manager is unavailable.")?;
            let executable = executable
                .to_str()
                .ok_or("Your system package manager path is invalid.")?;
            let mut elevated = vec![executable];
            elevated.extend(args);
            run(&pkexec, &elevated)?;
            false
        }
        Installer::Apple => {
            if before.installed {
                open::that_detached(
                    "x-apple.systempreferences:com.apple.Software-Update-Settings.extension",
                )
                .map_err(|_| "Could not open Software Update.")?;
            } else {
                run(Path::new("/usr/bin/xcode-select"), &["--install"])?;
            }
            true
        }
        Installer::Download => {
            open::that_detached(tool.download())
                .map_err(|_| "Could not open the official install guide.")?;
            true
        }
    };
    let after = status(tool, false);
    let message = if external {
        "Finish in the installer, then choose Check status to verify the installed version."
            .to_owned()
    } else if !after.installed {
        return Err("The installer finished, but the tool is not available yet. Restart inlark and check status again.");
    } else if before.version == after.version {
        format!(
            "{} is already at the version available from {}.",
            tool.name(),
            after.manager
        )
    } else {
        format!(
            "{} {}. Version {} is ready.",
            tool.name(),
            if before.installed {
                "updated"
            } else {
                "installed"
            },
            after.version.as_deref().unwrap_or_default()
        )
    };
    Ok(ActionResult {
        status: after,
        message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn homebrew_updates_the_installed_package_kind() {
        assert_eq!(
            homebrew_installer("/opt/homebrew/Cellar/docker/29.0.1/bin/docker", true),
            Some(Installer::Brew)
        );
        assert_eq!(
            homebrew_installer("/opt/homebrew/Caskroom/codex/0.172.0/bin/codex", true),
            Some(Installer::BrewCask)
        );
        assert_eq!(
            homebrew_installer(
                "/home/linuxbrew/.linuxbrew/Caskroom/codex/0.172.0/bin/codex",
                false
            ),
            None
        );
    }

    #[test]
    fn finds_npm_in_windows_style_node_layouts() {
        let workspace = Workspace::new().unwrap();
        let directory = workspace.0.join("nodejs");
        let cli = directory.join("node_modules/npm/bin/npm-cli.js");
        fs::create_dir_all(cli.parent().unwrap()).unwrap();
        fs::write(&cli, "fixture").unwrap();
        assert_eq!(npm_cli_in(&[directory]), Some(cli));
    }

    #[cfg(unix)]
    #[test]
    fn finds_debian_npm_through_its_symlink() {
        let workspace = Workspace::new().unwrap();
        let bin = workspace.0.join("usr/bin");
        let cli = workspace.0.join("usr/share/nodejs/npm/bin/npm-cli.js");
        fs::create_dir_all(&bin).unwrap();
        fs::create_dir_all(cli.parent().unwrap()).unwrap();
        fs::write(&cli, "fixture").unwrap();
        std::os::unix::fs::symlink("../share/nodejs/npm/bin/npm-cli.js", bin.join("npm")).unwrap();
        assert_eq!(npm_cli_in(&[bin]), Some(fs::canonicalize(cli).unwrap()));
    }
    #[test]
    fn compares_versions_numerically_including_platform_suffixes() {
        assert!(version_numbers("2.10.0").unwrap() > version_numbers("2.9.9").unwrap());
        assert_eq!(
            version_numbers("2.51.0.windows.1"),
            version_numbers("2.51.0 (Apple Git-150)")
        );
        assert_eq!(version_numbers("v0.172.0"), Some(vec![0, 172, 0]));
        assert!(version_numbers("not a version").is_none());
    }
    #[test]
    fn unknown_installations_use_their_original_installer() {
        assert_eq!(
            installer(Tool::Git, Some(Path::new("/custom/git"))),
            Installer::Download
        );
        assert_eq!(
            installer(Tool::Codex, Some(Path::new("/custom/codex"))),
            Installer::Download
        );
    }
    #[test]
    fn external_installers_do_not_claim_to_install_in_the_app() {
        assert_eq!(
            installer_info(Installer::Download, false).1,
            "Open install guide"
        );
        assert_eq!(
            installer_info(Installer::Apple, true).1,
            "Open Software Update"
        );
    }
}
