use crate::repository_checks::{self as checks, Configuration, Environment, Run, Store};
use inlark_tauri_preview::repository_worktree::{Result, Worktrees};
use std::sync::Arc;
use tauri::State;
use tauri_plugin_dialog::DialogExt;
type Local<'a> = State<'a, Arc<Worktrees>>;
type Checks<'a> = State<'a, Arc<Store>>;
#[tauri::command]
pub async fn repository_qa_evidence(
    local: Local<'_>,
    checks: Checks<'_>,
    repository_id: String,
    source: String,
    entry_id: String,
    finding_id: String,
    index: usize,
) -> Result<String> {
    let local = local.inner().clone();
    let checks = checks.inner().clone();
    run(move || {
        if source == "check" {
            return checks::maestro::evidence(&checks, &repository_id, &entry_id, index);
        }
        let root = local.project_path(&repository_id)?;
        match source.as_str() {
            "report" => checks::qa::evidence(&root, &entry_id, &finding_id, index),
            "exploration" => checks::flows::finding_evidence(&root, &entry_id, &finding_id, index),
            _ => Err("Choose a QA report or exploratory finding."),
        }
    })
    .await
}
#[tauri::command]
pub async fn repository_maestro_environment(
    local: Local<'_>,
    repository_id: String,
) -> Result<checks::maestro::Environment> {
    let local = local.inner().clone();
    run(move || checks::maestro::environment(&local.project_path(&repository_id)?)).await
}
#[tauri::command]
pub async fn repository_maestro_apps(
    local: Local<'_>,
    repository_id: String,
    request: checks::maestro::AppRequest,
) -> Result<checks::maestro::AppStatus> {
    let local = local.inner().clone();
    run(move || checks::maestro::inspect_apps(&local.project_path(&repository_id)?, &request)).await
}
#[tauri::command]
pub async fn repository_maestro_install_app(
    app: tauri::AppHandle,
    local: Local<'_>,
    repository_id: String,
    request: checks::maestro::AppRequest,
    on_output: tauri::ipc::Channel<String>,
) -> Result<Option<checks::maestro::AppStatus>> {
    let local = local.inner().clone();
    run(move || {
        let (root, _status, lease) = local.reserve_check_snapshot(&repository_id)?;
        let Some(file) = app
            .dialog()
            .file()
            .set_title("Install Android test build")
            .add_filter("Android APK", &["apk"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let apk = file
            .into_path()
            .map_err(|_| "Choose a local Android APK file.")?;
        checks::maestro::install_app(&root, &request, &apk, &lease, |chunk| {
            let _ = on_output.send(chunk.to_owned());
        })
        .map(Some)
    })
    .await
}
#[tauri::command]
pub async fn repository_maestro_start(
    local: Local<'_>,
    checks: Checks<'_>,
    repository_id: String,
    request: checks::maestro::Request,
) -> Result<Run> {
    let local = local.inner().clone();
    let checks = checks.inner().clone();
    run(move || checks::maestro::start(checks, local, repository_id, request)).await
}
#[tauri::command]
pub async fn repository_maestro_create_device(
    local: Local<'_>,
    repository_id: String,
    request: checks::maestro::DeviceRequest,
    on_output: tauri::ipc::Channel<String>,
) -> Result<checks::maestro::DeviceOutcome> {
    let local = local.inner().clone();
    run(move || {
        let (root, _status, _lease) = local.reserve_check_snapshot(&repository_id)?;
        checks::maestro::create_device(&root, request, |chunk| {
            let _ = on_output.send(chunk.to_owned());
        })
    })
    .await
}
#[tauri::command]
pub async fn repository_flows(
    local: Local<'_>,
    repository_id: String,
) -> Result<checks::flows::Catalog> {
    let local = local.inner().clone();
    run(move || checks::flows::list(&local.project_path(&repository_id)?)).await
}
#[tauri::command]
pub async fn repository_flow_video(
    local: Local<'_>,
    repository_id: String,
    kind: String,
    entry_id: String,
) -> Result<String> {
    let local = local.inner().clone();
    run(move || checks::flows::video(&local.project_path(&repository_id)?, &kind, &entry_id)).await
}
#[tauri::command]
pub async fn repository_screen_scan(
    local: Local<'_>,
    repository_id: String,
) -> Result<checks::scanner::Report> {
    let local = local.inner().clone();
    run(move || checks::scanner::scan(&local.project_path(&repository_id)?)).await
}
#[tauri::command]
pub async fn repository_probe_plan(
    local: Local<'_>,
    repository_id: String,
    options: checks::maestro::probe::Options,
) -> Result<checks::maestro::probe::Plan> {
    let local = local.inner().clone();
    run(move || checks::maestro::probe::plan(&local.project_path(&repository_id)?, &options)).await
}
#[tauri::command]
pub async fn repository_probe_start(
    local: Local<'_>,
    checks: Checks<'_>,
    repository_id: String,
    request: checks::maestro::probe::ProbeRequest,
) -> Result<Run> {
    let local = local.inner().clone();
    let checks = checks.inner().clone();
    run(move || checks::maestro::probe::start(checks, local, repository_id, request)).await
}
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
