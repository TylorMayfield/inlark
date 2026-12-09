use inlark_tauri_preview::appstore::{model::*, AppStore, Result};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn appstore_connected(state: State<'_, Arc<AppStore>>) -> Result<bool> {
    state.connected().await
}
#[tauri::command]
pub async fn appstore_connect(
    state: State<'_, Arc<AppStore>>,
    issuer_id: String,
    key_id: String,
    private_key: String,
) -> Result<()> {
    state.connect(issuer_id, key_id, private_key).await
}
#[tauri::command]
pub async fn appstore_disconnect(state: State<'_, Arc<AppStore>>) -> Result<()> {
    state.disconnect().await
}
#[tauri::command]
pub async fn appstore_apps(
    state: State<'_, Arc<AppStore>>,
    cursor: Option<String>,
) -> Result<Page<App>> {
    state.apps(cursor.as_deref()).await
}
#[tauri::command]
pub async fn appstore_versions(
    state: State<'_, Arc<AppStore>>,
    app_id: String,
) -> Result<Vec<Version>> {
    state.versions(&app_id).await
}
#[tauri::command]
pub async fn appstore_reviews(
    state: State<'_, Arc<AppStore>>,
    app_id: String,
) -> Result<Vec<Review>> {
    state.reviews(&app_id).await
}
#[tauri::command]
pub async fn appstore_builds(
    state: State<'_, Arc<AppStore>>,
    app_id: String,
) -> Result<Vec<Build>> {
    state.builds(&app_id).await
}
