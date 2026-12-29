use super::connection::{account_key, app_password, connect_checked};
use super::credentials::{CredentialStore, SavedLogin};
use super::mailbox::{list_folders, query_text, read_email, read_page, smart_category};
use super::submission::{deliver, message, sent_contains_id};
use super::*;
use mailparse::MailHeaderMap;
use serde_json::json;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct MemoryStore {
    login: Mutex<Vec<SavedLogin>>,
    failure: Mutex<Option<&'static str>>,
    restore_disabled: Mutex<bool>,
    opted_out: Mutex<std::collections::HashSet<String>>,
}

impl CredentialStore for MemoryStore {
    fn load(&self) -> Result<Vec<SavedLogin>> {
        if *self.restore_disabled.lock().unwrap() {
            return Ok(vec![]);
        }
        if *self.failure.lock().unwrap() == Some("load") {
            return Err("Credential store locked.");
        }
        Ok(self
            .login
            .lock()
            .unwrap()
            .iter()
            .filter(|login| {
                !self
                    .opted_out
                    .lock()
                    .unwrap()
                    .contains(&account_key(&login.username))
            })
            .cloned()
            .collect())
    }
    fn save(&self, login: &[SavedLogin]) -> Result<()> {
        if *self.failure.lock().unwrap() == Some("save") {
            return Err("Credential store locked.");
        }
        *self.login.lock().unwrap() = login.to_vec();
        *self.restore_disabled.lock().unwrap() = false;
        for login in login {
            self.opted_out
                .lock()
                .unwrap()
                .remove(&account_key(&login.username));
        }
        Ok(())
    }
    fn forget(&self, account: &str) -> Result<()> {
        if *self.failure.lock().unwrap() == Some("preference") {
            return Err("Could not save sign-in preference.");
        }
        self.opted_out.lock().unwrap().insert(account.to_owned());
        Ok(())
    }
    fn disable_restore(&self) -> Result<()> {
        if *self.failure.lock().unwrap() == Some("preference") {
            return Err("Could not save sign-in preference.");
        }
        *self.restore_disabled.lock().unwrap() = true;
        Ok(())
    }
    fn delete(&self) -> Result<()> {
        self.disable_restore()?;
        if *self.failure.lock().unwrap() == Some("delete") {
            return Err("Credential store locked.");
        }
        self.login.lock().unwrap().clear();
        Ok(())
    }
}

fn saved_state(store: &Arc<MemoryStore>) -> GmailState {
    GmailState(Arc::default(), Some(store.clone()))
}

fn sign_in(state: &GmailState, remember: bool) -> Result<Connected> {
    connect_checked(
        state,
        " fixture@example.test ".into(),
        "abcd efgh ijkl mnop".into(),
        remember,
        |_| Ok(()),
    )
}

#[test]
fn remembered_sign_in_survives_a_new_state_without_exposing_the_password() {
    let store = Arc::new(MemoryStore::default());
    let first = saved_state(&store);
    assert!(restore(&first).unwrap().is_none());
    let signed_in = sign_in(&first, true).unwrap();
    drop(first);
    let restarted = saved_state(&store);
    let restored = restore(&restarted).unwrap().unwrap();
    assert_eq!(restored.primary_account_id, signed_in.primary_account_id);
    assert_eq!(restored.accounts[0].name, "fixture@example.test");
    assert!(require_account(&restarted, &restored.primary_account_id).is_ok());
    let json = serde_json::to_string(&restored).unwrap();
    assert!(!json.contains("abcdefghijklmnop"));
    assert!(!json.contains("password"));
    // Renderer reloads are idempotent and don't reread a now-locked store.
    *store.failure.lock().unwrap() = Some("load");
    assert!(restore(&restarted).unwrap().is_some());
}

#[test]
fn disconnect_forgets_the_saved_sign_in_and_cancels_in_flight_sign_in() {
    let store = Arc::new(MemoryStore::default());
    let state = saved_state(&store);
    sign_in(&state, true).unwrap();
    disconnect(&state).unwrap();
    disconnect(&state).unwrap();
    assert!(restore(&saved_state(&store)).unwrap().is_none());
    let result = connect_checked(
        &state,
        "fixture@example.test".into(),
        "abcdefghijklmnop".into(),
        true,
        |_| disconnect(&state),
    );
    assert!(result.is_err());
    assert!(restore(&saved_state(&store)).unwrap().is_none());
}

#[test]
fn session_only_login_removes_an_older_saved_sign_in() {
    let store = Arc::new(MemoryStore::default());
    let state = saved_state(&store);
    sign_in(&state, true).unwrap();
    let connected = sign_in(&state, false).unwrap();
    assert!(require_account(&state, &connected.primary_account_id).is_ok());
    assert!(restore(&saved_state(&store)).unwrap().is_none());
}

#[test]
fn failed_authentication_never_saves_or_overwrites_a_login() {
    let store = Arc::new(MemoryStore::default());
    let state = saved_state(&store);
    assert!(connect_checked(
        &state,
        "bad@example.test".into(),
        "abcdefghijklmnop".into(),
        true,
        |_| Err("Gmail rejected sign-in.")
    )
    .is_err());
    assert!(restore(&saved_state(&store)).unwrap().is_none());
    sign_in(&state, true).unwrap();
    assert!(connect_checked(
        &state,
        "other@example.test".into(),
        "abcdefghijklmnop".into(),
        true,
        |_| Err("Gmail rejected sign-in.")
    )
    .is_err());
    assert_eq!(
        restore(&saved_state(&store)).unwrap().unwrap().accounts[0].name,
        "fixture@example.test"
    );
}

