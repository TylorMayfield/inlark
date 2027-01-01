//! Recover everyday mail changes without exposing a dropped response to the UI.
//! Each retry opens a fresh IMAP stream and keeps the original, fixed targets.
use super::*;
use crate::event_log::{self, Event};
use std::{cell::Cell, collections::HashSet, time::Duration};

// Give Gmail time to recover or publish a completed move before surfacing a failure.
// The caller runs on a blocking worker; the UI keeps its optimistic change pending.
// Keep the prepared identities across every reconnect; never rediscover a thread.
const BACKOFF: [Duration; 7] = [
    Duration::from_millis(300),
    Duration::from_millis(900),
    Duration::from_secs(2),
    Duration::from_secs(5),
    Duration::from_secs(10),
    Duration::from_secs(30),
    Duration::from_secs(60),
];
const RECOVERY_READ: &str = "Gmail could not check the pending message change.";
const UNCONFIRMED: &str = "Gmail couldn’t confirm this change after retrying in the background. Refresh mail to check its status.";
const RECOVERY_PENDING: &str = "Gmail is still processing the message change.";

// The native provider currently exposes static errors. Retry only known connection,
// read and verification failures; account, permission and identity errors stop here.
fn retryable(error: &str) -> bool {
    matches!(
        error,
        "Could not locate Gmail IMAP."
            | "Could not reach Gmail IMAP."
            | "Gmail did not return an IMAP greeting."
            | "Gmail's connection was interrupted during sign-in."
            | "Could not verify Gmail's message action support."
            | "Could not locate Gmail Trash."
            | "Gmail could not open that folder for changes."
            | "Gmail could not verify that this message is in the folder."
            | "Could not identify this conversation's messages."
            | "Gmail could not read conversation identifiers."
            | "Gmail did not confirm this message change. Reload the folder to check."
            | "Could not verify Gmail's message flags. Reload the folder to check."
            | "Gmail did not confirm the new message flags. Reload the folder to check."
            | "Could not verify the message move. Reload the folder to check."
            | "Gmail still lists these messages in the folder. Reload it to check."
    ) || error == RECOVERY_READ
        || error == RECOVERY_PENDING
}

thread_local! {
    /// What the pause before another try is for.
    static LAST_FAILURE: Cell<&'static str> = const { Cell::new("") };
}

/// Waits before another try, and leaves a note of it in the activity log.
fn logged_pause(what: &'static str, account: &str) -> impl FnMut(Duration) {
    let account = account.to_owned();
    let mut tries = 0;
    move |wait| {
        tries += 1;
        event_log::add(
            Event::new(what, event_log::State::Retrying)
                .account(&account)
                .because(LAST_FAILURE.get())
                .detail(format!("Try {tries} of {}", BACKOFF.len() + 1)),
        );
        std::thread::sleep(wait);
    }
}

/// Ends the retries with words for the person, and keeps what was behind them for the log.
fn give_up(error: &'static str, message: &'static str) -> &'static str {
    if !retryable(error) {
        return error;
    }
    event_log::carry_cause(error, message);
    message
}

fn quietly_retry<T>(
    mut attempt: impl FnMut() -> Result<T>,
    mut pause: impl FnMut(Duration),
) -> Result<T> {
    for attempt_number in 0..=BACKOFF.len() {
        match attempt() {
            Ok(value) => return Ok(value),
            Err(error) if retryable(error) && attempt_number < BACKOFF.len() => {
                LAST_FAILURE.set(error);
                pause(BACKOFF[attempt_number]);
            }
            Err(error) => return Err(error),
        }
    }
    unreachable!()
}

fn current_session(state: &GmailState, expected: &Arc<CredentialsOnly>) -> Result<()> {
    let current = session(state, &expected.account_id)?;
    if !Arc::ptr_eq(&current, expected) {
        return Err("The connected Gmail account changed. Reload the folder and try again.");
    }
    Ok(())
}

pub(super) fn act(
    state: &GmailState,
    account: &str,
    id: &str,
    action: Action,
    conversation: bool,
) -> Result<Option<UndoReceipt>> {
    let (_, name, validity, uid) = email_location(id)?;
    action.valid_in(&name)?;
    let credentials = session(state, account)?;
    run(
        Request {
            name,
            validity,
            uid,
            action,
            conversation,
        },
        || imap_session(&credentials),
        || current_session(state, &credentials),
        |imap, command| store_for_session(state, &credentials, imap, command),
        logged_pause(action.name(), account),
    )
    .map_err(|error| give_up(error, UNCONFIRMED))
}

struct Request {
    name: String,
    validity: u32,
    uid: u32,
    action: Action,
    conversation: bool,
}

