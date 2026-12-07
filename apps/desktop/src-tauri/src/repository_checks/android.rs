//! Resolve one SDK for both device discovery and Maestro, including desktop launches.
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

pub struct Sdk {
    pub root: PathBuf,
}

fn binary(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.into()
    }
}

impl Sdk {
    pub fn adb(&self) -> PathBuf {
        self.root.join("platform-tools").join(binary("adb"))
    }

    pub(super) fn emulator(&self) -> PathBuf {
        self.root.join("emulator").join(binary("emulator"))
    }

    fn command_line_bin(&self) -> Option<PathBuf> {
        let mut versions: Vec<_> = fs::read_dir(self.root.join("cmdline-tools"))
            .ok()?
            .flatten()
            .map(|entry| entry.path().join("bin"))
            .collect();
        // Prefer the standard current installation; Maestro performs its own Java compatibility check.
        versions.sort();
        let latest = self.root.join("cmdline-tools/latest/bin");
        versions.sort_by_key(|bin| bin != &latest);
        versions.into_iter().find(|bin| {
            ["avdmanager", "sdkmanager"].iter().all(|name| {
                bin.join(if cfg!(windows) {
                    format!("{name}.bat")
                } else {
                    (*name).into()
                })
                .is_file()
            })
        })
    }

    fn complete(&self) -> bool {
        self.adb().is_file() && self.emulator().is_file() && self.command_line_bin().is_some()
    }

    pub fn require_device_tools(&self) -> Result<(), &'static str> {
        if !self.adb().is_file() {
            return Err("Android SDK Platform-Tools are missing from the selected SDK. Install them in Android Studio’s SDK Manager, or set ANDROID_HOME to your complete SDK.");
        }
        if !self.emulator().is_file() {
            return Err("Android Emulator is missing from the selected SDK. Install it in Android Studio’s SDK Manager, then try again.");
        }
        if self.command_line_bin().is_none() {
            return Err("Android SDK Command-line Tools are missing from the selected SDK. In Android Studio, open SDK Manager → SDK Tools and install Android SDK Command-line Tools (latest), then try again.");
        }
        Ok(())
    }

    pub fn configure(&self, command: &mut Command, paths: &mut Vec<PathBuf>) {
        command
            .env("ANDROID_HOME", &self.root)
            .env("ANDROID_SDK_ROOT", &self.root);
        let mut sdk_paths = vec![self.root.join("platform-tools"), self.root.join("emulator")];
        if let Some(bin) = self.command_line_bin() {
            sdk_paths.push(bin);
        }
        paths.splice(0..0, sdk_paths);
    }
}

// An explicit SDK always wins, even if incomplete: do not silently change the user's selection.
fn select(explicit: Option<PathBuf>, candidates: Vec<PathBuf>) -> Option<Sdk> {
    if let Some(root) = explicit {
        return Some(Sdk { root });
    }
    let candidates: Vec<_> = candidates
        .into_iter()
        .filter(|root| root.is_absolute())
        .map(|root| Sdk { root })
        .filter(|sdk| {
            sdk.adb().is_file() || sdk.emulator().is_file() || sdk.command_line_bin().is_some()
        })
        .collect();
    // Android Studio and Homebrew may coexist. Prefer a complete installation to a partial default.
    let index = candidates.iter().position(Sdk::complete).unwrap_or(0);
    candidates.into_iter().nth(index)
}

