//! Private, account-scoped reminders that surface in the app, not as Gmail labels.
use inlark_tauri_preview::gmail::{
    self as mail, Address, FollowupAnchor, FollowupMetadata, GmailState,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::State;
type Result<T> = std::result::Result<T, &'static str>;
const DAY_MS: u64 = 86_400_000;
const MAX_DAYS: u32 = 365;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    FollowUp,
    WaitingReply,
}
impl Mode {
    fn key(self) -> &'static str {
        match self {
            Self::FollowUp => "follow_up",
            Self::WaitingReply => "waiting_reply",
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    id: String,
    email_id: String,
    subject: String,
    from: Vec<Address>,
    received_at: Option<String>,
    due_at: u64,
    mode: Mode,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Record {
    entry: Entry,
    anchor: Option<FollowupAnchor>,
    days: u32,
}

fn now_ms() -> Result<u64> {
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "The system clock is unavailable.")?;
    u64::try_from(time.as_millis()).map_err(|_| "The system clock is unavailable.")
}

fn entry_id(email: &str, mode: Mode) -> String {
    let hashed = Sha256::digest(format!("{}:{email}", mode.key()).as_bytes());
    hashed[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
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
    pub fn list(&self, _: &str) -> Result<Vec<Entry>> {
        Err("Local Gmail reminders require macOS or Linux.")
    }
    pub fn add(
        &self,
        account: &str,
        _: String,
        _: u32,
        _: Mode,
        _: FollowupMetadata,
    ) -> Result<Vec<Entry>> {
        self.list(account)
    }
    pub fn dismiss(&self, account: &str, _: &str) -> Result<Vec<Entry>> {
        self.list(account)
    }
    pub fn record(&self, _: &str, _: &str) -> Result<Option<Record>> {
        Err("Local Gmail reminders require macOS or Linux.")
    }
    pub fn complete_if(&self, account: &str, _: &Record) -> Result<Vec<Entry>> {
        self.list(account)
    }
}

#[cfg(unix)]
mod disk {
    use super::*;
    const MAX_BYTES: u64 = 1024 * 1024;
    const MAX_ENTRIES: usize = 128;
    #[derive(Clone)]
    pub struct Store(crate::gmail_drafts::Store);

    impl Store {
        pub fn new(profile: PathBuf) -> Self {
            Self(crate::gmail_drafts::Store::followups(profile))
        }

        fn update(
            &self,
            account: &str,
            f: impl FnOnce(&mut Vec<Record>) -> Result<bool>,
        ) -> Result<Vec<Entry>> {
            let locked = self.0.lock(account)?;
            let mut records = locked
                .load_json::<Vec<Record>>(MAX_BYTES)?
                .unwrap_or_default();
            if records.len() > MAX_ENTRIES {
                return Err("Too many stored Gmail reminders.");
            }
            if f(&mut records)? {
                locked.write_json(&records, MAX_BYTES)?;
            }
            let mut entries = records
                .into_iter()
                .map(|record| record.entry)
                .collect::<Vec<_>>();
            entries.sort_by(|a, b| a.due_at.cmp(&b.due_at).then(a.id.cmp(&b.id)));
            Ok(entries)
        }

        pub fn list(&self, account: &str) -> Result<Vec<Entry>> {
            self.update(account, |_| Ok(false))
        }

        pub fn record(&self, account: &str, id: &str) -> Result<Option<Record>> {
            let mut found = None;
            self.update(account, |rows| {
                found = rows.iter().find(|row| row.entry.id == id).cloned();
                Ok(false)
            })?;
            Ok(found)
        }

        pub fn add(
            &self,
            account: &str,
            email_id: String,
            days: u32,
            mode: Mode,
            metadata: FollowupMetadata,
        ) -> Result<Vec<Entry>> {
            self.add_at(account, email_id, days, mode, metadata, now_ms()?)
        }

        pub(super) fn add_at(
            &self,
            account: &str,
            email_id: String,
            days: u32,
            mode: Mode,
            metadata: FollowupMetadata,
            now: u64,
        ) -> Result<Vec<Entry>> {
            if !(1..=MAX_DAYS).contains(&days) {
                return Err("Choose a Gmail reminder between 1 and 365 days.");
            }
            let due_at = now
                .checked_add(u64::from(days) * DAY_MS)
                .ok_or("The reminder is outside the supported date range.")?;
            let id = entry_id(&email_id, mode);
            self.update(account, |records| {
                let existing = records.iter().position(|row| {
                    row.entry.mode == mode
                        && (row.entry.email_id == email_id
                            || row
                                .anchor
                                .as_ref()
                                .zip(metadata.anchor.as_ref())
                                .is_some_and(|(a, b)| {
                                    a.message_id == b.message_id
                                        && a.original_timestamp.is_some()
                                        && a.original_timestamp == b.original_timestamp
                                        && !a.original_senders.is_empty()
                                        && a.original_senders == b.original_senders
                                }))
                });
                // An exact repeat (including a retried UI response) retains its original due time.
                if existing.is_some_and(|i| records[i].days == days) {
                    return Ok(false);
                }
                let record = Record {
                    entry: Entry {
                        id,
                        email_id,
                        subject: metadata.subject,
                        from: metadata.from,
                        received_at: metadata.received_at,
                        due_at,
                        mode,
                    },
                    anchor: metadata.anchor,
                    days,
                };
                if let Some(index) = existing {
                    let original_id = records[index].entry.id.clone();
                    records[index] = record;
                    records[index].entry.id = original_id;
                } else {
                    if records.len() >= MAX_ENTRIES {
                        return Err("The Gmail reminders list is full. Dismiss a reminder first.");
                    }
                    records.push(record);
                }
                Ok(true)
            })
        }

        pub fn dismiss(&self, account: &str, id: &str) -> Result<Vec<Entry>> {
            self.update(account, |records| {
                let before = records.len();
                records.retain(|row| row.entry.id != id);
                Ok(records.len() != before)
            })
        }

        pub fn complete_if(&self, account: &str, expected: &Record) -> Result<Vec<Entry>> {
            self.update(account, |records| {
                let before = records.len();
                // An in-flight provider lookup must not dismiss another window's newer edit.
                records.retain(|row| row != expected);
                Ok(records.len() != before)
            })
        }
    }
}

async fn run<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| "The Gmail reminder operation did not finish.")?
}

