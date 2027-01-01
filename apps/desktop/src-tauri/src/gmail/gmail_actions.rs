//! Explicit IMAP mutations for the user's currently connected Gmail account.
use super::{
    because, email_location, folder_role, imap_session, mailbox_epoch, session, threads,
    CredentialsOnly, GmailState, Result,
};
use imap::types::Flag;
use imap_proto::types::NameAttribute;
use std::{
    io::{Read, Write},
    sync::Arc,
};

#[path = "gmail_action_retry.rs"]
mod retry;
pub(super) use retry::archive_found;
pub use retry::{undo_move, Cleared, UndoReceipt};

#[derive(Clone, Copy)]
enum Action {
    SetRead(bool),
    SetStarred(bool),
    Archive,
    Trash,
}

impl Action {
    /// What the activity log calls it.
    fn name(self) -> &'static str {
        match self {
            Self::SetRead(_) => "gmail_set_read",
            Self::SetStarred(_) => "gmail_set_starred",
            Self::Archive => "gmail_archive",
            Self::Trash => "gmail_trash",
        }
    }

    fn valid_in(self, mailbox: &str) -> Result<()> {
        if matches!(self, Self::Archive) && !mailbox.eq_ignore_ascii_case("INBOX") {
            return Err("Archive Gmail messages from the Inbox.");
        }
        Ok(())
    }

    fn command(self, uids: &str, destination: Option<&str>) -> Result<String> {
        let operation = match self {
            Self::SetRead(true) => r"+FLAGS.SILENT (\Seen)",
            Self::SetRead(false) => r"-FLAGS.SILENT (\Seen)",
            Self::SetStarred(true) => r"+FLAGS.SILENT (\Flagged)",
            Self::SetStarred(false) => r"-FLAGS.SILENT (\Flagged)",
            // Moving from the Inbox to All Mail is how Gmail archives over IMAP: only
            // the Inbox label goes. Do not go back to removing the label with STORE
            // while the Inbox is open: mail archived that way stayed in the Inbox.
            Self::Archive | Self::Trash => {
                let destination = destination.ok_or(match self {
                    Self::Archive => "Gmail All Mail is not available over IMAP.",
                    _ => "Gmail Trash is not available.",
                })?;
                let quoted = destination.replace('\\', "\\\\").replace('"', "\\\"");
                return Ok(format!("UID MOVE {uids} \"{quoted}\""));
            }
        };
        Ok(format!("UID STORE {uids} {operation}"))
    }
}

pub fn set_read(
    state: &GmailState,
    account: &str,
    id: &str,
    read: bool,
    conversation: bool,
) -> Result<()> {
    act(state, account, id, Action::SetRead(read), conversation).map(drop)
}

pub fn set_starred(
    state: &GmailState,
    account: &str,
    id: &str,
    starred: bool,
    conversation: bool,
) -> Result<()> {
    act(
        state,
        account,
        id,
        Action::SetStarred(starred),
        conversation,
    )
    .map(drop)
}

pub fn archive(
    state: &GmailState,
    account: &str,
    id: &str,
    conversation: bool,
) -> Result<Option<UndoReceipt>> {
    act(state, account, id, Action::Archive, conversation)
}

pub fn trash(
    state: &GmailState,
    account: &str,
    id: &str,
    conversation: bool,
) -> Result<Option<UndoReceipt>> {
    act(state, account, id, Action::Trash, conversation)
}

fn act(
    state: &GmailState,
    account: &str,
    id: &str,
    action: Action,
    conversation: bool,
) -> Result<Option<UndoReceipt>> {
    retry::act(state, account, id, action, conversation)
}

struct PreparedChange {
    name: String,
    validity: u32,
    action: Action,
    uids: Vec<u32>,
    message_ids: Vec<(u32, u64)>,
    /// Where archived or trashed mail goes. Flag changes have none.
    destination: Option<String>,
}