pub fn sdk() -> Option<Sdk> {
    let explicit = ["ANDROID_HOME", "ANDROID_SDK_ROOT"]
        .into_iter()
        .filter_map(env::var_os)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .next();
    let mut candidates = Vec::new();
    if let Some(home) = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        let home = PathBuf::from(home);
        candidates.extend([
            home.join("Library/Android/sdk"),
            home.join("Android/Sdk"),
            home.join("Android/sdk"),
            home.join("AppData/Local/Android/Sdk"),
        ]);
    }
    if let Some(data) = env::var_os("LOCALAPPDATA") {
        candidates.push(PathBuf::from(data).join("Android/Sdk"));
    }
    // SDKs installed outside the defaults can still be found through their platform-tools on PATH.
    for dir in crate::local_tools::search_directories() {
        for adb in [
            dir.join(binary("adb")),
            fs::canonicalize(dir.join(binary("adb"))).unwrap_or_default(),
        ] {
            if adb.is_file()
                && adb
                    .parent()
                    .and_then(Path::file_name)
                    .is_some_and(|name| name == "platform-tools")
            {
                if let Some(root) = adb.parent().and_then(Path::parent) {
                    candidates.push(root.to_owned());
                }
            }
        }
    }
    #[cfg(unix)]
    candidates.extend(
        [
            "/opt/homebrew/share/android-commandlinetools",
            "/usr/local/share/android-commandlinetools",
            "/home/linuxbrew/.linuxbrew/share/android-commandlinetools",
            "/usr/lib/android-sdk",
            "/opt/android-sdk",
        ]
        .map(PathBuf::from),
    );
    select(explicit, candidates)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(root: &Path, complete: bool) {
        let sdk = Sdk { root: root.into() };
        fs::create_dir_all(sdk.adb().parent().unwrap()).unwrap();
        fs::write(sdk.adb(), "fixture").unwrap();
        if complete {
            fs::create_dir_all(sdk.emulator().parent().unwrap()).unwrap();
            fs::write(sdk.emulator(), "fixture").unwrap();
            let bin = root.join("cmdline-tools/19.0/bin");
            fs::create_dir_all(&bin).unwrap();
            for name in ["avdmanager", "sdkmanager"] {
                fs::write(
                    bin.join(if cfg!(windows) {
                        format!("{name}.bat")
                    } else {
                        name.into()
                    }),
                    "fixture",
                )
                .unwrap();
            }
        }
    }

    #[test]
    fn prefers_complete_sdk_without_overriding_explicit_configuration() {
        let temp = tempfile::tempdir().unwrap();
        let studio = temp.path().join("Android Studio SDK");
        let brew = temp.path().join("Homebrew SDK");
        fixture(&studio, false);
        fixture(&brew, true);
        assert_eq!(
            select(None, vec![studio.clone(), brew.clone()])
                .unwrap()
                .root,
            brew
        );
        assert_eq!(
            select(Some(studio.clone()), vec![brew]).unwrap().root,
            studio
        );
        assert_eq!(select(None, vec![studio.clone()]).unwrap().root, studio);
        assert!(select(
            None,
            vec![temp.path().join("missing"), PathBuf::from("relative")]
        )
        .is_none());
    }

    #[test]
    fn reports_missing_tools_before_starting_maestro() {
        let temp = tempfile::tempdir().unwrap();
        fixture(temp.path(), true);
        let sdk = Sdk {
            root: temp.path().into(),
        };
        assert!(sdk.require_device_tools().is_ok());
        fs::remove_file(sdk.command_line_bin().unwrap().join(if cfg!(windows) {
            "avdmanager.bat"
        } else {
            "avdmanager"
        }))
        .unwrap();
        assert!(sdk
            .require_device_tools()
            .unwrap_err()
            .contains("Command-line Tools"));
        fs::remove_file(sdk.emulator()).unwrap();
        assert!(sdk
            .require_device_tools()
            .unwrap_err()
            .contains("Android Emulator"));
        fs::remove_file(sdk.adb()).unwrap();
        assert!(sdk
            .require_device_tools()
            .unwrap_err()
            .contains("Platform-Tools"));
    }

    #[test]
    fn configures_matching_sdk_variables_and_tools_ahead_of_other_installations() {
        let temp = tempfile::tempdir().unwrap();
        fixture(temp.path(), true);
        let sdk = Sdk {
            root: temp.path().into(),
        };
        let mut command = Command::new("fixture");
        let other = temp.path().join("other-sdk/platform-tools");
        let mut paths = vec![other.clone()];
        sdk.configure(&mut command, &mut paths);
        let values: std::collections::HashMap<_, _> = command.get_envs().collect();
        for key in ["ANDROID_HOME", "ANDROID_SDK_ROOT"] {
            assert_eq!(
                values[std::ffi::OsStr::new(key)],
                Some(sdk.root.as_os_str())
            );
        }
        assert_eq!(
            paths,
            vec![
                sdk.root.join("platform-tools"),
                sdk.root.join("emulator"),
                sdk.command_line_bin().unwrap(),
                other
            ]
        );
    }
}