fn run<T: Read + Write>(
    request: Request,
    mut connect: impl FnMut() -> Result<imap::Session<T>>,
    mut current: impl FnMut() -> Result<()>,
    mut perform_store: impl FnMut(&mut imap::Session<T>, &str) -> Result<()>,
    pause: impl FnMut(Duration),
) -> Result<Option<UndoReceipt>> {
    let mut prepared: Option<PreparedChange> = None;
    quietly_retry(
        || {
            current()?;
            let mut imap = connect()?;
            let outcome = (|| {
                let uids = if let Some(ref change) = prepared {
                    remaining(&mut imap, change)?
                } else {
                    let change = prepare(
                        &mut imap,
                        &request.name,
                        request.validity,
                        request.uid,
                        request.action,
                        request.conversation,
                    )?;
                    let uids = change.uids.clone();
                    // Save the exact members and stable identities before sending a write.
                    prepared = Some(change);
                    uids
                };
                write_and_verify(
                    &mut imap,
                    prepared.as_ref().unwrap(),
                    &uids,
                    &mut perform_store,
                )?;
                current()
            })();
            if outcome.is_ok() {
                let _ = imap.logout();
            }
            // Drop a failed stream: its response parser may no longer be synchronized.
            outcome
        },
        pause,
    )?;
    Ok(prepared.and_then(UndoReceipt::from_change))
}

/// How many messages one change names. Gmail refuses command lines that grow too long.
const BULK: usize = 200;

/// What left the Inbox, and how much could not be confirmed.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct Cleared {
    pub receipt: Option<UndoReceipt>,
    pub left: usize,
}

/// Archives whatever `find` picks out of the open Inbox. `reserve` hears which messages those
/// are before any of them changes.
pub(in super::super) fn archive_found(
    state: &GmailState,
    account: &str,
    find: impl FnMut(&mut super::super::Imap) -> Result<Vec<(u32, u64)>>,
    reserve: impl FnOnce(&[(u32, u64)]) -> Result<()>,
) -> Result<Cleared> {
    let credentials = session(state, account)?;
    archive_batches(
        || imap_session(&credentials),
        || current_session(state, &credentials),
        find,
        reserve,
        |imap, command| store_for_session(state, &credentials, imap, command),
        logged_pause(Action::Archive.name(), account),
    )
}

fn archive_batches<T: Read + Write>(
    mut connect: impl FnMut() -> Result<imap::Session<T>>,
    mut current: impl FnMut() -> Result<()>,
    mut find: impl FnMut(&mut imap::Session<T>) -> Result<Vec<(u32, u64)>>,
    reserve: impl FnOnce(&[(u32, u64)]) -> Result<()>,
    mut perform_store: impl FnMut(&mut imap::Session<T>, &str) -> Result<()>,
    mut pause: impl FnMut(Duration),
) -> Result<Cleared> {
    let (validity, destination, targets, imap) = quietly_retry(
        || {
            current()?;
            let mut imap = connect()?;
            let capabilities = imap
                .capabilities()
                .map_err(because("Could not verify Gmail's message action support."))?;
            if !capabilities.has_str("X-GM-EXT-1") {
                return Err("This IMAP connection does not support Gmail message actions.");
            }
            if !capabilities.has_str("MOVE") {
                return Err("Gmail did not advertise safe archiving. No mail was moved.");
            }
            let destination = archive_folder(&mut imap)?;
            let mailbox = imap.select("INBOX").map_err(because(RECOVERY_READ))?;
            let validity = mailbox_epoch(&mailbox)?;
            if mailbox.is_read_only {
                return Err("This Gmail folder is read-only. No messages were changed.");
            }
            let targets = find(&mut imap).map_err(|error| give_up(error, RECOVERY_READ))?;
            Ok((validity, destination, targets, imap))
        },
        &mut pause,
    )
    .map_err(|error| give_up(error, "Gmail couldn’t be reached. Nothing was archived."))?;
    if !targets.is_empty() {
        reserve(&targets)?;
    }
    let mut open = Some(imap);
    let mut archived = Vec::new();
    let mut failure = None;
    for batch in targets.chunks(BULK) {
        let change = PreparedChange {
            name: "INBOX".into(),
            validity,
            action: Action::Archive,
            uids: batch.iter().map(|(uid, _)| *uid).collect(),
            message_ids: batch.to_vec(),
            destination: Some(destination.clone()),
        };
        let outcome = quietly_retry(
            || {
                current()?;
                // A failed stream is dropped: its response parser may be out of step.
                let mut imap = match open.take() {
                    Some(imap) => imap,
                    None => connect()?,
                };
                let uids = remaining(&mut imap, &change)?;
                write_and_verify(&mut imap, &change, &uids, &mut perform_store)?;
                open = Some(imap);
                Ok(())
            },
            &mut pause,
        );
        if let Err(error) = outcome {
            failure = Some(error);
            break;
        }
        archived.extend(batch.iter().map(|(_, id)| id.to_string()));
    }
    if let Some(mut imap) = open {
        let _ = imap.logout();
    }
    match failure {
        Some(error) if archived.is_empty() => Err(give_up(error, UNCONFIRMED)),
        _ => Ok(Cleared {
            left: targets.len() - archived.len(),
            receipt: (!archived.is_empty()).then(|| UndoReceipt {
                trashed: false,
                folder: "INBOX".into(),
                message_ids: archived,
            }),
        }),
    }
}

/// What is needed to put archived or trashed mail back. Gmail message IDs are
/// stable across folders, unlike UIDs. Sent as strings to survive JavaScript.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoReceipt {
    trashed: bool,
    folder: String,
    message_ids: Vec<String>,
}

impl UndoReceipt {
    fn from_change(change: PreparedChange) -> Option<Self> {
        if change.message_ids.is_empty() {
            return None;
        }
        Some(Self {
            trashed: matches!(change.action, Action::Trash),
            folder: change.name,
            message_ids: change
                .message_ids
                .iter()
                .map(|(_, id)| id.to_string())
                .collect(),
        })
    }