#[tauri::command]
pub async fn gmail_followup_list(
    state: State<'_, GmailState>,
    reminders: State<'_, Store>,
    account_id: String,
) -> Result<Vec<Entry>> {
    let state = state.inner().clone();
    let reminders = reminders.inner().clone();
    run(move || {
        mail::require_account(&state, &account_id)?;
        reminders.list(&account_id)
    })
    .await
}

#[tauri::command]
pub async fn gmail_followup_add(
    state: State<'_, GmailState>,
    reminders: State<'_, Store>,
    account_id: String,
    email_id: String,
    days: u32,
    mode: Mode,
) -> Result<Vec<Entry>> {
    let state = state.inner().clone();
    let reminders = reminders.inner().clone();
    run(move || {
        if !cfg!(unix) {
            return Err("Local Gmail reminders require macOS or Linux.");
        }
        if !(1..=MAX_DAYS).contains(&days) {
            return Err("Choose a Gmail reminder between 1 and 365 days.");
        }
        let metadata = mail::followup_metadata(&state, &account_id, &email_id)?;
        reminders.add(&account_id, email_id, days, mode, metadata)
    })
    .await
}

#[tauri::command]
pub async fn gmail_followup_dismiss(
    state: State<'_, GmailState>,
    reminders: State<'_, Store>,
    account_id: String,
    id: String,
) -> Result<Vec<Entry>> {
    let state = state.inner().clone();
    let reminders = reminders.inner().clone();
    run(move || {
        mail::require_account(&state, &account_id)?;
        reminders.dismiss(&account_id, &id)
    })
    .await
}

