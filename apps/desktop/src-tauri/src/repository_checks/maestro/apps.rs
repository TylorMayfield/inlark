//! Check the selected device before recording flow results. Installation is an explicit APK choice.
use super::environment::{self, Device, Script};
use crate::repository_checks::{model::Result, process};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppRequest {
    pub files: Vec<String>,
    pub device_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStatus {
    pub apps: Vec<App>,
    pub unchecked_files: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct App {
    pub app_id: String,
    pub installed: bool,
}

impl AppStatus {
    pub fn require_installed(&self) -> Result<()> {
        if self.apps.iter().any(|app| !app.installed) {
            Err("An app used by these tests is not installed on the selected device. Install its test build below, or correct the appId in the Maestro YAML, then run again.")
        } else {
            Ok(())
        }
    }
}

fn literal_app_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && !id.starts_with('-')
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

pub(super) fn selection(root: &Path, request: &AppRequest) -> Result<(Device, Vec<Script>)> {
    if !super::runner::valid_device_id(&request.device_id)
        || request.files.is_empty()
        || request.files.len() > 100
        || request
            .files
            .iter()
            .any(|file| !environment::flow_file(file))
    {
        return Err("Choose a connected test device and 1–100 repository Maestro flows.");
    }
    let env = environment::environment(root)?;
    let device = env
        .devices
        .into_iter()
        .find(|device| device.id == request.device_id)
        .ok_or(
            "That test device is no longer connected. Refresh devices and choose a running device.",
        )?;
    let mut scripts = vec![];
    for file in &request.files {
        let script = env
            .scripts
            .iter()
            .find(|script| &script.file == file)
            .ok_or("A selected Maestro flow is missing. Refresh the workflow list.")?;
        scripts.push(Script {
            file: script.file.clone(),
            name: script.name.clone(),
            app_id: script.app_id.clone(),
        });
    }
    Ok((device, scripts))
}

pub fn inspect(root: &Path, request: &AppRequest) -> Result<AppStatus> {
    let (device, scripts) = selection(root, request)?;
    if super::headless::managed(&device.id) {
        return Ok(AppStatus {
            apps: vec![],
            unchecked_files: scripts.into_iter().map(|script| script.file).collect(),
        });
    }
    check(root, &device, &scripts, &AtomicBool::new(false), None)
}

pub(super) fn check(
    root: &Path,
    device: &Device,
    scripts: &[Script],
    cancel: &AtomicBool,
    lease: Option<&fs::File>,
) -> Result<AppStatus> {
    check_with_tool(root, device, scripts, cancel, lease, |platform| {
        if platform == "android" {
            environment::adb_program()
                .ok_or("Android SDK Platform-Tools are needed to check the installed test app.")
        } else {
            crate::local_tools::find_program("xcrun")
                .ok_or("Xcode is needed to check the installed simulator app.")
        }
    })
}

fn check_with_tool(
    root: &Path,
    device: &Device,
    scripts: &[Script],
    cancel: &AtomicBool,
    lease: Option<&fs::File>,
    tool: impl FnOnce(&str) -> Result<PathBuf>,
) -> Result<AppStatus> {
    let mut ids = vec![];
    let mut unchecked_files = vec![];
    for script in scripts {
        match script.app_id.as_deref().filter(|id| literal_app_id(id)) {
            Some(id) if !ids.contains(&id) => ids.push(id),
            Some(_) => {}
            None => unchecked_files.push(script.file.clone()),
        }
    }
    let mut apps = vec![];
    if !ids.is_empty() && device.platform == "android" {
        let adb = tool("android")?;
        let out = process::invoke_maestro(
            &adb,
            &[
                "-s".into(),
                device.id.clone(),
                "shell".into(),
                "pm".into(),
                "list".into(),
                "packages".into(),
                "--user".into(),
                "current".into(),
            ],
            root,
            Duration::from_secs(15),
            cancel,
            lease,
            |_| {},
        )?;
        let packages = android_packages(out.code, &out.text)?;
        apps.extend(ids.into_iter().map(|id| App {
            app_id: id.into(),
            installed: packages.contains(id),
        }));
    } else if !ids.is_empty() && device.platform == "ios" {
        let xcrun = tool("ios")?;
        let started = Instant::now();
        for id in ids {
            let remaining = Duration::from_secs(20)
                .checked_sub(started.elapsed())
                .filter(|duration| !duration.is_zero())
                .ok_or("Checking installed simulator apps timed out. Refresh and try again.")?;
            let mut diagnostic = String::new();
            let out = process::invoke_maestro(
                &xcrun,
                &[
                    "simctl".into(),
                    "get_app_container".into(),
                    device.id.clone(),
                    id.into(),
                    "app".into(),
                ],
                root,
                remaining.min(Duration::from_secs(6)),
                cancel,
                lease,
                |chunk| diagnostic.push_str(chunk),
            )?;
            let installed = if out.code == 0 && Path::new(out.text.trim()).is_absolute() {
                true
            } else if diagnostic.contains("NSPOSIXErrorDomain, code=2")
                || diagnostic.contains("No such file or directory")
            {
                false
            } else {
                return Err("Could not check the simulator app. Make sure the selected simulator is booted, then refresh.");
            };
            apps.push(App {
                app_id: id.into(),
                installed,
            });
        }
    }
    Ok(AppStatus {
        apps,
        unchecked_files,
    })
}

fn android_packages(code: i32, text: &str) -> Result<HashSet<&str>> {
    let packages: HashSet<_> = text
        .lines()
        .filter_map(|line| line.trim().strip_prefix("package:"))
        .filter(|id| literal_app_id(id))
        .collect();
    if code != 0 || packages.is_empty() {
        return Err("Could not check apps on the selected Android device. Unlock it, wait for startup to finish, then refresh devices.");
    }
    Ok(packages)
}

pub fn install(
    root: &Path,
    request: &AppRequest,
    apk: &Path,
    lease: &fs::File,
    mut log: impl FnMut(&str),
) -> Result<AppStatus> {
    let (device, scripts) = selection(root, request)?;
    if device.platform != "android" {
        return Err("APK installation requires an Android device. Install an iOS simulator build with Xcode, then refresh.");
    }
    if super::headless::managed(&device.id) {
        return Err("Headless devices build and install the current app automatically when you run its tests.");
    }
    validate_apk(apk)?;
    let adb = environment::adb_program()
        .ok_or("Android SDK Platform-Tools are needed to install the test app.")?;
    install_to(
        root,
        &device,
        apk,
        &adb,
        &AtomicBool::new(false),
        lease,
        &mut log,
    )?;
    // An unrelated APK must never make the selected flows appear ready.
    check(
        root,
        &device,
        &scripts,
        &AtomicBool::new(false),
        Some(lease),
    )
}

pub(super) fn install_to(
    root: &Path,
    device: &Device,
    apk: &Path,
    adb: &Path,
    cancel: &AtomicBool,
    lease: &fs::File,
    mut log: impl FnMut(&str),
) -> Result<()> {
    let mut diagnostic = String::new();
    let out = process::invoke_maestro(
        adb,
        &[
            "-s".into(),
            device.id.clone(),
            "install".into(),
            "-r".into(),
            apk.to_string_lossy().into_owned(),
        ],
        root,
        Duration::from_secs(120),
        cancel,
        Some(lease),
        |chunk| {
            if diagnostic.len() < 65536 {
                diagnostic.push_str(chunk);
            }
            log(chunk);
        },
    )?;
    if out.code != 0 || !out.text.lines().any(|line| line.trim() == "Success") {
        return Err(install_error(&diagnostic));
    }
    Ok(())
}

pub(super) fn validate_apk(apk: &Path) -> Result<()> {
    if !apk.is_absolute()
        || !apk
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("apk"))
        || !apk
            .metadata()
            .is_ok_and(|meta| meta.is_file() && meta.len() <= 1024 * 1024 * 1024)
    {
        return Err("Choose a local Android .apk test build, up to 1 GB. An .aab store bundle cannot be installed directly.");
    }
    let mut header = [0; 4];
    fs::File::open(apk)
        .and_then(|mut file| file.read_exact(&mut header))
        .map_err(|_| "Could not read the selected APK. Choose the build again.")?;
    if header != *b"PK\x03\x04" {
        return Err("This file is not an APK archive. Choose a built Android .apk.");
    }
    Ok(())
}

fn install_error(diagnostic: &str) -> &'static str {
    if diagnostic.contains("INSTALL_FAILED_UPDATE_INCOMPATIBLE") {
        "This APK uses a different signing key from the installed app. Use a matching build; the existing app and its data were kept."
    } else if diagnostic.contains("INSTALL_FAILED_VERSION_DOWNGRADE") {
        "This APK is older than the installed app. Choose a newer build; the existing app and its data were kept."
    } else if diagnostic.contains("INSTALL_FAILED_NO_MATCHING_ABIS") {
        "This APK does not support the selected device’s architecture. Choose a matching APK or a universal build."
    } else if diagnostic.contains("INSTALL_FAILED_INSUFFICIENT_STORAGE") {
        "The test device does not have enough space for this APK. Free device storage and try again."
    } else {
        "Android could not install this APK. Review the install output and choose a build for the selected device."
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires an explicitly selected Android test device and APK"]
    fn live_android_install_and_readiness() {
        let device_id =
            std::env::var("INLARK_MAESTRO_TEST_DEVICE").expect("Select a test emulator");
        let app_id =
            std::env::var("INLARK_MAESTRO_TEST_APP_ID").expect("Set the test build app ID");
        let apk =
            PathBuf::from(std::env::var("INLARK_MAESTRO_TEST_APK").expect("Set the APK path"));
        assert!(literal_app_id(&app_id));
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join(".maestro")).unwrap();
        fs::write(
            root.path().join(".maestro/launch.yaml"),
            format!("appId: {app_id}\n---\n- launchApp\n"),
        )
        .unwrap();
        let request = AppRequest {
            files: vec![".maestro/launch.yaml".into()],
            device_id,
        };
        let before = inspect(root.path(), &request).unwrap();
        assert_eq!(before.apps[0].app_id, app_id);
        println!(
            "Before install: {} installed={}",
            app_id, before.apps[0].installed
        );
        let lease = fs::File::create(root.path().join("lease")).unwrap();
        let after = install(root.path(), &request, &apk, &lease, |chunk| {
            print!("{chunk}")
        })
        .unwrap();
        assert!(after.apps[0].installed);
        after.require_installed().unwrap();
    }

    #[cfg(unix)]
    fn fixture_tool(root: &Path, script: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let program = root.join("fixture-tool");
        fs::write(&program, script).unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
        program
    }

    #[test]
    #[cfg(unix)]
    fn checks_only_the_selected_device_and_deduplicates_static_app_ids() {
        let root = tempfile::tempdir().unwrap();
        let program = fixture_tool(root.path(), "#!/bin/sh\n[ \"$1\" = -s ] && [ \"$2\" = fixture-device ] && [ \"$3\" = shell ] && [ \"$4\" = pm ] && [ \"$5\" = list ] && [ \"$6\" = packages ] && [ \"$7\" = --user ] && [ \"$8\" = current ] || exit 3\nprintf 'package:android\\npackage:com.example.installed\\n'\n");
        let scripts: Vec<_> = [
            "com.example.installed",
            "com.example.missing",
            "com.example.installed",
            "${APP_ID}",
        ]
        .iter()
        .enumerate()
        .map(|(index, id)| Script {
            file: format!(".maestro/flow{index}.yaml"),
            name: "Flow".into(),
            app_id: Some((*id).into()),
        })
        .collect();
        let status = check_with_tool(
            root.path(),
            &Device {
                id: "fixture-device".into(),
                name: "Fixture".into(),
                platform: "android".into(),
            },
            &scripts,
            &AtomicBool::new(false),
            None,
            |_| Ok(program),
        )
        .unwrap();
        assert_eq!(status.apps.len(), 2);
        assert!(status.apps[0].installed);
        assert!(!status.apps[1].installed);
        assert_eq!(status.unchecked_files, [".maestro/flow3.yaml"]);
        assert!(status.require_installed().is_err());
    }

    #[test]
    #[cfg(unix)]
    fn apk_install_uses_one_path_argument_and_preserves_existing_data() {
        let root = tempfile::tempdir().unwrap();
        let program = fixture_tool(root.path(), "#!/bin/sh\n[ \"$#\" = 5 ] && [ \"$1\" = -s ] && [ \"$2\" = fixture-device ] && [ \"$3\" = install ] && [ \"$4\" = -r ] && [ -f \"$5\" ] || exit 3\nprintf 'Success\\n'\n");
        let apk = root.path().join("test build.apk");
        fs::write(&apk, b"PK\x03\x04fixture").unwrap();
        let lease = fs::File::create(root.path().join("lease")).unwrap();
        let device = Device {
            id: "fixture-device".into(),
            name: "Fixture".into(),
            platform: "android".into(),
        };
        assert!(install_to(
            root.path(),
            &device,
            &apk,
            &program,
            &AtomicBool::new(false),
            &lease,
            |_| {}
        )
        .is_ok());
        let program = fixture_tool(
            root.path(),
            "#!/bin/sh\necho 'Failure [INSTALL_FAILED_NO_MATCHING_ABIS]' >&2\nexit 1\n",
        );
        assert!(install_to(
            root.path(),
            &device,
            &apk,
            &program,
            &AtomicBool::new(false),
            &lease,
            |_| {}
        )
        .unwrap_err()
        .contains("architecture"));
    }

    #[test]
    fn package_checks_match_whole_ids_and_distinguish_device_errors() {
        let packages =
            android_packages(0, "package:com.example.app.debug\r\npackage:android\n").unwrap();
        assert!(!packages.contains("com.example.app"));
        assert!(packages.contains("com.example.app.debug"));
        assert!(android_packages(1, "package:com.example.app").is_err());
        assert!(android_packages(0, "Error: device offline").is_err());
        assert!(!literal_app_id("${APP_ID}"));
        assert!(!literal_app_id("com.example; reboot"));
    }

    #[test]
    fn only_missing_apps_block_and_dynamic_ids_remain_unverified() {
        let mut status = AppStatus {
            apps: vec![],
            unchecked_files: vec![".maestro/dynamic.yaml".into()],
        };
        assert!(status.require_installed().is_ok());
        status.apps.push(App {
            app_id: "com.example.app".into(),
            installed: false,
        });
        assert!(status.require_installed().is_err());
        status.apps[0].installed = true;
        assert!(status.require_installed().is_ok());
    }

    #[test]
    fn installer_requires_an_apk_and_never_recommends_removing_app_data() {
        let root = tempfile::tempdir().unwrap();
        let apk = root.path().join("test build.apk");
        fs::write(&apk, b"PK\x03\x04fixture").unwrap();
        assert!(validate_apk(&apk).is_ok());
        fs::write(&apk, b"not an APK").unwrap();
        assert!(validate_apk(&apk).is_err());
        let bundle = root.path().join("store.aab");
        fs::write(&bundle, b"PK\x03\x04fixture").unwrap();
        assert!(validate_apk(&bundle).unwrap_err().contains(".aab"));
        assert!(install_error("INSTALL_FAILED_UPDATE_INCOMPATIBLE").contains("data were kept"));
        assert!(install_error("INSTALL_FAILED_VERSION_DOWNGRADE").contains("newer build"));
        assert!(install_error("INSTALL_FAILED_NO_MATCHING_ABIS").contains("architecture"));
    }
}
