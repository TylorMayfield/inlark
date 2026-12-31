//! Gmail draft crash recovery, scoped to the authenticated account's local profile.
use serde::{Deserialize, Serialize};
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Draft {
    pub recipient: String,
    #[serde(default)]
    pub cc: String,
    #[serde(default)]
    pub bcc: String,
    pub subject: String,
    pub body: String,
    pub submission_pending: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub threading: Option<inlark_tauri_preview::gmail::Threading>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_source_id: Option<String>,
}

/// One of an account's drafts. The id is empty for the draft kept before there could be several.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedDraft {
    pub id: String,
    pub draft: Draft,
}

#[cfg(unix)]
pub(crate) use unix::Locked;
#[cfg(unix)]
pub use unix::Store;
#[cfg(not(unix))]
#[derive(Clone)]
pub struct Store;
#[cfg(not(unix))]
impl Store {
    pub fn new(_: std::path::PathBuf) -> Self {
        Self
    }
    pub fn list(&self, _: &str) -> Result<Vec<SavedDraft>> {
        Err("Private draft recovery is not available on this operating system.")
    }
    pub fn load(&self, _: &str, _: &str) -> Result<Option<Draft>> {
        self.list("").map(|_| None)
    }
    pub fn save(&self, _: &str, _: &str, _: Draft) -> Result<()> {
        self.list("").map(|_| ())
    }
    pub fn clear(&self, _: &str, _: &str, _: bool, _: Option<&Draft>) -> Result<()> {
        self.list("").map(|_| ())
    }
}

#[cfg(unix)]
mod unix {
    use super::*;
    use std::{
        fs::{self, DirBuilder, File, OpenOptions},
        io::{ErrorKind, Read, Write},
        os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
        path::{Path, PathBuf},
        sync::atomic::{AtomicU64, Ordering},
    };

    const MAX_JSON: u64 = 1_850_000;
    const READ_ERROR: &str = "Could not safely read the Gmail draft.";
    const WRITE_ERROR: &str = "Could not safely save the Gmail draft.";
    const PENDING: &str =
        "This Gmail draft has an unconfirmed submission. Check Sent before clearing it.";

    impl Draft {
        fn validate(&self) -> Result<()> {
            if let Some(thread) = &self.threading {
                thread.validate()?;
            }
            if self.reply_source_id.as_ref().is_some_and(|id| {
                id.is_empty() || id.len() > 2048 || id.chars().any(char::is_control)
            }) {
                return Err("The reply's original message reference is invalid.");
            }
            if [&self.recipient, &self.cc, &self.bcc]
                .iter()
                .any(|field| field.len() > 16_384 || field.chars().any(char::is_control))
                || self.subject.len() > 998
                || self.body.len() > 256_000
                || self.subject.chars().any(char::is_control)
            {
                return Err("The Gmail draft exceeds supported lengths or contains invalid header characters.");
            }
            Ok(())
        }
    }

    #[derive(Clone)]
    pub struct Store(PathBuf);

    impl Store {
        pub fn new(path: PathBuf) -> Self {
            Self(path.join("gmail-drafts-v1"))
        }

        pub(crate) fn queue(path: PathBuf) -> Self {
            Self(path.join("gmail-schedule-v1"))
        }

        pub(crate) fn cleanup(path: PathBuf) -> Self {
            Self(path.join("gmail-cleanup-v1"))
        }

        pub(crate) fn senders(path: PathBuf) -> Self {
            Self(path.join("gmail-senders-v1"))
        }

        pub(crate) fn followups(path: PathBuf) -> Self {
            Self(path.join("gmail-followups-v1"))
        }