#[test]
fn locked_storage_can_be_retried_without_losing_the_saved_login() {
    let store = Arc::new(MemoryStore::default());
    let state = saved_state(&store);
    *store.failure.lock().unwrap() = Some("save");
    assert!(sign_in(&state, true).is_err());
    assert!(state.0.lock().unwrap().credentials.is_empty());
    *store.failure.lock().unwrap() = None;
    sign_in(&state, true).unwrap();
    let restarted = saved_state(&store);
    *store.failure.lock().unwrap() = Some("load");
    assert!(restore(&restarted).is_err());
    *store.failure.lock().unwrap() = None;
    assert!(restore(&restarted).unwrap().is_some());
    *store.failure.lock().unwrap() = Some("delete");
    assert!(disconnect(&restarted).is_err());
    assert!(require_account(&restarted, &account_key("fixture@example.test")).is_ok());
    assert!(!store.login.lock().unwrap().is_empty());
    assert!(restore(&saved_state(&store)).unwrap().is_none());
    *store.failure.lock().unwrap() = None;
    disconnect(&restarted).unwrap();
    assert!(restore(&saved_state(&store)).unwrap().is_none());
}

#[test]
fn session_only_login_works_with_unavailable_storage_without_reviving_an_old_login() {
    let store = Arc::new(MemoryStore::default());
    *store.failure.lock().unwrap() = Some("load");
    let state = saved_state(&store);
    let signed_in = sign_in(&state, false).unwrap();
    assert!(require_account(&state, &signed_in.primary_account_id).is_ok());
    *store.failure.lock().unwrap() = None;
    assert!(restore(&saved_state(&store)).unwrap().is_none());
    // An old keychain entry must not return if deletion fails while opting out.
    *store.failure.lock().unwrap() = None;
    sign_in(&state, true).unwrap();
    *store.failure.lock().unwrap() = Some("delete");
    sign_in(&state, false).unwrap();
    assert!(!store.login.lock().unwrap().is_empty());
    assert!(restore(&saved_state(&store)).unwrap().is_none());
    *store.failure.lock().unwrap() = None;
    sign_in(&state, true).unwrap();
    assert!(restore(&saved_state(&store)).unwrap().is_some());
}

#[test]
fn session_only_login_requires_a_durable_restore_opt_out() {
    let store = Arc::new(MemoryStore::default());
    let state = saved_state(&store);
    sign_in(&state, true).unwrap();
    *store.failure.lock().unwrap() = Some("preference");
    assert!(sign_in(&state, false).is_err());
    assert!(!state.0.lock().unwrap().credentials.is_empty());
    *store.failure.lock().unwrap() = None;
    assert!(restore(&saved_state(&store)).unwrap().is_some());
}

#[test]
fn malformed_saved_credentials_are_rejected_without_returning_them() {
    let store = Arc::new(MemoryStore::default());
    for (username, password) in [
        ("bad\n@example.test", "abcdefghijklmnop"),
        ("fixture@example.test", "short"),
    ] {
        store
            .save(&[SavedLogin {
                username: username.into(),
                password: password.into(),
                google: None,
            }])
            .unwrap();
        assert!(restore(&saved_state(&store)).is_err());
    }
}

#[test]
fn account_keys_are_stable_but_stale_accounts_are_rejected() {
    let first = account_key("Account.One@example.test");
    assert_eq!(first, account_key("account.one@EXAMPLE.TEST"));
    assert!(!first.contains("example"));
    let second = account_key("account.two@example.test");
    assert_ne!(first, second);
    let state = GmailState::default();
    assert!(require_account(&state, &first).is_err());
    state.0.lock().unwrap().credentials.insert(
        second.clone(),
        Arc::new(CredentialsOnly {
            account_id: second.clone(),
            username: "account.two@example.test".into(),
            password: "fixture".into(),
            google: None,
        }),
    );
    assert!(require_account(&state, &first).is_err());
    assert!(require_account(&state, &second).is_ok());
    assert!(require_account(&state, "gmail").is_err());
}

fn sign_in_as(state: &GmailState, username: &str, remember: bool) -> Result<Connected> {
    connect_checked(
        state,
        username.into(),
        "abcdefghijklmnop".into(),
        remember,
        |_| Ok(()),
    )
}

#[test]
fn multiple_accounts_remain_connected_restore_and_do_not_duplicate_on_reauthentication() {
    let store = Arc::new(MemoryStore::default());
    let state = saved_state(&store);
    let first = sign_in_as(&state, "personal@example.test", true).unwrap();
    let second = sign_in_as(&state, "work@example.test", true).unwrap();
    assert_eq!(second.accounts.len(), 2);
    assert!(require_account(&state, &first.primary_account_id).is_ok());
    assert!(require_account(&state, &second.primary_account_id).is_ok());
    assert_eq!(
        identities(&state, &first.primary_account_id).unwrap()[0].email,
        "personal@example.test"
    );
    assert_eq!(
        identities(&state, &second.primary_account_id).unwrap()[0].email,
        "work@example.test"
    );
    let duplicate = sign_in_as(&state, "WORK@example.test", true).unwrap();
    assert_eq!(duplicate.accounts.len(), 2);
    let restored = restore(&saved_state(&store)).unwrap().unwrap();
    assert_eq!(restored.accounts.len(), 2);
    let serialized = serde_json::to_string(&restored).unwrap();
    assert!(!serialized.contains("abcdefghijklmnop"));
}

#[test]
fn failed_second_sign_in_preserves_live_and_saved_accounts() {
    let store = Arc::new(MemoryStore::default());
    let state = saved_state(&store);
    let first = sign_in_as(&state, "personal@example.test", true).unwrap();
    assert!(connect_checked(
        &state,
        "work@example.test".into(),
        "abcdefghijklmnop".into(),
        true,
        |_| Err("Authentication rejected.")
    )
    .is_err());
    assert!(require_account(&state, &first.primary_account_id).is_ok());
    *store.failure.lock().unwrap() = Some("save");
    assert!(sign_in_as(&state, "work@example.test", true).is_err());
    assert!(require_account(&state, &first.primary_account_id).is_ok());
    assert!(require_account(&state, &account_key("work@example.test")).is_err());
    *store.failure.lock().unwrap() = None;
    assert_eq!(
        restore(&saved_state(&store))
            .unwrap()
            .unwrap()
            .accounts
            .len(),
        1
    );
}

