//! Run synchronous IMAP and SMTP adapters off the Tauri event/webview thread.
use inlark_tauri_preview::gmail::{
    self as mail, Address, Connected, Email, Folders, GmailState, Identity, Page, SendOutcome,
};
use tauri::State;
type Result<T> = std::result::Result<T, &'static str>;

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "The Gmail operation did not finish.")?
}
#[tauri::command]
pub async fn gmail_connect(
    state: State<'_, GmailState>,
    username: String,
    password: String,
) -> Result<Connected> {
    let state = state.inner().clone();
    blocking(move || mail::connect(&state, username, password)).await
}
#[tauri::command]
pub async fn gmail_disconnect(state: State<'_, GmailState>) -> Result<()> {
    mail::disconnect(&state)
}
#[tauri::command]
pub async fn gmail_mailboxes(state: State<'_, GmailState>, account_id: String) -> Result<Folders> {
    let state = state.inner().clone();
    blocking(move || mail::mailboxes(&state, &account_id)).await
}
#[tauri::command]
pub async fn gmail_email_query(
    state: State<'_, GmailState>,
    account_id: String,
    mailbox_id: String,
    position: u64,
    limit: u32,
    search_text: Option<String>,
) -> Result<Page> {
    let state = state.inner().clone();
    blocking(move || {
        mail::email_query(
            &state,
            &account_id,
            &mailbox_id,
            position,
            limit,
            search_text.as_deref(),
        )
    })
    .await
}
#[tauri::command]
pub async fn gmail_email_get(
    state: State<'_, GmailState>,
    account_id: String,
    email_id: String,
) -> Result<Email> {
    let state = state.inner().clone();
    blocking(move || mail::email_get(&state, &account_id, &email_id)).await
}
#[tauri::command]
pub async fn gmail_identities(
    state: State<'_, GmailState>,
    account_id: String,
) -> Result<Vec<Identity>> {
    mail::identities(&state, &account_id)
}
#[tauri::command]
pub async fn gmail_send(
    state: State<'_, GmailState>,
    account_id: String,
    identity_id: String,
    to: Vec<Address>,
    subject: String,
    text_body: String,
) -> Result<SendOutcome> {
    let state = state.inner().clone();
    blocking(move || mail::send(&state, &account_id, &identity_id, to, subject, text_body)).await
}