fn store_for_session<T: Read + Write>(
    state: &GmailState,
    expected: &Arc<CredentialsOnly>,
    imap: &mut imap::Session<T>,
    command: &str,
) -> Result<()> {
    // Hold the session lock across the one modifying command so a concurrent
    // disconnect or reconnect can't apply a queued action to the old session.
    let slot = state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?;
    if !slot
        .credentials
        .get(&expected.account_id)
        .is_some_and(|active| Arc::ptr_eq(active, expected))
    {
        return Err("The connected Gmail account changed. Reload the folder and try again.");
    }
    store(imap, command)
}

fn store<T: Read + Write>(imap: &mut imap::Session<T>, command: &str) -> Result<()> {
    // Use SILENT to suppress untagged Gmail extension fields that imap 2.4
    // cannot parse; ordinary unsolicited EXPUNGE and flag updates are allowed.
    imap.run_command_and_check_ok(command).map_err(|error| {
        let message = if super::transient_imap_error(&error) {
            "Gmail did not confirm this message change. Reload the folder to check."
        } else {
            "Gmail declined this message change. Check your account permissions or storage space."
        };
        because(message)(error)
    })
}

fn has_uid<T: Read + Write>(imap: &mut imap::Session<T>, uid: u32) -> Result<bool> {
    imap.uid_search(format!("UID {uid}"))
        .map(|ids| ids.contains(&uid))
        .map_err(because(
            "Gmail could not verify that this message is in the folder.",
        ))
}

fn prepare<T: Read + Write>(
    imap: &mut imap::Session<T>,
    name: &str,
    validity: u32,
    uid: u32,
    action: Action,
    conversation: bool,
) -> Result<PreparedChange> {
    action.valid_in(name)?;
    if conversation || matches!(action, Action::Archive | Action::Trash) {
        let capabilities = imap
            .capabilities()
            .map_err(because("Could not verify Gmail's message action support."))?;
        if !capabilities.has_str("X-GM-EXT-1") {
            return Err("This IMAP connection does not support Gmail message actions.");
        }
        if matches!(action, Action::Trash) && !capabilities.has_str("MOVE") {
            return Err("Gmail did not advertise safe Trash moves. No mail was moved.");
        }
        if matches!(action, Action::Archive) && !capabilities.has_str("MOVE") {
            return Err("Gmail did not advertise safe archiving. No mail was moved.");
        }
    }
    let destination = if matches!(action, Action::Archive) {
        Some(retry::archive_folder(imap)?)
    } else if matches!(action, Action::Trash) {
        let folders = imap
            .list(None, Some("*"))
            .map_err(because("Could not locate Gmail Trash."))?;
        let mut candidates = folders.iter().filter(|folder| {
            !folder.attributes().contains(&NameAttribute::NoSelect)
                && folder_role(folder.name(), folder.attributes()) == Some("trash")
                && !folder.name().is_empty()
                && folder.name().len() <= 256
                && !folder.name().chars().any(char::is_control)
        });
        let destination = candidates
            .next()
            .map(|folder| folder.name().to_owned())
            .ok_or("Gmail Trash is not available.")?;
        if candidates.next().is_some() {
            return Err("Gmail advertised multiple Trash folders. No mail was moved.");
        }
        if name.eq_ignore_ascii_case(&destination) {
            return Err("This message is already in Trash.");
        }
        Some(destination)
    } else {
        None
    };
    let mailbox = imap
        .select(name)
        .map_err(because("Gmail could not open that folder for changes."))?;
    if mailbox_epoch(&mailbox)? != validity {
        return Err("The Gmail folder changed. Reload it before changing this message.");
    }
    if mailbox.is_read_only {
        return Err("This Gmail folder is read-only. No messages were changed.");
    }
    if !has_uid(imap, uid)? {
        return Err("This Gmail message is no longer in that folder.");
    }
    // A grouped row represents every non-draft member in the source mailbox.
    // Discover its members from Gmail's thread identity, never from a subject.
    let uids = if conversation {
        threads::action_uids(imap, uid)?
    } else {
        vec![uid]
    };
    let message_ids = if matches!(action, Action::Archive | Action::Trash) {
        threads::action_message_ids(imap, &uids)?
    } else {
        Vec::new()
    };
    Ok(PreparedChange {
        name: name.to_owned(),
        validity,
        action,
        uids,
        message_ids,
        destination,
    })
}

