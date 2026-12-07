mod android;
mod android_java;
mod dockerignore;
mod evidence;
pub mod flows;
pub mod maestro;
mod model;
mod process;
pub mod qa;
mod reports;
mod runner;
mod screens;
mod snapshot;
mod store;
use inlark_tauri_preview::repository_worktree::Worktrees;
use model::*;
pub use model::{Configuration, Profile, Run};
use serde::Serialize;
use std::{fs, path::Path, sync::Arc};
pub use store::Store;
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    qa_reports: Vec<qa::Report>,
    qa_report_error: Option<&'static str>,
    configuration: Configuration,
    docker_available: bool,
    dockerfile_exists: bool,
    features: Vec<Feature>,
    feature_error: Option<&'static str>,
}
pub fn defaults(root: &Path) -> Configuration {
    let package = snapshot::bounded_json(root, "package.json", 1024 * 1024).unwrap_or_default();
    let manager = if root.join("pnpm-lock.yaml").exists() {
        "pnpm"
    } else if root.join("yarn.lock").exists() {
        "yarn"
    } else {
        "npm"
    };
    let has = |name: &str| {
        ["dependencies", "devDependencies"]
            .iter()
            .any(|section| package.get(section).and_then(|v| v.get(name)).is_some())
    };
    let mut profiles = vec![];
    let mut add =
        |id: &str, name: &str, kind: &str, command: String, report: &str, coverage: &str| {
            profiles.push(Profile {
                id: id.into(),
                name: name.into(),
                kind: kind.into(),
                command,
                directory: ".".into(),
                report_path: report.into(),
                coverage_path: coverage.into(),
            })
        };
    let exec = if manager == "yarn" {
        "yarn".to_owned()
    } else if manager == "npm" {
        "npm exec --".to_owned()
    } else {
        format!("{manager} exec")
    };
    if has("vitest") {
        let coverage = has("@vitest/coverage-v8") || has("@vitest/coverage-istanbul");
        let flags = if has("@vitest/coverage-v8") {
            " --coverage --coverage.provider=v8 --coverage.reporter=json-summary"
        } else if coverage {
            " --coverage --coverage.provider=istanbul --coverage.reporter=json-summary"
        } else {
            ""
        };
        add("unit","Unit tests","unit",format!("mkdir -p .inlark-results && {exec} vitest run --reporter=default --reporter=json --outputFile=.inlark-results/unit.json{flags}"),".inlark-results/unit.json",if coverage { "coverage/coverage-summary.json" } else { "" });
    } else if has("jest") {
        add("unit","Unit tests","unit",format!("mkdir -p .inlark-results && {exec} jest --ci --json --outputFile=.inlark-results/unit.json --coverage --coverageReporters=json-summary"),".inlark-results/unit.json","coverage/coverage-summary.json");
    } else {
        add(
            "unit",
            "Test suite",
            "unit",
            format!("{manager} run test"),
            ".inlark-results/unit.json",
            "coverage/coverage-summary.json",
        );
    }
    if has("@playwright/test") || has("playwright") {
        add("e2e","End-to-end tests","e2e",format!("mkdir -p .inlark-results && PLAYWRIGHT_JSON_OUTPUT_FILE=.inlark-results/e2e.json {exec} playwright test --reporter=line,json"),".inlark-results/e2e.json","coverage/e2e/coverage-summary.json");
    }
    if has("react") || has("react-native") {
        add("react-doctor","React Doctor","diagnostic","mkdir -p .inlark-results && npx --yes react-doctor@latest --yes --no-telemetry --no-score --no-supply-chain --json --json-out .inlark-results/react-doctor.json".into(),".inlark-results/react-doctor.json","");
    }
    if has("expo") {
        add(
            "expo-doctor",
            "Expo Doctor",
            "diagnostic",
            "npx --yes expo-doctor@latest".into(),
            "",
            "",
        );
    }
    if package.get("scripts").and_then(|v| v.get("lint")).is_some() {
        add(
            "lint",
            "Lint",
            "diagnostic",
            format!("{manager} run lint"),
            "",
            "",
        );
    }
    if package
        .get("scripts")
        .and_then(|v| v.get("typecheck"))
        .is_some()
    {
        add(
            "typecheck",
            "Type check",
            "diagnostic",
            format!("{manager} run typecheck"),
            "",
            "",
        );
    }
    Configuration {
        dockerfile: ".inlark/Dockerfile.tests".into(),
        timeout_seconds: 900,
        allow_network: true,
        profiles,
    }
}
pub fn environment(store: &Store, local: &Worktrees, id: &str) -> Result<Environment> {
    let path = local.project_path(id)?;
    let configuration = store.configuration(id)?.unwrap_or_else(|| defaults(&path));
    let exists = snapshot::inside(&path, &configuration.dockerfile).is_ok();
    let mappings = snapshot::features(&path);
    let feature_error = mappings.as_ref().err().copied();
    let qa_reports = qa::reports(&path);
    let qa_report_error = qa_reports.as_ref().err().copied();
    Ok(Environment {
        qa_reports: qa_reports.unwrap_or_default(),
        qa_report_error,
        configuration,
        docker_available: crate::local_tools::find_tool(crate::local_tools::Tool::Docker).is_some(),
        dockerfile_exists: exists,
        features: mappings.unwrap_or_default(),
        feature_error,
    })
}
pub fn configure(
    store: &Store,
    local: &Worktrees,
    id: String,
    configuration: Configuration,
) -> Result<()> {
    local.project_path(&id)?;
    store.configure(id, configuration)
}
pub fn start(
    store: Arc<Store>,
    local: Arc<Worktrees>,
    repository: String,
    profile: String,
) -> Result<Run> {
    runner::start(store, local, repository, profile)
}
pub fn screens(local: &Worktrees, id: &str) -> Result<screens::Gallery> {
    screens::list(&local.project_path(id)?)
}
pub fn image(local: &Worktrees, id: &str, screen: &str) -> Result<String> {
    screens::image(&local.project_path(id)?, screen)
}
pub const NODE_DOCKERFILE:&str="FROM node:24-bookworm-slim\nWORKDIR /workspace\nENV CI=true EXPO_NO_TELEMETRY=1 DO_NOT_TRACK=1\nRUN npm install --global --force corepack@latest && corepack enable\nCOPY . .\nRUN if [ -f pnpm-lock.yaml ]; then corepack pnpm install --frozen-lockfile; elif [ -f yarn.lock ]; then corepack yarn install --immutable; elif [ -f package-lock.json ]; then npm ci; else npm install; fi\nCMD [\"npm\", \"test\"]\n";
/// This explicitly selected starter never overwrites an existing Dockerfile or other repository file.
pub fn scaffold(local: &Worktrees, id: &str) -> Result<()> {
    let (path, _, _lease) = local.reserve_check_snapshot(id)?;
    let folder = path.join(".inlark");
    if fs::symlink_metadata(&folder).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err("The .inlark folder cannot be a symbolic link.");
    }
    fs::create_dir_all(&folder).map_err(|_| "Could not create the test setup folder.")?;
    use std::io::Write;
    let mut file=fs::OpenOptions::new().write(true).create_new(true).open(folder.join("Dockerfile.tests")).map_err(|_|"A test Dockerfile already exists or the folder is not writable. Open Test settings to choose it.")?;
    file.write_all(NODE_DOCKERFILE.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|_| "Could not save the starter Dockerfile.")
}
#[cfg(test)]
mod tests;