#[test]
fn adding_before_restore_preserves_unseen_saved_accounts_and_rejects_locked_storage() {
    let store = Arc::new(MemoryStore::default());
    sign_in_as(&saved_state(&store), "personal@example.test", true).unwrap();
    let fresh = saved_state(&store);
    *store.failure.lock().unwrap() = Some("load");
    assert!(restore(&fresh).is_err());
    assert!(sign_in_as(&fresh, "work@example.test", true).is_err());
    *store.failure.lock().unwrap() = None;
    sign_in_as(&fresh, "work@example.test", true).unwrap();
    assert_eq!(
        restore(&saved_state(&store))
            .unwrap()
            .unwrap()
            .accounts
            .len(),
        2
    );
}

#[test]
fn session_only_preference_applies_to_one_account_and_cannot_be_revived_by_other_saves() {
    let store = Arc::new(MemoryStore::default());
    let state = saved_state(&store);
    sign_in_as(&state, "personal@example.test", true).unwrap();
    sign_in_as(&state, "work@example.test", true).unwrap();
    sign_in_as(&state, "work@example.test", false).unwrap();
    sign_in_as(&state, "third@example.test", true).unwrap();
    assert_eq!(state.0.lock().unwrap().credentials.len(), 3);
    let restored = restore(&saved_state(&store)).unwrap().unwrap();
    assert_eq!(restored.accounts.len(), 2);
    assert!(!restored
        .accounts
        .iter()
        .any(|account| account.name == "work@example.test"));
    // Opting out from a fresh instance must not erase accounts it has not restored.
    sign_in_as(&saved_state(&store), "temporary@example.test", false).unwrap();
    assert_eq!(
        restore(&saved_state(&store))
            .unwrap()
            .unwrap()
            .accounts
            .len(),
        2
    );
}

#[test]
fn disconnecting_one_account_preserves_the_other_across_restart() {
    let store = Arc::new(MemoryStore::default());
    let state = saved_state(&store);
    let first = sign_in_as(&state, "personal@example.test", true).unwrap();
    let second = sign_in_as(&state, "work@example.test", true).unwrap();
    disconnect_account(&state, &first.primary_account_id).unwrap();
    assert!(require_account(&state, &first.primary_account_id).is_err());
    assert!(require_account(&state, &second.primary_account_id).is_ok());
    let restored = restore(&saved_state(&store)).unwrap().unwrap();
    assert_eq!(restored.accounts.len(), 1);
    assert_eq!(restored.primary_account_id, second.primary_account_id);
}

#[test]
fn an_ephemeral_account_can_disconnect_while_the_keychain_is_locked() {
    let store = Arc::new(MemoryStore::default());
    let state = saved_state(&store);
    let saved = sign_in_as(&state, "personal@example.test", true).unwrap();
    let temporary = sign_in_as(&state, "work@example.test", false).unwrap();
    *store.failure.lock().unwrap() = Some("load");
    disconnect_account(&state, &temporary.primary_account_id).unwrap();
    assert!(require_account(&state, &saved.primary_account_id).is_ok());
    assert!(require_account(&state, &temporary.primary_account_id).is_err());
    *store.failure.lock().unwrap() = None;
    assert_eq!(
        restore(&saved_state(&store))
            .unwrap()
            .unwrap()
            .accounts
            .len(),
        1
    );
}

