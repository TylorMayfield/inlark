fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["preview_runtime_info", "preview_set_theme"]),
        ),
    )
    .expect("could not configure inlark preview capabilities");
}
