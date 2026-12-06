//! Native adapters for the shared Google account. All HTTP and keyring work stays off the UI thread.
use inlark_tauri_preview::{
    gmail::{self, Connected, GmailState, GoogleAccount},
    google::{self, calendar, Config, Error, Result},
};
use serde::Serialize;
use tauri::State;

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| Error::Provider)?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    configured: bool,
    account: Option<GoogleAccount>,
}
#[derive(Serialize)]
pub struct Connection {
    mail: Connected,
    account: GoogleAccount,
}

#[tauri::command]
pub async fn google_status(state: State<'_, GmailState>) -> Result<Status> {
    let state = state.inner().clone();
    blocking(move || {
        Ok(Status {
            configured: Config::load().is_ok(),
            account: gmail::google_status(&state)?,
        })
    })
    .await
}

#[tauri::command]
pub async fn google_connect(
    state: State<'_, GmailState>,
    login_hint: Option<String>,
    remember: bool,
) -> Result<Connection> {
    let config = Config::load()?;
    let state = state.inner().clone();
    let generation = gmail::begin_google_connect(&state)?;
    let worker = state.clone();
    let result = blocking(move || {
        let (username, session) = google::sign_in(config, login_hint.as_deref(), || {
            gmail::google_connect_current(&worker, generation)
        })?;
        let mail = gmail::connect_google(&worker, username, session, remember, generation)?;
        let account = gmail::google_account(&worker, Some(&mail.primary_account_id))?
            .ok_or(Error::AccountChanged)?;
        Ok(Connection { mail, account })
    })
    .await;
    gmail::finish_google_connect(&state, generation);
    result
}

#[tauri::command]
pub fn google_cancel_connect(state: State<'_, GmailState>) -> Result<()> {
    gmail::cancel_google_connect(&state)
}

fn client(state: &GmailState, account: &str) -> Result<calendar::Client> {
    gmail::google_session(state, account).map(calendar::Client::new)
}

#[tauri::command]
pub async fn google_calendar_list(
    state: State<'_, GmailState>,
    account_id: String,
    page_token: Option<String>,
) -> Result<calendar::CalendarPage> {
    let state = state.inner().clone();
    blocking(move || client(&state, &account_id)?.calendars(page_token.as_deref())).await
}
#[tauri::command]
pub async fn google_calendar_events(
    state: State<'_, GmailState>,
    account_id: String,
    calendar_id: String,
    sync_token: Option<String>,
    page_token: Option<String>,
) -> Result<calendar::EventPage> {
    let state = state.inner().clone();
    blocking(move || {
        client(&state, &account_id)?.events(
            &calendar_id,
            sync_token.as_deref(),
            page_token.as_deref(),
        )
    })
    .await
}
#[tauri::command]
pub async fn google_calendar_event(
    state: State<'_, GmailState>,
    account_id: String,
    calendar_id: String,
    event_id: String,
) -> Result<calendar::Event> {
    let state = state.inner().clone();
    blocking(move || client(&state, &account_id)?.event(&calendar_id, &event_id)).await
}
#[tauri::command]
pub async fn google_calendar_create(
    state: State<'_, GmailState>,
    account_id: String,
    calendar_id: String,
    event_id: String,
    draft: calendar::EventDraft,
) -> Result<calendar::Event> {
    let state = state.inner().clone();
    blocking(move || client(&state, &account_id)?.create(&calendar_id, &event_id, draft)).await
}
#[tauri::command]
pub async fn google_calendar_update(
    state: State<'_, GmailState>,
    account_id: String,
    calendar_id: String,
    event_id: String,
    etag: String,
    draft: calendar::EventDraft,
) -> Result<calendar::Event> {
    let state = state.inner().clone();
    blocking(move || client(&state, &account_id)?.update(&calendar_id, &event_id, &etag, draft))
        .await
}
#[tauri::command]
pub async fn google_calendar_delete(
    state: State<'_, GmailState>,
    account_id: String,
    calendar_id: String,
    event_id: String,
    etag: String,
) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || client(&state, &account_id)?.delete(&calendar_id, &event_id, &etag)).await
}
