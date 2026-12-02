use crate::subscription_store::{Outcome, Snapshot, Store};
use inlark_tauri_preview::gmail::{self, GmailState};
use tauri::State;
type Result<T> = std::result::Result<T, &'static str>;

async fn work<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| "Subscriptions are unavailable.")?
}

#[tauri::command]
pub async fn gmail_subscriptions_list(
    store: State<'_, Store>,
    state: State<'_, GmailState>,
    account_id: String,
) -> Result<Snapshot> {
    let store = store.inner().clone();
    let state = state.inner().clone();
    work(move || {
        gmail::require_account(&state, &account_id)?;
        store.list(&account_id)
    })
    .await
}

#[tauri::command]
pub async fn gmail_subscriptions_scan(
    store: State<'_, Store>,
    state: State<'_, GmailState>,
    account_id: String,
) -> Result<Snapshot> {
    let store = store.inner().clone();
    let state = state.inner().clone();
    work(move || {
        let found = gmail::scan_subscriptions(&state, &account_id)?;
        gmail::require_account(&state, &account_id)?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "Could not determine the scan time.")?
            .as_secs() as i64;
        store.merge(&account_id, found, now)
    })
    .await
}

#[tauri::command]
pub async fn gmail_subscriptions_unsubscribe(
    store: State<'_, Store>,
    state: State<'_, GmailState>,
    account_id: String,
    list_id: String,
    expected_host: String,
) -> Result<Snapshot> {
    let store = store.inner().clone();
    let state = state.inner().clone();
    let (target, addresses) = {
        let store = store.clone();
        let account = account_id.clone();
        let list = list_id.clone();
        work(move || {
            let entry = store.entry(&account, &list, &expected_host)?;
            let target = gmail::checked_list_target(&state, &account, &entry.source)?;
            let addresses = gmail::unsubscribe_resolve(&target)?;
            gmail::require_account(&state, &account)?;
            store.start(&account, &entry, &expected_host)?;
            Ok((target, addresses))
        })
        .await?
    };
    let outcome = match gmail::unsubscribe_submit(target, addresses).await {
        Ok(()) => Outcome::Accepted,
        Err("The list server did not accept the unsubscribe request.") => Outcome::Rejected,
        Err(_) => Outcome::Uncertain,
    };
    work(move || store.completed(&account_id, &list_id, outcome)).await
}
