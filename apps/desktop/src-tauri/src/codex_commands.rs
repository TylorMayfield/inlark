use crate::codex_hook::{CodexHook, EmailContext, Status};
use std::sync::Arc;
use tauri::State;

type Result<T> = std::result::Result<T, &'static str>;

async fn alongside<T: Send + 'static>(
    job: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| "The Codex operation could not finish.")?
}

#[tauri::command]
pub async fn codex_enabled(state: State<'_, Arc<CodexHook>>) -> Result<bool> {
    let state = state.inner().clone();
    alongside(move || state.enabled()).await
}

#[tauri::command]
pub async fn codex_set_enabled(state: State<'_, Arc<CodexHook>>, enabled: bool) -> Result<()> {
    let state = state.inner().clone();
    alongside(move || state.set(enabled)).await
}

#[tauri::command]
pub async fn codex_status(state: State<'_, Arc<CodexHook>>) -> Result<Status> {
    let state = state.inner().clone();
    alongside(move || state.check()).await
}

#[tauri::command]
pub async fn codex_update(state: State<'_, Arc<CodexHook>>) -> Result<Status> {
    let state = state.inner().clone();
    alongside(move || state.update()).await
}

#[tauri::command]
pub async fn codex_run(
    state: State<'_, Arc<CodexHook>>,
    prompt: String,
    email_context: Option<EmailContext>,
) -> Result<String> {
    let state = state.inner().clone();
    alongside(move || state.run(prompt, email_context)).await
}
