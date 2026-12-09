"""Regression checks for the actual Python bundled in Android runner images."""
import importlib.util
import json
from pathlib import Path
import tempfile
import subprocess
import unittest
from unittest.mock import patch
from xml.etree import ElementTree

SOURCE = Path(__file__).resolve().parents[1] / "apps/desktop/src-tauri/src/repository_checks/maestro/container/run.py"
spec = importlib.util.spec_from_file_location("android_runner", SOURCE)
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class AndroidRunnerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        base = Path(self.temp.name)
        self.cache, self.root, self.source = base / "cache", base / "workspace", base / "input"
        for path in (self.cache, self.root, self.source):
            path.mkdir()
        self.constants = patch.multiple(runner, ROOT=self.root, INPUT=self.source, CACHE=self.cache)
        self.constants.start()

    def tearDown(self):
        self.constants.stop()
        self.temp.cleanup()

    def test_changing_to_root_native_build_cannot_select_old_android(self):
        old = self.root / "android"
        old.mkdir()
        (old / "gradlew").write_text("OLD BUILD")
        (self.cache / "source-kind.json").write_text('{"generated": true}')
        (self.cache / "native-source.txt").write_text("previous")
        (self.source / "gradlew").write_text("CURRENT ROOT BUILD")
        runner.prepare_source(self.source)
        selected = runner.prepare_native({}, "current")
        self.assertEqual(selected, self.root)
        self.assertEqual((selected / "gradlew").read_text(), "CURRENT ROOT BUILD")
        self.assertFalse((old / "gradlew").exists())

    def test_deleted_native_files_do_not_survive_branch_changes(self):
        for root in (self.source, self.root):
            (root / "android").mkdir()
            (root / "android/gradlew").write_text("WRAPPER")
        (self.root / "android/old-source.java").write_text("OLD SOURCE")
        (self.cache / "source-kind.json").write_text('{"generated": false}')
        runner.prepare_source(self.source)
        self.assertFalse((self.root / "android/old-source.java").exists())

    def test_dependency_patch_change_invalidates_installed_tree(self):
        (self.root / "package.json").write_text('{}')
        (self.root / "package-lock.json").write_text('{}')
        (self.root / "node_modules").mkdir()
        (self.source / "package.json").write_text('{}')
        patches = self.source / "patches"
        patches.mkdir()
        dependency = patches / "dependency.patch"
        dependency.write_text("FIRST")
        with patch.object(runner, "call") as call:
            runner.dependencies()
            runner.dependencies()
            self.assertEqual(call.call_count, 1)
            dependency.write_text("CHANGED")
            runner.dependencies()
            self.assertEqual(call.call_count, 2)

    def test_apk_selection_requires_matching_app_abi_and_contained_path(self):
        directory = self.root / "app/build/outputs/apk/release"
        directory.mkdir(parents=True)
        (directory / "app.apk").write_bytes(b"PK\x03\x04latest")
        metadata = {"applicationId": "com.example.app", "elements": [{"filters": [], "outputFile": "app.apk"}]}
        path = directory / "output-metadata.json"
        path.write_text(json.dumps(metadata))
        self.assertEqual(runner.apk_from_metadata(self.root, "release", "arm64-v8a", ["com.example.app"]), (directory / "app.apk").resolve())
        with self.assertRaises(ValueError):
            runner.apk_from_metadata(self.root, "release", "arm64-v8a", ["com.example.other"])
        metadata["elements"][0]["filters"] = [{"filterType": "ABI", "value": "x86_64"}]
        path.write_text(json.dumps(metadata))
        with self.assertRaises(ValueError):
            runner.apk_from_metadata(self.root, "release", "arm64-v8a", [])
        metadata["elements"][0] = {"filters": [], "outputFile": "../../../../outside.apk"}
        path.write_text(json.dumps(metadata))
        with self.assertRaises(ValueError):
            runner.apk_from_metadata(self.root, "release", "arm64-v8a", [])

    def test_source_hash_distinguishes_renames_from_content_changes(self):
        (self.source / "a").write_text("bc")
        first = runner.digest_files(self.source)
        (self.source / "a").unlink()
        (self.source / "ab").write_text("c")
        self.assertNotEqual(first, runner.digest_files(self.source))

    def test_cancellation_stops_the_workload_process_group(self):
        process = subprocess.Popen(["/bin/sleep", "30"], start_new_session=True)
        pid_file = self.cache / "runner.pid"
        pid_file.write_text(str(process.pid))
        try:
            with patch.object(runner, "PID_FILE", pid_file):
                runner.stop_workload()
            self.assertEqual(process.wait(timeout=3), -9)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


    def test_probes_report_crashes_and_never_call_an_unreached_screen_a_defect(self):
        output = self.root / "out"
        output.mkdir()
        folder = self.root / ".maestro/inlark-probes"
        folder.mkdir(parents=True)
        files = []
        for number, name in enumerate(["Crashes", "Unreached", "Passes"]):
            file = ".maestro/inlark-probes/%02d.yaml" % number
            (self.root / file).write_text('appId: "com.example.app"\nname: %s\n---\n- "back"\n' % json.dumps(name))
            files.append(file)
        crash = "E AndroidRuntime: FATAL EXCEPTION: main\nE AndroidRuntime: Process: com.example.app, PID: 1\nE AndroidRuntime: boom\x01"
        other = "E AndroidRuntime: Process: com.example.app.other, PID: 2"
        logs = iter(["", crash, "", other, "", ""])
        codes = iter([1, 1, 0])
        with patch.object(runner, "OUTPUT", output), \
                patch.object(runner, "adb", lambda device, *args: next(logs)), \
                patch.object(runner.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, next(codes))):
            runner.probe({"files": files, "appIds": ["com.example.app"], "timeoutSeconds": 600}, "emulator-1")
        cases = ElementTree.parse(output / "report.xml").getroot().findall("testcase")
        self.assertIsNotNone(cases[0].find("failure"))
        self.assertIn("boom", cases[0].find("failure").get("message"))
        self.assertIsNotNone(cases[1].find("skipped"))
        self.assertEqual(list(cases[2]), [])

    def test_probing_stops_when_the_device_cannot_go_offline(self):
        with patch.object(runner, "adb", lambda *args: "0\n"), self.assertRaises(ValueError):
            runner.go_offline("emulator-1")

if __name__ == "__main__":
    unittest.main()
