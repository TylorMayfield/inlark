//! Account-scoped local outbox. No sender runs when the app is closed.
use inlark_tauri_preview::gmail::{Recipients, SendOutcome};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum State {
    Queued,
    Sending,
    Submitted,
    Rejected,
    Uncertain,
    Cancelled,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: String,
    #[serde(flatten)]
    input: Input,
    state: State,
    confirmed_in_sent: bool,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Input {
    pub identity_id: String,
    pub recipients: Recipients,
    pub subject: String,
    pub body: String,
    pub send_at: u64,
}

impl Entry {
    pub fn message_id(&self) -> String {
        format!("<{}@scheduled.inlark.invalid>", self.id)
    }
    pub fn input(&self) -> &Input {
        &self.input
    }
}

#[cfg(unix)]
pub use unix::Store;
#[cfg(not(unix))]
#[derive(Clone)]
pub struct Store;
#[cfg(not(unix))]
impl Store {
    pub fn new(_: PathBuf) -> Self {
        Self
    }
    pub fn list(&self, _: &str) -> Result<Vec<Entry>> {
        Err("Scheduled Gmail requires local private storage on macOS or Linux.")
    }
    pub fn add(&self, account: &str, _: Input) -> Result<Vec<Entry>> {
        self.list(account)
    }
    pub fn cancel(&self, account: &str, _: &str) -> Result<Vec<Entry>> {
        self.list(account)
    }
    pub fn remove(&self, account: &str, _: &str) -> Result<Vec<Entry>> {
        self.list(account)
    }
    pub fn tick(
        &self,
        account: &str,
        _: impl FnOnce(&Entry) -> Result<SendOutcome>,
    ) -> Result<Vec<Entry>> {
        self.list(account)
    }
    pub fn reconcile(
        &self,
        account: &str,
        _: &str,
        _: impl FnOnce(&Entry) -> Result<bool>,
    ) -> Result<Vec<Entry>> {
        self.list(account)
    }
}

#[cfg(unix)]
mod unix {
    use super::*;
    use std::{
        fs::File,
        io::Read,
        time::{SystemTime, UNIX_EPOCH},
    };
    const MAX_QUEUE_BYTES: u64 = 8 * 1024 * 1024;
    const MAX_ENTRIES: usize = 32;
    const MAX_JS_MS: u64 = 8_640_000_000_000_000;
    const MAX_DELAY_MS: u64 = 30 * 24 * 60 * 60 * 1_000;

    #[derive(Clone)]
    pub struct Store(crate::gmail_drafts::Store);

    fn now_ms() -> Result<u64> {
        let value = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "The system clock is unavailable.")?;
        u64::try_from(value.as_millis()).map_err(|_| "The system clock is unavailable.")
    }

    fn create_id() -> Result<String> {
        let mut bytes = [0u8; 16];
        File::open("/dev/urandom")
            .and_then(|mut file| file.read_exact(&mut bytes))
            .map_err(|_| "Could not allocate a Gmail schedule ID.")?;
        Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
    }

    fn is_id(id: &str) -> bool {
        id.len() == 32
            && id
                .bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
    }

    impl Store {
        pub fn new(path: PathBuf) -> Self {
            Self(crate::gmail_drafts::Store::queue(path))
        }

        // Once we own the cross-process lock, no sender remains in flight for this
        // queue. An on-disk "sending" entry is therefore an interrupted attempt.
        fn update(
            &self,
            account: &str,
            change: impl FnOnce(&crate::gmail_drafts::Locked<'_>, &mut Vec<Entry>) -> Result<()>,
        ) -> Result<Vec<Entry>> {
            let locked = self.0.lock(account)?;
            let mut entries = locked
                .load_json::<Vec<Entry>>(MAX_QUEUE_BYTES)?
                .unwrap_or_default();
            let mut seen = std::collections::HashSet::new();
            if entries.len() > MAX_ENTRIES
                || entries
                    .iter()
                    .any(|entry| !is_id(&entry.id) || !seen.insert(entry.id.as_str()))
            {
                return Err("The stored Gmail schedule is invalid.");
            }
            let mut recovered = false;
            for entry in &mut entries {
                if entry.state == State::Sending {
                    entry.state = State::Uncertain;
                    recovered = true;
                }
            }
            if recovered {
                locked.write_json(&entries, MAX_QUEUE_BYTES)?;
            }
            change(&locked, &mut entries)?;
            Ok(entries)
        }

        pub fn list(&self, account: &str) -> Result<Vec<Entry>> {
            self.update(account, |_, _| Ok(()))
        }

        pub fn add(&self, account: &str, input: Input) -> Result<Vec<Entry>> {
            self.add_at(account, input, now_ms()?)
        }
        pub(super) fn add_at(&self, account: &str, input: Input, now: u64) -> Result<Vec<Entry>> {
            self.update(account, |locked, entries| {
                if entries.iter().any(|entry| entry.input == input) {
                    return Ok(());
                }
                if input.send_at <= now
                    || input.send_at > MAX_JS_MS
                    || input.send_at > now.saturating_add(MAX_DELAY_MS)
                {
                    return Err("Choose a future Gmail send time within the next 30 days.");
                }
                if entries.len() >= MAX_ENTRIES {
                    return Err(
                        "The Gmail schedule is full. Remove completed entries to make space.",
                    );
                }
                let id = create_id()?;
                if entries.iter().any(|entry| entry.id == id) {
                    return Err("Could not allocate a unique Gmail schedule ID.");
                }
                entries.push(Entry {
                    id,
                    input,
                    state: State::Queued,
                    confirmed_in_sent: false,
                });
                locked.write_json(entries, MAX_QUEUE_BYTES)
            })
        }

        pub fn cancel(&self, account: &str, id: &str) -> Result<Vec<Entry>> {
            self.update(account, |locked, entries| {
                let entry = entries
                    .iter_mut()
                    .find(|entry| entry.id == id)
                    .ok_or("That scheduled Gmail message was not found.")?;
                if entry.state == State::Cancelled {
                    return Ok(());
                }
                if entry.state != State::Queued {
                    return Err("That scheduled Gmail message is no longer queued.");
                }
                entry.state = State::Cancelled;
                locked.write_json(entries, MAX_QUEUE_BYTES)
            })
        }

        pub fn remove(&self, account: &str, id: &str) -> Result<Vec<Entry>> {
            self.update(account, |locked, entries| {
                if let Some(i) = entries.iter().position(|entry| entry.id == id) {
                    if entries[i].state == State::Queued {
                        return Err("Cancel this Gmail message before removing it.");
                    }
                    entries.remove(i);
                    locked.write_json(entries, MAX_QUEUE_BYTES)?;
                }
                Ok(())
            })
        }

        pub fn tick(
            &self,
            account: &str,
            send: impl FnOnce(&Entry) -> Result<SendOutcome>,
        ) -> Result<Vec<Entry>> {
            self.tick_at(account, now_ms()?, send)
        }
        pub(super) fn tick_at(
            &self,
            account: &str,
            now: u64,
            send: impl FnOnce(&Entry) -> Result<SendOutcome>,
        ) -> Result<Vec<Entry>> {
            self.update(account, |locked, entries| {
                let Some(i) = entries
                    .iter()
                    .enumerate()
                    .filter(|(_, entry)| entry.state == State::Queued && entry.input.send_at <= now)
                    .min_by_key(|(_, entry)| entry.input.send_at)
                    .map(|(i, _)| i)
                else {
                    return Ok(());
                };
                entries[i].state = State::Sending;
                locked.write_json(entries, MAX_QUEUE_BYTES)?;
                // Lock spans SMTP. Never let another window recover or repeat this attempt.
                entries[i].state = match send(&entries[i]) {
                    Ok(SendOutcome::Submitted { .. }) => State::Submitted,
                    Ok(SendOutcome::Rejected { .. }) | Err(_) => State::Rejected,
                    Ok(SendOutcome::Uncertain { .. }) => State::Uncertain,
                };
                // If this write is interrupted, disk still says Sending and recovery
                // treats it as uncertain. It cannot be picked up as queued again.
                locked.write_json(entries, MAX_QUEUE_BYTES)
            })
        }

        pub fn reconcile(
            &self,
            account: &str,
            id: &str,
            lookup: impl FnOnce(&Entry) -> Result<bool>,
        ) -> Result<Vec<Entry>> {
            self.update(account, |locked, entries| {
                let entry = entries
                    .iter_mut()
                    .find(|entry| entry.id == id)
                    .ok_or("That scheduled Gmail message was not found.")?;
                if !entry.confirmed_in_sent
                    && matches!(entry.state, State::Submitted | State::Uncertain)
                    && lookup(entry)?
                {
                    entry.state = State::Submitted;
                    entry.confirmed_in_sent = true;
                    locked.write_json(entries, MAX_QUEUE_BYTES)?;
                }
                Ok(())
            })
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::PermissionsExt,
        sync::atomic::{AtomicU64, Ordering},
        time::{SystemTime, UNIX_EPOCH},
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
                "inlark-schedule-test-{}-{stamp}-{}",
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

    fn input(title: &str, when: u64) -> Input {
        Input {
            identity_id: "gmail".into(),
            recipients: serde_json::from_str(r#"{"to":[{"email":"one@example.test"}],"cc":[],"bcc":[{"email":"hidden@example.test"}]}"#).unwrap(),
            subject: title.into(), body: "Only a synthetic fixture.".into(), send_at: when,
        }
    }
    fn accepted() -> Result<SendOutcome> {
        Ok(SendOutcome::Submitted {
            email_id: None,
            sent_copy: "unknown",
        })
    }

    #[test]
    fn catches_up_oldest_first_and_only_once_across_reopens() {
        let temp = Temp::new();
        let store = temp.store();
        store.add_at(A, input("second", 30), 10).unwrap();
        let saved = store.add_at(A, input("first", 20), 10).unwrap();
        assert_eq!(temp.store().list(A).unwrap(), saved);
        assert!(store.list(B).unwrap().is_empty());
        assert_eq!(
            store.tick_at(A, 15, |_| panic!("too early")).unwrap(),
            saved
        );
        let done = temp
            .store()
            .tick_at(A, u64::MAX, |entry| {
                assert_eq!(entry.input.subject, "first");
                assert!(
                    temp.store().list(A).is_err(),
                    "no second process may alter in-flight state"
                );
                accepted()
            })
            .unwrap();
        assert_eq!(done[1].state, State::Submitted);
        assert_eq!(done[0].state, State::Queued);
        let done = store
            .tick_at(A, 30, |entry| {
                assert_eq!(entry.input.subject, "second");
                accepted()
            })
            .unwrap();
        assert!(done.iter().all(|entry| entry.state == State::Submitted));
        assert_eq!(
            store.tick_at(A, 60, |_| panic!("duplicate send")).unwrap(),
            done
        );
        let path = temp.0.join("gmail-schedule-v1");
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            fs::metadata(path.join(format!("{}.json", &A[6..])))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }

    #[test]
    fn interrupted_smtp_is_never_retried_and_exact_lookup_can_confirm() {
        let temp = Temp::new();
        let store = temp.store();
        let saved = store.add_at(A, input("crash", 10), 1).unwrap();
        let id = &saved[0].id;
        let message_id = saved[0].message_id();
        assert!(std::panic::catch_unwind(|| {
            let _ = store.tick_at(A, 10, |entry| {
                assert_eq!(entry.message_id(), message_id);
                panic!("simulated process interruption during SMTP")
            });
        })
        .is_err());
        let reopened = temp.store();
        let recovered = reopened
            .tick_at(A, 11, |_| panic!("duplicate send"))
            .unwrap();
        assert_eq!(recovered[0].state, State::Uncertain);
        let no_match = reopened.reconcile(A, id, |_| Ok(false)).unwrap();
        assert_eq!(no_match, recovered);
        assert!(reopened.reconcile(A, id, |_| Err("offline")).is_err());
        assert_eq!(reopened.list(A).unwrap(), recovered);
        let yes = reopened
            .reconcile(A, id, |entry| {
                assert_eq!(entry.message_id(), message_id);
                Ok(true)
            })
            .unwrap();
        assert_eq!(yes[0].state, State::Submitted);
        assert!(yes[0].confirmed_in_sent);
        assert_eq!(
            reopened
                .reconcile(A, id, |_| panic!("already confirmed"))
                .unwrap(),
            yes
        );
    }

    #[test]
    fn duplicate_enqueue_is_safe_even_after_due_and_cancellation_wins_before_send() {
        let temp = Temp::new();
        let store = temp.store();
        assert!(store
            .add_at(A, input("too late", 31 * 24 * 60 * 60 * 1_000), 4)
            .is_err());
        let input = input("cancel", 12);
        let queued = store.add_at(A, input.clone(), 4).unwrap();
        let readded = store.add_at(A, input.clone(), 20).unwrap();
        assert_eq!(queued, readded);
        assert!(store.remove(A, &queued[0].id).is_err());
        let cancelled = store.cancel(A, &queued[0].id).unwrap();
        assert_eq!(cancelled[0].state, State::Cancelled);
        assert_eq!(store.add_at(A, input.clone(), 20).unwrap(), cancelled);
        assert_eq!(
            store.tick_at(A, 20, |_| panic!("cancelled send")).unwrap(),
            cancelled
        );
        assert!(store.remove(A, &queued[0].id).unwrap().is_empty());
        assert!(store.add_at(A, input, 20).is_err());
    }
}
