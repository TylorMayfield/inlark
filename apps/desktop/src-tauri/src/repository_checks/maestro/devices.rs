//! Explicit local device setup. Never replaces an existing simulator or uploads to the cloud.
use super::{environment, environment::Device, Environment};
use crate::repository_checks::{model::Result, process};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceRequest {
    pub platform: String,
    pub os_version: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceOutcome {
    pub environment: Environment,
    pub device_id: Option<String>,
    pub error: Option<String>,
}

static SETTING_UP: AtomicBool = AtomicBool::new(false);
struct SetupGuard;
impl Drop for SetupGuard {
    fn drop(&mut self) {
        SETTING_UP.store(false, Ordering::Release);
    }
}

fn arguments(request: &DeviceRequest) -> Result<Vec<String>> {
    if request.platform != "android" && request.platform != "ios" {
        return Err("Choose iOS or Android for the test device.");
    }
    if request.platform == "ios" && !cfg!(target_os = "macos") {
        return Err("iOS simulators require macOS and Xcode. Choose Android on this computer.");
    }
    let mut args = vec![
        "--no-ansi".into(),
        "start-device".into(),
        "--platform".into(),
        request.platform.clone(),
    ];
    if let Some(version) = request.os_version.as_deref().filter(|v| !v.is_empty()) {
        if version.len() > 3
            || !version.bytes().all(|c| c.is_ascii_digit())
            || version.parse::<u16>().unwrap_or(0) == 0
        {
            return Err(
                "Enter a whole-number iOS major version or Android API level, such as 18 or 35.",
            );
        }
        // Supported by older and current Maestro releases; omit to use the CLI default.
        args.extend(["--os-version".into(), version.into()]);
    }
    Ok(args)
}

fn selected_device(before: &[Device], after: &[Device], platform: &str) -> Option<String> {
    let candidates: Vec<_> = after.iter().filter(|d| d.platform == platform).collect();
    let added: Vec<_> = candidates
        .iter()
        .filter(|d| {
            !before
                .iter()
                .any(|old| old.id == d.id && old.platform == d.platform)
        })
        .collect();
    if added.len() == 1 {
        Some(added[0].id.clone())
    } else {
        // Do not guess which pre-existing device Maestro reused.
        None
    }
}

pub fn create(root: &Path, request: DeviceRequest, log: impl FnMut(&str)) -> Result<DeviceOutcome> {
    arguments(&request)?;
    if request.platform == "android" {
        super::container::context(root)?;
        let devices = super::headless::devices();
        let device_id = devices.iter().find(|device| request.os_version.as_deref().filter(|version| !version.is_empty())
            .is_none_or(|version| device.id == format!("inlark-headless-{version}")))
            .map(|device| device.id.clone()).ok_or("Install a matching Android system image in Android Studio’s SDK Manager, then refresh devices. Headless devices use the image for this computer’s architecture.")?;
        let mut log = log;
        log("Headless Android is ready. It starts without a desktop window for each run and closes afterward.\n");
        return Ok(DeviceOutcome {
            environment: environment::environment(root)?,
            device_id: Some(device_id),
            error: None,
        });
    }
    let program = environment::program()
        .ok_or("Install the local Maestro CLI before creating a test device.")?;
    SETTING_UP
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .map_err(|_| {
            "A test device is already being prepared. Wait for it to finish, then refresh devices."
        })?;
    let _guard = SetupGuard;
    prepare(
        &program,
        root,
        &request,
        || environment::environment(root),
        log,
    )
}

fn prepare(
    program: &Path,
    root: &Path,
    request: &DeviceRequest,
    mut discover: impl FnMut() -> Result<Environment>,
    log: impl FnMut(&str),
) -> Result<DeviceOutcome> {
    let args = arguments(request)?;
    let before = discover()?;
    let result = process::invoke_maestro(
        program,
        &args,
        root,
        Duration::from_secs(300),
        &AtomicBool::new(false),
        None,
        log,
    );
    let after = discover()?;
    let error = match result {
        Ok(output) if output.code == 0 && !after.devices.iter().any(|device| device.platform == request.platform) => Some("Maestro finished setup, but no running device is visible yet. Refresh devices and check the setup output.".into()),
        Ok(output) if output.code == 0 => None,
        Ok(_) => Some("The test device could not start. Check the setup output below for the required runtime or SDK.".into()),
        Err(error) if error.contains("timed out") => Some("Device setup timed out after 5 minutes. Check the runtime, then refresh devices before trying again.".into()),
        Err(error) => Some(error.into()),
    };
    let device_id = if error.is_none() {
        selected_device(&before.devices, &after.devices, &request.platform)
    } else {
        None
    };
    Ok(DeviceOutcome {
        environment: after,
        device_id,
        error,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn device(id: &str, platform: &str) -> Device {
        Device {
            id: id.into(),
            name: id.into(),
            platform: platform.into(),
        }
    }
    #[test]
    fn creates_locally_without_replacing_existing_devices() {
        assert_eq!(
            arguments(&DeviceRequest {
                platform: "android".into(),
                os_version: Some("35".into())
            })
            .unwrap(),
            [
                "--no-ansi",
                "start-device",
                "--platform",
                "android",
                "--os-version",
                "35"
            ]
        );
        assert_eq!(
            arguments(&DeviceRequest {
                platform: "android".into(),
                os_version: None
            })
            .unwrap()
            .len(),
            4
        );
        for version in [
            "18.2",
            "35.1",
            "0",
            "9999",
            "--force-create",
            "35;reboot",
            "../35",
            "35\n",
            ".35",
            "35..1",
            "35.",
        ] {
            assert!(arguments(&DeviceRequest {
                platform: "android".into(),
                os_version: Some(version.into())
            })
            .is_err());
        }
        assert!(arguments(&DeviceRequest {
            platform: "web".into(),
            os_version: None
        })
        .is_err());
    }
    #[test]
    fn selects_only_a_new_device_without_switching_to_an_unrelated_one() {
        let before = vec![device("old", "android"), device("ios", "ios")];
        let after = vec![
            device("old", "android"),
            device("new", "android"),
            device("ios", "ios"),
        ];
        assert_eq!(
            selected_device(&before, &after, "android"),
            Some("new".into())
        );
        assert_eq!(selected_device(&after, &after, "android"), None);
        assert_eq!(selected_device(&before, &before, "android"), None);
        assert_eq!(
            selected_device(&[], &[device("ios", "ios")], "android"),
            None
        );
    }
    #[cfg(unix)]
    #[test]
    fn setup_streams_real_process_output_and_requires_successful_device_discovery() {
        use std::{fs, os::unix::fs::PermissionsExt};
        let root = tempfile::tempdir().unwrap();
        let program = root.path().join("fixture-maestro");
        let request = DeviceRequest {
            platform: "android".into(),
            os_version: None,
        };
        fn env(devices: Vec<Device>) -> Environment {
            Environment {
                installed: true,
                devices,
                scripts: vec![],
                error: None,
                device_platforms: vec!["android".into()],
            }
        }
        for (exit, discovered) in [(0, true), (1, true), (0, false)] {
            fs::write(&program, format!("#!/bin/sh\nprintf '%s\\n' \"$@\"\nprintf 'runtime detail\\n' >&2\nexit {exit}\n")).unwrap();
            fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
            let mut calls = 0;
            let mut log = String::new();
            let result = prepare(
                &program,
                root.path(),
                &request,
                || {
                    calls += 1;
                    Ok(env(if discovered && calls == 2 {
                        vec![device("new-emulator", "android")]
                    } else {
                        vec![]
                    }))
                },
                |chunk| log.push_str(chunk),
            )
            .unwrap();
            assert!(log.contains("start-device"));
            assert!(log.contains("runtime detail"));
            assert!(!log.contains("force-create"));
            if exit == 0 && discovered {
                assert_eq!(result.device_id.as_deref(), Some("new-emulator"));
                assert!(result.error.is_none());
            } else {
                assert!(result.device_id.is_none());
                assert!(result.error.is_some());
            }
        }
    }
}
