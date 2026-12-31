//! Clearing senders out of the Inbox. Which ones stay out is saved on this device, per account.
use inlark_tauri_preview::gmail::{self as mail, Cleared, GmailState, KeptOut, Sender};
use std::path::PathBuf;
use tauri::State;
type Result<T> = std::result::Result<T, &'static str>;

#[cfg(unix)]
mod disk {
    use super::*;
    use serde::{Deserialize, Serialize};
    use std::{
        collections::HashSet,
        time::{SystemTime, UNIX_EPOCH},
    };

    const LIMIT: u64 = 4 * 1024 * 1024;
    const MAX_HANDLED: usize = 100_000;
    const UNREADABLE: &str = "Could not read which senders are kept out of your inbox.";

    #[derive(Default, Deserialize, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Data {
        kept_out: Vec<KeptOut>,
        /// Mail already archived once, oldest first. It is never archived again.
        handled: Vec<u64>,
    }

    #[derive(Clone)]
    pub struct Store(crate::gmail_drafts::Store);
    impl Store {
        pub fn new(path: PathBuf) -> Self {
            Self(crate::gmail_drafts::Store::senders(path))
        }

        fn load(lock: &crate::gmail_drafts::Locked<'_>) -> Result<Data> {
            let data: Data = lock
                .load_json(LIMIT)
                .map_err(|_| UNREADABLE)?
                .unwrap_or_default();
            if data.kept_out.len() > mail::MAX_KEPT_OUT || data.kept_out.iter().any(|e| !e.valid())
            {
                return Err(UNREADABLE);
            }
            Ok(data)
        }

        pub fn list(&self, account: &str) -> Result<Vec<KeptOut>> {
            Ok(Self::load(&self.0.lock(account)?)?.kept_out)
        }

        pub fn keep_out(&self, account: &str, sender: &str) -> Result<Vec<KeptOut>> {
            let sender = mail::cleanup_sender(sender)
                .ok_or("This sender’s address can’t be cleared out.")?;
            let since = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .ok()
                .and_then(|time| i64::try_from(time.as_secs()).ok())
                .ok_or("System clock unavailable.")?;
            let lock = self.0.lock(account)?;
            let mut data = Self::load(&lock)?;
            if data.kept_out.iter().any(|entry| entry.sender == sender) {
                return Ok(data.kept_out);
            }
            if data.kept_out.len() >= mail::MAX_KEPT_OUT {
                return Err("Up to 200 senders can be kept out of your inbox.");
            }
            data.kept_out.push(KeptOut { sender, since });
            data.kept_out.sort_by(|a, b| a.sender.cmp(&b.sender));
            lock.write_json(&data, LIMIT)
                .map_err(|_| "Could not save that this sender stays out of your inbox.")?;
            Ok(data.kept_out)
        }

        pub fn let_in(&self, account: &str, sender: &str) -> Result<Vec<KeptOut>> {
            let lock = self.0.lock(account)?;
            let mut data = Self::load(&lock)?;
            data.kept_out.retain(|entry| entry.sender != sender);
            lock.write_json(&data, LIMIT)
                .map_err(|_| "Could not let this sender back into your inbox.")?;
            Ok(data.kept_out)
        }

        pub fn tick(&self, session: &GmailState, account: &str) -> Result<usize> {
            let Data { kept_out, handled } = Self::load(&self.0.lock(account)?)?;
            let handled: HashSet<u64> = handled.into_iter().collect();
            mail::archive_kept_out(session, account, &kept_out, &handled, |targets| {
                let lock = self.0.lock(account)?;
                let mut data = Self::load(&lock)?;
                if data.kept_out != kept_out {
                    return Err(
                        "The senders kept out of your inbox changed. Nothing was archived.",
                    );
                }
                data.handled.extend(targets.iter().map(|(_, id)| *id));
                let excess = data.handled.len().saturating_sub(MAX_HANDLED);
                data.handled.drain(..excess);
                lock.write_json(&data, LIMIT)
                    .map_err(|_| "Could not save what was archived. Nothing was archived.")
            })
        }
    }
}
#[cfg(unix)]
pub use disk::Store;