#[test]
fn validates_location_and_escapes_search() {
    let folder = folder_id("[Gmail]/Sent Mail");
    assert_eq!(
        email_location(&email_id(&folder, 291, 471)).unwrap(),
        (folder.as_str(), "[Gmail]/Sent Mail".into(), 291, 471)
    );
    assert!(email_location(&email_id("0a", 1, 2)).is_err());
    assert!(query_text(Some("x\nUID STORE")).is_err());
    assert_eq!(
        query_text(Some("a \"b\"")),
        Ok("UNDRAFT X-GM-RAW \"a \\\"b\\\"\"".into())
    );
}
#[test]
fn validates_app_password_and_builds_plain_mime_without_secret() {
    assert_eq!(
        app_password("abcd efgH 1234 ijkl"),
        Ok("abcdefgH1234ijkl".into())
    );
    assert!(app_password("short-password").is_err());
    let credentials = CredentialsOnly {
        account_id: account_key("person@example.com"),
        username: "sender@example.test".into(),
        password: "testSecret1234567".into(),
        google: None,
    };
    let m = message(
        &credentials,
        Recipients {
            to: vec![Address {
                email: "recipient@example.test".into(),
                name: None,
            }],
            ..Default::default()
        },
        "Hello".into(),
        "The body".into(),
        None,
        SubmissionOptions::default(),
    )
    .unwrap();
    let bytes = String::from_utf8(m.formatted()).unwrap();
    assert!(bytes.contains("Content-Type: text/plain"));
    assert!(bytes.contains("recipient@example.test"));
    assert!(!bytes.contains(&credentials.password));
}
pub(super) struct ScriptedImap {
    pub(super) responses: std::io::Cursor<Vec<u8>>,
    pub(super) requests: std::sync::Arc<std::sync::Mutex<Vec<u8>>>,
}
impl std::io::Read for ScriptedImap {
    fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
        self.responses.read(bytes)
    }
}
impl std::io::Write for ScriptedImap {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.requests.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[test]
fn sent_uses_actual_special_folder_and_only_accepts_exact_scheduled_id() {
    const ID: &str = "<88b7da711022743d0c2d6fbf712b6011@scheduled.inlark.invalid>";
    let credentials = CredentialsOnly {
        account_id: account_key("sender@example.test"),
        username: "sender@example.test".into(),
        password: "synthetic".into(),
        google: None,
    };
    let recipient = Address {
        email: "recipient@example.test".into(),
        name: None,
    };
    let mime = message(
        &credentials,
        Recipients {
            to: vec![recipient],
            ..Default::default()
        },
        "A scheduled message".into(),
        "fixture".into(),
        Some(ID),
        SubmissionOptions::default(),
    )
    .unwrap()
    .formatted();
    let (headers, _) = mailparse::parse_headers(&mime).unwrap();
    assert_eq!(headers.get_all_values("Message-ID"), vec![ID]);

    for (stored, expected) in [(ID.to_owned(), true), (format!("extra{ID}"), false)] {
        let header = format!("Message-ID: {stored}\r\n\r\n");
        let script = format!(
            "* OK Offline IMAP fixture\r\na1 OK LOGIN\r\n\
             * LIST (\\HasNoChildren) \"/\" \"Fake Sent\"\r\n\
             * LIST (\\HasNoChildren \\Sent) \"/\" \"[Gmail]/Gesendet\"\r\na2 OK LIST\r\n\
             * 1 EXISTS\r\n* OK [UIDVALIDITY 42] UIDs valid\r\na3 OK [READ-ONLY] EXAMINE\r\n\
             * SEARCH 501\r\na4 OK SEARCH\r\n\
             * 1 FETCH (UID 501 BODY[HEADER.FIELDS (MESSAGE-ID)]<0> {{{}}}\r\n{})\r\na5 OK FETCH\r\n",
            header.len(), header
        );
        let requests = Arc::new(Mutex::new(Vec::new()));
        let mut client = imap::Client::new(ScriptedImap {
            responses: std::io::Cursor::new(script.into_bytes()),
            requests: requests.clone(),
        });
        client.read_greeting().unwrap();
        let mut imap = client
            .login("fixture@example.test", "test-only")
            .ok()
            .unwrap();
        assert_eq!(sent_contains_id(&mut imap, ID), Ok(expected));
        let calls = String::from_utf8(requests.lock().unwrap().clone()).unwrap();
        assert!(calls.contains(r#"EXAMINE "[Gmail]/Gesendet""#));
        assert!(calls.contains(&format!(r#"UID SEARCH HEADER Message-ID "{ID}""#)));
        assert!(calls.contains("BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)]<0.4096>"));
        assert!(!calls.contains(" STORE ") && !calls.contains(" APPEND "));
    }
}

#[test]
fn attachment_wire_fetches_only_text_until_explicit_attachment_click() {
    let text = "Fixture body.";
    let header = "Subject: With file\r\nMessage-ID: <test@example.test>\r\n\r\n";
    let structure = format!(
        "((\"TEXT\" \"PLAIN\" (\"CHARSET\" \"UTF-8\") NIL NIL \"7BIT\" {} 1 NIL NIL NIL NIL)(\"APPLICATION\" \"OCTET-STREAM\" (\"NAME\" \"../test.bin\") NIL NIL \"BASE64\" 4 NIL (\"ATTACHMENT\" (\"FILENAME\" \"../test.bin\")) NIL NIL) \"MIXED\" NIL NIL NIL NIL)",
        text.len(),
    );
    let examine = "* 1 EXISTS\r\n* OK [UIDVALIDITY 42] UIDs valid\r\n";
    let script = format!(
        "* OK Scripted IMAP, no network\r\na1 OK LOGIN\r\n\
         {examine}a2 OK [READ-ONLY] EXAMINE\r\n\
         * 1 FETCH (UID 501 FLAGS () INTERNALDATE \"01-Dec-2026 09:31:00 +0000\" BODY[HEADER]<0> {{{}}}\r\n{} RFC822.SIZE 5000000)\r\na3 OK HEADER\r\n\
         * 1 FETCH (UID 501 BODYSTRUCTURE {structure})\r\na4 OK STRUCTURE\r\n\
         * 1 FETCH (UID 501 BODY[1]<0> {{{}}}\r\n{text})\r\na5 OK TEXT\r\n\
         * SEARCH\r\na6 OK SEARCH\r\n\
         {examine}a7 OK [READ-ONLY] EXAMINE\r\n\
         * 1 FETCH (UID 501 BODYSTRUCTURE {structure})\r\na8 OK STRUCTURE\r\n\
         * 1 FETCH (UID 501 BODY[2]<0> {{4}}\r\nAAL/)\r\na9 OK ATTACHMENT\r\n",
        header.len(), header, text.len()
    );
    let calls = Arc::new(Mutex::new(Vec::new()));
    let mut client = imap::Client::new(ScriptedImap {
        responses: std::io::Cursor::new(script.into_bytes()),
        requests: calls.clone(),
    });
    client.read_greeting().unwrap();
    let mut imap = client
        .login("fixture@example.test", "test-only")
        .ok()
        .unwrap();
    let id = email_id(&folder_id("INBOX"), 42, 501);
    let detail = read_email(&mut imap, &id).unwrap();
    assert_eq!(detail.text_body.as_deref(), Some(text));
    assert_eq!(detail.message_id.as_deref(), Some("<test@example.test>"));
    let encoded = serde_json::to_value(detail).unwrap();
    assert_eq!(encoded["attachments"][0]["filename"], "_test.bin");
    assert_eq!(encoded["attachments"][0]["size"], 4);
    assert!(encoded["attachments"][0].get("contentId").is_none());
    assert!(!String::from_utf8(calls.lock().unwrap().clone())
        .unwrap()
        .contains("BODY.PEEK[2]"));
    let attached =
        serde_json::to_value(files::read_attachment(&mut imap, &id, "2").unwrap()).unwrap();
    assert_eq!(attached["base64"], "AAL/");
    assert_eq!(attached["filename"], "_test.bin");
    assert!(String::from_utf8(calls.lock().unwrap().clone())
        .unwrap()
        .contains("BODY.PEEK[2]"));
}

#[test]
fn invites_come_with_their_message_and_never_hide_it() {
    let text = "Fixture body.";
    let header = "Subject: Planning\r\n\r\n";
    // The same invite twice, as most senders include it, and a file that waits for a click.
    let structure = format!(
        "((\"TEXT\" \"PLAIN\" (\"CHARSET\" \"UTF-8\") NIL NIL \"7BIT\" {} 1 NIL NIL NIL NIL)(\"TEXT\" \"CALENDAR\" (\"CHARSET\" \"UTF-8\") NIL NIL \"BASE64\" 20 1 NIL NIL NIL NIL)(\"APPLICATION\" \"OCTET-STREAM\" (\"NAME\" \"Invite.ICS\") NIL NIL \"BASE64\" 20 NIL (\"ATTACHMENT\" NIL) NIL NIL)(\"APPLICATION\" \"PDF\" (\"NAME\" \"a.pdf\") NIL NIL \"BASE64\" 4 NIL (\"ATTACHMENT\" NIL) NIL NIL) \"MIXED\" NIL NIL NIL NIL)",
        text.len(),
    );
    let script = format!(
        "* OK Scripted IMAP, no network\r\na1 OK LOGIN\r\n\
         * 1 EXISTS\r\n* OK [UIDVALIDITY 42] UIDs valid\r\na2 OK [READ-ONLY] EXAMINE\r\n\
         * 1 FETCH (UID 501 FLAGS () BODY[HEADER]<0> {{{}}}\r\n{header} RFC822.SIZE 500)\r\na3 OK HEADER\r\n\
         * 1 FETCH (UID 501 BODYSTRUCTURE {structure})\r\na4 OK STRUCTURE\r\n\
         * 1 FETCH (UID 501 BODY[2]<0> {{20}}\r\nQkVHSU46VkNBTEVOREFS)\r\na5 OK INVITE\r\n\
         a6 NO unavailable\r\n\
         * 1 FETCH (UID 501 BODY[1]<0> {{{}}}\r\n{text})\r\na7 OK TEXT\r\n\
         * SEARCH\r\na8 OK SEARCH\r\n",
        header.len(),
        text.len()
    );
    let calls = Arc::new(Mutex::new(Vec::new()));
    let mut client = imap::Client::new(ScriptedImap {
        responses: std::io::Cursor::new(script.into_bytes()),
        requests: calls.clone(),
    });
    client.read_greeting().unwrap();
    let mut imap = client
        .login("fixture@example.test", "test-only")
        .ok()
        .unwrap();
    let email = read_email(&mut imap, &email_id(&folder_id("INBOX"), 42, 501)).unwrap();
    assert_eq!(email.text_body.as_deref(), Some(text));
    let encoded = serde_json::to_value(email).unwrap();
    assert_eq!(encoded["attachments"][0]["data"], "QkVHSU46VkNBTEVOREFS");
    assert!(encoded["attachments"][1].get("data").is_none());
    assert!(encoded["attachments"][2].get("data").is_none());
    let commands = String::from_utf8(calls.lock().unwrap().clone()).unwrap();
    assert!(!commands.contains("BODY.PEEK[4]") && !commands.contains(" STORE "));
}

#[test]
fn multipart_alternatives_keep_html_and_plain_text_with_bounded_separate_fetches() {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    // A common newsletter shape: related > alternative > plain + HTML,
    // followed by an inline image which is still fetched only on demand.
    let plain = "You're almost there. Place your bid.";
    let html = format!(
        "<html><head><style>.bid{{background:#6038c9;color:#fff}}</style></head><body>{}<table><tr><td><a class=\"bid\" href=\"https://example.test/bid\">Place bid</a></td></tr></table></body></html>",
        "<!-- newsletter spacing -->".repeat(6000)
    );
    let encoded = STANDARD.encode(html.as_bytes());
    let header = "Subject: A styled newsletter\r\nFrom: sender@example.test\r\n\r\n";
    let structure = format!(
        "(((\"TEXT\" \"PLAIN\" (\"CHARSET\" \"UTF-8\") NIL NIL \"7BIT\" {} 1 NIL NIL NIL NIL)(\"TEXT\" \"HTML\" (\"CHARSET\" \"UTF-8\") NIL NIL \"BASE64\" {} 1 NIL NIL NIL NIL) \"ALTERNATIVE\" NIL NIL NIL NIL)(\"IMAGE\" \"PNG\" NIL \"<logo>\" NIL \"BASE64\" 4 NIL (\"INLINE\" NIL) NIL NIL) \"RELATED\" NIL NIL NIL NIL)",
        plain.len(), encoded.len()
    );
    for (fail_plain, fail_html) in [(false, false), (true, false), (false, true), (true, true)] {
        let plain_response = if fail_plain {
            "a5 NO plain part unavailable\r\n".to_owned()
        } else {
            format!(
                "* 1 FETCH (UID 501 BODY[1.1]<0> {{{}}}\r\n{plain})\r\na5 OK PLAIN\r\n",
                plain.len()
            )
        };
        let html_response = if fail_html {
            "a6 NO HTML part unavailable\r\n".to_owned()
        } else {
            format!(
                "* 1 FETCH (UID 501 BODY[1.2]<0> {{{}}}\r\n{encoded})\r\na6 OK HTML\r\n",
                encoded.len()
            )
        };
        let script = format!(
            "* OK Offline IMAP fixture\r\na1 OK LOGIN\r\n\
             * 1 EXISTS\r\n* OK [UIDVALIDITY 42] fixture\r\na2 OK EXAMINE\r\n\
             * 1 FETCH (UID 501 FLAGS () BODY[HEADER]<0> {{{}}}\r\n{header} RFC822.SIZE 500000)\r\na3 OK HEADER\r\n\
             * 1 FETCH (UID 501 BODYSTRUCTURE {structure})\r\na4 OK STRUCTURE\r\n\
             {plain_response}{html_response}* SEARCH\r\na7 OK SEARCH\r\n",
            header.len()
        );
        let requests = Arc::new(Mutex::new(Vec::new()));
        let mut client = imap::Client::new(ScriptedImap {
            responses: std::io::Cursor::new(script.into_bytes()),
            requests: requests.clone(),
        });
        client.read_greeting().unwrap();
        let mut imap = client
            .login("fixture@example.test", "test-only")
            .ok()
            .unwrap();
        let result = read_email(&mut imap, &email_id(&folder_id("INBOX"), 42, 501));
        if fail_plain && fail_html {
            assert!(result.is_err());
            continue;
        }
        let email = result.unwrap();
        assert_eq!(email.text_body.as_deref(), (!fail_plain).then_some(plain));
        assert_eq!(
            email.html_body.as_deref(),
            (!fail_html).then_some(html.as_str())
        );
        let serialized = serde_json::to_value(email).unwrap();
        assert_eq!(serialized["attachments"].as_array().unwrap().len(), 1);
        assert_eq!(serialized["attachments"][0]["id"], "2");
        assert_eq!(serialized["attachments"][0]["contentId"], "logo");
        if !fail_html {
            assert_eq!(serialized["htmlBody"], html);
        }
        let commands = String::from_utf8(requests.lock().unwrap().clone()).unwrap();
        assert!(commands.contains("BODY.PEEK[1.1]<0.1048577>"));
        assert!(commands.contains("BODY.PEEK[1.2]<0.1048577>"));
        assert!(!commands.contains("BODY.PEEK[2]"));
        assert!(!commands.contains(" STORE "));
    }
}

#[test]
fn invite_answers_carry_a_calendar_reply_and_reject_anything_else() {
    let credentials = CredentialsOnly {
        account_id: account_key("fixture@example.test"),
        username: "fixture@example.test".into(),
        password: "fixture-only".into(),
        google: None,
    };
    let compose = |calendar: &str| {
        message(
            &credentials,
            serde_json::from_str(r#"{"to":[{"email":"organizer@example.test"}]}"#).unwrap(),
            "Accepted: Café".into(),
            "Accepted.".into(),
            None,
            SubmissionOptions {
                calendar_reply: Some(calendar.into()),
                ..Default::default()
            },
        )
    };
    let calendar = "BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Café\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    let mime = compose(calendar).unwrap().formatted();
    let parsed = mailparse::parse_mail(&mime).unwrap();
    assert_eq!(parsed.ctype.mimetype, "multipart/alternative");
    let part = &parsed.subparts[1];
    assert_eq!(part.ctype.mimetype, "text/calendar");
    assert_eq!(part.ctype.params["method"], "REPLY");
    assert_eq!(part.get_body().unwrap(), calendar);
    assert!(compose(&calendar.replace("REPLY", "CANCEL")).is_err());
    assert!(compose("Hello").is_err());
}

#[test]
fn outgoing_binary_attachment_and_reply_headers_do_not_expose_bcc() {
    let credentials = CredentialsOnly {
        account_id: account_key("fixture@example.test"),
        username: "fixture@example.test".into(),
        password: "fixture-only".into(),
        google: None,
    };
    let recipients: Recipients = serde_json::from_str(
        r#"{"to":[{"email":"sender@example.test"}],"bcc":[{"email":"secret@example.test"}]}"#,
    )
    .unwrap();
    let attachments = serde_json::from_str(
        r#"[{"filename":"notes.bin","contentType":"application/octet-stream","base64":"AAL/"}]"#,
    )
    .unwrap();
    let msg = message(
        &credentials,
        recipients,
        "Re: Fixture".into(),
        String::new(),
        None,
        SubmissionOptions {
            attachments,
            threading: Some(Threading {
                in_reply_to: "<test@example.test>".into(),
                references: vec!["<older@example.test>".into(), "<test@example.test>".into()],
            }),
            ..Default::default()
        },
    )
    .unwrap();
    let mime = msg.formatted();
    assert!(!String::from_utf8_lossy(&mime).contains("secret@example.test"));
    assert_eq!(msg.envelope().to().len(), 2);
    let parsed = mailparse::parse_mail(&mime).unwrap();
    assert_eq!(
        parsed.headers.get_first_value("In-Reply-To").as_deref(),
        Some("<test@example.test>")
    );
    assert_eq!(
        parsed.headers.get_first_value("References").as_deref(),
        Some("<older@example.test> <test@example.test>")
    );
    assert_eq!(parsed.ctype.mimetype, "multipart/mixed");
    assert_eq!(parsed.subparts.len(), 2);
    assert_eq!(parsed.subparts[1].get_body_raw().unwrap(), vec![0, 2, 255]);
    assert_eq!(
        parsed.subparts[1].get_content_disposition().params["filename"],
        "notes.bin"
    );
    assert!(Threading {
        in_reply_to: "<valid@example.test>\r\nBcc: injected@example.test".into(),
        references: vec![]
    }
    .validate()
    .is_err());
}

#[test]
fn imap_wire_lists_folders_and_reads_bounded_headers_and_html_only() {
    let header = "Subject: Fixture subject\r\nFrom: Sender <sender@example.test>\r\nTo: tester@example.test\r\nCc: copy@example.test\r\nList-ID: Fixture list <fixture.example.test>\r\nMessage-ID: <actual@example.test>\r\nReply-To: replies@example.test\r\nReferences: <earlier@example.test>\r\n\r\n";
    let body = "<p>Fixture only</p>";
    let header_response = format!("* 2 FETCH (UID 501 FLAGS (\\Seen) INTERNALDATE \"01-Dec-2026 09:31:00 +0000\" BODY[HEADER]<0> {{{}}}\r\n{} RFC822.SIZE {})\r\n",
        header.len(), header, body.len());
    let examine = "* 2 EXISTS\r\n* OK [UIDVALIDITY 42] UIDs valid\r\n";
    let script = format!(
        "* OK Offline IMAP fixture\r\na1 OK Logged in\r\n\
         * LIST (\\HasNoChildren) \"/\" \"INBOX\"\r\n\
         * LIST (\\HasNoChildren \\Sent) \"/\" \"[Gmail]/Sent Mail\"\r\na2 OK LIST\r\n\
         * STATUS INBOX (MESSAGES 2 UNSEEN 1)\r\na3 OK STATUS\r\n\
         {examine}a4 OK [READ-ONLY] EXAMINE\r\n{header_response}a5 OK FETCH\r\n\
         * SEARCH 501\r\na6 OK IMPORTANT\r\n\
         {examine}a7 OK [READ-ONLY] EXAMINE\r\n{header_response}a8 OK FETCH\r\n\
         * 2 FETCH (UID 501 BODYSTRUCTURE (\"TEXT\" \"HTML\" (\"CHARSET\" \"UTF-8\") NIL NIL \"7BIT\" {} 1 NIL NIL NIL NIL))\r\na9 OK BODYSTRUCTURE\r\n\
         * 2 FETCH (UID 501 BODY[1]<0> {{{}}}\r\n{})\r\na10 OK FETCH\r\n\
         * SEARCH 501\r\na11 OK IMPORTANT\r\n",
        body.len(),
        body.len(),
        body,
    );
    let requests = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let mut client = imap::Client::new(ScriptedImap {
        responses: std::io::Cursor::new(script.into_bytes()),
        requests: requests.clone(),
    });
    client.read_greeting().unwrap();
    let mut imap = client
        .login("tester@example.test", "test-only-password")
        .ok()
        .unwrap();
    let folders = list_folders(&mut imap).unwrap().mailboxes;
    assert_eq!(folders[0].role, Some("inbox"));
    assert_eq!(folders[0].unread_emails, 1);
    assert_eq!(folders[1].role, Some("sent"));
    let page = read_page(&mut imap, "INBOX", &folders[0].id, 0, 1).unwrap();
    assert_eq!(page.total, Some(2));
    let row = &page.emails[0];
    assert_eq!(row.subject, "Fixture subject");
    assert_eq!(row.from[0].email, "sender@example.test");
    assert!(row.received_at.is_some());
    assert_eq!(row.keywords["$seen"], true);
    assert_eq!(row.smart_category, SmartCategory::Newsletters);
    assert!(row.is_important);
    let detail = read_email(&mut imap, &row.id).unwrap();
    assert_eq!(detail.smart_category, SmartCategory::Newsletters);
    assert!(detail.is_important);
    assert_eq!(detail.html_body.as_deref(), Some("<p>Fixture only</p>"));
    assert_eq!(
        detail.reply_to.as_ref().unwrap()[0].email,
        "replies@example.test"
    );
    assert_eq!(
        detail.references.as_ref().unwrap(),
        &["<earlier@example.test>"]
    );
    assert_eq!(detail.message_id.as_deref(), Some("<actual@example.test>"));
    assert_eq!(detail.cc[0].email, "copy@example.test");
    assert!(detail.text_body.is_none());
    let commands = String::from_utf8(requests.lock().unwrap().clone()).unwrap();
    assert!(commands.contains("FETCH 2:2"));
    assert!(commands.contains("BODY.PEEK[HEADER]<0.32768>"));
    assert!(commands.contains("UID FETCH 501 (UID BODY.PEEK[1]<0.1048577>)"));
    assert!(!commands.contains("BODY.PEEK[]"));
    assert_eq!(
        commands
            .matches("UID SEARCH UID 501 X-GM-RAW \"is:important\"")
            .count(),
        2
    );
    assert!(!commands.contains("UID SEARCH ALL"));
    assert!(!commands.contains(" STORE "));
}

#[test]
fn list_summaries_expose_only_verified_unsubscribe_hosts_without_reading_bodies() {
    let header = |link: &str| {
        format!(
        "Subject: Weekly news\r\nFrom: The Weekly <news@sender.com>\r\nList-Unsubscribe: <{link}>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\nAuthentication-Results: mx.google.com; dkim=pass header.i=@sender.com header.s=key header.b=12345678\r\nDKIM-Signature: v=1; d=sender.com; s=key; h=from:list-unsubscribe:list-unsubscribe-post; b=123456789012\r\n\r\n"
    )
    };
    let supported = header("https://lists.sender.com/leave?token=private-fixture");
    let unsupported = header("http://lists.sender.com/leave");
    let script = format!(
        "* OK Offline IMAP fixture\r\na1 OK Logged in\r\n\
         * 2 EXISTS\r\n* OK [UIDVALIDITY 42] valid\r\na2 OK EXAMINE\r\n\
         * 2 FETCH (UID 502 FLAGS () BODY[HEADER]<0> {{{}}}\r\n{supported} RFC822.SIZE 400)\r\n\
         * 1 FETCH (UID 501 FLAGS (\\Seen) BODY[HEADER]<0> {{{}}}\r\n{unsupported} RFC822.SIZE 400)\r\n\
         a3 OK FETCH\r\n* SEARCH\r\na4 OK IMPORTANT\r\n",
        supported.len(), unsupported.len(),
    );
    let requests = Arc::new(Mutex::new(Vec::new()));
    let mut client = imap::Client::new(ScriptedImap {
        responses: std::io::Cursor::new(script.into_bytes()),
        requests: requests.clone(),
    });
    client.read_greeting().unwrap();
    let mut imap = client
        .login("tester@example.test", "test-password")
        .ok()
        .unwrap();
    let page = read_page(&mut imap, "INBOX", &folder_id("INBOX"), 0, 2).unwrap();
    let list = serde_json::to_value(&page).unwrap();
    assert_eq!(
        list["emails"][0]["unsubscribe"],
        json!({ "host": "lists.sender.com" })
    );
    assert!(page.emails[1].unsubscribe.is_none());
    assert!(page
        .emails
        .iter()
        .all(|email| email.text_body.is_none() && email.html_body.is_none()));
    assert!(!list.to_string().contains("private-fixture"));
    let commands = String::from_utf8(requests.lock().unwrap().clone()).unwrap();
    assert!(commands.contains("BODY.PEEK[HEADER]<0.32768>"));
    assert!(!commands.contains("BODY.PEEK[]"));
    assert!(!commands.contains(" STORE "));
}

#[test]
fn smart_categories_use_signal_strength_not_message_content() {
    let classify = |raw: &[u8]| {
        let (headers, _) = mailparse::parse_headers(raw).unwrap();
        smart_category(
            Some(&headers),
            &parsed_addresses(headers.get_first_value("From")),
        )
    };
    assert_eq!(classify(b"From: Kris <kris@example.test>\r\nSubject: Your newsletter invoice\r\nAuto-Submitted: NO; owner=me\r\n\r\n"), SmartCategory::People);
    assert_eq!(classify(b"From: Account <no_reply+receipt@example.test>\r\nList-Unsubscribe: <mailto:stop@example.test>\r\n\r\n"), SmartCategory::Notifications);
    assert_eq!(
        classify(b"From: Real Name <named@example.test>\r\nAuto-Submitted: auto-generated\r\n\r\n"),
        SmartCategory::Notifications
    );
    assert_eq!(
        classify(
            b"From: List <notifications@example.test>\r\nList-ID: <releases.example.test>\r\n\r\n"
        ),
        SmartCategory::Newsletters
    );
    assert_eq!(classify(b"From: Sender <sales@example.test>\r\nList-Unsubscribe: <mailto:stop@example.test>\r\n\r\n"), SmartCategory::Newsletters);
    assert_eq!(
        classify(b"From: Sender <one@example.test>\r\nPrecedence: bulk\r\n\r\n"),
        SmartCategory::Newsletters
    );
    assert_eq!(smart_category(None, &[]), SmartCategory::People);
}

#[test]
fn cc_is_visible_but_bcc_is_envelope_only() {
    use lettre::transport::stub::StubTransport;
    let address = |email: &str| Address {
        email: email.into(),
        name: None,
    };
    let creds = CredentialsOnly {
        account_id: account_key("sender@example.test"),
        username: "sender@example.test".into(),
        password: "fixture".into(),
        google: None,
    };
    let message = message(
        &creds,
        Recipients {
            to: vec![address("to@example.test")],
            cc: vec![address("copy@example.test")],
            bcc: vec![Address {
                email: "private@example.test".into(),
                name: Some("Private User".into()),
            }],
        },
        "A subject".into(),
        "Text body".into(),
        None,
        SubmissionOptions::default(),
    )
    .unwrap();
    let smtp = StubTransport::new_ok();
    assert!(matches!(
        deliver(&smtp, &message, |_| false),
        SendOutcome::Submitted { .. }
    ));
    let messages = smtp.messages();
    assert_eq!(messages.len(), 1);
    let (envelope, payload) = &messages[0];
    let rcpt: Vec<&str> = envelope.to().iter().map(|a| a.as_ref()).collect();
    assert_eq!(
        rcpt,
        [
            "to@example.test",
            "copy@example.test",
            "private@example.test"
        ]
    );
    let (headers, body) = payload.split_once("\r\n\r\n").unwrap();
    assert!(headers.contains("To: to@example.test"));
    assert!(headers.contains("Cc: copy@example.test"));
    assert!(headers.contains("Content-Type: text/plain"));
    assert!(body.contains("Text body"));
    assert!(!payload.to_lowercase().contains("bcc:"));
    assert!(!payload.contains("private@example.test"));
    assert!(!payload.contains("Private User"));
}

#[test]
fn rejects_invalid_cross_field_recipients_before_submission() {
    let address = |email: &str| Address {
        email: email.into(),
        name: None,
    };
    assert!(Recipients {
        cc: vec![address("copy@example.test")],
        ..Default::default()
    }
    .validate()
    .is_err());
    assert!(Recipients {
        to: vec![address("user@example.test")],
        bcc: vec![address("USER@example.test")],
        ..Default::default()
    }
    .validate()
    .is_err());
    assert!(Recipients {
        to: vec![address("user@example.test")],
        cc: vec![address("x@example.test\r\nBcc:evil@example.test")],
        ..Default::default()
    }
    .validate()
    .is_err());
    assert!(Recipients {
        to: vec![address("user@example.test")],
        bcc: (0..50)
            .map(|i| address(&format!("private{i}@example.test")))
            .collect(),
        ..Default::default()
    }
    .validate()
    .is_err());
}

#[test]
fn smtp_fixture_never_retries_and_distinguishes_accepted_from_unknown() {
    use lettre::transport::stub::StubTransport;
    let creds = CredentialsOnly {
        account_id: account_key("person@example.com"),
        username: "sender@example.test".into(),
        password: "not-real-app-pwd".into(),
        google: None,
    };
    let message = message(
        &creds,
        Recipients {
            to: vec![Address {
                email: "receiver@example.test".into(),
                name: None,
            }],
            ..Default::default()
        },
        "Hello".into(),
        "Body".into(),
        None,
        SubmissionOptions::default(),
    )
    .unwrap();
    let accepted = StubTransport::new_ok();
    assert!(matches!(
        deliver(&accepted, &message, |_| false),
        SendOutcome::Submitted {
            sent_copy: "unknown",
            ..
        }
    ));
    assert_eq!(accepted.messages().len(), 1);
    let failed = StubTransport::new_error();
    assert!(matches!(
        deliver(&failed, &message, |_| false),
        SendOutcome::Uncertain { .. }
    ));
    assert_eq!(failed.messages().len(), 1);
    let rejected = StubTransport::new_error();
    assert!(matches!(
        deliver(&rejected, &message, |_| true),
        SendOutcome::Rejected { .. }
    ));
    assert_eq!(rejected.messages().len(), 1);
}
