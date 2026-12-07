use super::super::{flows, model::*, process};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Duration,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Script {
    pub file: String,
    pub name: String,
    pub app_id: Option<String>,
}
#[derive(Clone, Serialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub platform: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    pub installed: bool,
    pub scripts: Vec<Script>,
    pub devices: Vec<Device>,
    pub error: Option<String>,
    pub device_platforms: Vec<String>,
}
pub fn flow_file(file: &str) -> bool {
    relative(file, false)
        && file.starts_with(".maestro/")
        && matches!(
            Path::new(file).extension().and_then(|v| v.to_str()),
            Some("yaml" | "yml")
        )
        && !matches!(
            Path::new(file).file_name().and_then(|v| v.to_str()),
            Some("config.yaml" | "config.yml")
        )
}
pub fn program() -> Option<PathBuf> {
    crate::local_tools::find_program("maestro").or_else(|| {
        let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
        let file = PathBuf::from(home).join(".maestro/bin/maestro");
        if file.is_file() {
            Some(file)
        } else {
            None
        }
    })
}
pub(super) fn adb_program() -> Option<PathBuf> {
    super::super::android::sdk()
        .map(|sdk| sdk.adb())
        .filter(|adb| adb.is_file())
        .or_else(|| crate::local_tools::find_program("adb"))
}
fn static_value(header: &str, key: &str) -> Option<String> {
    header
        .lines()
        .find_map(|line| line.strip_prefix(&format!("{key}:")))
        .and_then(scalar)
        .filter(|value| !value.is_empty() && value.chars().count() <= 200)
}
fn scalar(value: &str) -> Option<String> {
    let value = value.trim();
    if value.starts_with('"') {
        let mut stream = serde_json::Deserializer::from_str(value).into_iter::<String>();
        let result = stream.next()?.ok()?;
        let rest = value[stream.byte_offset()..].trim_start();
        return (rest.is_empty() || rest.starts_with('#')).then_some(result);
    }
    if let Some(value) = value.strip_prefix('\'') {
        let mut chars = value.char_indices().peekable();
        let mut result = String::new();
        while let Some((offset, ch)) = chars.next() {
            if ch == '\'' {
                if chars.peek().is_some_and(|(_, next)| *next == '\'') {
                    chars.next();
                    result.push('\'');
                } else {
                    let rest = value[offset + 1..].trim_start();
                    return (rest.is_empty() || rest.starts_with('#')).then_some(result);
                }
            } else {
                result.push(ch);
            }
        }
        return None;
    }
    let mut previous_space = true;
    for (offset, ch) in value.char_indices() {
        if ch == '#' && previous_space {
            return Some(value[..offset].trim_end().to_owned());
        }
        previous_space = ch.is_whitespace();
    }
    Some(value.to_owned())
}
pub fn scripts(root: &Path) -> Result<Vec<Script>> {
    let base = root.join(".maestro");
    if !base.exists() {
        return Ok(vec![]);
    }
    if fs::symlink_metadata(&base).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err("The .maestro folder cannot be a symbolic link.");
    }
    fn visit(
        root: &Path,
        directory: &Path,
        depth: usize,
        visited: &mut usize,
        result: &mut Vec<Script>,
    ) -> Result<()> {
        if depth > 8 {
            return Err("Maestro tests are nested too deeply. Keep them within 8 folders.");
        }
        for entry in fs::read_dir(directory).map_err(|_| "Could not read Maestro flow files.")? {
            *visited += 1;
            if *visited > 2000 || result.len() >= 300 {
                return Err(
                    "Maestro discovery supports up to 300 tests and 2,000 directory entries.",
                );
            }
            let entry = entry.map_err(|_| "Could not read a Maestro flow file.")?;
            let kind = entry
                .file_type()
                .map_err(|_| "Could not inspect a Maestro flow file.")?;
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                visit(root, &entry.path(), depth + 1, visited, result)?;
                continue;
            }
            let file = entry
                .path()
                .strip_prefix(root)
                .map_err(|_| "Invalid Maestro flow path.")?
                .to_string_lossy()
                .replace('\\', "/");
            if !kind.is_file() || !flow_file(&file) {
                continue;
            }
            let path = flows::artifact(root, &file)?;
            if path
                .metadata()
                .map_err(|_| "Could not inspect a Maestro flow.")?
                .len()
                > 512 * 1024
            {
                return Err("A Maestro flow is larger than 512 KB. Split it into smaller flows.");
            }
            let content =
                fs::read_to_string(path).map_err(|_| "Could not read a Maestro YAML flow.")?;
            let header = content.split("\n---").next().unwrap_or("");
            let app_id = static_value(header, "appId");
            // Subflows without an app header are run by their parent, not independently.
            if app_id.is_none() {
                continue;
            }
            let name = static_value(header, "name").unwrap_or_else(|| {
                Path::new(&file)
                    .file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned()
            });
            result.push(Script { file, name, app_id });
        }
        Ok(())
    }
    let mut result = vec![];
    visit(root, &base, 0, &mut 0, &mut result)?;
    result.sort_by(|a, b| a.file.cmp(&b.file));
    Ok(result)
}
fn call(program: &Path, args: &[&str], root: &Path) -> Result<String> {
    let values = args.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let out = process::invoke_maestro(
        program,
        &values,
        root,
        Duration::from_secs(6),
        &AtomicBool::new(false),
        None,
        |_| {},
    )?;
    if out.code == 0 {
        Ok(out.text)
    } else {
        Err("Device discovery failed. Check the simulator or Android SDK.")
    }
}
pub fn environment(root: &Path) -> Result<Environment> {
    let scripts = scripts(root)?;
    let mut devices = super::headless::devices();
    let mut errors = vec![];
    #[cfg(target_os = "macos")]
    if let Some(xcrun) = crate::local_tools::find_program("xcrun") {
        match call(
            &xcrun,
            &["simctl", "list", "devices", "booted", "--json"],
            root,
        ) {
            Ok(text) => {
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
                    if let Some(groups) = value["devices"].as_object() {
                        for group in groups.values().filter_map(|group| group.as_array()) {
                            for item in group {
                                if item["state"] != "Booted" || item["isAvailable"] == false {
                                    continue;
                                }
                                if let (Some(id), Some(name)) =
                                    (item["udid"].as_str(), item["name"].as_str())
                                {
                                    devices.push(Device {
                                        id: id.to_owned(),
                                        name: name.to_owned(),
                                        platform: "ios".into(),
                                    });
                                }
                            }
                        }
                    }
                }
            }
            Err(_) => errors.push("iOS simulator discovery is unavailable."),
        }
    }
    let adb = adb_program();
    if let Some(adb) = adb {
        match call(&adb, &["devices", "-l"], root) {
            Ok(text) => {
                for line in text.lines() {
                    let fields: Vec<_> = line.split_whitespace().collect();
                    if fields.get(1) != Some(&"device") {
                        continue;
                    }
                    let id = fields[0].to_owned();
                    let name = fields
                        .iter()
                        .find_map(|f| f.strip_prefix("model:"))
                        .unwrap_or(&id)
                        .replace('_', " ");
                    devices.push(Device {
                        id,
                        name,
                        platform: "android".into(),
                    });
                }
            }
            Err(_) => errors.push("Android device discovery is unavailable."),
        }
    }
    devices.truncate(100);
    Ok(Environment {
        installed: program().is_some()
            || crate::local_tools::find_tool(crate::local_tools::Tool::Docker).is_some(),
        scripts,
        devices,
        device_platforms: if cfg!(target_os = "macos") {
            vec!["ios".into(), "android".into()]
        } else {
            vec!["android".into()]
        },
        error: if errors.is_empty() {
            None
        } else {
            Some(errors.join(" "))
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_app_ids_with_yaml_comments_and_quoted_names() {
        for value in [
            "com.example.app # Android",
            "'com.example.app' # Android",
            "\"com.example.app\" # Android",
        ] {
            assert_eq!(
                static_value(&format!("appId: {value}"), "appId").as_deref(),
                Some("com.example.app")
            );
        }
        assert_eq!(
            static_value("name: 'Let''s solve #1' # title", "name").as_deref(),
            Some("Let's solve #1")
        );
        assert_eq!(
            static_value("name: Let's solve # the puzzle", "name").as_deref(),
            Some("Let's solve")
        );
        assert_eq!(
            static_value("appId: ${APP_ID} # runtime", "appId").as_deref(),
            Some("${APP_ID}")
        );
    }
    #[test]
    fn exposes_device_setup_platforms_with_the_renderer_field_names() {
        let environment = Environment {
            installed: true,
            scripts: vec![],
            devices: vec![],
            error: None,
            device_platforms: vec!["android".into()],
        };
        let value = serde_json::to_value(environment).unwrap();
        assert_eq!(value["devicePlatforms"], serde_json::json!(["android"]));
        assert!(value.get("device_platforms").is_none());
    }
    #[test]
    fn discovers_runnable_yaml_without_inventing_user_journeys() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(".maestro/shared")).unwrap();
        fs::write(
            dir.path().join(".maestro/onboarding.yaml"),
            "appId: com.example.fixture\nname: Complete onboarding\n---\n- launchApp\n",
        )
        .unwrap();
        fs::write(
            dir.path().join(".maestro/config.yaml"),
            "appId: not-a-flow\n",
        )
        .unwrap();
        fs::write(
            dir.path().join(".maestro/shared/button.yaml"),
            "- tapOn: Save\n",
        )
        .unwrap();
        let found = scripts(dir.path()).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "Complete onboarding");
        assert!(flow_file(".maestro/onboarding.yaml"));
        assert!(!flow_file(".maestro/../secret.yaml"));
        assert!(!flow_file(".maestro/config.yaml"));
    }
}
