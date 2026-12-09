//! Persistent, account-scoped opt-in rules. No credentials or message bodies are written.
use inlark_tauri_preview::gmail::{self as mail, CleanupRule, GmailState};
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
    const MAX_PROTECTED: usize = 100_000;

    #[derive(Deserialize, Default, Serialize)]
    #[serde(deny_unknown_fields)]
    struct Data {
        rules: Vec<CleanupRule>,
        /// Oldest first, so a full history forgets its earliest moves.
        protected: Vec<u64>,
    }

    fn remember(history: &mut Vec<u64>, ids: Vec<u64>) {
        history.extend(ids);
        let excess = history.len().saturating_sub(MAX_PROTECTED);
        history.drain(..excess);
    }

    #[derive(Clone)]
    pub struct Store(crate::gmail_drafts::Store);
    impl Store {
        pub fn new(path: PathBuf) -> Self {
            Self(crate::gmail_drafts::Store::cleanup(path))
        }

        fn load(lock: &crate::gmail_drafts::Locked<'_>) -> Result<Data> {
            let data: Data = lock
                .load_json(LIMIT)
                .map_err(|_| "Could not read saved sender cleanup rules safely.")?
                .unwrap_or_default();
            let unique = data.rules.iter().map(|r| &r.sender).collect::<HashSet<_>>();
            if data.rules.len() > mail::MAX_CLEANUP_RULES
                || unique.len() != data.rules.len()
                || data.rules.iter().any(|r| !r.valid())
                || data.protected.len() > MAX_PROTECTED
            {
                return Err("Saved cleanup rules could not be verified.");
            }
            Ok(data)
        }

        fn now() -> Result<i64> {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .ok()
                .and_then(|d| i64::try_from(d.as_secs()).ok())
                .ok_or("System clock unavailable.")
        }

        pub fn list(&self, account: &str) -> Result<Vec<CleanupRule>> {
            Ok(Self::load(&self.0.lock(account)?)?.rules)
        }

        pub fn add(
            &self,
            account: &str,
            sender: &str,
            days: u16,
            keep_unread: bool,
        ) -> Result<Vec<CleanupRule>> {
            let rule = CleanupRule {
                sender: mail::cleanup_sender(sender)
                    .ok_or("Enter one full sender email address.")?,
                days,
                keep_unread,
                created_at: Self::now()?,
            };
            if !rule.valid() {
                return Err("Choose a delay from 1 to 365 days.");
            }
            let lock = self.0.lock(account)?;
            let mut data = Self::load(&lock)?;
            if data.rules.iter().any(|r| r.sender == rule.sender) {
                return Err(
                    "A rule already exists for this sender. Remove it before adding a new one.",
                );
            }
            if data.rules.len() >= mail::MAX_CLEANUP_RULES {
                return Err("Up to 50 sender rules are supported.");
            }
            data.rules.push(rule);
            data.rules.sort_by(|a, b| a.sender.cmp(&b.sender));
            lock.write_json(&data, LIMIT)
                .map_err(|_| "Could not save the sender rule.")?;
            Ok(data.rules)
        }

        pub fn remove(&self, account: &str, sender: &str) -> Result<Vec<CleanupRule>> {
            let sender = mail::cleanup_sender(sender).ok_or("Invalid sender address.")?;
            let lock = self.0.lock(account)?;
            let mut data = Self::load(&lock)?;
            data.rules.retain(|r| r.sender != sender);
            lock.write_json(&data, LIMIT)
                .map_err(|_| "Could not remove the sender rule.")?;
            Ok(data.rules)
        }

        pub fn tick(&self, session: &GmailState, account: &str) -> Result<usize> {
            let snapshot = {
                let lock = self.0.lock(account)?;
                Self::load(&lock)?
            };
            if snapshot.rules.is_empty() {
                return Ok(0);
            }
            let reserved: HashSet<u64> = snapshot.protected.iter().copied().collect();
            // At commit time, hold the file lock until MOVE finishes. A rule
            // removed during the read-only discovery phase will cancel the move.
            let mut commit_lock = None;
            let moved = mail::run_cleanup(
                session,
                account,
                &snapshot.rules,
                &reserved,
                Self::now()?,
                |ids| {
                    let lock = self.0.lock(account)?;
                    let mut current = Self::load(&lock)?;
                    let held: HashSet<u64> = current.protected.iter().copied().collect();
                    if current.rules != snapshot.rules || ids.iter().any(|id| held.contains(id)) {
                        return Err("Cleanup rules changed during the check. No mail was moved.");
                    }
                    remember(&mut current.protected, ids);
                    lock.write_json(&current, LIMIT).map_err(|_| {
                        "Could not save cleanup recovery history. No mail was moved."
                    })?;
                    commit_lock = Some(lock);
                    Ok(())
                },
            );
            drop(commit_lock);
            moved
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn full_history_forgets_oldest_moves_and_still_fits_on_disk() {
            let top = u64::MAX;
            let mut history: Vec<u64> = (0..MAX_PROTECTED as u64).map(|n| top - n).collect();
            remember(&mut history, vec![1, 2]);
            assert_eq!(history.len(), MAX_PROTECTED);
            assert_eq!(history[0], top - 2);
            assert_eq!(history[MAX_PROTECTED - 2..], [1, 2]);
            let data = Data {
                rules: Vec::new(),
                protected: vec![top; MAX_PROTECTED],
            };
            assert!((serde_json::to_vec(&data).unwrap().len() as u64) < LIMIT);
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
    pub fn list(&self, _: &str) -> Result<Vec<CleanupRule>> {
        Err("Sender cleanup requires macOS or Linux.")
    }
    pub fn add(&self, account: &str, _: &str, _: u16, _: bool) -> Result<Vec<CleanupRule>> {
        self.list(account)
    }
    pub fn remove(&self, account: &str, _: &str) -> Result<Vec<CleanupRule>> {
        self.list(account)
    }
    pub fn tick(&self, _: &GmailState, _: &str) -> Result<usize> {
        Err("Sender cleanup requires macOS or Linux.")
    }
}

async fn run<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "The sender cleanup operation did not finish.")?
}

