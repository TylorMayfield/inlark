//! Explicit IMAP mutations for the user's currently connected Gmail account.
use super::{
    email_location, imap_session, mailbox_epoch, session, CredentialsOnly, GmailState, Result,
};
use imap::types::Flag;
use std::{
    io::{Read, Write},
    sync::Arc,
};

#[derive(Clone, Copy)]
enum Action {
    SetRead(bool),
    Archive,
}

impl Action {
    fn valid_in(self, mailbox: &str) -> Result<()> {
        if matches!(self, Self::Archive) && !mailbox.eq_ignore_ascii_case("INBOX") {
            return Err("Archive Gmail messages from the Inbox.");
        }
        Ok(())
    }

    fn store_command(self, uid: u32) -> String {
        let operation = match self {
            Self::SetRead(true) => r"+FLAGS.SILENT (\Seen)",
            Self::SetRead(false) => r"-FLAGS.SILENT (\Seen)",
            // Explicitly remove only Gmail's Inbox label. IMAP deletion and
            // expunge settings can otherwise change where a message ends up.
            Self::Archive => r#"-X-GM-LABELS.SILENT ("\\Inbox")"#,
        };
        format!("UID STORE {uid} {operation}")
    }
}

pub fn set_read(state: &GmailState, account: &str, id: &str, read: bool) -> Result<()> {
    act(state, account, id, Action::SetRead(read))
}

pub fn archive(state: &GmailState, account: &str, id: &str) -> Result<()> {
    act(state, account, id, Action::Archive)
}

fn act(state: &GmailState, account: &str, id: &str, action: Action) -> Result<()> {
    let (_, name, validity, uid) = email_location(id)?;
    action.valid_in(&name)?;
    let credentials = session(state, account)?;
    let mut imap = imap_session(&credentials)?;
    let outcome = apply(&mut imap, &name, validity, uid, action, |imap, command| {
        store_for_session(state, &credentials, imap, command)
    });
    // On a failed response the IMAP stream may no longer be synchronized.
    if outcome.is_ok() {
        let _ = imap.logout();
    }
    outcome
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
        .credential
        .as_ref()
        .is_some_and(|active| Arc::ptr_eq(active, expected))
    {
        return Err("The connected Gmail account changed. Reload the folder and try again.");
    }
    store(imap, command)
}

fn store<T: Read + Write>(imap: &mut imap::Session<T>, command: &str) -> Result<()> {
    // Use SILENT to suppress untagged Gmail extension fields that imap 2.4
    // cannot parse; ordinary unsolicited EXPUNGE and flag updates are allowed.
    imap.run_command_and_check_ok(command)
        .map_err(|_| "Gmail did not confirm this message change. Reload the folder to check.")
}

fn has_uid<T: Read + Write>(imap: &mut imap::Session<T>, uid: u32) -> Result<bool> {
    imap.uid_search(format!("UID {uid}"))
        .map(|ids| ids.contains(&uid))
        .map_err(|_| "Gmail could not verify that this message is in the folder.")
}