fn write_and_verify<T: Read + Write>(
    imap: &mut imap::Session<T>,
    prepared: &PreparedChange,
    uids: &[u32],
    perform_store: impl FnOnce(&mut imap::Session<T>, &str) -> Result<()>,
) -> Result<()> {
    if uids.is_empty() {
        return Ok(());
    }
    let set = uids
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    perform_store(
        imap,
        &prepared
            .action
            .command(&set, prepared.destination.as_deref())?,
    )?;
    match prepared.action {
        Action::SetRead(_) | Action::SetStarred(_) => {
            let (flag, expected) = match prepared.action {
                Action::SetRead(value) => (Flag::Seen, value),
                Action::SetStarred(value) => (Flag::Flagged, value),
                _ => unreachable!(),
            };
            let result = imap.uid_fetch(&set, "(UID FLAGS)").map_err(because(
                "Could not verify Gmail's message flags. Reload the folder to check.",
            ))?;
            let verified = uids.iter().all(|uid| {
                result
                    .iter()
                    .any(|row| row.uid == Some(*uid) && row.flags().contains(&flag) == expected)
            });
            if !verified {
                return Err(
                    "Gmail did not confirm the new message flags. Reload the folder to check.",
                );
            }
        }
        Action::Archive | Action::Trash => {
            let remaining = imap.uid_search(format!("UID {set}")).map_err(because(
                "Could not verify the message move. Reload the folder to check.",
            ))?;
            if uids.iter().any(|uid| remaining.contains(uid)) {
                return Err("Gmail still lists these messages in the folder. Reload it to check.");
            }
        }
    }
    Ok(())
}

