//! Swaps in a newer build of inlark when the person asks for it.
//!
//! `pnpm update:mac` leaves a finished build in the app's data folder. Nothing is downloaded. The
//! new build has to be signed by whoever signed the one that is running, which is also what lets
//! it keep using the sign-ins saved in Keychain.
use crate::local_process::{invoke, Workspace};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

const FAILED: &str = "Couldn’t update inlark. It still works as before.";
const CODESIGN: &str = "/usr/bin/codesign";

pub struct Updates {
    folder: PathBuf,
    installing: Mutex<()>,
}

impl Updates {
    pub fn new(profile: &Path) -> Self {
        Self {
            folder: profile.join("update"),
            installing: Mutex::new(()),
        }
    }

    // Neither name ends in .app, so Spotlight and Launchpad never offer a second inlark.
    fn ready(&self) -> PathBuf {
        self.folder.join("ready")
    }

    fn replaced(&self) -> PathBuf {
        self.folder.join("replaced")
    }

    /// Removes the build this one replaced. Called once this one has started.
    pub fn clean(&self) {
        let _ = fs::remove_dir_all(self.replaced());
    }

    /// The number of the build that is waiting, when it is newer than the one running.
    pub fn waiting(&self) -> Option<String> {
        waiting(&running_app()?, &self.ready())
    }

    /// Puts the waiting build where the running one is, and says where that is.
    pub fn install(&self) -> Result<PathBuf, &'static str> {
        let _one = self.installing.try_lock().map_err(|_| FAILED)?;
        let app = running_app().ok_or(FAILED)?;
        let ready = self.ready();
        waiting(&app, &ready).ok_or("There is no newer version to install.")?;
        let signer = requirement(&app)?;
        if !signed_by(&ready, &signer)? {
            return Err("The new version isn’t signed like this one, so it wasn’t installed.");
        }
        swap(&app, &ready, &self.replaced()).map_err(|_| FAILED)?;
        Ok(app)
    }
}

/// The .app this program runs from. There is none in development, or outside macOS.
fn running_app() -> Option<PathBuf> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let program = std::env::current_exe().ok()?.canonicalize().ok()?;
    let app = program.parent()?.parent()?.parent()?;
    (app.extension()? == "app").then(|| app.to_owned())
}

/// The number of the build that is running, when it is an installed app.
pub fn running_build() -> Option<String> {
    build_number(&running_app()?)
}

fn build_number(app: &Path) -> Option<String> {
    let text = fs::read_to_string(app.join("Contents/Info.plist")).ok()?;
    let (_, rest) = text.split_once("<key>CFBundleVersion</key>")?;
    let (value, _) = rest
        .trim_start()
        .strip_prefix("<string>")?
        .split_once('<')?;
    Some(value.trim().to_owned())
}

fn parts(build: &str) -> Option<Vec<u64>> {
    build.split('.').map(|part| part.parse().ok()).collect()
}

fn waiting(app: &Path, ready: &Path) -> Option<String> {
    let next = build_number(ready)?;
    (parts(&next)? > parts(&build_number(app)?)?).then_some(next)
}

/// What macOS asks of a build before it counts as the same app as this one.
fn requirement(app: &Path) -> Result<String, &'static str> {
    let shown = codesign(&["-d", "-r-", app.to_str().ok_or(FAILED)?])?;
    shown
        .stdout
        .lines()
        .find_map(|line| line.strip_prefix("designated => "))
        // Without a certificate every build is a different app, and there is nobody to compare.
        .filter(|rule| shown.success && rule.contains("anchor apple"))
        .map(|rule| format!("={rule}"))
        .ok_or("This copy of inlark isn’t signed, so it can’t update itself.")
}

fn signed_by(app: &Path, requirement: &str) -> Result<bool, &'static str> {
    let app = app.to_str().ok_or(FAILED)?;
    codesign(&["--verify", "--strict", "--deep", "-R", requirement, app])
        .map(|output| output.success)
}

fn codesign(args: &[&str]) -> Result<crate::local_process::Output, &'static str> {
    let folder = Workspace::new()?;
    invoke(
        Path::new(CODESIGN),
        args,
        "",
        &folder.0,
        Duration::from_secs(60),
    )
    .map_err(|_| FAILED)
}

