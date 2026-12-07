//! One local, incremental build in the linked checkout, followed by a device-scoped install.
use super::{
    apps,
    environment::{self, Device, Script},
    expo_native,
};
use crate::repository_checks::{android_java, model::Result, process, snapshot};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

const BUILD_TIMEOUT: Duration = Duration::from_secs(1800);

pub(super) fn supported(root: &Path) -> bool {
    expo(root) || wrapper(&root.join("android")).is_file() || wrapper(root).is_file()
}

fn expo(root: &Path) -> bool {
    let package = snapshot::bounded_json(root, "package.json", 1024 * 1024).unwrap_or_default();
    ["dependencies", "devDependencies"]
        .iter()
        .any(|key| package[key].get("expo").is_some())
}

fn wrapper(root: &Path) -> PathBuf {
    root.join(if cfg!(windows) {
        "gradlew.bat"
    } else {
        "gradlew"
    })
}
fn variant(root: &Path) -> &'static str {
    let package = snapshot::bounded_json(root, "package.json", 1024 * 1024).unwrap_or_default();
    if expo(root)
        || ["dependencies", "devDependencies"]
            .iter()
            .any(|key| package[*key].get("react-native").is_some())
    {
        "release" // Include JavaScript in the APK, without requiring a Metro session.
    } else {
        "debug"
    } // Standard local signing for native Android projects.
}

fn tool(name: &str) -> Result<PathBuf> {
    crate::local_tools::find_program(name).or_else(|| {
        cfg!(windows).then(|| crate::local_tools::search_directories().into_iter()
            .map(|dir| dir.join(format!("{name}.cmd"))).find(|file| file.is_file())).flatten()
    }).ok_or("A local build tool is missing. Install Node.js and the package manager used by this app, then run again.")
}

struct Builder<'a, L> {
    root: &'a Path,
    cancel: &'a AtomicBool,
    lease: &'a fs::File,
    jdk: Option<&'a android_java::Jdk>,
    started: Instant,
    log: L,
}

impl<L: FnMut(&str)> Builder<'_, L> {
    fn run(
        &mut self,
        program: &Path,
        args: &[String],
        cwd: &Path,
        failure: &'static str,
    ) -> Result<process::Output> {
        let remaining = BUILD_TIMEOUT.checked_sub(self.started.elapsed())
            .filter(|time| !time.is_zero()).ok_or("Preparing the Android app exceeded 30 minutes. Review the build output and try again.")?;
        let out = process::invoke_android_build(
            program,
            args,
            cwd,
            remaining,
            self.cancel,
            self.lease,
            self.jdk.map(|jdk| jdk.home.as_path()),
            &mut self.log,
        )?;
        if out.code == 0 {
            Ok(out)
        } else {
            Err(failure)
        }
    }

    fn dependencies(&mut self) -> Result<()> {
        let (manager, args) = if self.root.join("pnpm-lock.yaml").is_file() {
            (
                "pnpm",
                vec!["install", "--frozen-lockfile", "--prefer-offline"],
            )
        } else if self.root.join("yarn.lock").is_file() {
            // Yarn's frozen lock flag is supported by classic and modern Yarn.
            ("yarn", vec!["install", "--frozen-lockfile"])
        } else if self.root.join("package-lock.json").is_file() {
            if npm_tree_matches(self.root) {
                (self.log)(
                    "Using the installed dependencies that match this checkout’s lockfile.\n",
                );
                return Ok(());
            }
            (
                "npm",
                vec!["ci", "--prefer-offline", "--no-audit", "--no-fund"],
            )
        } else if self.root.join("node_modules").is_dir() {
            return Ok(());
        } else {
            return Err("This app needs a dependency lockfile before its Android build can be prepared automatically.");
        };
        (self.log)("Preparing app dependencies…\n");
        self.run(
            &tool(manager)?,
            &args.into_iter().map(str::to_owned).collect::<Vec<_>>(),
            self.root,
            "App dependencies could not be prepared. Review Output for the package manager error.",
        )?;
        if manager == "npm" {
            fs::write(
                self.root.join("node_modules/.inlark-dependencies.json"),
                dependency_key(self.root).unwrap_or_default(),
            )
            .map_err(|_| "Could not record the app’s installed dependency versions.")?;
        }
        Ok(())
    }
}

