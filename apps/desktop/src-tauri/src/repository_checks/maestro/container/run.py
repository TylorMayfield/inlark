"""Build the current private snapshot, install it, and run local Maestro tests."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import time
from xml.etree import ElementTree

ROOT = Path("/cache/workspace")
INPUT = Path("/input")
OUTPUT = Path("/output")
CACHE = Path("/cache")
BUILD_DEADLINE = time.monotonic() + 1800
PID_FILE = Path("/runner.pid")


def phase(value):
    print("::inlark-phase::" + value, flush=True)


def call(args, cwd=None, capture=False):
    result = subprocess.run(args, cwd=cwd or ROOT, check=True, text=True,
                            stdout=subprocess.PIPE if capture else None,
                            timeout=max(0.1, BUILD_DEADLINE - time.monotonic()))
    return result.stdout.strip() if capture else ""


def read_json(path, default=None):
    return json.loads(path.read_text()) if path.is_file() else default


def digest_files(root):
    digest = hashlib.sha256()
    for path in sorted(root.rglob("*")):
        if path.is_file() and not path.is_symlink():
            name = str(path.relative_to(root)).encode()
            digest.update(len(name).to_bytes(8, "little"))
            digest.update(name)
            digest.update(path.stat().st_size.to_bytes(8, "little"))
            with path.open("rb") as file:
                for chunk in iter(lambda: file.read(65536), b""):
                    digest.update(chunk)
    return digest.hexdigest()


def prepare_source(source):
    # A fresh /input arrives with each run. Deletions propagate; Linux dependency
    # trees and incremental native outputs live only in this repository's volume.
    ROOT.mkdir(parents=True, exist_ok=True)
    package = read_json(source / "package.json", {})
    expo = any("expo" in package.get(key, {}) for key in ("dependencies", "devDependencies"))
    generated = expo and not (source / "android/gradlew").is_file()
    prior = read_json(CACHE / "source-kind.json", {})
    # Clear old generated/native source when changing project layout or branch.
    # A previous android/ must never override a current root-level Gradle project.
    if prior.get("generated") != generated:
        shutil.rmtree(ROOT / "android", ignore_errors=True)
        (CACHE / "native-source.txt").unlink(missing_ok=True)
        shutil.rmtree(CACHE / "native-outputs", ignore_errors=True)
    # No -o/-g: the container drops all capabilities, so it cannot chown.
    args = ["rsync", "-rlptD", "--delete", "--exclude=node_modules", "--exclude=.gradle",
            "--exclude=.cxx", "--exclude=.kotlin", "--exclude=build", "--exclude=local.properties"]
    if generated:
        args.append("--exclude=/android")
    call([*args, str(source) + "/", str(ROOT) + "/"])
    for path in ROOT.rglob("local.properties"):
        if "node_modules" not in path.parts:
            path.unlink()
    (CACHE / "source-kind.json").write_text(json.dumps({"generated": generated}))


def dependencies():
    if not (ROOT / "package.json").is_file():
        return
    digest = hashlib.sha256()
    digest.update(os.environ.get("INLARK_TOOLCHAIN", "").encode())
    # Install hooks and dependency patches can read arbitrary project files.
    # A lockfile match alone cannot establish that this dependency tree is current.
    digest.update(digest_files(INPUT).encode())
    key = digest.hexdigest()
    receipt = CACHE / "dependencies.txt"
    if receipt.is_file() and receipt.read_text() == key and (ROOT / "node_modules").is_dir():
        return
    receipt.unlink(missing_ok=True)
    if (ROOT / "pnpm-lock.yaml").is_file():
        args = ["corepack", "pnpm", "install", "--frozen-lockfile", "--prefer-offline"]
    elif (ROOT / "yarn.lock").is_file():
        args = ["corepack", "yarn", "install", "--frozen-lockfile"]
    elif (ROOT / "package-lock.json").is_file():
        args = ["npm", "ci", "--legacy-peer-deps", "--prefer-offline", "--no-audit", "--no-fund"]
    else:
        raise ValueError("Add a dependency lockfile before building this Android app.")
    call(args)
    receipt.write_text(key)


def prepare_native(package, source_key):
    expo = any("expo" in package.get(key, {}) for key in ("dependencies", "devDependencies"))
    generated = expo and not (INPUT / "android/gradlew").is_file()
    android = ROOT / "android"
    receipt = CACHE / "native-source.txt"
    if generated and (not receipt.is_file() or receipt.read_text() != source_key or not (android / "gradlew").is_file()):
        receipt.unlink(missing_ok=True)
        # Only runner-generated source is replaced. Caches are moved, not copied.
        paths = [".gradle", "build", "app/build", ".cxx", "app/.cxx", ".kotlin"]
        saved = CACHE / "native-outputs"
        saved.mkdir(exist_ok=True)
        for i, relative in enumerate(paths):
            destination = saved / str(i)
            if (android / relative).exists() and not destination.exists():
                shutil.move(str(android / relative), destination)
        shutil.rmtree(android, ignore_errors=True)
        call(["node", "node_modules/expo/bin/cli", "prebuild", "--platform", "android",
              "--no-install", "--clean", "--skip-dependency-update", "react-native,react"])
        for i, relative in enumerate(paths):
            if (saved / str(i)).exists():
                destination = android / relative
                if destination.exists():
                    shutil.rmtree(destination)
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(saved / str(i)), destination)
        receipt.write_text(source_key)
    elif not generated:
        # Switching from generated to checked-in native source must remove generated files too.
        receipt.unlink(missing_ok=True)
    return android if (android / "gradlew").is_file() else ROOT


def select_java(android):
    criteria = android / "gradle/gradle-daemon-jvm.properties"
    major = "17"
    if criteria.is_file():
        match = re.search(r"^\s*toolchainVersion\s*=\s*(\d+)\s*$", criteria.read_text(), re.M)
        if not match or match[1] not in ("17", "21"):
            raise ValueError("The Android Gradle daemon must select JDK 17 or 21.")
        major = match[1]
    home = "/opt/java/21" if major == "21" else "/usr/lib/jvm/java-17-openjdk-amd64"
    os.environ["JAVA_HOME"] = home
    os.environ["PATH"] = home + "/bin:" + os.environ["PATH"]
    print("Using Java " + major + " for the container build.", flush=True)
    return home


def apk_from_metadata(android, variant, abi, app_ids):
    directory = android / "app/build/outputs/apk" / variant
    metadata = read_json(directory / "output-metadata.json", {})
    if app_ids and metadata.get("applicationId") not in app_ids:
        raise ValueError("The built app ID does not match the selected Maestro flows.")
    elements = [item for item in metadata.get("elements", []) if isinstance(item.get("filters"), list)
                and all(f.get("filterType") == "ABI" and f.get("value") == abi for f in item["filters"])]
    if len(elements) != 1:
        raise ValueError("The Android build must produce one APK for the selected device architecture.")
    apk = (directory / elements[0]["outputFile"]).resolve()
    if not apk.is_relative_to(directory.resolve()) or not apk.is_file():
        raise ValueError("The Android build reported an invalid APK path.")
    with apk.open("rb") as file:
        if file.read(4) != b"PK\x03\x04":
            raise ValueError("The Android build did not produce a valid APK.")
    return apk


def run(request):
    phase("preparing")
    source = INPUT
    source_key = digest_files(source)
    prepare_source(source)
    dependencies()
    package = read_json(ROOT / "package.json", {})
    android = prepare_native(package, source_key)
    if not (android / "gradlew").is_file():
        raise ValueError("This checkout has no Android Gradle wrapper to build.")
    java = select_java(android)
    device = request["deviceId"]
    abi = call(["adb", "-s", device, "shell", "getprop", "ro.product.cpu.abi"], capture=True)
    if abi not in ("arm64-v8a", "armeabi-v7a", "x86", "x86_64"):
        raise ValueError("The selected Android device did not report a supported architecture.")
    native = any(any(name in package.get(key, {}) for name in ("expo", "react-native"))
                 for key in ("dependencies", "devDependencies"))
    variant = "release" if native else "debug"
    phase("building")
    # Fresh metadata is mandatory even when Gradle reuses the compiled outputs.
    metadata = android / "app/build/outputs/apk" / variant / "output-metadata.json"
    metadata.unlink(missing_ok=True)
    call(["sh", "./gradlew", ":app:assemble" + variant.title(), "-PreactNativeArchitectures=" + abi,
          "--console=plain", "--no-daemon", "--max-workers=2", "--build-cache",
          "-Dorg.gradle.java.home=" + java], cwd=android)
    apk = apk_from_metadata(android, variant, abi, request["appIds"])
    phase("installing")
    result = call(["adb", "-s", device, "install", "-r", str(apk)], capture=True)
    print(result, flush=True)
    if "Success" not in result.splitlines():
        raise ValueError("Android did not confirm installation of the latest APK.")
    installed = set(call(["adb", "-s", device, "shell", "pm", "list", "packages", "--user", "current"], capture=True).splitlines())
    if any("package:" + app_id not in installed for app_id in request["appIds"]):
        raise ValueError("An app used by the selected flows is missing after installation.")
    digest = hashlib.sha256()
    with apk.open("rb") as file:
        for chunk in iter(lambda: file.read(65536), b""):
            digest.update(chunk)
    (OUTPUT / "android-build.json").write_text(json.dumps({"sha256": digest.hexdigest(),
        "sourceSha256": source_key, "architecture": abi, "variant": variant, "builtAt": int(time.time())}))
    if request.get("offline"):
        go_offline(device)
    phase("testing")
    if request.get("probe"):
        return probe(request, device)
    args = ["maestro", "--no-ansi", "--device", device, "test", "--format", "junit",
            "--output", str(OUTPUT / "report.xml"), "--test-output-dir", str(OUTPUT),
            "--debug-output", str(OUTPUT), *request["files"]]
    return subprocess.run(args, cwd=ROOT, timeout=request["timeoutSeconds"]).returncode


def adb(device, *args):
    return subprocess.run(["adb", "-s", device, *args], check=True, text=True,
                          stdout=subprocess.PIPE, timeout=30).stdout


def go_offline(device):
    adb(device, "shell", "cmd", "connectivity", "airplane-mode", "enable")
    adb(device, "shell", "svc", "wifi", "disable")
    adb(device, "shell", "svc", "data", "disable")
    if adb(device, "shell", "settings", "get", "global", "airplane_mode_on").strip() != "1":
        raise ValueError("The test device could not be taken offline. Nothing was probed.")
    print("The test device is offline.", flush=True)


def crash_for(log, app_ids):
    # The crash buffer holds Java, JavaScript (release), and native crashes.
    for app_id in app_ids:
        match = re.search(r"(?:Process: |>>> )" + re.escape(app_id) + r"(?![\w.])", log)
        if match:
            lines = log[match.start():].splitlines()[:25]
            return "\n".join(line.split(": ", 1)[-1] for line in lines)[:4000]
    return None


def probe(request, device):
    """Run each probe alone so a crash is attributed to the steps that caused it."""
    deadline = time.monotonic() + request["timeoutSeconds"]
    suite = ElementTree.Element("testsuite", name="inlark probes")
    for number, file in enumerate(request["files"]):
        flow = (ROOT / file).read_text()
        name = json.loads(re.search(r"^name: (.*)$", flow, re.M)[1])
        case = ElementTree.SubElement(suite, "testcase", name=name, file=file)
        remaining = deadline - time.monotonic()
        if remaining < 5:
            ElementTree.SubElement(case, "skipped")
            continue
        adb(device, "logcat", "-b", "crash", "-c")
        output = OUTPUT / ("probe-" + str(number))
        try:
            code = subprocess.run(
                ["maestro", "--no-ansi", "--device", device, "test", "--test-output-dir", str(output),
                 "--debug-output", str(output), file], cwd=ROOT, timeout=min(180, remaining)).returncode
        except subprocess.TimeoutExpired:
            code = 1
        crash = crash_for(adb(device, "logcat", "-b", "crash", "-d"), request["appIds"])
        if crash:
            steps = "\n".join(line for line in flow.splitlines() if line.startswith("- "))
            ElementTree.SubElement(case, "failure", message="The app crashed.\n\n" + crash + "\n\nSteps:\n" + steps)
            print("Crash during: " + name, flush=True)
        elif code != 0:
            ElementTree.SubElement(case, "skipped")
            print("Could not finish (no crash recorded): " + name, flush=True)
    # Control characters from device logs are not legal XML.
    for element in suite.iter():
        for key, value in element.attrib.items():
            element.set(key, re.sub(r"[^\t\n\r\x20-\ud7ff\ue000-\ufffd]", " ", value))
    ElementTree.ElementTree(suite).write(OUTPUT / "report.xml", encoding="utf-8")
    return 0


def export_results():
    destination = Path("/artifacts")
    destination.mkdir(exist_ok=True)
    for name in ("report.xml", "android-build.json"):
        path = OUTPUT / name
        if path.is_file() and not path.is_symlink() and path.stat().st_size <= 2 * 1024 * 1024:
            shutil.copyfile(path, destination / name)
    # Copy only bounded, finalized evidence. Debug logs cannot crowd out JUnit.
    candidates = []
    for directory, dirs, files in os.walk(OUTPUT, followlinks=False):
        dirs[:] = sorted(name for name in dirs if not (Path(directory) / name).is_symlink())[:100]
        for name in files[:2000]:
            path = Path(directory) / name
            if not path.is_symlink() and path.is_file():
                candidates.append(path)
        if len(candidates) > 4000:
            break
    used = 0
    count = 0
    for path in sorted(candidates, key=lambda path: ("fail" not in path.name.lower(), str(path))):
        extension = path.suffix.lower()
        limit = 8 * 1024 * 1024 if extension in (".png", ".jpg", ".jpeg", ".webp") else 32 * 1024 * 1024 if extension in (".mp4", ".webm") else 0
        size = path.stat().st_size
        if 8 <= size <= limit and count < 8 and used + size <= 64 * 1024 * 1024:
            count += 1
            used += size
            shutil.copyfile(path, destination / ("capture-" + str(count) + extension))


def stop_workload():
    if PID_FILE.is_file():
        pid = int(PID_FILE.read_text())
        if pid > 1:
            try:
                os.killpg(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass


if __name__ == "__main__" and sys.argv[1:] == ["--export"]:
    export_results()
elif __name__ == "__main__" and sys.argv[1:] == ["--stop"]:
    stop_workload()
elif __name__ == "__main__":
    if os.getpgrp() != os.getpid():
        os.setsid()
    PID_FILE.write_text(str(os.getpid()))
    OUTPUT.mkdir(exist_ok=True)
    try:
        sys.exit(run(read_json(Path("/request.json"))))
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr, flush=True)
        sys.exit(1)
