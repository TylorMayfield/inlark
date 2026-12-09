//! Android builds and Maestro execute in reusable-toolchain Docker containers.
//! Only a private source snapshot and a loopback ADB relay cross the boundary.
use super::{adb_bridge::Bridge, environment, headless, runner::Probes, RunDetails};
use crate::{
    local_tools::{find_tool, Tool},
    repository_checks::{model::Result, process, runner, snapshot},
};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Duration,
};

const DOCKERFILE: &str = include_str!("container/Android.Dockerfile");
const SCRIPT: &str = include_str!("container/run.py");
const RELAY: &str = include_str!("container/bridge.py");

pub(super) fn toolchain() -> String {
    let mut hash = Sha256::new();
    hash.update(DOCKERFILE);
    hash.update(SCRIPT);
    hash.update(RELAY);
    let digest: String = hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!("inlark-android-runner:{}", &digest[..16])
}

pub(super) fn context(root: &Path) -> Result<(PathBuf, String)> {
    let docker = find_tool(Tool::Docker)
        .ok_or("Install Docker in Settings → Tools to run Android builds and tests.")?;
    let context = runner::local_context(&docker, root)?;
    Ok((docker, context))
}

fn strings(values: &[&str]) -> Vec<String> {
    values.iter().map(|value| (*value).into()).collect()
}

fn create_args(name: &str, image: &str, cache: &str) -> Vec<String> {
    strings(&[
        "container",
        "create",
        "--name",
        name,
        "--label",
        "com.inlark.check=true",
        "--label",
        "com.inlark.android=true",
        "--platform",
        "linux/amd64",
        "--init",
        "--cpus",
        "2",
        "--memory",
        "4g",
        "--pids-limit",
        "1024",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--publish",
        "127.0.0.1::48037/tcp",
        "--mount",
        &format!("type=volume,source={cache},target=/cache"),
        "--env",
        &format!("INLARK_TOOLCHAIN={image}"),
        image,
    ])
}

struct Container<'a> {
    docker: &'a Path,
    context: &'a str,
    root: &'a Path,
    name: String,
    created: bool,
}
impl Container<'_> {
    fn call(
        &self,
        args: &[String],
        timeout: Duration,
        cancel: &AtomicBool,
        log: impl FnMut(&str),
    ) -> Result<process::Output> {
        let mut fixed = strings(&["--context", self.context]);
        fixed.extend_from_slice(args);
        process::invoke(self.docker, &fixed, self.root, timeout, cancel, log)
    }
    fn require(
        &self,
        args: &[String],
        timeout: Duration,
        cancel: &AtomicBool,
        log: impl FnMut(&str),
        error: &'static str,
    ) -> Result<process::Output> {
        let out = self.call(args, timeout, cancel, log)?;
        if out.code == 0 {
            Ok(out)
        } else {
            Err(error)
        }
    }
    fn export(&self, output: &Path) -> Result<()> {
        let args = strings(&[
            "--context",
            self.context,
            "container",
            "cp",
            &format!("{}:/artifacts", self.name),
            "-",
        ]);
        let out = process::invoke_export(
            self.docker,
            &args,
            self.root,
            Duration::from_secs(45),
            |_| {},
        )?;
        if out.code != 0 {
            return Err("Could not collect Android run artifacts from Docker.");
        }
        export_archive(&out.bytes, output)
    }
}
impl Drop for Container<'_> {
    fn drop(&mut self) {
        if self.created {
            let _ = self.call(
                &strings(&["container", "rm", "--force", &self.name]),
                Duration::from_secs(20),
                &AtomicBool::new(false),
                |_| {},
            );
        }
    }
}

/// Stream boundaries need not align with progress lines.
#[derive(Default)]
struct Progress {
    pending: String,
}
impl Progress {
    fn accept(&mut self, chunk: &str, phase: &mut impl FnMut(&str) -> Result<()>) -> Result<()> {
        self.pending.push_str(chunk);
        while let Some(end) = self.pending.find('\n') {
            let line: String = self.pending.drain(..=end).collect();
            if let Some(value) = line.trim().strip_prefix("::inlark-phase::") {
                if matches!(value, "preparing" | "building" | "installing" | "testing") {
                    phase(value)?;
                }
            }
        }
        if self.pending.len() > 4096 {
            self.pending.clear();
        }
        Ok(())
    }
}