fn npm_tree_matches(root: &Path) -> bool {
    let read = |file| snapshot::bounded_json(root, file, 8 * 1024 * 1024).ok();
    let Some(lock) = read("package-lock.json") else {
        return false;
    };
    let Some(installed) = read("node_modules/.package-lock.json") else {
        return false;
    };
    let Some(package) = read("package.json") else {
        return false;
    };
    let Some(packages) = lock["packages"].as_object() else {
        return false;
    };
    if dependency_key(root).is_none_or(|key| {
        fs::read_to_string(root.join("node_modules/.inlark-dependencies.json"))
            .ok()
            .as_deref()
            != Some(&key)
    }) {
        return false;
    }
    for key in ["dependencies", "devDependencies", "optionalDependencies"] {
        if lock["packages"][""][key] != package[key] {
            return false;
        }
    }
    packages
        .iter()
        .filter(|(name, _)| !name.is_empty())
        .all(|(name, expected)| {
            let actual = &installed["packages"][name];
            if actual.is_null() {
                return expected["optional"] == true;
            }
            ["version", "resolved", "integrity"]
                .iter()
                .all(|key| expected[*key] == actual[*key])
                && root.join(name).is_dir()
        })
}
fn dependency_key(root: &Path) -> Option<String> {
    let mut digest = Sha256::new();
    for file in ["package.json", "package-lock.json"] {
        let bytes = fs::read(root.join(file)).ok()?;
        digest.update((bytes.len() as u64).to_le_bytes());
        digest.update(bytes);
    }
    Some(
        digest
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect(),
    )
}

fn tracked_android(root: &Path) -> bool {
    git2::Repository::open(root)
        .and_then(|repo| repo.index())
        .is_ok_and(|index| {
            index
                .iter()
                .any(|entry| entry.path.starts_with(b"android/"))
        })
}

fn architecture(value: &str) -> Result<&str> {
    match value.trim() {
        value @ ("arm64-v8a" | "armeabi-v7a" | "x86" | "x86_64") => Ok(value),
        _ => Err("The selected Android device did not report a supported architecture. Reconnect it and run again."),
    }
}

fn apk_from_metadata(
    android: &Path,
    variant: &str,
    abi: &str,
    scripts: &[Script],
) -> Result<PathBuf> {
    let output = android.join("app/build/outputs/apk").join(variant);
    let metadata =
        snapshot::bounded_json(&output, "output-metadata.json", 1024 * 1024).map_err(|_| {
            "The Android build did not produce an installable release APK. Review its build output."
        })?;
    let ids: Vec<_> = scripts
        .iter()
        .filter_map(|script| script.app_id.as_deref())
        .filter(|id| !id.contains("${"))
        .collect();
    if !ids.is_empty()
        && !ids
            .iter()
            .any(|id| Some(*id) == metadata["applicationId"].as_str())
    {
        return Err("The built app’s ID does not match these Maestro tests. Update the tests to use this app’s Android package.");
    }
    let elements = metadata["elements"]
        .as_array()
        .ok_or("The Android APK metadata is incomplete.")?;
    let eligible: Vec<_> = elements
        .iter()
        .filter(|element| {
            element["filters"].as_array().is_some_and(|filters| {
                filters
                    .iter()
                    .all(|filter| filter["filterType"] == "ABI" && filter["value"] == abi)
            })
        })
        .collect();
    if eligible.len() != 1 {
        return Err("This Android build produced multiple APK variants. Configure a single release APK for the app’s device tests.");
    }
    let file = eligible[0]["outputFile"]
        .as_str()
        .ok_or("The Android build did not identify its APK.")?;
    let apk = snapshot::inside(&output, file)?;
    apps::validate_apk(&apk)?;
    Ok(apk)
}

pub(super) fn prepare_and_install(
    root: &Path,
    device: &Device,
    scripts: &[Script],
    output: &Path,
    cancel: &AtomicBool,
    lease: &fs::File,
    mut progress: impl FnMut(&str) -> Result<()>,
    log: impl FnMut(&str),
) -> Result<PathBuf> {
    if !supported(root) {
        return Err("This checkout has no Android app to build. Link the app’s Expo or Android project in Code, then run again.");
    }
    let adb = environment::adb_program()
        .ok_or("The Android SDK is needed to build and install this app.")?;
    progress("preparing")?;
    let jdk = android_java::for_build(root)?;
    let mut builder = Builder {
        root,
        cancel,
        lease,
        jdk: Some(&jdk),
        started: Instant::now(),
        log,
    };
    (builder.log)(&format!(
        "Using Java {} for Android builds ({}).\n",
        jdk.major,
        jdk.home.display()
    ));
    let out = process::invoke_maestro(
        &adb,
        &[
            "-s".into(),
            device.id.clone(),
            "shell".into(),
            "getprop".into(),
            "ro.product.cpu.abi".into(),
        ],
        root,
        Duration::from_secs(15),
        cancel,
        Some(lease),
        &mut builder.log,
    )?;
    if out.code != 0 {
        return Err("The selected test device is unavailable. Reconnect it and run again.");
    }
    let abi = architecture(&out.text)?;
    let apk = compile(root, abi, scripts, &mut builder, &mut progress)?;
    if cancel.load(Ordering::Relaxed) {
        return Err("Check cancelled.");
    }
    progress("installing")?;
    (builder.log)("Installing the latest APK on the selected test device…\n");
    apps::install_to(root, device, &apk, &adb, cancel, lease, &mut builder.log)?;
    apps::check(root, device, scripts, cancel, Some(lease))?.require_installed()?;
    let mut digest = Sha256::new();
    let mut file = fs::File::open(&apk).map_err(|_| "Could not record the built APK.")?;
    let mut buffer = [0; 65536];
    loop {
        let count = file
            .read(&mut buffer)
            .map_err(|_| "Could not hash the built APK.")?;
        if count == 0 {
            break;
        }
        digest.update(&buffer[..count]);
    }
    let sha256: String = digest
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let receipt = json!({ "apk": apk, "sha256": sha256, "architecture": abi, "checkout": root,
        "builtAt": crate::repository_checks::model::now(), "variant": variant(root) });
    fs::write(
        output.join("android-build.json"),
        serde_json::to_vec_pretty(&receipt).unwrap(),
    )
    .map_err(|_| "The app was installed, but its build receipt could not be saved.")?;
    Ok(apk)
}

