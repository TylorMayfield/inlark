use crate::codex_hook::{CodexHook, EmailContext, Provider, Status};
use crate::codex_mail::{MailSearchPlan, MailboxContext};
use std::sync::Arc;
use tauri::State;

type Result<T> = std::result::Result<T, &'static str>;

async fn alongside<T: Send + 'static>(
    job: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| "The assistant operation could not finish.")?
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
pub async fn assistant_provider(state: State<'_, Arc<CodexHook>>) -> Result<Provider> {
    let state = state.inner().clone();
    alongside(move || state.provider()).await
}

#[tauri::command]
pub async fn assistant_set_provider(
    state: State<'_, Arc<CodexHook>>,
    provider: Provider,
) -> Result<()> {
    let state = state.inner().clone();
    alongside(move || state.set_provider(provider)).await
}

#[tauri::command]
pub async fn claude_set_key(state: State<'_, Arc<CodexHook>>, key: Option<String>) -> Result<()> {
    let state = state.inner().clone();
    alongside(move || state.set_claude_key(key)).await
}

#[tauri::command]
pub async fn codex_status(state: State<'_, Arc<CodexHook>>) -> Result<Status> {
    let state = state.inner().clone();
    alongside(move || state.check()).await
}

#[tauri::command]
pub async fn codex_run(
    state: State<'_, Arc<CodexHook>>,
    prompt: String,
    email_context: Option<EmailContext>,
    mailbox_context: Option<MailboxContext>,
) -> Result<String> {
    let state = state.inner().clone();
    alongside(move || state.run(prompt, email_context, mailbox_context)).await
}

#[tauri::command]
pub async fn codex_plan_mail(
    state: State<'_, Arc<CodexHook>>,
    prompt: String,
    provider: String,
    today: String,
) -> Result<MailSearchPlan> {
    let state = state.inner().clone();
    alongside(move || state.plan_mail(prompt, provider, today)).await
}