        /// Every draft the account has, the last one written first.
        pub fn list(&self, account: &str) -> Result<Vec<SavedDraft>> {
            let mut locked = self.lock(account)?;
            let key = account.strip_prefix("gmail-").ok_or(READ_ERROR)?;
            let mut saved = Vec::new();
            for entry in fs::read_dir(&self.0).map_err(|_| READ_ERROR)? {
                let entry = entry.map_err(|_| READ_ERROR)?;
                let name = entry.file_name();
                let Some(id) = name
                    .to_str()
                    .and_then(|name| name.strip_prefix(key)?.strip_suffix(".json"))
                    .and_then(|id| match id {
                        "" => Some(id),
                        _ => id.strip_prefix('.').filter(|id| valid_id(id)),
                    })
                else {
                    continue;
                };
                locked.target = entry.path();
                if let Some(draft) = locked.load()? {
                    let written = entry.metadata().and_then(|stat| stat.modified());
                    saved.push((
                        written.map_err(|_| READ_ERROR)?,
                        SavedDraft {
                            id: id.into(),
                            draft,
                        },
                    ));
                }
            }
            saved.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.id.cmp(&b.1.id)));
            Ok(saved.into_iter().map(|(_, draft)| draft).collect())
        }

        pub fn load(&self, account: &str, id: &str) -> Result<Option<Draft>> {
            self.lock_draft(account, id)?.load()
        }

        pub fn save(&self, account: &str, id: &str, draft: Draft) -> Result<()> {
            if draft.submission_pending {
                return Err("Only native Gmail submission can mark a draft pending.");
            }
            draft.validate()?;
            let locked = self.lock_draft(account, id)?;
            locked.check_not_pending()?;
            if draft.recipient.is_empty()
                && draft.cc.is_empty()
                && draft.bcc.is_empty()
                && draft.subject.is_empty()
                && draft.body.is_empty()
            {
                locked.clear()
            } else {
                locked.write(&draft)
            }
        }

        pub fn clear(
            &self,
            account: &str,
            id: &str,
            allow_pending: bool,
            expected: Option<&Draft>,
        ) -> Result<()> {
            let locked = self.lock_draft(account, id)?;
            if let Some(expected) = expected {
                match locked.load()? {
                    None => return Ok(()),
                    Some(saved) if !saved.submission_pending && &saved == expected => (),
                    _ => {
                        return Err(
                            "The Gmail draft changed; the scheduled message remains queued.",
                        )
                    }
                }
            } else if !allow_pending {
                locked.check_not_pending()?;
            }
            locked.clear()
        }

        pub fn submit(
            &self,
            account: &str,
            id: &str,
            mut draft: Draft,
            attempt: impl FnOnce() -> Result<inlark_tauri_preview::gmail::SendOutcome>,
        ) -> Result<inlark_tauri_preview::gmail::SendOutcome> {
            use inlark_tauri_preview::gmail::SendOutcome;
            draft.validate()?;
            let locked = self.lock_draft(account, id)?;
            locked.check_not_pending()?;
            if let Some(saved) = locked.load()? {
                // Sending normalizes addresses; the source belongs to the reply content.
                if saved.body == draft.body
                    && saved.subject == draft.subject
                    && saved.threading == draft.threading
                {
                    draft.reply_source_id = saved.reply_source_id;
                }
            }
            draft.submission_pending = true;
            // Persist before opening SMTP. A crash anywhere after this point fails closed.
            locked.write(&draft)?;
            let outcome = attempt();
            let _ = match &outcome {
                Ok(SendOutcome::Submitted { .. }) => locked.clear(),
                Ok(SendOutcome::Rejected { .. }) | Err(_) => {
                    draft.submission_pending = false;
                    locked.write(&draft)
                }
                Ok(SendOutcome::Uncertain { .. }) => Ok(()),
            };
            // Preserve provider truth if persistence subsequently fails: the pending state
            // remains conservative, and "submitted" must never become a retryable error.
            outcome
        }

        /// An account's drafts share its lock; only the file differs.
        fn lock_draft(&self, account: &str, id: &str) -> Result<Locked<'_>> {
            let mut locked = self.lock(account)?;
            if !id.is_empty() {
                if !valid_id(id) {
                    return Err(READ_ERROR);
                }
                locked.target = locked.target.with_extension(format!("{id}.json"));
            }
            Ok(locked)
        }

        pub(crate) fn lock(&self, account: &str) -> Result<Locked<'_>> {
            let key = account.strip_prefix("gmail-").ok_or(READ_ERROR)?;
            if key.len() != 64 || !key.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err(READ_ERROR);
            }
            DirBuilder::new()
                .mode(0o700)
                .recursive(true)
                .create(&self.0)
                .map_err(|_| WRITE_ERROR)?;
            let stat = fs::symlink_metadata(&self.0).map_err(|_| READ_ERROR)?;
            if !stat.is_dir() || !private(&stat) {
                return Err(READ_ERROR);
            }
            let lock_path = self.0.join(format!("{key}.lock"));
            let lock = private_file()
                .read(true)
                .write(true)
                .create(true)
                .open(lock_path)
                .map_err(|_| READ_ERROR)?;
            verify_file(&lock)?;
            lock.try_lock()
                .map_err(|_| "The Gmail draft is busy in another operation or window.")?;
            // A process may have died before rename. These files never represented
            // the current draft; erase remnants while holding its cross-process lock.
            let temp_prefix = format!("{key}.tmp-");
            for entry in fs::read_dir(&self.0).map_err(|_| READ_ERROR)? {
                let entry = entry.map_err(|_| READ_ERROR)?;
                if entry
                    .file_name()
                    .to_str()
                    .is_some_and(|name| name.starts_with(&temp_prefix))
                {
                    fs::remove_file(entry.path()).map_err(|_| WRITE_ERROR)?;
                }
            }
            Ok(Locked {
                directory: &self.0,
                target: self.0.join(format!("{key}.json")),
                _lock: lock,
            })
        }
    }

    /// Hex digits and dashes, so an id can't leave the folder or pass for a temporary file.
    fn valid_id(id: &str) -> bool {
        (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
    }

    fn private_file() -> OpenOptions {
        let mut opts = OpenOptions::new();
        opts.mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        opts
    }

    fn private(stat: &fs::Metadata) -> bool {
        // SAFETY: geteuid has no arguments or memory preconditions.
        stat.uid() == unsafe { libc::geteuid() } && (stat.mode() & 0o077) == 0
    }

    fn verify_file(file: &File) -> Result<()> {
        let stat = file.metadata().map_err(|_| READ_ERROR)?;
        if stat.is_file() && stat.nlink() == 1 && private(&stat) {
            Ok(())
        } else {
            Err(READ_ERROR)
        }
    }

    pub(crate) struct Locked<'a> {
        directory: &'a Path,
        target: PathBuf,
        _lock: File,
    }

    impl Drop for Locked<'_> {
        fn drop(&mut self) {
            // Explicit release also handles a concurrent spawn briefly inheriting
            // the descriptor before exec closes it on Unix.
            let _ = self._lock.unlock();
        }
    }

    impl Locked<'_> {
        fn load(&self) -> Result<Option<Draft>> {
            let draft = self.load_json::<Draft>(MAX_JSON)?;
            if let Some(draft) = &draft {
                draft.validate().map_err(|_| READ_ERROR)?;
            }
            Ok(draft)
        }

        pub(crate) fn load_json<T: serde::de::DeserializeOwned>(
            &self,
            maximum: u64,
        ) -> Result<Option<T>> {
            let file = match private_file().read(true).open(&self.target) {
                Ok(file) => file,
                Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
                Err(_) => return Err(READ_ERROR),
            };
            verify_file(&file)?;
            let mut bytes = Vec::new();
            file.take(maximum + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| READ_ERROR)?;
            if bytes.len() as u64 > maximum {
                return Err(READ_ERROR);
            }
            serde_json::from_slice(&bytes)
                .map(Some)
                .map_err(|_| READ_ERROR)
        }

        fn check_not_pending(&self) -> Result<()> {
            if self.load()?.is_some_and(|draft| draft.submission_pending) {
                Err(PENDING)
            } else {
                Ok(())
            }
        }

        fn write(&self, draft: &Draft) -> Result<()> {
            self.write_json(draft, MAX_JSON)
        }

        pub(crate) fn write_json<T: Serialize + ?Sized>(
            &self,
            value: &T,
            maximum: u64,
        ) -> Result<()> {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let bytes = serde_json::to_vec(value).map_err(|_| WRITE_ERROR)?;
            if bytes.len() as u64 > maximum {
                return Err(WRITE_ERROR);
            }
            let temp = self.target.with_extension(format!(
                "tmp-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            let mut file = private_file()
                .write(true)
                .create_new(true)
                .open(&temp)
                .map_err(|_| WRITE_ERROR)?;
            let written = (|| {
                file.write_all(&bytes)?;
                file.sync_all()?;
                drop(file);
                fs::rename(&temp, &self.target)?;
                File::open(self.directory)?.sync_all()
            })();
            if written.is_err() {
                let _ = fs::remove_file(&temp);
            }
            written.map_err(|_| WRITE_ERROR)
        }

        fn clear(&self) -> Result<()> {
            match fs::remove_file(&self.target) {
                Ok(()) => File::open(self.directory)
                    .and_then(|dir| dir.sync_all())
                    .map_err(|_| WRITE_ERROR),
                Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
                Err(_) => Err(WRITE_ERROR),
            }
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use inlark_tauri_preview::gmail::SendOutcome;
    use std::{
        fs,
        os::unix::fs::{symlink, PermissionsExt},
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };

    const A: &str = "gmail-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "gmail-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            Self(std::env::temp_dir().join(format!(
                "inlark-draft-{}-{nanos}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            )))
        }
        fn store(&self) -> Store {
            Store::new(self.0.clone())
        }
        fn folder(&self) -> PathBuf {
            self.0.join("gmail-drafts-v1")
        }
        fn file(&self) -> PathBuf {
            self.folder().join(format!("{}.json", &A[6..]))
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn draft() -> Draft {
        Draft {
            recipient: "example@example.test".into(),
            cc: "copy@example.test".into(),
            bcc: "private@example.test".into(),
            subject: "Important note".into(),
            body: "Private text\nwith formatting.".into(),
            submission_pending: false,
            threading: None,
            reply_source_id: None,
        }
    }
    #[test]
    fn old_draft_loads_without_cc_or_bcc() {
        let old: Draft = serde_json::from_str(
            r#"{"recipient":"old@example.test","subject":"Old","body":"Old draft","submissionPending":true}"#
        ).unwrap();
        assert!(old.cc.is_empty() && old.bcc.is_empty());
        assert!(old.submission_pending);
        assert!(old.reply_source_id.is_none());
    }

    #[test]
    fn reply_source_survives_restart_and_rejected_submission() {
        use inlark_tauri_preview::gmail::SendOutcome;
        let temp = Temp::new();
        let store = temp.store();
        let mut saved = draft();
        saved.recipient = "example@example.test  ".into();
        saved.reply_source_id = Some("original-email".into());
        store.save(A, "", saved.clone()).unwrap();
        assert_eq!(temp.store().load(A, ""), Ok(Some(saved.clone())));
        let result = store.submit(A, "", draft(), || {
            Ok(SendOutcome::Rejected {
                reason: "Try later".into(),
            })
        });
        assert!(result.is_ok());
        saved.recipient = draft().recipient;
        assert_eq!(store.load(A, ""), Ok(Some(saved)));
    }

    #[test]
    fn invalid_reply_source_does_not_replace_saved_draft() {
        let temp = Temp::new();
        let store = temp.store();
        store.save(A, "", draft()).unwrap();
        let mut invalid = draft();
        invalid.reply_source_id = Some("bad\nreference".into());
        assert!(store.save(A, "", invalid).is_err());
        assert_eq!(store.load(A, ""), Ok(Some(draft())));
    }

    #[test]
    fn cc_or_bcc_alone_keeps_an_in_progress_draft() {
        let temp = Temp::new();
        let store = temp.store();
        for (cc, bcc) in [("cc@example.test", ""), ("", "bcc@example.test")] {
            let draft = Draft {
                recipient: String::new(),
                cc: cc.into(),
                bcc: bcc.into(),
                subject: String::new(),
                body: String::new(),
                submission_pending: false,
                threading: None,
                reply_source_id: None,
            };
            store.save(A, "", draft.clone()).unwrap();
            assert_eq!(temp.store().load(A, ""), Ok(Some(draft)));
        }
    }

    #[test]
    fn drafts_survive_restart_and_are_isolated_and_private() {
        let temp = Temp::new();
        let store = temp.store();
        assert_eq!(store.load(A, ""), Ok(None));
        store.save(A, "", draft()).unwrap();
        let mut later = draft();
        later.body.push('!');
        store.save(A, "", later.clone()).unwrap();
        let reopened = temp.store();
        assert_eq!(reopened.load(A, ""), Ok(Some(later)));
        assert_eq!(reopened.load(B, ""), Ok(None));
        assert!(reopened.load("../unsafe", "").is_err());
        assert_eq!(
            fs::metadata(temp.file()).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            fs::metadata(temp.folder()).unwrap().permissions().mode() & 0o777,
            0o700
        );
        let discarded_temp = temp.folder().join(format!("{}.tmp-fixture", &A[6..]));
        fs::write(&discarded_temp, "old temp bytes").unwrap();
        reopened.clear(A, "", true, None).unwrap();
        assert!(!discarded_temp.exists());
        reopened.clear(A, "", true, None).unwrap();
        assert_eq!(store.load(A, ""), Ok(None));
    }

    #[test]
    fn uncertainty_and_crash_block_retry_until_explicitly_cleared() {
        let temp = Temp::new();
        let store = temp.store();
        let outcome = store
            .submit(A, "", draft(), || {
                assert!(
                    temp.store().clear(A, "", false, None).is_err(),
                    "another operation is blocked during SMTP"
                );
                Ok(SendOutcome::Uncertain { reason: "fixture" })
            })
            .unwrap();
        assert!(matches!(outcome, SendOutcome::Uncertain { .. }));
        let reopened = temp.store();
        assert!(reopened.load(A, "").unwrap().unwrap().submission_pending);
        assert!(reopened.save(A, "", draft()).is_err());
        assert!(reopened
            .submit(A, "", draft(), || panic!("must not retry"))
            .is_err());
        assert_eq!(reopened.load(B, ""), Ok(None));
        reopened.clear(A, "", true, None).unwrap();
        let crashed = std::panic::catch_unwind(|| {
            let _ = store.submit(A, "", draft(), || panic!("simulated crash"));
        });
        assert!(crashed.is_err());
        assert!(
            temp.store()
                .load(A, "")
                .unwrap()
                .unwrap()
                .submission_pending
        );
    }

    #[test]
    fn definite_rejection_unlocks_and_acceptance_clears() {
        let temp = Temp::new();
        let store = temp.store();
        let result = store
            .submit(A, "", draft(), || {
                Ok(SendOutcome::Rejected { reason: "fixture" })
            })
            .unwrap();
        assert!(matches!(result, SendOutcome::Rejected { .. }));
        assert_eq!(store.load(A, ""), Ok(Some(draft())));
        assert!(store
            .submit(A, "", draft(), || Err("pre-submission validation"))
            .is_err());
        assert_eq!(store.load(A, ""), Ok(Some(draft())));
        let result = store
            .submit(A, "", draft(), || {
                Ok(SendOutcome::Submitted {
                    email_id: None,
                    sent_copy: "unknown",
                })
            })
            .unwrap();
        assert!(matches!(result, SendOutcome::Submitted { .. }));
        assert_eq!(store.load(A, ""), Ok(None));
    }

    #[test]
    fn fails_closed_on_insecure_or_invalid_content() {
        let temp = Temp::new();
        let store = temp.store();
        let mut oversized = draft();
        oversized.body = "x".repeat(256_001);
        assert!(store.save(A, "", oversized).is_err());
        let mut already_sending = draft();
        already_sending.submission_pending = true;
        assert!(store.save(A, "", already_sending).is_err());
        store.save(A, "", draft()).unwrap();
        fs::write(temp.file(), "invalid-json").unwrap();
        assert!(store.load(A, "").is_err());
        assert!(store
            .submit(A, "", draft(), || panic!("must not send a corrupted draft"))
            .is_err());
        let other = temp.folder().join("other-file");
        fs::rename(temp.file(), &other).unwrap();
        symlink(&other, temp.file()).unwrap();
        assert!(store.load(A, "").is_err());
        fs::remove_file(temp.file()).unwrap();
        fs::rename(other, temp.file()).unwrap();
        fs::set_permissions(temp.file(), fs::Permissions::from_mode(0o644)).unwrap();
        assert!(store.load(A, "").is_err());
        fs::set_permissions(temp.folder(), fs::Permissions::from_mode(0o755)).unwrap();
        assert!(store.load(B, "").is_err());
    }
    #[test]
    fn conditionally_clears_only_the_exact_unsubmitted_draft() {
        let temp = Temp::new();
        let store = temp.store();
        let original = draft();
        assert_eq!(store.clear(A, "", false, Some(&original)), Ok(()));
        let mut newer = original.clone();
        newer.body.push_str(" with a newer edit");
        store.save(A, "", newer.clone()).unwrap();
        assert!(store.clear(A, "", false, Some(&original)).is_err());
        assert_eq!(store.load(A, ""), Ok(Some(newer.clone())));
        store.clear(A, "", false, Some(&newer)).unwrap();
        assert_eq!(store.load(A, ""), Ok(None));
        store
            .submit(A, "", newer.clone(), || {
                Ok(SendOutcome::Uncertain { reason: "fixture" })
            })
            .unwrap();
        assert!(store.clear(A, "", true, Some(&newer)).is_err());
        assert!(store.load(A, "").unwrap().unwrap().submission_pending);
    }

    #[test]
    fn stale_empty_save_or_unacknowledged_discard_cannot_clear_pending_submission() {
        let temp = Temp::new();
        let store = temp.store();
        let value = draft();
        let outcome = store.submit(A, "", value, || {
            Ok(SendOutcome::Uncertain { reason: "fixture" })
        });
        assert!(outcome.is_ok());
        let empty = Draft {
            recipient: String::new(),
            cc: String::new(),
            bcc: String::new(),
            subject: String::new(),
            body: String::new(),
            submission_pending: false,
            threading: None,
            reply_source_id: None,
        };
        assert!(store.save(A, "", empty).is_err());
        assert!(store.clear(A, "", false, None).is_err());
        assert!(store.load(A, "").unwrap().unwrap().submission_pending);
        store.clear(A, "", true, None).unwrap();
        assert!(store.load(A, "").unwrap().is_none());
    }

    #[test]
    fn several_drafts_are_kept_apart_from_each_other_and_the_original() {
        let temp = Temp::new();
        let store = temp.store();
        let named = |subject: &str| Draft {
            subject: subject.into(),
            ..draft()
        };
        assert_eq!(store.list(A), Ok(vec![]));
        store.save(A, "", named("original")).unwrap();
        store.save(A, "1a-2b", named("first")).unwrap();
        store.save(A, "3c-4d", named("second")).unwrap();
        for (file, age) in [("", 30), (".1a-2b", 20), (".3c-4d", 10)] {
            let path = temp.folder().join(format!("{}{file}.json", &A[6..]));
            let written = SystemTime::now() - std::time::Duration::from_secs(age);
            fs::File::options()
                .write(true)
                .open(path)
                .unwrap()
                .set_modified(written)
                .unwrap();
        }
        let ids = |store: &Store| {
            let saved = store.list(A).unwrap();
            saved.into_iter().map(|s| s.id).collect::<Vec<_>>()
        };
        assert_eq!(ids(&temp.store()), ["3c-4d", "1a-2b", ""]);
        assert_eq!(store.list(B), Ok(vec![]));

        // An unconfirmed send holds back only its own draft.
        store
            .submit(A, "1a-2b", named("first"), || {
                Ok(SendOutcome::Uncertain { reason: "fixture" })
            })
            .unwrap();
        assert!(store.save(A, "1a-2b", named("changed")).is_err());
        store
            .submit(A, "3c-4d", named("second"), || {
                Ok(SendOutcome::Submitted {
                    email_id: None,
                    sent_copy: "unknown",
                })
            })
            .unwrap();
        assert_eq!(store.load(A, "3c-4d"), Ok(None));
        assert_eq!(store.load(A, ""), Ok(Some(named("original"))));
        store.clear(A, "1a-2b", true, None).unwrap();
        assert_eq!(ids(&store), [""]);
    }

    #[test]
    fn a_draft_id_cannot_name_another_file() {
        let temp = Temp::new();
        let store = temp.store();
        for id in ["../a", "tmp-1", "a.b", "a/b", &"a".repeat(65)] {
            assert!(store.save(A, id, draft()).is_err());
            assert!(store.load(A, id).is_err());
        }
        assert_eq!(store.list(A), Ok(vec![]));
    }
}