#[tauri::command]
pub async fn gmail_cleanup_list(
    store: State<'_, Store>,
    state: State<'_, GmailState>,
    account_id: String,
) -> Result<Vec<CleanupRule>> {
    let (store, state) = (store.inner().clone(), state.inner().clone());
    run(move || {
        mail::require_account(&state, &account_id)?;
        store.list(&account_id)
    })
    .await
}

#[tauri::command]
pub async fn gmail_cleanup_add(
    store: State<'_, Store>,
    state: State<'_, GmailState>,
    account_id: String,
    sender: String,
    days: u16,
    keep_unread: bool,
) -> Result<Vec<CleanupRule>> {
    let (store, state) = (store.inner().clone(), state.inner().clone());
    run(move || {
        mail::require_account(&state, &account_id)?;
        store.add(&account_id, &sender, days, keep_unread)
    })
    .await
}

#[tauri::command]
pub async fn gmail_cleanup_remove(
    store: State<'_, Store>,
    state: State<'_, GmailState>,
    account_id: String,
    sender: String,
) -> Result<Vec<CleanupRule>> {
    let (store, state) = (store.inner().clone(), state.inner().clone());
    run(move || {
        mail::require_account(&state, &account_id)?;
        store.remove(&account_id, &sender)
    })
    .await
}

#[tauri::command]
pub async fn gmail_cleanup_tick(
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
    use std::{
        fs,
        time::{SystemTime, UNIX_EPOCH},
    };

    #[test]
    fn rules_are_local_persistent_account_scoped_and_empty_by_default() {
        let path = std::env::temp_dir().join(format!(
            "inlark-cleanup-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos(),
        ));
        let one = format!("gmail-{}", "a".repeat(64));
        let two = format!("gmail-{}", "b".repeat(64));
        let store = Store::new(path.clone());
        assert!(store.list(&one).unwrap().is_empty());
        assert_eq!(store.tick(&GmailState::default(), &one), Ok(0));
        assert!(store.add(&one, "*@example.com", 3, false).is_err());
        assert!(store.add(&one, "a@example.com", 0, false).is_err());
        let rules = store.add(&one, "Ship@Example.COM", 3, true).unwrap();
        assert_eq!(rules[0].sender, "ship@example.com");
        assert!(store.add(&one, "ship@example.com", 4, false).is_err());
        let reopened = Store::new(path.clone());
        assert_eq!(reopened.list(&one).unwrap(), rules);
        assert!(reopened.list(&two).unwrap().is_empty());
        // New rules now check existing mail immediately, so a connected session
        // is required rather than silently treating a new rule as ineligible.
        assert!(reopened.tick(&GmailState::default(), &one).is_err());
        assert!(reopened
            .remove(&one, "ship@example.com")
            .unwrap()
            .is_empty());
        assert!(store.list(&one).unwrap().is_empty());
        fs::remove_dir_all(path).unwrap();
    }
}
