use super::model::*;
use std::{
    collections::BTreeSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
};
pub fn bounded_json(root: &Path, relative_path: &str, limit: u64) -> Result<serde_json::Value> {
    let path = inside(root, relative_path)?;
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(limit + 1).read_to_end(&mut bytes))
        .map_err(|_| "Could not read the repository report.")?;
    if bytes.len() as u64 > limit {
        return Err("The repository report is too large.");
    }
    serde_json::from_slice(&bytes).map_err(|_| "The repository report contains invalid JSON.")
}
pub fn inside(root: &Path, value: &str) -> Result<PathBuf> {
    if !relative(value, false) {
        return Err("The file path must stay inside this repository.");
    }
    let root = root
        .canonicalize()
        .map_err(|_| "The repository folder is unavailable.")?;
    let path = root
        .join(value)
        .canonicalize()
        .map_err(|_| "The repository file is unavailable.")?;
    if !path.starts_with(&root) {
        return Err("The file points outside the repository.");
    }
    Ok(path)
}
pub fn excluded(path: &str) -> bool {
    path.split('/').any(|p| {
        matches!(
            p,
            ".git"
                | "node_modules"
                | ".npmrc"
                | ".netrc"
                | ".pypirc"
                | ".inlark-results"
                | "coverage"
                | "playwright-report"
                | "test-results"
        ) || (p.starts_with(".env") && p != ".env.example")
    })
}
/// Only versioned and ordinary unignored files enter a build. No host folders are mounted.
#[cfg(test)]
pub fn copy(root: &Path, destination: &Path) -> Result<()> {
    copy_for_build(root, destination, "Dockerfile", |_| {})
}
pub fn copy_for_build(
    root: &Path,
    destination: &Path,
    dockerfile: &str,
    mut log: impl FnMut(&str),
) -> Result<()> {
    let ignores = super::dockerignore::Rules::load(root, dockerfile)?;
    let repo =
        git2::Repository::open(root).map_err(|_| "Open a Git checkout before running checks.")?;
    let mut paths = BTreeSet::new();
    for entry in repo
        .index()
        .map_err(|_| "Could not read repository files.")?
        .iter()
    {
        if let Ok(path) = std::str::from_utf8(&entry.path) {
            paths.insert(path.to_owned());
        }
    }
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false);
    for entry in repo
        .statuses(Some(&mut opts))
        .map_err(|_| "Could not read current repository changes.")?
        .iter()
    {
        if let Ok(path) = entry.path() {
            paths.insert(path.to_owned());
        }
    }
    let mut total = 0_u64;
    let mut count = 0;
    for path in paths {
        if excluded(&path) {
            continue;
        }
        // Build instructions and ignore rules must still reach Docker even if excluded.
        if path != dockerfile
            && path != ignores.file
            && path != ".dockerignore"
            && ignores.excludes(&path)
        {
            continue;
        }
        if !relative(&path, false) {
            return Err("A repository file has an unsupported path.");
        }
        let original = root.join(&path);
        let info = match fs::symlink_metadata(&original) {
            Ok(info) => info,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return Err("Could not inspect a repository file."),
        };
        // A source symlink could escape before copying, so it never enters the snapshot.
        if !info.is_file() {
            continue;
        }
        let original = inside(root, &path)?;
        if info.len() > 32 * 1024 * 1024 {
            log(&format!("Cannot prepare snapshot: {path} is {:.1} MB (32 MB per-file limit). Exclude build artifacts in the Docker ignore file.\n", info.len() as f64 / (1024.0 * 1024.0)));
            return Err("A repository file is larger than the 32 MB test snapshot limit.");
        }
        total = total.saturating_add(info.len());
        count += 1;
        if total > 256 * 1024 * 1024 || count > 20_000 {
            return Err("This checkout exceeds the test snapshot limit (256 MB or 20,000 files).");
        }
        let target = destination.join(path);
        fs::create_dir_all(target.parent().unwrap())
            .map_err(|_| "Could not prepare the test snapshot.")?;
        fs::copy(original, target)
            .map_err(|_| "Could not copy a repository file into the test snapshot.")?;
    }
    // Docker must apply the same exclusions even when a repository's ignore file is permissive.
    let ignore = destination.join(&ignores.file);
    let existing = fs::read_to_string(&ignore).unwrap_or_default();
    fs::write(ignore, format!("{existing}\n.git\n**/node_modules\n**/.env\n**/.env.*\n!**/.env.example\n**/.npmrc\n**/.netrc\n**/.pypirc\n")).map_err(|_| "Could not prepare Docker exclusions.")?;
    Ok(())
}
pub fn features(root: &Path) -> Result<Vec<Feature>> {
    let file = ".inlark/features.json";
    if !root.join(file).exists() {
        return Ok(vec![]);
    }
    let json = bounded_json(root, file, 1024 * 1024)?;
    let rows: Vec<Feature> = serde_json::from_value(
        json.get("features")
            .cloned()
            .ok_or("Feature coverage needs a features array in .inlark/features.json.")?,
    )
    .map_err(|_| "Feature mappings could not be read.")?;
    let mut ids = BTreeSet::new();
    if rows.len() > 200
        || rows.iter().any(|r| {
            r.id.is_empty()
                || r.id.len() > 100
                || !ids.insert(&r.id)
                || r.name.len() > 200
                || r.name.is_empty()
                || r.unit.len() + r.e2e.len() + r.screens.len() > 200
                || r.unit
                    .iter()
                    .chain(&r.e2e)
                    .chain(&r.screens)
                    .any(|s| s.len() > 500)
        })
    {
        return Err("Feature mappings are invalid or exceed the supported limit.");
    }
    Ok(rows)
}
