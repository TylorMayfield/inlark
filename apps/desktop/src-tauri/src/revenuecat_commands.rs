use inlark_tauri_preview::revenuecat::{model::*, Result, RevenueCat};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn revenuecat_connected(state: State<'_, Arc<RevenueCat>>) -> Result<bool> {
    state.connected().await
}
#[tauri::command]
pub async fn revenuecat_connect(state: State<'_, Arc<RevenueCat>>, token: String) -> Result<()> {
    state.connect(token).await
}
#[tauri::command]
pub async fn revenuecat_disconnect(state: State<'_, Arc<RevenueCat>>) -> Result<()> {
    state.disconnect().await
}
#[tauri::command]
pub async fn revenuecat_projects(
    state: State<'_, Arc<RevenueCat>>,
    cursor: Option<String>,
) -> Result<Page<Project>> {
    state.projects(cursor.as_deref()).await
}
#[tauri::command]
pub async fn revenuecat_overview(
    state: State<'_, Arc<RevenueCat>>,
    project_id: String,
) -> Result<Overview> {
    state.overview(&project_id).await
}
#[tauri::command]
pub async fn revenuecat_apps(
    state: State<'_, Arc<RevenueCat>>,
    project_id: String,
    cursor: Option<String>,
) -> Result<Page<App>> {
    state.apps(&project_id, cursor.as_deref()).await
}
#[tauri::command]
pub async fn revenuecat_products(
    state: State<'_, Arc<RevenueCat>>,
    project_id: String,
    cursor: Option<String>,
) -> Result<Page<Product>> {
    state.products(&project_id, cursor.as_deref()).await
}
#[tauri::command]
pub async fn revenuecat_customers(
    state: State<'_, Arc<RevenueCat>>,
    project_id: String,
    search: String,
    cursor: Option<String>,
) -> Result<Page<Customer>> {
    state
        .customers(&project_id, &search, cursor.as_deref())
        .await
}
#[tauri::command]
pub async fn revenuecat_subscriptions(
    state: State<'_, Arc<RevenueCat>>,
    project_id: String,
    customer_id: String,
    cursor: Option<String>,
) -> Result<Page<Subscription>> {
    state
        .subscriptions(&project_id, &customer_id, cursor.as_deref())
        .await
}
