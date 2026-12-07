//! Per-run native emulation retains hardware acceleration on macOS and Windows.
//! AVD state is private and temporary; no existing emulator is stopped or edited.
use super::environment::Device;
use crate::repository_checks::{android, model::Result, process};
use std::{
    fs,
    io::Read,
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

const PREFIX: &str = "inlark-headless-";
struct Image {
    api: u32,
    path: PathBuf,
    abi: &'static str,
}

fn images() -> Vec<Image> {
    let Some(sdk) = android::sdk() else {
        return vec![];
    };
    let abi = if cfg!(target_arch = "aarch64") {
        "arm64-v8a"
    } else {
        "x86_64"
    };
    let mut result = vec![];
    for api in fs::read_dir(sdk.root.join("system-images"))
        .into_iter()
        .flatten()
        .flatten()
        .take(100)
    {
        let Some(level) = api
            .file_name()
            .to_str()
            .and_then(|name| name.strip_prefix("android-"))
            .and_then(|level| level.parse::<u32>().ok())
        else {
            continue;
        };
        for tag in [
            "google_apis",
            "default",
            "google_apis_playstore",
            "google_apis_playstore_ps16k",
        ] {
            let path = api.path().join(tag).join(abi);
            if path.join("system.img").is_file() && path.join("kernel-ranchu").is_file() {
                result.push(Image {
                    api: level,
                    path,
                    abi,
                });
                break;
            }
        }
    }
    result.sort_by_key(|image| std::cmp::Reverse(image.api));
    result
}

pub(super) fn devices() -> Vec<Device> {
    images()
        .into_iter()
        .map(|image| Device {
            id: format!("{PREFIX}{}", image.api),
            name: format!("Headless Android · API {}", image.api),
            platform: "android".into(),
        })
        .collect()
}
pub(super) fn managed(id: &str) -> bool {
    id.starts_with(PREFIX)
}

fn arguments(name: &str, port: u16) -> Vec<String> {
    [
        "-avd",
        name,
        "-no-window",
        "-no-audio",
        "-no-boot-anim",
        "-no-snapshot",
        "-no-metrics",
        "-gpu",
        "swiftshader",
        "-accel",
        "on",
        "-port",
        &port.to_string(),
    ]
    .into_iter()
    .map(str::to_owned)
    .collect()
}

pub(super) struct Emulator {
    child: Child,
    #[cfg(windows)]
    _job: crate::local_process_windows::Job,
    _directory: tempfile::TempDir,
    pub device_id: String,
}
impl Drop for Emulator {
    fn drop(&mut self) {
        #[cfg(unix)]
        unsafe {
            libc::kill(-(self.child.id() as i32), libc::SIGKILL);
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub(super) fn start(
    id: &str,
    root: &Path,
    cancel: &AtomicBool,
    log: &mut impl FnMut(&str),
) -> Result<Emulator> {
    let image = images().into_iter().find(|image| id == format!("{PREFIX}{}", image.api))
        .ok_or("Install an Android system image for this computer in Android Studio, then refresh test devices.")?;
    let sdk = android::sdk().ok_or("Install the Android SDK to start a headless test device.")?;
    let adb = sdk.adb();
    let directory =
        tempfile::tempdir().map_err(|_| "Could not prepare the headless Android device.")?;
    let avd = directory.path().join("inlark.avd");
    fs::create_dir(&avd).map_err(|_| "Could not prepare the headless Android device.")?;
    fs::write(
        directory.path().join("inlark.ini"),
        format!(
            "avd.ini.encoding=UTF-8\npath={}\ntarget=android-{}\n",
            avd.display(),
            image.api
        ),
    )
    .map_err(|_| "Could not configure the headless Android device.")?;
    let arch = if image.abi == "arm64-v8a" {
        "arm64"
    } else {
        "x86_64"
    };
    fs::write(avd.join("config.ini"), format!("AvdId=inlark\navd.ini.displayname=inlark\navd.ini.encoding=UTF-8\nabi.type={}\nhw.cpu.arch={arch}\nhw.cpu.ncore=2\nhw.ramSize=1536\nhw.lcd.width=1080\nhw.lcd.height=1920\nhw.lcd.density=420\nhw.keyboard=yes\nhw.gpu.enabled=yes\nhw.gpu.mode=swiftshader\ndisk.dataPartition.size=4G\nimage.sysdir.1={}\ntag.id=google_apis\n", image.abi, image.path.display()))
        .map_err(|_| "Could not configure the headless Android device.")?;
    let (port, console, debug) = (5554..=5680)
        .step_by(2)
        .find_map(|port| {
            Some((
                port,
                TcpListener::bind(("127.0.0.1", port)).ok()?,
                TcpListener::bind(("127.0.0.1", port + 1)).ok()?,
            ))
        })
        .ok_or(
            "No free Android emulator ports are available. Stop an unused device and try again.",
        )?;
    let log_path = directory.path().join("emulator.log");
    let output =
        fs::File::create(&log_path).map_err(|_| "Could not create the headless device log.")?;
    let mut command = Command::new(sdk.emulator());
    command
        .args(arguments("inlark", port))
        .env("ANDROID_AVD_HOME", directory.path())
        .env("ANDROID_HOME", &sdk.root)
        .env("ANDROID_SDK_ROOT", &sdk.root)
        .stdin(Stdio::null())
        .stdout(Stdio::from(
            output
                .try_clone()
                .map_err(|_| "Could not open the device log.")?,
        ))
        .stderr(Stdio::from(output));
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000 | 0x00000004);
    }
    #[cfg(windows)]
    let job = crate::local_process_windows::Job::new()
        .map_err(|_| "Could not protect the headless emulator process lifetime.")?;
    drop((console, debug));
    let child = command.spawn().map_err(|_| "Could not start the headless emulator. Install Android Emulator in Android Studio’s SDK Manager.")?;
    #[cfg(windows)]
    let child = {
        let mut child = child;
        if job.start(&child).is_err() {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Could not start the protected headless emulator.");
        }
        child
    };
    let mut emulator = Emulator {
        child,
        #[cfg(windows)]
        _job: job,
        _directory: directory,
        device_id: format!("emulator-{port}"),
    };
    let started = Instant::now();
    log("Starting a private, accelerated Android device without a desktop window…\n");
    while started.elapsed() < Duration::from_secs(240) {
        if cancel.load(Ordering::Relaxed) {
            return Err("Check cancelled.");
        }
        if let Some(status) = emulator
            .child
            .try_wait()
            .map_err(|_| "Could not check the headless device.")?
        {
            let mut bytes = vec![];
            if let Ok(file) = fs::File::open(&log_path) {
                let _ = file.take(65536).read_to_end(&mut bytes);
            }
            log(&String::from_utf8_lossy(&bytes));
            log(&format!("Android emulator exited with {status}.\n"));
            return Err("The headless Android device could not start. Review Output for the emulator error.");
        }
        let ready = process::invoke_maestro(
            &adb,
            &[
                "-s".into(),
                emulator.device_id.clone(),
                "shell".into(),
                "getprop".into(),
                "sys.boot_completed".into(),
            ],
            root,
            Duration::from_secs(5),
            cancel,
            None,
            |_| {},
        );
        if ready.is_ok_and(|out| out.code == 0 && out.text.trim() == "1") {
            return Ok(emulator);
        }
        thread::sleep(Duration::from_millis(400));
    }
    Err("The headless Android device did not finish startup within four minutes. Check the Android runtime and try again.")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_device_has_no_window_snapshot_or_software_cpu_fallback() {
        let args = arguments("inlark", 5556);
        for option in ["-no-window", "-no-audio", "-no-snapshot", "-no-metrics"] {
            assert!(args.iter().any(|arg| arg == option));
        }
        assert!(args.windows(2).any(|args| args == ["-accel", "on"]));
        assert!(args.windows(2).any(|args| args == ["-port", "5556"]));
    }
    #[test]
    #[ignore = "requires an installed native Android system image and hardware acceleration"]
    fn live_headless_device_boots_and_closes_its_process_tree() {
        let device = devices()
            .into_iter()
            .next()
            .expect("Install an Android system image");
        let root = tempfile::tempdir().unwrap();
        let emulator = start(
            &device.id,
            root.path(),
            &AtomicBool::new(false),
            &mut |chunk| print!("{chunk}"),
        )
        .unwrap();
        let pid = emulator.child.id();
        println!("Booted {} without a desktop window", emulator.device_id);
        drop(emulator);
        #[cfg(unix)]
        assert_ne!(
            unsafe { libc::kill(pid as i32, 0) },
            0,
            "The emulator must stop after its run"
        );
    }
}
