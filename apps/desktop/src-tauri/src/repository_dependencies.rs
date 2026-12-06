//! Read tracked npm manifests and public release metadata without running repository code.
use inlark_tauri_preview::repository_worktree::{Result, Worktrees};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs::File,
    io::Read,
    path::{Component, Path},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dependency {
    manifest: String,
    section: String,
    name: String,
    declared: String,
    latest: Option<String>,
    problem: Option<String>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    checked_at: i64,
    manifests: usize,
    dependencies: Vec<Dependency>,
}

/// Successful checks survive component unmounts and app restarts, separately for each repository.
pub struct Cache {
    directory: std::path::PathBuf,
    operation: Mutex<()>,
}
impl Cache {
    pub fn new(profile: std::path::PathBuf) -> Self {
        Self {
            directory: profile.join("repository-dependencies-v1"),
            operation: Mutex::new(()),
        }
    }
    fn path(&self, repository: &str) -> std::path::PathBuf {
        use sha2::{Digest, Sha256};
        let key: String = Sha256::digest(repository.as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        self.directory.join(format!("{key}.json"))
    }
    pub fn load(&self, repository: &str) -> Result<Option<Report>> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Saved dependency checks are busy. Try again.")?;
        let file = match File::open(self.path(repository)) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("Could not read the saved dependency check. Its file was kept."),
        };
        let mut bytes = vec![];
        file.take(8 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "Could not read the saved dependency check.")?;
        if bytes.len() > 8 * 1024 * 1024 {
            return Err("The saved dependency check is too large to read.");
        }
        let report: Report = serde_json::from_slice(&bytes)
            .map_err(|_| "The saved dependency check could not be read. Its file was kept.")?;
        if report.dependencies.len() > 4000 || report.manifests > 200 {
            return Err("The saved dependency check exceeds the supported limit.");
        }
        Ok(Some(report))
    }
    pub fn save(&self, repository: &str, report: &Report) -> Result<()> {
        use std::io::Write;
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Saved dependency checks are busy. Try again.")?;
        let bytes =
            serde_json::to_vec(report).map_err(|_| "Could not encode dependency results.")?;
        if bytes.len() > 8 * 1024 * 1024 {
            return Err("This dependency check is too large to save.");
        }
        std::fs::create_dir_all(&self.directory).map_err(|_| {
            "Could not save the dependency check. Check the app profile folder's permissions."
        })?;
        let mut temp = tempfile::NamedTempFile::new_in(&self.directory)
            .map_err(|_| "Could not save the dependency check.")?;
        temp.write_all(&bytes)
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|_| "Could not save the dependency check. Previous results were kept.")?;
        temp.persist(self.path(repository))
            .map_err(|_| "Could not save the dependency check. Previous results were kept.")?;
        Ok(())
    }
}
fn read_manifest(root: &Path, relative: &str) -> Result<Value> {
    let relative = Path::new(relative);
    if relative
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("A package manifest has an invalid path.");
    }
    let root = root
        .canonicalize()
        .map_err(|_| "The repository folder is unavailable.")?;
    let path = root
        .join(relative)
        .canonicalize()
        .map_err(|_| "A tracked package manifest is missing. Restore it, then check again.")?;
    if !path.starts_with(&root) {
        return Err("A package manifest points outside this repository.");
    }
    let mut bytes = vec![];
    File::open(path)
        .and_then(|file| file.take(1024 * 1024 + 1).read_to_end(&mut bytes))
        .map_err(|_| "Could not read a package manifest.")?;
    if bytes.len() > 1024 * 1024 {
        return Err("A package manifest is too large to check.");
    }
    serde_json::from_slice(&bytes)
        .map_err(|_| "A package.json contains invalid JSON. Fix it before checking dependencies.")
}
fn public_package(name: &str, declared: &str) -> bool {
    let name_ok = !name.is_empty()
        && name.len() <= 214
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"@/._-".contains(&b))
        && if name.starts_with('@') {
            name.matches('/').count() == 1
        } else {
            !name.contains('/')
        };
    name_ok
        && declared
            .trim_start_matches(['^', '~', '=', ' '])
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_digit())
        && !declared.contains(':')
        && !declared.contains('/')
}
fn declarations(manifest: &str, json: &Value) -> Vec<Dependency> {
    let mut rows = vec![];
    for section in [
        "dependencies",
        "devDependencies",
        "optionalDependencies",
        "peerDependencies",
    ] {
        if let Some(entries) = json.get(section).and_then(Value::as_object) {
            for (name, value) in entries {
                if let Some(declared) = value.as_str() {
                    rows.push(Dependency {
                        manifest: manifest.to_owned(),
                        section: section.to_owned(),
                        name: name.clone(),
                        declared: declared.to_owned(),
                        latest: None,
                        problem: (!public_package(name, declared))
                            .then(|| "Local, workspace, or non-version reference".to_owned()),
                    });
                }
            }
        }
    }
    rows
}
fn latest(client: &reqwest::blocking::Client, name: &str) -> Option<String> {
    let encoded: String = url::form_urlencoded::byte_serialize(name.as_bytes()).collect();
    let response = client
        .get(format!("https://registry.npmjs.org/{encoded}/latest"))
        .send()
        .ok()?
        .error_for_status()
        .ok()?;
    let mut bytes = vec![];
    response
        .take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > 1024 * 1024 {
        return None;
    }
    let json: Value = serde_json::from_slice(&bytes).ok()?;
    let version = json.get("version")?.as_str()?;
    (version.len() <= 100
        && version
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".+-".contains(&b)))
    .then(|| version.to_owned())
}
pub fn check(local: &Worktrees, id: &str) -> Result<Report> {
    let root = local.project_path(id)?;
    let manifests = local.package_manifests(id)?;
    let mut dependencies = vec![];
    for manifest in &manifests {
        dependencies.extend(declarations(manifest, &read_manifest(&root, manifest)?));
    }
    if dependencies.len() > 4000 {
        return Err("This repository has more than 4,000 dependency declarations.");
    }
    let names: Vec<_> = dependencies
        .iter()
        .filter(|row| row.problem.is_none())
        .map(|row| row.name.clone())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Could not connect to npm.")?;
    let next = AtomicUsize::new(0);
    let versions = Mutex::new(BTreeMap::new());
    let deadline = Instant::now() + Duration::from_secs(50);
    std::thread::scope(|scope| {
        for _ in 0..6 {
            scope.spawn(|| {
                while Instant::now() < deadline {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    let Some(name) = names.get(i) else { break };
                    let version = latest(&client, name);
                    if let Ok(mut versions) = versions.lock() {
                        versions.insert(name.clone(), version);
                    }
                }
            });
        }
    });
    let versions = versions
        .into_inner()
        .map_err(|_| "Could not read dependency results.")?;
    for row in &mut dependencies {
        if row.problem.is_none() {
            row.latest = versions.get(&row.name).cloned().flatten();
            if row.latest.is_none() {
                row.problem = Some(
                    "Release unavailable. It may be private, or npm could not be reached."
                        .to_owned(),
                );
            }
        }
    }
    Ok(Report {
        checked_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64,
        manifests: manifests.len(),
        dependencies,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dependency_reports_survive_restarts_and_remain_repository_scoped() {
        let root = tempfile::tempdir().unwrap();
        let cache = Cache::new(root.path().to_owned());
        let report = Report {
            checked_at: 12345,
            manifests: 1,
            dependencies: declarations(
                "package.json",
                &serde_json::json!({"dependencies":{"react":"^19.0.0"}}),
            ),
        };
        cache.save("first", &report).unwrap();
        let reopened = Cache::new(root.path().to_owned());
        let restored = reopened.load("first").unwrap().unwrap();
        assert_eq!(restored.checked_at, 12345);
        assert_eq!(restored.dependencies[0].name, "react");
        assert_eq!(restored.dependencies[0].declared, "^19.0.0");
        assert!(reopened.load("second").unwrap().is_none());
        assert_eq!(
            std::fs::read_dir(root.path().join("repository-dependencies-v1"))
                .unwrap()
                .count(),
            1
        );
    }
    #[test]
    fn invalid_dependency_cache_is_preserved_for_recovery() {
        let root = tempfile::tempdir().unwrap();
        let cache = Cache::new(root.path().to_owned());
        std::fs::create_dir_all(&cache.directory).unwrap();
        std::fs::write(cache.path("first"), "invalid json").unwrap();
        assert!(cache.load("first").is_err());
        assert_eq!(
            std::fs::read_to_string(cache.path("first")).unwrap(),
            "invalid json"
        );
    }
    #[test]
    fn skips_non_registry_references_and_keeps_workspace_identity() {
        for reference in [
            "workspace:*",
            "file:../lib",
            "git+https://example.com/a",
            "npm:other@1.0",
            "*",
        ] {
            assert!(!public_package("example", reference));
        }
        assert!(public_package("@scope/package", "^1.2.3"));
        assert!(!public_package("../../package", "1.0.0"));
        let rows = declarations(
            "apps/web/package.json",
            &serde_json::json!({"dependencies":{"react":"^19.0.0"}, "devDependencies":{"react":"~19.0.0"}}),
        );
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].manifest, "apps/web/package.json");
        assert_ne!(rows[0].section, rows[1].section);
    }
    #[test]
    fn manifest_reads_are_bounded_and_cannot_escape_checkout() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("package.json"), b"{}").unwrap();
        assert!(read_manifest(root.path(), "package.json").is_ok());
        assert!(read_manifest(root.path(), "../package.json").is_err());
        assert!(read_manifest(root.path(), "/package.json").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/tmp", root.path().join("escape")).unwrap();
            assert!(read_manifest(root.path(), "escape/package.json").is_err());
        }
    }
}