#[cfg(not(unix))]
#[derive(Clone)]
pub struct Store;
#[cfg(not(unix))]
impl Store {
    pub fn new(_: PathBuf) -> Self {
        Self
    }
    pub fn list(&self, _: &str) -> Result<Vec<KeptOut>> {
        Err("Keeping senders out requires macOS or Linux.")
    }
    pub fn keep_out(&self, account: &str, _: &str) -> Result<Vec<KeptOut>> {
        self.list(account)
    }
    pub fn let_in(&self, account: &str, _: &str) -> Result<Vec<KeptOut>> {
        self.list(account)
    }
    pub fn tick(&self, _: &GmailState, account: &str) -> Result<usize> {
        self.list(account).map(|_| 0)
    }
}

async fn run<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "Clearing out the sender did not finish.")?
}

#[tauri::command]
pub async fn gmail_senders_scan(
    state: State<'_, GmailState>,
    account_id: String,
    sender: Option<String>,
) -> Result<Vec<Sender>> {
    let state = state.inner().clone();
    run(move || mail::scan_senders(&state, &account_id, sender.as_deref())).await
}

#[tauri::command]
pub async fn gmail_senders_clear(
    state: State<'_, GmailState>,
    account_id: String,
    sender: String,
) -> Result<Cleared> {
    let state = state.inner().clone();
    run(move || mail::clear_sender(&state, &account_id, &sender)).await
}

#[tauri::command]
pub async fn gmail_senders_kept_out(
    store: State<'_, Store>,
    state: State<'_, GmailState>,
    account_id: String,
) -> Result<Vec<KeptOut>> {
    let (store, state) = (store.inner().clone(), state.inner().clone());
    run(move || {
        mail::require_account(&state, &account_id)?;
        store.list(&account_id)
    })
    .await
}

#[tauri::command]
pub async fn gmail_senders_keep_out(
    store: State<'_, Store>,
    state: State<'_, GmailState>,
    account_id: String,
    sender: String,
) -> Result<Vec<KeptOut>> {
    let (store, state) = (store.inner().clone(), state.inner().clone());
    run(move || {
        mail::require_account(&state, &account_id)?;
        store.keep_out(&account_id, &sender)
    })
    .await
}

#[tauri::command]
pub async fn gmail_senders_let_in(
    store: State<'_, Store>,
    state: State<'_, GmailState>,
    account_id: String,
    sender: String,
) -> Result<Vec<KeptOut>> {
    let (store, state) = (store.inner().clone(), state.inner().clone());
    run(move || {
        mail::require_account(&state, &account_id)?;
        store.let_in(&account_id, &sender)
    })
    .await
}

#[tauri::command]
pub async fn gmail_senders_tick(
    store: State<'_, Store>,
    state: State<'_, GmailState>,
    account_id: String,
) -> Result<usize> {
    let (store, state) = (store.inner().clone(), state.inner().clone());
    run(move || {
        mail::require_account(&state, &account_id)?;
        store.tick(&state, &account_id)
    })
    .await
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn kept_out_senders_are_saved_per_account_and_can_come_back() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "inlark-senders-test-{}-{nanos}",
            std::process::id()
        ));
        let one = format!("gmail-{}", "a".repeat(64));
        let two = format!("gmail-{}", "b".repeat(64));
        let store = Store::new(path.clone());
        assert_eq!(store.tick(&GmailState::default(), &one), Ok(0));
        assert!(store.keep_out(&one, "*@shop.example").is_err());
        let kept = store.keep_out(&one, "Deals@Shop.example").unwrap();
        assert_eq!(kept[0].sender, "deals@shop.example");
        // Clearing the same sender again must not move the date its mail is kept out from.
        assert_eq!(store.keep_out(&one, "deals@shop.example").unwrap(), kept);
        assert_eq!(Store::new(path.clone()).list(&one).unwrap(), kept);
        assert!(store.list(&two).unwrap().is_empty());
        assert!(store.let_in(&one, "deals@shop.example").unwrap().is_empty());
        std::fs::remove_dir_all(path).unwrap();
    }
}
