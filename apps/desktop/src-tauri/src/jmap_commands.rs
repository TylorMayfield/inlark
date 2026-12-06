//! Typed main-window IPC for the Rust mail service. No generic invoke or URL fetch.
use inlark_tauri_preview::jmap_live::{
    self as mail, Address, Connected, Email, Identity, JmapState, Mailboxes, Page, SendOutcome,
};
use tauri::State;
type Result<T> = std::result::Result<T, &'static str>;

#[tauri::command]
pub async fn jmap_connect(
    state: State<'_, JmapState>,
    server_url: String,
    username: Option<String>,
    password: String,
    auth_mode: Option<String>,
) -> Result<Connected> {
    mail::jmap_connect(&state, server_url, username, password, auth_mode).await
}

#[tauri::command]
pub async fn jmap_disconnect(
    state: State<'_, JmapState>,
    account_id: Option<String>,
) -> Result<()> {
    match account_id {
        Some(account) => mail::jmap_disconnect_account(&state, &account).await,
        None => mail::jmap_disconnect(&state).await,
    }
}

#[tauri::command]
pub async fn jmap_mailboxes(state: State<'_, JmapState>, account_id: String) -> Result<Mailboxes> {
    mail::jmap_mailboxes(&state, account_id).await
}

#[tauri::command]
pub async fn jmap_email_query(
    state: State<'_, JmapState>,
    account_id: String,
    mailbox_id: String,
    position: u64,
    limit: u32,
    search_text: Option<String>,
) -> Result<Page> {
    mail::jmap_email_query(&state, account_id, mailbox_id, position, limit, search_text).await
}

#[tauri::command]
pub async fn jmap_email_get(
    state: State<'_, JmapState>,
    account_id: String,
    email_id: String,
) -> Result<Email> {
    mail::jmap_email_get(&state, account_id, email_id).await
}

#[tauri::command]
pub async fn jmap_identities(
    state: State<'_, JmapState>,
    account_id: String,
) -> Result<Vec<Identity>> {
    mail::jmap_identities(&state, account_id).await
}

#[tauri::command]
pub async fn jmap_send(
    state: State<'_, JmapState>,
    account_id: String,
    identity_id: String,
    to: Vec<Address>,
    subject: String,
    text_body: String,
) -> Result<SendOutcome> {
    mail::jmap_send(&state, account_id, identity_id, to, subject, text_body).await
}
