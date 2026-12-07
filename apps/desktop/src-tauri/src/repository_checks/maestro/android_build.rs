//! Detect supported app sources; all build execution lives in the Android container.
use crate::repository_checks::snapshot;
use std::path::Path;

pub(super) fn supported(root: &Path) -> bool {
    let package = snapshot::bounded_json(root, "package.json", 1024 * 1024).unwrap_or_default();
    ["dependencies", "devDependencies"]
        .iter()
        .any(|section| package[*section].get("expo").is_some())
        || root.join("android/gradlew").is_file()
        || root.join("gradlew").is_file()
}