/// A running app keeps working after its folder is moved, so the old build can step aside first.
fn swap(app: &Path, ready: &Path, replaced: &Path) -> std::io::Result<()> {
    if replaced.exists() {
        fs::remove_dir_all(replaced)?;
    }
    fs::rename(app, replaced)?;
    fs::rename(ready, app).inspect_err(|_| {
        let _ = fs::rename(replaced, app);
    })
}

/// Opens the app again as soon as this process is gone.
fn open_after_exit(app: &Path) -> std::io::Result<()> {
    std::process::Command::new("/bin/sh")
        .args([
            "-c",
            "n=0; while kill -0 \"$1\" 2>/dev/null && [ $n -lt 300 ]; do sleep 0.1; n=$((n+1)); done; exec /usr/bin/open -n \"$2\"",
            "sh",
            &std::process::id().to_string(),
        ])
        .arg(app)
        .spawn()
        .map(|_| ())
}

#[tauri::command]
pub async fn app_update_waiting(
    updates: tauri::State<'_, std::sync::Arc<Updates>>,
) -> Result<Option<String>, &'static str> {
    let updates = updates.inner().clone();
    tauri::async_runtime::spawn_blocking(move || updates.waiting())
        .await
        .map_err(|_| FAILED)
}

/// Installs the waiting build and restarts into it. The page has saved its work before this.
#[tauri::command]
pub async fn app_update_install(
    app: tauri::AppHandle,
    updates: tauri::State<'_, std::sync::Arc<Updates>>,
) -> Result<(), &'static str> {
    let updates = updates.inner().clone();
    let installed = tauri::async_runtime::spawn_blocking(move || updates.install())
        .await
        .map_err(|_| FAILED)??;
    open_after_exit(&installed)
        .map_err(|_| "inlark is updated. Quit it and open it again to use the new version.")?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(folder: &Path, name: &str, build: &str) -> PathBuf {
        let app = folder.join(name);
        fs::create_dir_all(app.join("Contents")).unwrap();
        fs::write(
            app.join("Contents/Info.plist"),
            format!("<dict>\n  <key>CFBundleVersion</key>\n  <string>{build}</string>\n</dict>"),
        )
        .unwrap();
        app
    }

    #[test]
    fn offers_only_a_newer_build() {
        let folder = Workspace::new().unwrap();
        let current = app(&folder.0, "inlark.app", "2026.1231.905");
        let ready = |build| waiting(&current, &app(&folder.0, "ready", build));
        assert_eq!(ready("2026.1231.1010"), Some("2026.1231.1010".into()));
        assert_eq!(ready("2027.101.0"), Some("2027.101.0".into()));
        assert_eq!(ready("2026.1231.905"), None);
        assert_eq!(ready("2026.1230.2359"), None);
        assert_eq!(ready("next"), None);
        assert_eq!(waiting(&current, &folder.0.join("missing")), None);
        // Builds from before updates carry the plain version.
        let old = app(&folder.0, "old.app", "0.3.0");
        assert!(waiting(&old, &current).is_some());
    }

    #[test]
    fn swaps_builds_and_keeps_the_old_one_until_the_new_one_starts() {
        let folder = Workspace::new().unwrap();
        let current = app(&folder.0, "inlark.app", "1.0.0");
        let ready = app(&folder.0, "ready", "2.0.0");
        let replaced = app(&folder.0, "replaced", "0.0.1");
        swap(&current, &ready, &replaced).unwrap();
        assert_eq!(build_number(&current).unwrap(), "2.0.0");
        assert_eq!(build_number(&replaced).unwrap(), "1.0.0");
        assert!(!ready.exists());
    }

    #[test]
    fn puts_the_old_build_back_when_the_new_one_cannot_be_moved() {
        let folder = Workspace::new().unwrap();
        let current = app(&folder.0, "inlark.app", "1.0.0");
        let replaced = folder.0.join("replaced");
        assert!(swap(&current, &folder.0.join("missing"), &replaced).is_err());
        assert_eq!(build_number(&current).unwrap(), "1.0.0");
        assert!(!replaced.exists());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn tells_signers_apart() {
        let system = Path::new("/System/Applications/Calculator.app");
        let rule = requirement(system).map_err(|_| ());
        // Apple's own apps are anchored to Apple, so they answer like a signed inlark does.
        let rule = rule.unwrap();
        assert!(signed_by(system, &rule).unwrap());
        assert!(!signed_by(Path::new("/System/Applications/Chess.app"), &rule).unwrap());
    }
}