fn apply<T: Read + Write>(
    imap: &mut imap::Session<T>,
    name: &str,
    validity: u32,
    uid: u32,
    action: Action,
    perform_store: impl FnOnce(&mut imap::Session<T>, &str) -> Result<()>,
) -> Result<()> {
    action.valid_in(name)?;
    if matches!(action, Action::Archive) {
        let capabilities = imap
            .capabilities()
            .map_err(|_| "Could not verify that Gmail supports archiving.")?;
        if !capabilities.has_str("X-GM-EXT-1") {
            return Err("This IMAP connection does not support Gmail archiving.");
        }
    }
    let mailbox = imap
        .select(name)
        .map_err(|_| "Gmail could not open that folder for changes.")?;
    if mailbox_epoch(&mailbox)? != validity {
        return Err("The Gmail folder changed. Reload it before changing this message.");
    }
    if !has_uid(imap, uid)? {
        return Err("This Gmail message is no longer in that folder.");
    }
    perform_store(imap, &action.store_command(uid))?;
    match action {
        Action::SetRead(expected_read) => {
            let result = imap
                .uid_fetch(uid.to_string(), "(UID FLAGS)")
                .map_err(|_| "Could not verify Gmail's read status. Reload the folder to check.")?;
            let verified = result
                .iter()
                .find(|row| row.uid == Some(uid))
                .is_some_and(|row| row.flags().contains(&Flag::Seen) == expected_read);
            if !verified {
                return Err(
                    "Gmail did not confirm the new read status. Reload the folder to check.",
                );
            }
        }
        Action::Archive => {
            if has_uid(imap, uid)? {
                return Err("Gmail still lists this message in Inbox. Reload the folder to check.");
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io, sync::Mutex};

    struct Fixture {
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
    fn fixture(answers: &str) -> (imap::Session<Fixture>, Arc<Mutex<Vec<u8>>>) {
        let commands = Arc::new(Mutex::new(Vec::new()));
        let mut client = imap::Client::new(Fixture {
            answers: io::Cursor::new(
                format!("* OK Offline fixture\r\na1 OK LOGIN\r\n{answers}").into_bytes(),
            ),
            commands: commands.clone(),
        });
        client.read_greeting().unwrap();
        (
            client
                .login("fixture@example.test", "fixture-only")
                .ok()
                .unwrap(),
            commands,
        )
    }
    fn wire(commands: &Arc<Mutex<Vec<u8>>>) -> String {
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
    fn archive_removes_only_inbox_without_copy_delete_or_expunge() {
        let (mut imap, commands) = fixture(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1\r\na2 OK CAPABILITY\r\n\
             * 1 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na3 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na4 OK SEARCH\r\n\
             * 1 EXPUNGE\r\na5 OK STORE\r\n\
             * SEARCH\r\na6 OK SEARCH\r\n",
        );
        assert_eq!(
            apply(&mut imap, "INBOX", 42, 501, Action::Archive, store),
            Ok(())
        );
        let sent = wire(&commands);
        assert!(sent.contains(r#"SELECT "INBOX""#));
        assert!(sent.contains(r#"UID STORE 501 -X-GM-LABELS.SILENT ("\\Inbox")"#));
        assert_eq!(sent.matches("UID SEARCH UID 501").count(), 2);
        for forbidden in ["COPY", "MOVE", "TRASH", "CLOSE", "EXPUNGE", "\\Deleted"] {
            assert!(!sent.contains(forbidden));
        }
    }

    #[test]
    fn stale_uidvalidity_missing_uid_and_non_inbox_do_not_mutate() {
        let (mut imap, commands) =
            fixture("* OK [UIDVALIDITY 43]\r\na2 OK [READ-WRITE] SELECT\r\n");
        assert!(apply(&mut imap, "INBOX", 42, 501, Action::SetRead(true), store).is_err());
        assert!(!wire(&commands).contains("UID STORE"));
        let (mut imap, commands) = fixture(
            "* OK [UIDVALIDITY 42]\r\na2 OK [READ-WRITE] SELECT\r\n\
             * SEARCH\r\na3 OK SEARCH\r\n",
        );
        assert!(apply(&mut imap, "INBOX", 42, 501, Action::SetRead(false), store).is_err());
        assert!(!wire(&commands).contains("UID STORE"));
        let (mut imap, commands) = fixture("");
        assert!(apply(&mut imap, "Custom Inbox", 42, 501, Action::Archive, store).is_err());
        assert!(!wire(&commands).contains("SELECT"));
        assert!(!wire(&commands).contains("UID STORE"));
    }

    #[test]
    fn archive_requires_gmail_capability_and_verifies_removal() {
        let (mut imap, commands) = fixture("* CAPABILITY IMAP4rev1\r\na2 OK CAPABILITY\r\n");
        assert!(apply(&mut imap, "INBOX", 42, 501, Action::Archive, store).is_err());
        assert!(!wire(&commands).contains("UID STORE"));
        let (mut imap, commands) = fixture(
            "* CAPABILITY IMAP4rev1 X-GM-EXT-1\r\na2 OK CAPABILITY\r\n\
             * OK [UIDVALIDITY 42]\r\na3 OK [READ-WRITE] SELECT\r\n\
             * SEARCH 501\r\na4 OK SEARCH\r\na5 OK STORE\r\n\
             * SEARCH 501\r\na6 OK SEARCH\r\n",
        );
        assert!(apply(&mut imap, "INBOX", 42, 501, Action::Archive, store).is_err());
        assert_eq!(wire(&commands).matches("UID STORE").count(), 1);
    }

    #[test]
    fn stale_session_cannot_execute_store() {
        let credentials = Arc::new(CredentialsOnly {
            account_id: "old-account".into(),
            username: "fixture@example.test".into(),
            password: "fixture-only".into(),
        });
        let state = GmailState::default();
        state.0.lock().unwrap().credential = Some(credentials.clone());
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