pub(super) fn execute(
    root: &Path,
    details: &RunDetails,
    id: &str,
    context: &str,
    output: &Path,
    timeout: u64,
    cancel: &AtomicBool,
    probes: Option<&Probes>,
    mut phase: impl FnMut(&str) -> Result<()>,
    mut log: impl FnMut(&str),
) -> Result<process::Output> {
    let docker =
        find_tool(Tool::Docker).ok_or("Docker is no longer available. Check Settings → Tools.")?;
    let temporary =
        tempfile::tempdir().map_err(|_| "Could not prepare the Android container snapshot.")?;
    let source = temporary.path().join("input");
    fs::create_dir(&source).map_err(|_| "Could not prepare the Android container snapshot.")?;
    phase("preparing")?;
    log("Preparing a private snapshot for background Android builds and Maestro tests…\n");
    snapshot::copy_for_build(root, &source, ".inlark/Dockerfile.android", &mut log)?;
    // Local SDK paths, native output, and prior evidence never enter the Linux build.
    for relative in ["android/local.properties", "local.properties"] {
        let _ = fs::remove_file(source.join(relative));
    }
    for relative in [
        ".inlark/qa",
        ".gradle",
        ".cxx",
        "android/.gradle",
        "android/.cxx",
        "android/build",
        "android/app/build",
        "android/app/.cxx",
        "app/build",
    ] {
        let path = source.join(relative);
        if path.is_dir() {
            fs::remove_dir_all(path)
                .map_err(|_| "Could not exclude old Android outputs from the snapshot.")?;
        }
    }
    if let Some(probes) = probes {
        let folder = source.join(".maestro/inlark-probes");
        // Never reuse a checked-in folder of the same name, or follow a link out.
        if source.join(".maestro").is_symlink() || folder.symlink_metadata().is_ok() {
            return Err("Remove .maestro/inlark-probes from this repository before probing.");
        }
        fs::create_dir_all(&folder).map_err(|_| "Could not prepare the probe flows.")?;
        for (file, yaml) in &probes.files {
            fs::write(source.join(file), yaml).map_err(|_| "Could not prepare the probe flows.")?;
        }
    }
    for file in &details.files {
        snapshot::inside(&source, file).map_err(|_| "A selected Maestro flow was excluded from the container snapshot. Check the Docker ignore file.")?;
    }
    let mut container = Container {
        docker: &docker,
        context,
        root: temporary.path(),
        name: format!("inlark-check-{id}"),
        created: false,
    };
    let image = toolchain();
    let inspected = container.call(
        &strings(&["image", "inspect", &image]),
        Duration::from_secs(10),
        cancel,
        |_| {},
    )?;
    if inspected.code != 0 {
        let build = temporary.path().join("toolchain");
        fs::create_dir(&build).map_err(|_| "Could not prepare the Android toolchain image.")?;
        for (file, contents) in [
            ("Dockerfile", DOCKERFILE),
            ("run.py", SCRIPT),
            ("bridge.py", RELAY),
        ] {
            fs::write(build.join(file), contents)
                .map_err(|_| "Could not prepare the Android toolchain image.")?;
        }
        log("Preparing the reusable Android toolchain image. The first run downloads SDK tools and Maestro…\n");
        container.require(&strings(&["build", "--force-rm", "--platform", "linux/amd64", "--label", "com.inlark.android=true", "--tag", &image, build.to_str().ok_or("Unsupported toolchain path.")?]), Duration::from_secs(1800), cancel, &mut log,
            "Could not prepare the Android container tools. Review Output and check Docker’s network and available disk space.")?;
    }
    let mut hasher = Sha256::new();
    hasher.update(root.to_string_lossy().as_bytes());
    let key: String = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let cache = format!("inlark-android-{}", &key[..24]);
    container.require(
        &create_args(&container.name, &image, &cache),
        Duration::from_secs(30),
        cancel,
        &mut log,
        "Could not create the Android runner. Check Docker’s memory and disk space.",
    )?;
    container.created = true;
    container.require(
        &strings(&[
            "container",
            "cp",
            source.to_str().ok_or("Unsupported source path.")?,
            &format!("{}:/input", container.name),
        ]),
        Duration::from_secs(60),
        cancel,
        &mut log,
        "Could not copy the Android source snapshot into Docker.",
    )?;
    container.require(
        &strings(&["container", "start", &container.name]),
        Duration::from_secs(20),
        cancel,
        &mut log,
        "Could not start the background Android runner.",
    )?;
    let port = container.require(
        &strings(&["container", "port", &container.name, "48037/tcp"]),
        Duration::from_secs(10),
        cancel,
        |_| {},
        "Could not connect the Android runner to its local device.",
    )?;
    let port = port
        .text
        .trim()
        .strip_prefix("127.0.0.1:")
        .and_then(|port| port.parse::<u16>().ok())
        .filter(|port| *port > 0)
        .ok_or("Docker did not publish a loopback device connection.")?;
    let adb = environment::adb_program()
        .ok_or("Android SDK Platform-Tools are needed to connect to the test device.")?;
    let ready = process::invoke_maestro(
        &adb,
        &["start-server".into()],
        root,
        Duration::from_secs(10),
        cancel,
        None,
        &mut log,
    )?;
    if ready.code != 0 {
        return Err("Could not start the local Android device connection.");
    }
    let emulator = if headless::managed(&details.device_id) {
        Some(headless::start(&details.device_id, root, cancel, &mut log)?)
    } else {
        None
    };
    let device = emulator
        .as_ref()
        .map(|emulator| emulator.device_id.as_str())
        .unwrap_or(&details.device_id);
    let _bridge = Bridge::start(port)?;
    let scripts = environment::scripts(&source)?;
    let app_ids: Vec<_> = match probes {
        Some(probes) => vec![probes.app_id.as_str()],
        None => scripts
            .iter()
            .filter(|script| details.files.contains(&script.file))
            .filter_map(|script| script.app_id.as_deref())
            .filter(|id| !id.contains("${"))
            .collect(),
    };
    let request = temporary.path().join("request.json");
    fs::write(&request, serde_json::to_vec(&serde_json::json!({ "deviceId": device, "files": details.files, "appIds": app_ids, "timeoutSeconds": timeout, "probe": probes.is_some(), "offline": probes.is_some_and(|p| p.offline) })).unwrap()).map_err(|_| "Could not prepare the Android test request.")?;
    container.require(
        &strings(&[
            "container",
            "cp",
            request.to_str().ok_or("Unsupported request path.")?,
            &format!("{}:/request.json", container.name),
        ]),
        Duration::from_secs(15),
        cancel,
        &mut log,
        "Could not send the Android test request to Docker.",
    )?;
    let mut progress = Progress::default();
    let mut progress_error = None;
    let result = container.call(
        &strings(&[
            "container",
            "exec",
            &container.name,
            "python3",
            "-u",
            "/opt/inlark/run.py",
        ]),
        Duration::from_secs(1800 + timeout),
        cancel,
        |chunk| {
            if let Err(error) = progress.accept(chunk, &mut phase) {
                progress_error = Some(error);
            }
            log(chunk);
        },
    );
    if result.is_err() {
        // Stop the daemon-owned process immediately, even if exec was cancelled
        // before Python could write its process-group receipt. Unfinished media
        // is not imported as finalized evidence after forced cancellation.
        let _ = container.call(
            &strings(&["container", "stop", "--time", "1", &container.name]),
            Duration::from_secs(10),
            &AtomicBool::new(false),
            |_| {},
        );
        return result;
    }
    // Killing docker exec does not terminate its process in the daemon. Stop the
    // isolated build/test group first; PID1 keeps the relay alive for collection.
    let stopped = container.call(
        &strings(&[
            "container",
            "exec",
            &container.name,
            "python3",
            "/opt/inlark/run.py",
            "--stop",
        ]),
        Duration::from_secs(10),
        &AtomicBool::new(false),
        |_| {},
    );
    if !stopped.is_ok_and(|out| out.code == 0) {
        let _ = container.call(
            &strings(&["container", "stop", "--time", "1", &container.name]),
            Duration::from_secs(10),
            &AtomicBool::new(false),
            |_| {},
        );
        return result.and(Err(
            "Could not stop the Android workload cleanly. Its container was removed.",
        ));
    }
    let collected = container.call(
        &strings(&[
            "container",
            "exec",
            &container.name,
            "python3",
            "/opt/inlark/run.py",
            "--export",
        ]),
        Duration::from_secs(30),
        &AtomicBool::new(false),
        |_| {},
    );
    let exported = if collected.is_ok_and(|out| out.code == 0) {
        container.export(output)
    } else {
        Err("Could not collect current Android run artifacts.")
    };
    drop(emulator);
    if let Some(error) = progress_error {
        return Err(error);
    }
    if let Err(error) = exported {
        log(&format!("{error}\n"));
        if result.as_ref().is_ok_and(|out| out.code == 0) {
            return Err(error);
        }
    }
    result
}

