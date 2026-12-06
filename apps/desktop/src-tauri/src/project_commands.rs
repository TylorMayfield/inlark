use crate::projects::{thread_number, Directory, Edit, Store};
use crate::{github::GitHub, repositories::RepositoryReference};
use inlark_tauri_preview::gmail::{self, GmailState};
use std::sync::Arc;
use tauri::State;

async fn run<T: Send + 'static>(
    operation: impl FnOnce() -> Result<T, &'static str> + Send + 'static,
) -> Result<T, &'static str> {
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .map_err(|_| "Projects are unavailable.")?
}

#[tauri::command]
pub async fn projects_list(
    store: State<'_, Store>,
    gmail: State<'_, GmailState>,
    account_id: String,
) -> Result<Directory, &'static str> {
    let store = store.inner().clone();
    let gmail = gmail.inner().clone();
    run(move || {
        gmail::require_account(&gmail, &account_id)?;
        store.list(&account_id)
    })
    .await
}

#[tauri::command]
pub async fn projects_edit(
    store: State<'_, Store>,
    gmail: State<'_, GmailState>,
    account_id: String,
    edit: Edit,
) -> Result<Directory, &'static str> {
    let store = store.inner().clone();
    let gmail = gmail.inner().clone();
    run(move || {
        gmail::require_account(&gmail, &account_id)?;
        store.edit(&account_id, edit)
    })
    .await
}

#[tauri::command]
pub async fn projects_link(
    store: State<'_, Store>,
    gmail: State<'_, GmailState>,
    account_id: String,
    project_id: String,
    email_id: String,
    subject: String,
) -> Result<Directory, &'static str> {
    let store = store.inner().clone();
    let gmail = gmail.inner().clone();
    run(move || {
        let thread = gmail::project_thread_key(&gmail, &account_id, &email_id)?;
        gmail::require_account(&gmail, &account_id)?;
        store.link(&account_id, &project_id, thread, subject)
    })
    .await
}

#[tauri::command]
pub async fn projects_open(
    store: State<'_, Store>,
    gmail: State<'_, GmailState>,
    account_id: String,
    project_id: String,
    thread_key: String,
) -> Result<String, &'static str> {
    let store = store.inner().clone();
    let gmail = gmail.inner().clone();
    run(move || {
        gmail::require_account(&gmail, &account_id)?;
        store.linked(&account_id, &project_id, &thread_key)?;
        gmail::project_resolve_thread(&gmail, &account_id, thread_number(&thread_key)?)
    })
    .await
}

#[tauri::command]
pub async fn projects_link_repository(
    store: State<'_, Store>,
    gmail: State<'_, GmailState>,
    github: State<'_, Arc<GitHub>>,
    account_id: String,
    project_id: String,
    reference: RepositoryReference,
) -> Result<Directory, &'static str> {
    let store = store.inner().clone();
    let gmail = gmail.inner().clone();
    gmail::require_account(&gmail, &account_id)?;
    let repository = github.repository(&reference).await?;
    run(move || {
        // The mail account may have disconnected while metadata was being fetched.
        gmail::require_account(&gmail, &account_id)?;
        store.link_repository(&account_id, &project_id, repository)
    })
    .await
}