    pub(in super::super) fn count(&self) -> usize {
        self.message_ids.len()
    }

    fn parsed_ids(&self) -> Result<Vec<u64>> {
        const INVALID: &str = "This change can no longer be undone.";
        if self.folder.is_empty()
            || self.folder.len() > 256
            || self.folder.chars().any(char::is_control)
            || self.message_ids.is_empty()
            || (!self.trashed && !self.folder.eq_ignore_ascii_case("INBOX"))
        {
            return Err(INVALID);
        }
        self.message_ids
            .iter()
            .map(|id| id.parse().map_err(|_| INVALID))
            .collect()
    }
}

pub fn undo_move(state: &GmailState, account: &str, receipt: &UndoReceipt) -> Result<()> {
    let ids = receipt.parsed_ids()?;
    let credentials = session(state, account)?;
    quietly_retry(
        || {
            current_session(state, &credentials)?;
            let mut imap = imap_session(&credentials)?;
            restore_once(&mut imap, receipt, &ids, |imap, command| {
                store_for_session(state, &credentials, imap, command)
            })?;
            let _ = imap.logout();
            Ok(())
        },
        logged_pause("gmail_undo_move", account),
    )
    .map_err(|error| {
        give_up(
            error,
            "Gmail couldn’t confirm the undo. Refresh mail to check its status.",
        )
    })
}

