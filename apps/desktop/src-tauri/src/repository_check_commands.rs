use crate::repository_checks::{self as checks, Configuration, Environment, Run, Store};
use inlark_tauri_preview::repository_worktree::{Result, Worktrees};
use std::sync::Arc;
use tauri::State;
type Local<'a> = State<'a, Arc<Worktrees>>;
type Checks<'a> = State<'a, Arc<Store>>;
async fn run<T: Send + 'static>(job: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| "The repository check operation could not finish.")?
}
#[tauri::command]
pub async fn repository_check_environment(
    local: Local<'_>,
    checks: Checks<'_>,
    repository_id: String,
) -> Result<Environment> {
    let local = local.inner().clone();
    let checks = checks.inner().clone();
    run(move || checks::environment(&checks, &local, &repository_id)).await
}
#[tauri::command]
pub async fn repository_check_configure(
    local: Local<'_>,
    checks: Checks<'_>,
    repository_id: String,
    configuration: Configuration,
) -> Result<()> {
    let local = local.inner().clone();
    let checks = checks.inner().clone();
    run(move || checks::configure(&checks, &local, repository_id, configuration)).await
}
#[tauri::command]
pub async fn repository_check_runs(checks: Checks<'_>, repository_id: String) -> Result<Vec<Run>> {
    let checks = checks.inner().clone();
    run(move || checks.list(&repository_id)).await
}
#[tauri::command]
pub async fn repository_check_start(
    local: Local<'_>,
    checks: Checks<'_>,
    repository_id: String,
    profile_id: String,
) -> Result<Run> {
    let local = local.inner().clone();
    let checks = checks.inner().clone();
    run(move || checks::start(checks, local, repository_id, profile_id)).await
}
#[tauri::command]
pub async fn repository_check_cancel(
    checks: Checks<'_>,
    repository_id: String,
    run_id: String,
) -> Result<()> {
    let checks = checks.inner().clone();
    run(move || checks.cancel(&repository_id, &run_id)).await
}
#[tauri::command]
pub async fn repository_check_scaffold(local: Local<'_>, repository_id: String) -> Result<()> {
    let local = local.inner().clone();
    run(move || checks::scaffold(&local, &repository_id)).await
}
#[tauri::command]
pub async fn repository_screens(
    local: Local<'_>,
    repository_id: String,
) -> Result<serde_json::Value> {
    let local = local.inner().clone();
    run(move || {
        serde_json::to_value(checks::screens(&local, &repository_id)?)
            .map_err(|_| "Could not read screen captures.")
    })
    .await
}
#[tauri::command]
pub async fn repository_screen_image(
    local: Local<'_>,
    repository_id: String,
    screen_id: String,
) -> Result<String> {
    let local = local.inner().clone();
    run(move || checks::image(&local, &repository_id, &screen_id)).await
}