#[tauri::command]
pub async fn gmail_followup_check(
    state: State<'_, GmailState>,
    reminders: State<'_, Store>,
    account_id: String,
    id: String,
) -> Result<Vec<Entry>> {
    let state = state.inner().clone();
    let reminders = reminders.inner().clone();
    run(move || {
        mail::require_account(&state, &account_id)?;
        if let Some(record) = reminders.record(&account_id, &id)? {
            if record.entry.mode == Mode::WaitingReply && record.entry.due_at <= now_ms()? {
                if let Some(anchor) = &record.anchor {
                    if mail::followup_has_reply(&state, &account_id, anchor)? {
                        return reminders.complete_if(&account_id, &record);
                    }
                }
            }
        }
        reminders.list(&account_id)
    })
    .await
}

#[tauri::command]
pub async fn gmail_followup_resolve(
    state: State<'_, GmailState>,
    reminders: State<'_, Store>,
    account_id: String,
    id: String,
) -> Result<String> {
    let state = state.inner().clone();
    let reminders = reminders.inner().clone();
    run(move || {
        mail::require_account(&state, &account_id)?;
        let record = reminders
            .record(&account_id, &id)?
            .ok_or("This Gmail reminder is no longer active.")?;
        mail::followup_resolve(
            &state,
            &account_id,
            &record.entry.email_id,
            record.anchor.as_ref(),
        )
    })
    .await
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::PermissionsExt,
        sync::atomic::{AtomicU64, Ordering},
    };
    const A: &str = "gmail-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "gmail-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    struct Temp(PathBuf);

    impl Temp {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            Self(std::env::temp_dir().join(format!(
                "inlark-followup-{}-{stamp}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            )))
        }
        fn store(&self) -> Store {
            Store::new(self.0.clone())
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn metadata() -> FollowupMetadata {
        FollowupMetadata {
            subject: "Fixture only".into(),
            from: serde_json::from_str(r#"[{"email":"me@example.test"}]"#).unwrap(),
            received_at: Some("2026-12-01T00:00:00Z".into()),
            anchor: Some(FollowupAnchor {
                message_id: "<fixture@example.test>".into(),
                original_timestamp: Some(1),
                recipients: vec!["other@example.test".into()],
                original_senders: vec!["me@example.test".into()],
            }),
        }
    }

    #[test]
    fn reminders_persist_in_private_account_profiles_and_dismiss_idempotently() {
        let temp = Temp::new();
        let first = temp
            .store()
            .add_at(
                A,
                "696e626f78-1-22".into(),
                2,
                Mode::FollowUp,
                metadata(),
                500,
            )
            .unwrap();
        let reopened = temp.store();
        assert_eq!(reopened.list(A).unwrap(), first);
        assert_eq!(first[0].due_at, 500 + 2 * DAY_MS);
        assert!(reopened.list(B).unwrap().is_empty());
        let directory = temp.0.join("gmail-followups-v1");
        assert_eq!(
            fs::metadata(&directory).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            fs::metadata(directory.join(format!("{}.json", &A[6..])))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        assert!(reopened.dismiss(A, &first[0].id).unwrap().is_empty());
        assert!(reopened.dismiss(A, &first[0].id).unwrap().is_empty());
    }

    #[test]
    fn retries_leave_due_time_unchanged_but_changed_preset_reschedules_same_reminder() {
        let temp = Temp::new();
        let store = temp.store();
        let first = store
            .add_at(
                A,
                "696e626f78-1-22".into(),
                2,
                Mode::WaitingReply,
                metadata(),
                500,
            )
            .unwrap();
        let repeated = store
            .add_at(
                A,
                "616c6c-1-90".into(),
                2,
                Mode::WaitingReply,
                metadata(),
                990,
            )
            .unwrap();
        assert_eq!(first, repeated);
        let old_record = store.record(A, &first[0].id).unwrap().unwrap();
        let updated = store
            .add_at(
                A,
                "616c6c-1-90".into(),
                7,
                Mode::WaitingReply,
                metadata(),
                1001,
            )
            .unwrap();
        assert_eq!(first[0].id, updated[0].id);
        assert_eq!(updated[0].due_at, 1001 + 7 * DAY_MS);
        assert_eq!(store.complete_if(A, &old_record).unwrap(), updated);
        let confirmed = store.record(A, &updated[0].id).unwrap().unwrap();
        assert!(store.complete_if(A, &confirmed).unwrap().is_empty());
    }
}