/// Never extract arbitrary container paths, symbolic links, or tar metadata.
/// Reports have fixed destinations and visual evidence receives fresh flat names.
fn export_archive(bytes: &[u8], output: &Path) -> Result<()> {
    let mut offset = 0usize;
    let mut media = 0;
    while offset
        .checked_add(512)
        .is_some_and(|end| end <= bytes.len())
    {
        let header = &bytes[offset..offset + 512];
        if header.iter().all(|byte| *byte == 0) {
            return Ok(());
        }
        let size = std::str::from_utf8(&header[124..136])
            .ok()
            .and_then(|size| usize::from_str_radix(size.trim_matches(['\0', ' ']), 8).ok())
            .ok_or("The Android artifact archive is invalid.")?;
        let start = offset + 512;
        let end = start
            .checked_add(size)
            .filter(|end| *end <= bytes.len())
            .ok_or("The Android artifact archive is incomplete.")?;
        if matches!(header[156], 0 | b'0') {
            let name = String::from_utf8_lossy(&header[..100]);
            let name = name.trim_end_matches('\0');
            if !name.split('/').any(|part| part == "..") {
                let base = name.rsplit('/').next().unwrap_or("");
                let extension = Path::new(base)
                    .extension()
                    .and_then(|value| value.to_str())
                    .unwrap_or("");
                let file = if matches!(
                    name,
                    "artifacts/report.xml" | "artifacts/android-build.json"
                ) && size <= 2 * 1024 * 1024
                {
                    Some(base.to_owned())
                } else if media < 8
                    && (matches!(extension, "png" | "jpg" | "jpeg" | "webp")
                        && size <= 8 * 1024 * 1024
                        || matches!(extension, "mp4" | "webm") && size <= 32 * 1024 * 1024)
                {
                    media += 1;
                    Some(format!("capture-{media}.{extension}"))
                } else {
                    None
                };
                if let Some(file) = file {
                    fs::write(output.join(file), &bytes[start..end])
                        .map_err(|_| "Could not save Android run artifacts.")?;
                }
            }
        }
        offset = start
            .checked_add(
                size.checked_add(511)
                    .ok_or("Invalid Android archive size.")?
                    / 512
                    * 512,
            )
            .ok_or("Invalid Android archive size.")?;
    }
    Err("The Android artifact archive is incomplete.")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn container_has_only_its_cache_and_loopback_relay() {
        let args = create_args("inlark-check-test", "runner:test", "cache-test");
        assert!(args
            .windows(2)
            .any(|pair| pair == ["--publish", "127.0.0.1::48037/tcp"]));
        for forbidden in [
            "--privileged",
            "--network=host",
            "/var/run/docker.sock",
            "DISPLAY",
            "--volume",
            "--device",
        ] {
            assert!(!args.iter().any(|arg| arg.contains(forbidden)));
        }
        assert!(args.windows(2).any(|pair| pair == ["--cap-drop", "ALL"]));
    }
    #[test]
    fn progress_survives_split_chunks_and_ignores_unknown_phases() {
        let mut stream = Progress::default();
        let mut phases = vec![];
        let mut receive = |phase: &str| {
            phases.push(phase.to_owned());
            Ok(())
        };
        stream.accept("::inlark-ph", &mut receive).unwrap();
        stream
            .accept("ase::installing\n::inlark-phase::passed\n", &mut receive)
            .unwrap();
        assert_eq!(phases, ["installing"]);
    }
    #[test]
    fn container_archive_cannot_write_outside_the_run_or_import_symlinks() {
        fn entry(name: &str, kind: u8, body: &[u8]) -> Vec<u8> {
            let mut header = vec![0; 512];
            header[..name.len()].copy_from_slice(name.as_bytes());
            header[124..136].copy_from_slice(format!("{:011o}\0", body.len()).as_bytes());
            header[156] = kind;
            header.extend_from_slice(body);
            header.resize(header.len().div_ceil(512) * 512, 0);
            header
        }
        let dir = tempfile::tempdir().unwrap();
        let mut bytes = entry("output/../../escape.png", b'0', b"bad");
        bytes.extend(entry("output/link.png", b'2', b"bad"));
        bytes.extend(entry("artifacts/report.xml", b'0', b"<testsuite/>"));
        bytes.extend(entry(
            "output/screens/failure.png",
            b'0',
            b"\x89PNG\r\n\x1a\nactual",
        ));
        bytes.extend([0; 1024]);
        export_archive(&bytes, dir.path()).unwrap();
        assert_eq!(
            fs::read(dir.path().join("report.xml")).unwrap(),
            b"<testsuite/>"
        );
        assert!(dir.path().join("capture-1.png").is_file());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }
}