#[cfg(test)]
fn apply<T: Read + Write>(
    imap: &mut imap::Session<T>,
    name: &str,
    validity: u32,
    uid: u32,
    action: Action,
    conversation: bool,
    perform_store: impl FnOnce(&mut imap::Session<T>, &str) -> Result<()>,
) -> Result<()> {
    let prepared = prepare(imap, name, validity, uid, action, conversation)?;
    write_and_verify(imap, &prepared, &prepared.uids, perform_store)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io, sync::Mutex};

    pub(super) struct Fixture {
        answers: io::Cursor<Vec<u8>>,
        commands: Arc<Mutex<Vec<u8>>>,
    }
    impl Read for Fixture {
        fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
            self.answers.read(bytes)
        }
    }
    impl Write for Fixture {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.commands.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    pub(super) fn fixture(answers: &str) -> (imap::Session<Fixture>, Arc<Mutex<Vec<u8>>>) {
        let (client, commands) = client_fixture(&format!("a1 OK LOGIN\r\n{answers}"));
        (
            client
                .login("fixture@example.test", "fixture-only")
                .ok()
                .unwrap(),
            commands,
        )
    }

    pub(super) fn client_fixture(answers: &str) -> (imap::Client<Fixture>, Arc<Mutex<Vec<u8>>>) {
        let commands = Arc::new(Mutex::new(Vec::new()));
        let mut client = imap::Client::new(Fixture {
            answers: io::Cursor::new(format!("* OK Offline fixture\r\n{answers}").into_bytes()),
            commands: commands.clone(),
        });
        client.read_greeting().unwrap();
        (client, commands)
    }
    pub(super) fn wire(commands: &Arc<Mutex<Vec<u8>>>) -> String {
        String::from_utf8(commands.lock().unwrap().clone()).unwrap()
    }

    #[test]
    fn sets_or_clears_only_seen_and_verifies_flags() {
        for (read, sign, flags) in [(true, '+', r"\Seen \Flagged"), (false, '-', r"\Flagged")] {
            let (mut imap, commands) = fixture(&format!(
                "* 1 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
                 * SEARCH 501\r\na3 OK SEARCH\r\na4 OK STORE\r\n\
                 * 1 FETCH (UID 501 FLAGS ({flags}))\r\na5 OK FETCH\r\n",
            ));
            assert_eq!(
                apply(
                    &mut imap,
                    "Labels/Action",
                    42,
                    501,
                    Action::SetRead(read),
                    false,
                    store
                ),
                Ok(())
            );
            let sent = wire(&commands);
            assert!(sent.contains(&format!("UID STORE 501 {sign}FLAGS.SILENT (\\Seen)")));
            assert!(sent.contains("UID FETCH 501 (UID FLAGS)"));
            assert!(!sent.contains("\\Flagged"));
        }
    }

    #[test]
    fn sets_or_clears_only_star_and_verifies_flags() {
        for (starred, sign, flags) in [(true, '+', r"\Seen \Flagged"), (false, '-', r"\Seen")] {
            let (mut imap, commands) = fixture(&format!(
                "* 1 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
                 * SEARCH 501\r\na3 OK SEARCH\r\na4 OK STORE\r\n\
                 * 1 FETCH (UID 501 FLAGS ({flags}))\r\na5 OK FETCH\r\n",
            ));
            assert_eq!(
                apply(
                    &mut imap,
                    "INBOX",
                    42,
                    501,
                    Action::SetStarred(starred),
                    false,
                    store
                ),
                Ok(())
            );
            let sent = wire(&commands);
            assert!(sent.contains(&format!("UID STORE 501 {sign}FLAGS.SILENT (\\Flagged)")));
            assert!(!sent.contains(r"FLAGS.SILENT (\Seen)"));
        }
    }

    #[test]
    fn trash_moves_once_to_advertised_localized_folder_and_checks_removal() {
        let (mut imap, commands) = fixture(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
             * LIST (\\HasNoChildren \\Trash) \"/\" \"[Gmail]/Corbeille\"\r\na3 OK LIST\r\n\
             * 1 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na4 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n\
             * 1 EXPUNGE\r\na7 OK MOVE\r\n\
             * SEARCH\r\na8 OK SEARCH\r\n",
        );
        assert_eq!(
            apply(&mut imap, "INBOX", 42, 501, Action::Trash, false, store),
            Ok(())
        );
        let sent = wire(&commands);
        assert_eq!(sent.matches("UID MOVE").count(), 1);
        assert!(sent.contains("UID MOVE 501 \"[Gmail]/Corbeille\""));
        assert_eq!(sent.matches("UID SEARCH UID 501").count(), 2);
        for forbidden in ["COPY", "CLOSE", "EXPUNGE", "\\Deleted"] {
            assert!(!sent.contains(forbidden));
        }
    }

    #[test]
    fn trash_requires_move_and_a_unique_destination_and_never_moves_from_trash() {
        let (mut imap, commands) =
            fixture("* CAPABILITY IMAP4rev1 X-GM-EXT-1\r\na2 OK CAPABILITY\r\n");
        assert!(apply(&mut imap, "INBOX", 42, 501, Action::Trash, false, store).is_err());
        assert!(!wire(&commands).contains("LIST"));
        for (source, folders) in [
            ("INBOX", ""),
            (
                "INBOX",
                "* LIST (\\Trash) \"/\" \"Trash\"\r\n* LIST (\\Trash) \"/\" \"Other trash\"\r\n",
            ),
            ("Trash", "* LIST (\\Trash) \"/\" \"Trash\"\r\n"),
        ] {
            let (mut imap, commands) = fixture(&format!(
                "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n{folders}a3 OK LIST\r\n",
            ));
            assert!(apply(&mut imap, source, 42, 501, Action::Trash, false, store).is_err());
            assert!(!wire(&commands).contains("SELECT"));
            assert!(!wire(&commands).contains("UID MOVE"));
        }
    }

    #[test]
    fn refuses_stale_or_read_only_trash_source_before_moving() {
        for select in [
            "* OK [UIDVALIDITY 43]\r\na4 OK [READ-WRITE] SELECT\r\n",
            "* OK [UIDVALIDITY 42]\r\na4 OK [READ-ONLY] SELECT\r\n",
        ] {
            let (mut imap, commands) = fixture(&format!(
                "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
                 * LIST (\\Trash) \"/\" \"Trash\"\r\na3 OK LIST\r\n{select}",
            ));
            assert!(apply(&mut imap, "INBOX", 42, 501, Action::Trash, false, store).is_err());
            assert!(!wire(&commands).contains("UID MOVE"));
        }
    }

    #[test]
    fn single_attempt_leaves_failed_verification_for_recovery() {
        let (mut imap, commands) = fixture(
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na3 OK SEARCH\r\na4 OK STORE\r\n\
             * 1 FETCH (UID 501 FLAGS ())\r\na5 OK FETCH\r\n",
        );
        assert!(apply(
            &mut imap,
            "INBOX",
            42,
            501,
            Action::SetStarred(true),
            false,
            store
        )
        .is_err());
        assert_eq!(wire(&commands).matches("UID STORE").count(), 1);
        let (mut imap, commands) = fixture(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
             * LIST (\\Trash) \"/\" \"Trash\"\r\na3 OK LIST\r\n\
             * OK [UIDVALIDITY 42]\r\na4 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n\
             a7 OK MOVE\r\n* SEARCH 501\r\na8 OK SEARCH\r\n",
        );
        assert!(apply(&mut imap, "INBOX", 42, 501, Action::Trash, false, store).is_err());
        assert_eq!(wire(&commands).matches("UID MOVE").count(), 1);
    }

    #[test]
    fn grouped_star_updates_all_verified_members_in_the_source_folder() {
        let (mut imap, commands) = fixture(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1\r\na2 OK CAPABILITY\r\n\
             * OK [UIDVALIDITY 42]\r\na3 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na4 OK SEARCH\r\n\
             * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na5 OK FETCH\r\n\
             * SEARCH 502 501\r\na6 OK SEARCH\r\n\
             * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\n\
             * 2 FETCH (UID 502 FLAGS (\\Seen) X-GM-THRID 900 X-GM-MSGID 8002)\r\na7 OK FETCH\r\n\
             a8 OK STORE\r\n\
             * 1 FETCH (UID 501 FLAGS (\\Flagged))\r\n\
             * 2 FETCH (UID 502 FLAGS (\\Seen \\Flagged))\r\na9 OK FETCH\r\n",
        );
        assert_eq!(
            apply(
                &mut imap,
                "INBOX",
                42,
                501,
                Action::SetStarred(true),
                true,
                store
            ),
            Ok(())
        );
        let sent = wire(&commands);
        assert!(sent.contains("UID SEARCH X-GM-THRID 900 UNDRAFT"));
        assert!(sent.contains(r"UID STORE 501,502 +FLAGS.SILENT (\Flagged)"));
        assert_eq!(sent.matches("SELECT").count(), 1);
    }

    #[test]
    fn grouped_actions_reject_missing_draft_or_wrong_thread_members() {
        for member in [
            "",
            "* 2 FETCH (UID 502 FLAGS () X-GM-THRID 901 X-GM-MSGID 8002)\r\n",
            "* 2 FETCH (UID 502 FLAGS (\\Draft) X-GM-THRID 900 X-GM-MSGID 8002)\r\n",
        ] {
            let (mut imap, commands) = fixture(&format!(
                "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
                 * LIST (\\All) \"/\" \"[Gmail]/All Mail\"\r\na3 OK LIST\r\n\
                 * OK [UIDVALIDITY 42]\r\na4 OK [READ-WRITE] SELECT\r\n\
                 * SEARCH 501\r\na5 OK SEARCH\r\n\
                 * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n\
                 * SEARCH 501 502\r\na7 OK SEARCH\r\n\
                 * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\n{member}a8 OK FETCH\r\n",
            ));
            assert!(apply(&mut imap, "INBOX", 42, 501, Action::Archive, true, store).is_err());
            assert!(!wire(&commands).contains("UID MOVE"));
        }
    }

    #[test]
    fn archive_moves_once_from_inbox_to_advertised_all_mail_and_checks_removal() {
        let (mut imap, commands) = fixture(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
             * LIST (\\HasNoChildren \\All) \"/\" \"[Gmail]/Tous les messages\"\r\na3 OK LIST\r\n\
             * 1 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na4 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n\
             * 1 EXPUNGE\r\na7 OK MOVE\r\n\
             * SEARCH\r\na8 OK SEARCH\r\n",
        );
        assert_eq!(
            apply(&mut imap, "INBOX", 42, 501, Action::Archive, false, store),
            Ok(())
        );
        let sent = wire(&commands);
        assert!(sent.contains(r#"SELECT "INBOX""#));
        assert_eq!(sent.matches("UID MOVE").count(), 1);
        assert!(sent.contains("UID MOVE 501 \"[Gmail]/Tous les messages\""));
        assert_eq!(sent.matches("UID SEARCH UID 501").count(), 2);
        for forbidden in ["STORE", "COPY", "CLOSE", "EXPUNGE", "\\Deleted"] {
            assert!(!sent.contains(forbidden));
        }
    }

    #[test]
    fn stale_uidvalidity_missing_uid_and_non_inbox_do_not_mutate() {
        let (mut imap, commands) =
            fixture("* OK [UIDVALIDITY 43]\r\na2 OK [READ-WRITE] SELECT\r\n");
        assert!(apply(
            &mut imap,
            "INBOX",
            42,
            501,
            Action::SetRead(true),
            false,
            store
        )
        .is_err());
        assert!(!wire(&commands).contains("UID STORE"));
        let (mut imap, commands) = fixture(
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH\r\na3 OK SEARCH\r\n",
        );
        assert!(apply(
            &mut imap,
            "INBOX",
            42,
            501,
            Action::SetRead(false),
            false,
            store
        )
        .is_err());
        assert!(!wire(&commands).contains("UID STORE"));
        let (mut imap, commands) = fixture("");
        assert!(apply(
            &mut imap,
            "Custom Inbox",
            42,
            501,
            Action::Archive,
            false,
            store
        )
        .is_err());
        assert!(!wire(&commands).contains("SELECT"));
        assert!(!wire(&commands).contains("UID STORE"));
    }

    #[test]
    fn archive_requires_gmail_moves_and_all_mail_and_verifies_removal() {
        for answers in [
            "* CAPABILITY IMAP4rev1 MOVE\r\na2 OK CAPABILITY\r\n",
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1\r\na2 OK CAPABILITY\r\n",
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\na3 OK LIST\r\n",
        ] {
            let (mut imap, commands) = fixture(answers);
            assert!(apply(&mut imap, "INBOX", 42, 501, Action::Archive, false, store).is_err());
            assert!(!wire(&commands).contains("SELECT"));
            assert!(!wire(&commands).contains("UID MOVE"));
        }
        let (mut imap, commands) = fixture(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1 MOVE\r\na2 OK CAPABILITY\r\n\
             * LIST (\\All) \"/\" \"[Gmail]/All Mail\"\r\na3 OK LIST\r\n\
             * OK [UIDVALIDITY 42]\r\na4 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na5 OK SEARCH\r\n\
             * 1 FETCH (UID 501 FLAGS () X-GM-THRID 900 X-GM-MSGID 8001)\r\na6 OK FETCH\r\n\
             a7 OK MOVE\r\n* SEARCH 501\r\na8 OK SEARCH\r\n",
        );
        assert!(apply(&mut imap, "INBOX", 42, 501, Action::Archive, false, store).is_err());
        assert_eq!(wire(&commands).matches("UID MOVE").count(), 1);
    }

    #[test]
    fn stale_session_cannot_execute_store() {
        let credentials = Arc::new(CredentialsOnly {
            account_id: "old-account".into(),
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
        super::super::disconnect(&state).unwrap();
        let (mut imap, commands) = fixture("");
        assert!(store_for_session(
            &state,
            &credentials,
            &mut imap,
            "UID STORE 501 -FLAGS.SILENT (\\Seen)"
        )
        .is_err());
        assert!(!wire(&commands).contains("UID STORE"));
    }
}