fn compile<L: FnMut(&str)>(
    root: &Path,
    abi: &str,
    scripts: &[Script],
    builder: &mut Builder<L>,
    progress: &mut impl FnMut(&str) -> Result<()>,
) -> Result<PathBuf> {
    if root.join("package.json").is_file() {
        builder.dependencies()?;
    }
    if expo(root) && !tracked_android(root) {
        (builder.log)("Preparing the Android project from this checkout…\n");
        let cli = root.join("node_modules/expo/bin/cli");
        if !cli.is_file() {
            return Err(
                "Expo’s local build tools are missing after dependency setup. Review Output.",
            );
        }
        expo_native::prepare(root, || {
            builder.run(
                &tool("node")?,
                &[
                    cli.to_string_lossy().into_owned(),
                    "prebuild".into(),
                    "--platform".into(),
                    "android".into(),
                    "--no-install".into(),
                    "--clean".into(),
                    "--skip-dependency-update".into(),
                    "react-native,react".into(),
                ],
                root,
                "Android project setup failed. Review Output for the Expo error.",
            )?;
            Ok(())
        })?;
    }
    let android = if wrapper(&root.join("android")).is_file() {
        root.join("android")
    } else {
        root.to_owned()
    };
    let gradle = wrapper(&android);
    if !gradle.is_file() {
        return Err(
            "This checkout did not produce an Android build project. Review the setup output.",
        );
    }
    progress("building")?;
    (builder.log)(
        "Building the latest APK from this checkout; compatible Gradle outputs are reused.\n",
    );
    let variant = variant(root);
    let mut args = vec![
        if variant == "release" {
            ":app:assembleRelease".into()
        } else {
            ":app:assembleDebug".into()
        },
        format!("-PreactNativeArchitectures={abi}"),
        "--console=plain".into(),
        "--no-daemon".into(),
        "--max-workers=2".into(),
    ];
    if let Some(jdk) = builder.jdk {
        if android_java::daemon_version(&android)?.is_some_and(|major| major != jdk.major) {
            return Err("This app’s Gradle daemon Java selection changed during preparation. Run again to select its matching JDK.");
        }
        // A user/project gradle.properties can otherwise override JAVA_HOME for the daemon.
        args.push(format!("-Dorg.gradle.java.home={}", jdk.home.display()));
    }
    builder.run(&gradle, &args, &android, "The Android app could not be built. Review Output for the build error; no older APK was installed.")?;
    apk_from_metadata(&android, variant, abi, scripts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn dependency_overrides_need_a_receipt_for_the_exact_manifest_and_lock() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir_all(root.path().join("node_modules/example")).unwrap();
        let package =
            json!({ "dependencies": { "example": "1.0.0" }, "overrides": { "child": "2.0.0" } });
        let lock = json!({ "packages": { "": { "dependencies": package["dependencies"] }, "node_modules/example": { "version": "1.0.0" } } });
        fs::write(
            root.path().join("package.json"),
            serde_json::to_vec(&package).unwrap(),
        )
        .unwrap();
        fs::write(
            root.path().join("package-lock.json"),
            serde_json::to_vec(&lock).unwrap(),
        )
        .unwrap();
        fs::write(
            root.path().join("node_modules/.package-lock.json"),
            serde_json::to_vec(&lock).unwrap(),
        )
        .unwrap();
        assert!(!npm_tree_matches(root.path()));
        fs::write(
            root.path().join("node_modules/.inlark-dependencies.json"),
            dependency_key(root.path()).unwrap(),
        )
        .unwrap();
        assert!(npm_tree_matches(root.path()));
        let changed =
            json!({ "dependencies": { "example": "1.0.0" }, "overrides": { "child": "3.0.0" } });
        fs::write(
            root.path().join("package.json"),
            serde_json::to_vec(&changed).unwrap(),
        )
        .unwrap();
        assert!(!npm_tree_matches(root.path()));
    }

    #[test]
    #[cfg(unix)]
    fn a_failed_or_cancelled_build_never_returns_a_stale_apk() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        let output = root.path().join("app/build/outputs/apk/debug");
        fs::create_dir_all(&output).unwrap();
        fs::write(output.join("app-debug.apk"), b"PK\x03\x04old build").unwrap();
        fs::write(output.join("output-metadata.json"), serde_json::to_vec(&json!({ "applicationId": "com.example.app", "elements": [{ "filters": [], "outputFile": "app-debug.apk" }] })).unwrap()).unwrap();
        let wrapper = wrapper(root.path());
        fs::write(&wrapper, "#!/bin/sh\n[ \"$1\" = :app:assembleDebug ] && [ \"$2\" = -PreactNativeArchitectures=arm64-v8a ] && [ \"$6\" = \"-Dorg.gradle.java.home=$JAVA_HOME\" ] || exit 9\nexit 1\n").unwrap();
        fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o700)).unwrap();
        let cancel = AtomicBool::new(false);
        let lease = fs::File::create(root.path().join("lease")).unwrap();
        let jdk = android_java::Jdk {
            home: root.path().join("Selected JDK with spaces"),
            major: 17,
        };
        let mut builder = Builder {
            root: root.path(),
            cancel: &cancel,
            lease: &lease,
            jdk: Some(&jdk),
            started: Instant::now(),
            log: |_: &str| {},
        };
        assert!(compile(
            root.path(),
            "arm64-v8a",
            &[],
            &mut builder,
            &mut |_: &str| Ok(())
        )
        .unwrap_err()
        .contains("no older APK"));
        cancel.store(true, Ordering::Relaxed);
        assert_eq!(
            compile(
                root.path(),
                "arm64-v8a",
                &[],
                &mut builder,
                &mut |_: &str| Ok(())
            )
            .unwrap_err(),
            "Check cancelled."
        );
        cancel.store(false, Ordering::Relaxed);
        fs::write(&wrapper, "#!/bin/sh\n[ \"$1\" = :app:assembleDebug ] && [ \"$2\" = -PreactNativeArchitectures=arm64-v8a ] && [ \"$6\" = \"-Dorg.gradle.java.home=$JAVA_HOME\" ] || exit 9\nexit 0\n").unwrap();
        assert!(compile(
            root.path(),
            "arm64-v8a",
            &[],
            &mut builder,
            &mut |_: &str| Ok(())
        )
        .is_ok());
        assert_eq!(variant(root.path()), "debug");
    }

    #[test]
    fn selects_the_builds_declared_apk_and_rejects_other_apps_or_escaping_paths() {
        let root = tempfile::tempdir().unwrap();
        let output = root.path().join("app/build/outputs/apk/release");
        fs::create_dir_all(&output).unwrap();
        fs::write(output.join("app-release.apk"), b"PK\x03\x04fixture").unwrap();
        let scripts = [Script {
            file: ".maestro/launch.yaml".into(),
            name: "Launch".into(),
            app_id: Some("com.example.app".into()),
        }];
        let mut metadata = json!({ "applicationId": "com.example.app", "elements": [{ "filters": [], "outputFile": "app-release.apk" }] });
        let write = |value: &Value| {
            fs::write(
                output.join("output-metadata.json"),
                serde_json::to_vec(value).unwrap(),
            )
            .unwrap()
        };
        write(&metadata);
        assert!(apk_from_metadata(root.path(), "release", "arm64-v8a", &scripts).is_ok());
        metadata["applicationId"] = json!("com.example.old");
        write(&metadata);
        assert!(apk_from_metadata(root.path(), "release", "arm64-v8a", &scripts).is_err());
        metadata["applicationId"] = json!("com.example.app");
        metadata["elements"][0]["outputFile"] = json!("../../../../outside.apk");
        write(&metadata);
        assert!(apk_from_metadata(root.path(), "release", "arm64-v8a", &scripts).is_err());
    }

    #[test]
    fn compiles_only_the_selected_device_architecture() {
        assert_eq!(architecture("arm64-v8a\r\n").unwrap(), "arm64-v8a");
        assert!(architecture("arm64-v8a; other-command").is_err());
    }
}
