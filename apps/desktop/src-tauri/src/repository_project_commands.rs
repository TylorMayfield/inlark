use crate::{
    codex_hook::{CodexHook, Provider},
    repository_dependencies::{self, Report},
    repository_task_images::{Image, Input},
    repository_tasks::{self, Draft, Store, Task},
};
use inlark_tauri_preview::repository_worktree::{Result, Worktrees};
use std::sync::Arc;
use tauri::State;
type Local<'a> = State<'a, Arc<Worktrees>>;
type Tasks<'a> = State<'a, Arc<Store>>;
async fn run<T: Send + 'static>(job: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| "The project operation could not finish.")?
}
#[tauri::command]
pub async fn repository_dependencies(
    local: Local<'_>,
    cache: State<'_, Arc<repository_dependencies::Cache>>,
    repository_id: String,
) -> Result<Report> {
    let local = local.inner().clone();
    let cache = cache.inner().clone();
    run(move || {
        let report = repository_dependencies::check(&local, &repository_id)?;
        cache.save(&repository_id, &report)?;
        Ok(report)
    })
    .await
}
#[tauri::command]
pub async fn repository_dependencies_saved(
    local: Local<'_>,
    cache: State<'_, Arc<repository_dependencies::Cache>>,
    repository_id: String,
) -> Result<Option<Report>> {
    let local = local.inner().clone();
    let cache = cache.inner().clone();
    run(move || {
        local.project_path(&repository_id)?;
        cache.load(&repository_id)
    })
    .await
}
#[tauri::command]
pub async fn repository_tasks(tasks: Tasks<'_>, repository_id: String) -> Result<Vec<Task>> {
    let tasks = tasks.inner().clone();
    run(move || tasks.list(&repository_id)).await
}
#[tauri::command]
pub async fn repository_task_create(
    local: Local<'_>,
    tasks: Tasks<'_>,
    repository_id: String,
    draft: Draft,
) -> Result<Task> {
    let local = local.inner().clone();
    let tasks = tasks.inner().clone();
    run(move || tasks.create(repository_id, draft, &local)).await
}
#[tauri::command]
pub async fn repository_task_start(
    local: Local<'_>,
    tasks: Tasks<'_>,
    codex: State<'_, Arc<CodexHook>>,
    repository_id: String,
    task_id: String,
    images: Option<Vec<Image>>,
) -> Result<()> {
    if !codex.enabled()? {
        return Err("Turn on the assistant in Settings → Integrations before running a task.");
    }
    let local = local.inner().clone();
    let tasks = tasks.inner().clone();
    let worker = tasks.clone();
    let checkout = local.clone();
    let provider = codex.provider()?;
    let (task, lease) = run(move || {
        tasks.begin(
            &repository_id,
            &task_id,
            images.unwrap_or_default(),
            &local,
            provider,
        )
    })
    .await?;
    launch(worker, checkout, task, lease, provider);
    Ok(())
}
fn launch(
    worker: Arc<Store>,
    checkout: Arc<Worktrees>,
    mut task: Task,
    lease: std::fs::File,
    provider: Provider,
) {
    tauri::async_runtime::spawn_blocking(move || loop {
        let result = repository_tasks::execute(&task, &checkout, &lease, &worker, provider);
        // Failed saves retain running state for recovery. Keep the lease through the final save.
        match worker.finish_turn(&task.id, result) {
            Ok(Some(next)) => task = next,
            _ => break,
        }
    });
}
#[tauri::command]
pub async fn repository_task_reply(
    local: Local<'_>,
    tasks: Tasks<'_>,
    codex: State<'_, Arc<CodexHook>>,
    repository_id: String,
    task_id: String,
    message: String,
    images: Option<Vec<Image>>,
) -> Result<()> {
    if !codex.enabled()? {
        return Err("Turn on the assistant in Settings → Integrations before replying to a task.");
    }
    let local = local.inner().clone();
    let tasks = tasks.inner().clone();
    let worker = tasks.clone();
    let checkout = local.clone();
    let provider = codex.provider()?;
    if let Some((task, lease)) = run(move || {
        tasks.reply(
            &repository_id,
            &task_id,
            &message,
            images.unwrap_or_default(),
            &local,
            provider,
        )
    })
    .await?
    {
        launch(worker, checkout, task, lease, provider);
    }
    Ok(())
}
#[tauri::command]
pub async fn repository_task_attach_image(
    tasks: Tasks<'_>,
    repository_id: String,
    task_id: String,
    image: Input,
) -> Result<Image> {
    let tasks = tasks.inner().clone();
    run(move || tasks.attach_image(&repository_id, &task_id, image)).await
}
#[tauri::command]
pub async fn repository_task_image(
    tasks: Tasks<'_>,
    repository_id: String,
    task_id: String,
    image_id: String,
) -> Result<String> {
    let tasks = tasks.inner().clone();
    run(move || tasks.image(&repository_id, &task_id, &image_id)).await
}