/// Safe to repeat: only members still missing from the original folder are written.
fn restore_once<T: Read + Write>(
    imap: &mut imap::Session<T>,
    receipt: &UndoReceipt,
    ids: &[u64],
    mut perform_store: impl FnMut(&mut imap::Session<T>, &str) -> Result<()>,
) -> Result<()> {
    let capabilities = imap
        .capabilities()
        .map_err(because("Could not verify Gmail's message action support."))?;
    if !capabilities.has_str("X-GM-EXT-1") || (receipt.trashed && !capabilities.has_str("MOVE")) {
        return Err("This IMAP connection does not support undoing this change.");
    }
    imap.examine(&receipt.folder)
        .map_err(because(RECOVERY_READ))?;
    let present = locate(imap, ids)?
        .into_iter()
        .map(|(_, id)| id)
        .collect::<HashSet<_>>();
    let missing = ids
        .iter()
        .copied()
        .filter(|id| !present.contains(id))
        .collect::<Vec<_>>();
    if missing.is_empty() {
        return Ok(());
    }
    let holding = special_folder(imap, if receipt.trashed { "trash" } else { "archive" })?;
    let mailbox = imap.select(&holding).map_err(because(RECOVERY_READ))?;
    if mailbox.is_read_only {
        return Err("This Gmail folder is read-only. No messages were changed.");
    }
    let found = locate(imap, &missing)?;
    if found.len() != missing.len() {
        return Err("Some of this mail has since moved. Find it in All Mail or Trash.");
    }
    for batch in found.chunks(BULK) {
        let set = batch
            .iter()
            .map(|(uid, _)| uid.to_string())
            .collect::<Vec<_>>()
            .join(",");
        let command = if receipt.trashed {
            let quoted = receipt.folder.replace('\\', "\\\\").replace('"', "\\\"");
            format!("UID MOVE {set} \"{quoted}\"")
        } else {
            format!(r#"UID STORE {set} +X-GM-LABELS.SILENT ("\\Inbox")"#)
        };
        perform_store(imap, &command)?;
    }
    imap.examine(&receipt.folder)
        .map_err(because(RECOVERY_READ))?;
    verify_destination(imap, &missing, false)
}

/// (UID, Gmail message ID) for whichever of these messages the selected folder holds.
fn locate<T: Read + Write>(imap: &mut imap::Session<T>, ids: &[u64]) -> Result<Vec<(u32, u64)>> {
    let mut found = Vec::new();
    for batch in ids.chunks(50) {
        let uids = imap
            .uid_search(message_query(batch))
            .map_err(because(RECOVERY_READ))?
            .into_iter()
            .filter(|uid| *uid > 0)
            .collect::<Vec<_>>();
        if !uids.is_empty() {
            found.extend(threads::action_message_ids(imap, &uids)?);
        }
    }
    Ok(found)
}

fn message_query(batch: &[u64]) -> String {
    let mut query = format!("X-GM-MSGID {}", batch[0]);
    for message_id in &batch[1..] {
        query = format!("OR X-GM-MSGID {message_id} {query}");
    }
    query
}

fn select_source<T: Read + Write>(
    imap: &mut imap::Session<T>,
    prepared: &PreparedChange,
) -> Result<()> {
    let mailbox = imap
        .select(&prepared.name)
        .map_err(because(RECOVERY_READ))?;
    if mailbox_epoch(&mailbox)? != prepared.validity {
        return Err("The Gmail folder changed. Reload it before changing this message.");
    }
    if mailbox.is_read_only {
        return Err("This Gmail folder is read-only. No messages were changed.");
    }
    Ok(())
}

fn remaining<T: Read + Write>(
    imap: &mut imap::Session<T>,
    prepared: &PreparedChange,
) -> Result<Vec<u32>> {
    select_source(imap, prepared)?;
    let set = prepared
        .uids
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    if let Action::SetRead(expected) | Action::SetStarred(expected) = prepared.action {
        let flag = if matches!(prepared.action, Action::SetRead(_)) {
            Flag::Seen
        } else {
            Flag::Flagged
        };
        let fetched = imap
            .uid_fetch(&set, "(UID FLAGS)")
            .map_err(because(RECOVERY_READ))?;
        let mut pending = Vec::new();
        for uid in &prepared.uids {
            let row = fetched
                .iter()
                .find(|row| row.uid == Some(*uid))
                .ok_or("This Gmail message is no longer in that folder.")?;
            if row.flags().contains(&flag) != expected {
                pending.push(*uid);
            }
        }
        return Ok(pending);
    }

    let found = imap
        .uid_search(format!("UID {set}"))
        .map_err(because(RECOVERY_READ))?;
    let pending = prepared
        .uids
        .iter()
        .copied()
        .filter(|uid| found.contains(uid))
        .collect::<Vec<_>>();
    let missing = prepared
        .message_ids
        .iter()
        .filter(|(uid, _)| !found.contains(uid))
        .map(|(_, message_id)| *message_id)
        .collect::<Vec<_>>();
    if !missing.is_empty() {
        // Disappearance alone is insufficient: another client may have moved the mail.
        let destination = prepared.destination.as_deref().ok_or(RECOVERY_PENDING)?;
        imap.examine(destination).map_err(because(RECOVERY_READ))?;
        verify_destination(imap, &missing, matches!(prepared.action, Action::Archive))?;
        if !pending.is_empty() {
            select_source(imap, prepared)?;
        }
    }
    Ok(pending)
}

pub(super) fn archive_folder<T: Read + Write>(imap: &mut imap::Session<T>) -> Result<String> {
    special_folder(imap, "archive")
}

fn special_folder<T: Read + Write>(imap: &mut imap::Session<T>, role: &str) -> Result<String> {
    let folders = imap.list(None, Some("*")).map_err(because(RECOVERY_READ))?;
    let mut candidates = folders.iter().filter(|folder| {
        !folder.attributes().contains(&NameAttribute::NoSelect)
            && folder_role(folder.name(), folder.attributes()) == Some(role)
            && !folder.name().is_empty()
            && folder.name().len() <= 256
            && !folder.name().chars().any(char::is_control)
    });
    let name = candidates
        .next()
        .map(|folder| folder.name().to_owned())
        .ok_or(if role == "trash" {
            "Gmail Trash is not available."
        } else {
            "Gmail All Mail is not available over IMAP."
        })?;
    if candidates.next().is_some() {
        return Err("Gmail advertised multiple copies of a system folder.");
    }
    Ok(name)
}

fn verify_destination<T: Read + Write>(
    imap: &mut imap::Session<T>,
    message_ids: &[u64],
    archived: bool,
) -> Result<()> {
    // Bound both the search expression and fetch size for large conversations.
    for batch in message_ids.chunks(50) {
        let mut query = message_query(batch);
        if archived {
            query.push_str(" X-GM-RAW \"-in:inbox\"");
        }
        let uids = imap
            .uid_search(query)
            .map_err(because(RECOVERY_READ))?
            .into_iter()
            .filter(|uid| *uid > 0)
            .collect::<Vec<_>>();
        if uids.is_empty() || uids.len() > batch.len() {
            return Err(RECOVERY_PENDING);
        }
        let found = threads::action_message_ids(imap, &uids)?
            .into_iter()
            .map(|(_, message_id)| message_id)
            .collect::<HashSet<_>>();
        if batch.iter().any(|message_id| !found.contains(message_id)) {
            return Err(RECOVERY_PENDING);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::tests::{client_fixture, fixture, wire};
    use super::*;

    // Most cases here assert recovery, not the receipt.
    fn run<T: Read + Write>(
        request: Request,
        connect: impl FnMut() -> Result<imap::Session<T>>,
        current: impl FnMut() -> Result<()>,
        perform_store: impl FnMut(&mut imap::Session<T>, &str) -> Result<()>,
        pause: impl FnMut(Duration),
    ) -> Result<()> {
        super::run(request, connect, current, perform_store, pause).map(drop)
    }

    fn change(action: Action, grouped: bool) -> PreparedChange {
        PreparedChange {
            name: "INBOX".into(),
            validity: 42,
            action,
            uids: if grouped { vec![501, 502] } else { vec![501] },
            message_ids: if grouped {
                vec![(501, 8001), (502, 8002)]
            } else {
                vec![(501, 8001)]
            },
            destination: match action {
                Action::Archive => Some("[Gmail]/All Mail".into()),
                Action::Trash => Some("[Gmail]/Trash".into()),
                Action::SetRead(_) | Action::SetStarred(_) => None,
            },
        }
    }

    #[test]
    fn clears_a_sender_in_batches_and_keeps_an_undo_for_what_left() {
        let targets: Vec<(u32, u64)> = (1..=250).map(|uid| (uid, 9000 + u64::from(uid))).collect();
        let list = |range: std::ops::RangeInclusive<u32>| {
            range
                .map(|uid| uid.to_string())
                .collect::<Vec<_>>()
                .join(" ")
        };
        let (imap, commands) = fixture(&format!(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
             * LIST (\\All) \"/\" \"[Gmail]/All Mail\"\r\na3 OK LIST\r\n\
             * 250 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na4 OK [READ-WRITE] SELECT\r\n\
             * 250 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na5 OK [READ-WRITE] SELECT\r\n\
             * SEARCH {}\r\na6 OK SEARCH\r\na7 OK MOVE\r\n* SEARCH\r\na8 OK SEARCH\r\n\
             * 50 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na9 OK [READ-WRITE] SELECT\r\n\
             * SEARCH {}\r\na10 OK SEARCH\r\na11 NO MOVE\r\n",
            list(1..=200),
            list(201..=250),
        ));
        let mut sessions = vec![imap];
        let mut reserved = 0;
        let cleared = archive_batches(
            || sessions.pop().ok_or("Offline"),
            || Ok(()),
            |_| Ok(targets.clone()),
            |found| {
                reserved = found.len();
                Ok(())
            },
            store,
            |_| {},
        )
        .unwrap();
        assert_eq!(reserved, 250);
        // The second batch was refused, so only the first can be undone.
        assert_eq!(cleared.left, 50);
        let receipt = cleared.receipt.unwrap();
        assert_eq!(receipt.count(), 200);
        assert!(!receipt.trashed && receipt.parsed_ids().unwrap()[0] == 9001);
        let sent = wire(&commands);
        assert_eq!(sent.matches("UID MOVE ").count(), 2);
        assert!(!sent.contains("STORE") && !sent.contains("EXPUNGE"));
    }

    #[test]
    fn clearing_changes_nothing_when_the_inbox_cannot_be_read() {
        let cleared = archive_batches(
            || Err::<imap::Session<std::io::Cursor<Vec<u8>>>, _>("Could not reach Gmail IMAP."),
            || Ok(()),
            |_| panic!("must not search"),
            |_| panic!("must not reserve"),
            |_, _| panic!("must not write"),
            |_| {},
        );
        assert_eq!(
            cleared,
            Err("Gmail couldn’t be reached. Nothing was archived.")
        );
    }

    #[test]
    fn transient_failure_recovers_quietly_with_bounded_backoff() {
        let mut attempts = 0;
        let mut pauses = Vec::new();
        let result = quietly_retry(
            || {
                attempts += 1;
                if attempts == 1 {
                    Err(RECOVERY_READ)
                } else {
                    Ok(())
                }
            },
            |duration| pauses.push(duration),
        );
        assert_eq!(result, Ok(()));
        assert_eq!(attempts, 2);
        assert_eq!(pauses, [BACKOFF[0]]);

        attempts = 0;
        pauses.clear();
        assert_eq!(
            quietly_retry(
                || {
                    attempts += 1;
                    Err::<(), _>(RECOVERY_READ)
                },
                |duration| pauses.push(duration)
            ),
            Err(RECOVERY_READ)
        );
        assert_eq!(attempts, BACKOFF.len() + 1);
        assert_eq!(pauses, BACKOFF);
    }

    #[test]
    fn account_identity_permissions_and_authentication_do_not_retry() {
        for error in [
            "The Gmail folder changed. Reload it before changing this message.",
            "This Gmail folder is read-only. No messages were changed.",
            "Connect your Gmail account first.",
            "Gmail rejected IMAP sign-in. Check the email, App Password and your account's IMAP policy.",
        ] {
            let mut attempts = 0;
            assert_eq!(quietly_retry(|| { attempts += 1; Err::<(), _>(error) }, |_| panic!("Permanent failure retried")), Err(error));
            assert_eq!(attempts, 1);
        }
    }

    #[test]
    fn explicit_permission_quota_and_policy_rejections_are_not_replayed() {
        for rejection in [
            "[NOPERM] Permission denied",
            "[OVERQUOTA] Storage full",
            "Policy rejected",
            "[ALERT] Permission denied",
            "[READ-ONLY] Folder is read-only",
            "[TRYCREATE] Destination does not exist",
            "[LIMIT] At most 32 flags in one mailbox supported",
        ] {
            let (mut imap, commands) = fixture(&format!("a2 NO {rejection}\r\n"));
            let mut attempts = 0;
            let result = quietly_retry(
                || {
                    attempts += 1;
                    store(&mut imap, "UID MOVE 501 \"[Gmail]/Trash\"")
                },
                |_| panic!("Explicit rejection must not be retried"),
            );
            assert!(result.is_err());
            assert!(!retryable(result.unwrap_err()));
            assert_eq!(attempts, 1);
            assert_eq!(wire(&commands).matches("UID MOVE").count(), 1);
        }
    }

    #[test]
    fn temporary_login_failure_recovers_but_authentication_rejection_stops() {
        let credentials = CredentialsOnly {
            account_id: "account".into(),
            username: "fixture@example.test".into(),
            password: "fixture-only".into(),
            google: None,
        };
        for first_response in [
            "",
            "a1 NO [UNAVAILABLE] Temporary backend failure\r\n",
            "a1 NO [INUSE] Temporarily locked\r\n",
            "a1 NO [serverbug] Temporary processing failure\r\n",
            "a1 NO Temporary system problem. Please try again later.\r\n",
            "a1 NO Temporary policy service unavailable. Please try again later.\r\n",
            "a1 NO [ALERT] Too many simultaneous connections. (Failure)\r\n",
            "a1 NO [THROTTLED] Try again later\r\n",
            "* BYE Too many simultaneous connections\r\n",
        ] {
            let (first, first_commands) = client_fixture(first_response);
            let (second, second_commands) = client_fixture(
                "a1 OK LOGIN\r\n\
             * OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na3 OK SEARCH\r\na4 OK STORE\r\n\
             * 1 FETCH (UID 501 FLAGS (\\Seen))\r\na5 OK FETCH\r\n",
            );
            let mut connections = [first, second].into_iter();
            let result = run(
                Request {
                    name: "INBOX".into(),
                    validity: 42,
                    uid: 501,
                    action: Action::SetRead(true),
                    conversation: false,
                },
                || {
                    super::super::super::finish_imap_login(
                        connections.next().expect("Unexpected extra connection"),
                        &credentials,
                    )
                },
                || Ok(()),
                store,
                |_| {},
            );
            assert_eq!(result, Ok(()));
            assert!(connections.next().is_none());
            assert!(!wire(&first_commands).contains("UID STORE"));
            assert_eq!(wire(&second_commands).matches("UID STORE").count(), 1);
        }

        for rejection in [
            "[AUTHENTICATIONFAILED] Rejected credentials",
            "[AUTHORIZATIONFAILED] Access denied",
            "[EXPIRED] Password expired",
            "[CONTACTADMIN] Account suspended",
            "[ALERT] Invalid credentials (Failure)",
            "[ALERT] Application-specific password required",
            "[ALERT] Please log in via your web browser: https://support.google.com/mail/accounts/answer/78754 (Failure)",
            "[ALERT] Please log in using your web browser: https://support.google.com/mail/accounts/answer/78754 (Failure)",
            "IMAP access is disabled",
            "Account policy rejected sign-in",
        ] {
            let (client, commands) = client_fixture(&format!("a1 NO {rejection}\r\n"));
            let result = super::super::super::finish_imap_login(client, &credentials);
            assert!(!retryable(result.err().unwrap()), "{rejection}");
            assert_eq!(wire(&commands).matches("LOGIN").count(), 1);
        }
    }

    #[test]
    fn whole_operation_reconnects_and_recovers_a_lost_move_without_a_second_write() {
        let (first, first_commands) = fixture(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
             * LIST (\\Trash) \"/\" \"[Gmail]/Trash\"\r\na3 OK LIST\r\n\
             * OK [UIDVALIDITY 42]\r\na4 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n",
        );
        let (second, second_commands) = fixture(
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH\r\na3 OK SEARCH\r\n\
             * OK [UIDVALIDITY 77]\r\na4 OK [READ-ONLY] EXAMINE\r\n\
             * SEARCH 901\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 901 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n",
        );
        let mut sessions = [first, second].into_iter();
        let mut pauses = Vec::new();
        let result = run(
            Request {
                name: "INBOX".into(),
                validity: 42,
                uid: 501,
                action: Action::Trash,
                conversation: false,
            },
            || Ok(sessions.next().expect("Unexpected extra connection")),
            || Ok(()),
            store,
            |duration| pauses.push(duration),
        );
        assert_eq!(result, Ok(()));
        assert_eq!(pauses, [BACKOFF[0]]);
        assert!(sessions.next().is_none());
        assert_eq!(wire(&first_commands).matches("UID MOVE").count(), 1);
        assert!(!wire(&second_commands).contains("UID MOVE"));
    }

    #[test]
    fn delayed_trash_confirmation_recovers_on_the_last_background_retry_without_replaying() {
        let (first, first_commands) = fixture(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
             * LIST (\\Trash) \"/\" \"[Gmail]/Trash\"\r\na3 OK LIST\r\n\
             * OK [UIDVALIDITY 42]\r\na4 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n",
        );
        // Source removal is visible before Trash's index catches up.
        let delayed = "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH\r\na3 OK SEARCH\r\n\
             * OK [UIDVALIDITY 77]\r\na4 OK [READ-ONLY] EXAMINE\r\n\
             * SEARCH\r\na5 OK SEARCH\r\n";
        let mut sessions = vec![first];
        let mut recovery_commands = Vec::new();
        for _ in 0..BACKOFF.len() - 1 {
            let (session, commands) = fixture(delayed);
            sessions.push(session);
            recovery_commands.push(commands);
        }
        let (last, last_commands) = fixture(
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH\r\na3 OK SEARCH\r\n\
             * OK [UIDVALIDITY 77]\r\na4 OK [READ-ONLY] EXAMINE\r\n\
             * SEARCH 901\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 901 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n",
        );
        sessions.push(last);
        recovery_commands.push(last_commands);
        let mut sessions = sessions.into_iter();
        let mut pauses = Vec::new();
        assert_eq!(
            run(
                Request {
                    name: "INBOX".into(),
                    validity: 42,
                    uid: 501,
                    action: Action::Trash,
                    conversation: false,
                },
                || Ok(sessions.next().expect("Unexpected extra connection")),
                || Ok(()),
                store,
                |duration| pauses.push(duration),
            ),
            Ok(())
        );
        assert!(sessions.next().is_none());
        assert_eq!(pauses, BACKOFF);
        assert_eq!(wire(&first_commands).matches("UID MOVE").count(), 1);
        for commands in recovery_commands {
            assert!(!wire(&commands).contains("UID MOVE"));
            assert!(wire(&commands).contains("UID SEARCH X-GM-MSGID 8001"));
        }
    }

    #[test]
    fn whole_operation_retries_a_move_that_did_not_reach_gmail() {
        for rejection in [
            "",
            "a7 NO Temporary system problem. Please try again later.\r\n",
            "a7 NO [ALERT] Too many simultaneous connections. (Failure)\r\n",
            "a7 NO [UNAVAILABLE] Backend temporarily unavailable\r\n",
        ] {
            let (first, first_commands) = fixture(&format!(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
             * LIST (\\Trash) \"/\" \"[Gmail]/Trash\"\r\na3 OK LIST\r\n\
             * OK [UIDVALIDITY 42]\r\na4 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n{rejection}",
        ));
            let (second, second_commands) = fixture(
                "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na3 OK SEARCH\r\na4 OK MOVE\r\n\
             * SEARCH\r\na5 OK SEARCH\r\n",
            );
            let mut sessions = [first, second].into_iter();
            assert_eq!(
                run(
                    Request {
                        name: "INBOX".into(),
                        validity: 42,
                        uid: 501,
                        action: Action::Trash,
                        conversation: false
                    },
                    || Ok(sessions.next().expect("Unexpected extra connection")),
                    || Ok(()),
                    store,
                    |_| {},
                ),
                Ok(())
            );
            assert!(sessions.next().is_none());
            assert_eq!(wire(&first_commands).matches("UID MOVE").count(), 1);
            assert_eq!(wire(&second_commands).matches("UID MOVE").count(), 1);
            assert!(wire(&second_commands).contains("UID MOVE 501 \"[Gmail]/Trash\""));
        }
    }

    #[test]
    fn lost_move_response_is_confirmed_in_trash_using_the_stable_identity() {
        let (mut imap, commands) = fixture(
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH\r\na3 OK SEARCH\r\n\
             * OK [UIDVALIDITY 77]\r\na4 OK [READ-ONLY] EXAMINE\r\n\
             * SEARCH 901\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 901 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n",
        );
        assert_eq!(
            remaining(&mut imap, &change(Action::Trash, false)),
            Ok(vec![])
        );
        let sent = wire(&commands);
        assert!(sent.contains("EXAMINE \"[Gmail]/Trash\""));
        assert!(sent.contains("UID SEARCH X-GM-MSGID 8001"));
        assert!(!sent.contains("UID MOVE"));
    }

    #[test]
    fn partial_conversation_move_retries_only_original_members_still_in_the_source() {
        let (mut imap, commands) = fixture(
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 502\r\na3 OK SEARCH\r\n\
             * OK [UIDVALIDITY 77]\r\na4 OK [READ-ONLY] EXAMINE\r\n\
             * SEARCH 901\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 901 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n\
             * OK [UIDVALIDITY 42]\r\na7 OK [READ-WRITE] SELECT\r\n\
             a8 OK MOVE\r\n* SEARCH\r\na9 OK SEARCH\r\n",
        );
        let prepared = change(Action::Trash, true);
        let pending = remaining(&mut imap, &prepared).unwrap();
        assert_eq!(pending, [502]);
        assert_eq!(
            write_and_verify(&mut imap, &prepared, &pending, store),
            Ok(())
        );
        let sent = wire(&commands);
        assert_eq!(sent.matches("UID MOVE").count(), 1);
        assert!(sent.contains("UID MOVE 502 \"[Gmail]/Trash\""));
        assert!(!sent.contains("UID MOVE 501"));
        assert!(!sent.contains("UID SEARCH X-GM-THRID"));
    }

    #[test]
    fn disappearance_or_an_unrelated_destination_message_cannot_claim_success() {
        for destination in [
            "* SEARCH\r\na5 OK SEARCH\r\n",
            "* SEARCH 901\r\na5 OK SEARCH\r\n* 1 FETCH (UID 901 FLAGS () X-GM-THRID 900 X-GM-MSGID 9999)\r\na6 OK FETCH\r\n",
        ] {
            let (mut imap, commands) = fixture(&format!(
                "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
                 * SEARCH\r\na3 OK SEARCH\r\n\
                 * OK [UIDVALIDITY 77]\r\na4 OK [READ-ONLY] EXAMINE\r\n{destination}",
            ));
            assert_eq!(remaining(&mut imap, &change(Action::Trash, false)), Err(RECOVERY_PENDING));
            assert!(!wire(&commands).contains("UID MOVE"));
        }
    }

    #[test]
    fn changed_uid_validity_and_read_only_folders_stop_before_recovery_writes() {
        for select in [
            "* OK [UIDVALIDITY 43]\r\na2 OK [READ-WRITE] SELECT\r\n",
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-ONLY] SELECT\r\n",
        ] {
            let (mut imap, commands) = fixture(select);
            let error = remaining(&mut imap, &change(Action::Trash, false)).unwrap_err();
            assert!(!retryable(error));
            assert!(!wire(&commands).contains("UID MOVE"));
            assert!(!wire(&commands).contains("UID SEARCH"));
        }
    }

    #[test]
    fn flag_recovery_keeps_the_explicit_intended_value_and_only_writes_pending_members() {
        let (mut imap, commands) = fixture(
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * 1 FETCH (UID 501 FLAGS (\\Seen \\Flagged))\r\n\
             * 2 FETCH (UID 502 FLAGS (\\Seen))\r\na3 OK FETCH\r\n\
             a4 OK STORE\r\n* 2 FETCH (UID 502 FLAGS (\\Seen \\Flagged))\r\na5 OK FETCH\r\n",
        );
        let prepared = change(Action::SetStarred(true), true);
        let pending = remaining(&mut imap, &prepared).unwrap();
        assert_eq!(pending, [502]);
        assert_eq!(
            write_and_verify(&mut imap, &prepared, &pending, store),
            Ok(())
        );
        let sent = wire(&commands);
        assert!(sent.contains(r"UID STORE 502 +FLAGS.SILENT (\Flagged)"));
        assert_eq!(sent.matches("UID STORE").count(), 1);

        let (mut imap, commands) = fixture(
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * 1 FETCH (UID 501 FLAGS (\\Seen))\r\na3 OK FETCH\r\n",
        );
        assert_eq!(
            remaining(&mut imap, &change(Action::SetRead(true), false)),
            Ok(vec![])
        );
        assert!(!wire(&commands).contains("UID STORE"));
    }

    #[test]
    fn lost_archive_response_checks_all_mail_and_absence_of_the_inbox_label() {
        let (mut imap, commands) = fixture(
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH\r\na3 OK SEARCH\r\n\
             * OK [UIDVALIDITY 77]\r\na4 OK [READ-ONLY] EXAMINE\r\n\
             * SEARCH 901\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 901 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n",
        );
        assert_eq!(
            remaining(&mut imap, &change(Action::Archive, false)),
            Ok(vec![])
        );
        let sent = wire(&commands);
        assert!(sent.contains("UID SEARCH X-GM-MSGID 8001 X-GM-RAW \"-in:inbox\""));
        assert!(!sent.contains("UID MOVE"));
    }

    #[test]
    fn a_disconnect_or_replacement_session_cancels_queued_retries() {
        for replacement in [false, true] {
            let credentials = Arc::new(CredentialsOnly {
                account_id: "account".into(),
                username: "fixture@example.test".into(),
                password: "fixture-only".into(),
                google: None,
            });
            let state = GmailState::default();
            state
                .0
                .lock()
                .unwrap()
                .credentials
                .insert(credentials.account_id.clone(), credentials.clone());
            let mut writes = 0;
            let result = quietly_retry(
                || {
                    current_session(&state, &credentials)?;
                    writes += 1;
                    Err::<(), _>(RECOVERY_READ)
                },
                |_| {
                    state.0.lock().unwrap().credentials.remove("account");
                    if replacement {
                        state
                            .0
                            .lock()
                            .unwrap()
                            .credentials
                            .insert("account".into(), {
                                Arc::new(CredentialsOnly {
                                    account_id: "account".into(),
                                    username: "fixture@example.test".into(),
                                    password: "replacement".into(),
                                    google: None,
                                })
                            });
                    }
                },
            );
            assert!(result.is_err());
            assert_eq!(writes, 1);
        }
    }

    fn receipt(trashed: bool) -> UndoReceipt {
        UndoReceipt {
            trashed,
            folder: "INBOX".into(),
            message_ids: vec!["8001".into()],
        }
    }

    #[test]
    fn undo_restores_the_inbox_label_or_moves_out_of_trash() {
        for (trashed, role, holding, write) in [
            (
                false,
                "All",
                "All Mail",
                r#"UID STORE 901 +X-GM-LABELS.SILENT ("\\Inbox")"#,
            ),
            (true, "Trash", "Trash", r#"UID MOVE 901 "INBOX""#),
        ] {
            let (mut imap, commands) = fixture(&format!(
                "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
                 * OK [UIDVALIDITY 42]\r\na3 OK EXAMINE\r\n\
                 * SEARCH\r\na4 OK SEARCH\r\n\
                 * LIST (\\{role}) \"/\" \"[Gmail]/{holding}\"\r\na5 OK LIST\r\n\
                 * OK [UIDVALIDITY 43]\r\na6 OK [READ-WRITE] SELECT\r\n\
                 * SEARCH 901\r\na7 OK SEARCH\r\n\
                 * 1 FETCH (UID 901 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na8 OK FETCH\r\n\
                 a9 OK WRITE\r\n\
                 * OK [UIDVALIDITY 42]\r\na10 OK EXAMINE\r\n\
                 * SEARCH 777\r\na11 OK SEARCH\r\n\
                 * 1 FETCH (UID 777 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na12 OK FETCH\r\n"
            ));
            assert_eq!(
                restore_once(&mut imap, &receipt(trashed), &[8001], store),
                Ok(())
            );
            assert!(wire(&commands).contains(write), "{}", wire(&commands));
        }
    }

    #[test]
    fn repeated_undo_writes_nothing_once_the_mail_is_back() {
        let (mut imap, commands) = fixture(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
             * OK [UIDVALIDITY 42]\r\na3 OK EXAMINE\r\n\
             * SEARCH 777\r\na4 OK SEARCH\r\n\
             * 1 FETCH (UID 777 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na5 OK FETCH\r\n",
        );
        assert_eq!(
            restore_once(&mut imap, &receipt(true), &[8001], store),
            Ok(())
        );
        assert!(!wire(&commands).contains("UID MOVE"));
    }
}
