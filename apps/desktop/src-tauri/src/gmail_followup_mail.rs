//! Header-only metadata for local reminders; never mutates the Gmail mailbox.
use super::{
    because, email_id, email_location, folder_id, folder_role, imap_session, mailbox_epoch,
    parsed_addresses, session, valid_message_id, valid_username, Address, GmailState, Result,
};
use mailparse::MailHeaderMap;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};

const ORIGINAL: &str =
    "(UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (SUBJECT FROM TO CC MESSAGE-ID)]<0.16384>)";
const CANDIDATE: &str = "(UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM IN-REPLY-TO REFERENCES AUTO-SUBMITTED)]<0.16384>)";
const LIMIT: usize = 24;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FollowupMetadata {
    pub subject: String,
    pub from: Vec<Address>,
    pub received_at: Option<String>,
    pub anchor: Option<FollowupAnchor>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowupAnchor {
    pub message_id: String,
    pub original_timestamp: Option<i64>,
    /// For waiting-reply only: authenticated sender and the literal original To/Cc addresses.
    pub recipients: Vec<String>,
    #[serde(default)]
    pub original_senders: Vec<String>,
}

pub fn followup_metadata(
    state: &GmailState,
    account: &str,
    email: &str,
) -> Result<FollowupMetadata> {
    let creds = session(state, account)?;
    let mut imap = imap_session(&creds)?;
    let result = read_original(&mut imap, email, &creds.username);
    let _ = imap.logout();
    result
}

fn read_original<T: Read + Write>(
    imap: &mut imap::Session<T>,
    email: &str,
    username: &str,
) -> Result<FollowupMetadata> {
    let (_, folder, validity, uid) = email_location(email)?;
    let mailbox = imap
        .examine(folder)
        .map_err(because("Could not read the original Gmail message."))?;
    if mailbox_epoch(&mailbox)? != validity {
        return Err("The Gmail folder changed; reload before setting a reminder.");
    }
    let response = imap.uid_fetch(uid.to_string(), ORIGINAL).map_err(because(
        "Could not read the original Gmail message headers.",
    ))?;
    let found = response
        .iter()
        .find(|record| record.uid == Some(uid))
        .ok_or("That original Gmail message was not found.")?;
    let raw = found
        .header()
        .filter(|raw| raw.len() < 16_384)
        .ok_or("Gmail did not return bounded original headers.")?;
    let (headers, _) =
        mailparse::parse_headers(raw).map_err(|_| "The original Gmail headers are unreadable.")?;
    let from = parsed_addresses(headers.get_first_value("From"))
        .into_iter()
        .take(12)
        .map(|mut address| {
            address.email = address.email.chars().take(254).collect();
            address.name = address.name.map(|name| name.chars().take(120).collect());
            address
        })
        .collect::<Vec<_>>();
    let subject = headers
        .get_first_value("Subject")
        .unwrap_or_default()
        .chars()
        .take(320)
        .collect();
    let received = found.internal_date();
    let sender_matches = from.len() == 1 && from[0].email.eq_ignore_ascii_case(username);
    let mut recipients = Vec::new();
    if sender_matches {
        for email in ["To", "Cc"]
            .iter()
            .flat_map(|key| parsed_addresses(headers.get_first_value(key)))
            .map(|address| address.email.to_ascii_lowercase())
            .filter(|email| valid_username(email) && !email.eq_ignore_ascii_case(username))
        {
            if !recipients.contains(&email) && recipients.len() < 50 {
                recipients.push(email);
            }
        }
    }
    let ids = headers.get_all_values("Message-ID");
    let anchor = (ids.len() == 1 && valid_message_id(ids[0].trim())).then(|| FollowupAnchor {
        message_id: ids[0].trim().to_owned(),
        original_timestamp: received.as_ref().map(|ts| ts.timestamp()),
        recipients,
        original_senders: from
            .iter()
            .map(|address| address.email.to_ascii_lowercase())
            .collect(),
    });
    Ok(FollowupMetadata {
        subject,
        from,
        received_at: received.map(|ts| ts.to_rfc3339()),
        anchor,
    })
}

pub fn followup_has_reply(
    state: &GmailState,
    account: &str,
    anchor: &FollowupAnchor,
) -> Result<bool> {
    if !valid_message_id(&anchor.message_id)
        || anchor.recipients.is_empty()
        || anchor.original_timestamp.is_none()
    {
        return Ok(false);
    }
    let creds = session(state, account)?;
    let mut imap = imap_session(&creds)?;
    let result = check_inbox(&mut imap, anchor, &creds.username);
    let _ = imap.logout();
    result
}

fn check_inbox<T: Read + Write>(
    imap: &mut imap::Session<T>,
    anchor: &FollowupAnchor,
    username: &str,
) -> Result<bool> {
    imap.examine("INBOX")
        .map_err(because("Could not check Gmail Inbox for replies."))?;
    let hits = imap
        .uid_search(format!(
            r#"OR HEADER In-Reply-To "{}" HEADER References "{}""#,
            anchor.message_id, anchor.message_id
        ))
        .map_err(because("Could not search Gmail for matching replies."))?;
    if hits.is_empty() || hits.len() > LIMIT {
        return Ok(false);
    }
    let sequence = hits
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let headers = imap
        .uid_fetch(&sequence, CANDIDATE)
        .map_err(because("Could not verify the matching Gmail replies."))?;
    Ok(headers.iter().any(|record| {
        record.uid.is_some_and(|uid| hits.contains(&uid))
            && record
                .internal_date()
                .zip(anchor.original_timestamp)
                .is_some_and(|(candidate, original)| candidate.timestamp() > original)
            && record
                .header()
                .filter(|raw| raw.len() < 16_384)
                .is_some_and(|raw| is_reply(raw, anchor, username))
    }))
}

fn is_reply(raw: &[u8], anchor: &FollowupAnchor, username: &str) -> bool {
    let Ok((headers, _)) = mailparse::parse_headers(raw) else {
        return false;
    };
    if headers
        .get_all_values("Auto-Submitted")
        .iter()
        .any(|value| !value.trim().eq_ignore_ascii_case("no"))
    {
        return false;
    }
    let from = headers.get_all_values("From");
    if from.len() != 1 {
        return false;
    }
    let from = parsed_addresses(from.into_iter().next());
    if from.len() != 1
        || from[0].email.eq_ignore_ascii_case(username)
        || !anchor
            .recipients
            .iter()
            .any(|email| email.eq_ignore_ascii_case(&from[0].email))
    {
        return false;
    }
    ["In-Reply-To", "References"].iter().any(|key| {
        headers.get_all_values(key).iter().any(|value| {
            value.split_inclusive('>').any(|part| {
                part.rsplit_once('<')
                    .is_some_and(|(_, tail)| anchor.message_id.strip_prefix('<') == Some(tail))
            })
        })
    })
}

/// Recover a folder-scoped UID after archive using Gmail's actual All Mail mailbox.
/// The RFC ID alone is not enough: require a unique exact ID and matching internal date.
pub fn followup_resolve(
    state: &GmailState,
    account: &str,
    email: &str,
    anchor: Option<&FollowupAnchor>,
) -> Result<String> {
    let creds = session(state, account)?;
    let Some(anchor) = anchor.filter(|anchor| {
        valid_message_id(&anchor.message_id) && anchor.original_timestamp.is_some()
    }) else {
        return Ok(email.to_owned());
    };
    let mut imap = imap_session(&creds)?;
    let result = resolve_all_mail(&mut imap, anchor);
    let _ = imap.logout();
    result.map(|resolved| resolved.unwrap_or_else(|| email.to_owned()))
}

fn resolve_all_mail<T: Read + Write>(
    imap: &mut imap::Session<T>,
    anchor: &FollowupAnchor,
) -> Result<Option<String>> {
    let names = imap
        .list(None, Some("*"))
        .map_err(because("Could not locate Gmail All Mail."))?;
    let mut all = names
        .iter()
        .filter(|name| folder_role(name.name(), name.attributes()) == Some("archive"));
    let Some(name) = all.next() else {
        return Ok(None);
    };
    if all.next().is_some() {
        return Ok(None);
    }
    let name = name.name().to_owned();
    let mailbox = imap
        .examine(&name)
        .map_err(because("Could not read Gmail All Mail."))?;
    let epoch = mailbox_epoch(&mailbox)?;
    let hits = imap
        .uid_search(format!(r#"HEADER Message-ID "{}""#, anchor.message_id))
        .map_err(because("Could not locate the original Gmail message."))?;
    if hits.is_empty() || hits.len() > LIMIT {
        return Ok(None);
    }
    let sequence = hits
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let headers = imap
        .uid_fetch(
            &sequence,
            "(UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (MESSAGE-ID FROM)]<0.4096>)",
        )
        .map_err(because("Could not verify the original Gmail message."))?;
    let mut exact = headers.iter().filter(|record| {
        record.uid.is_some_and(|uid| hits.contains(&uid))
            && record.internal_date().map(|ts| ts.timestamp()) == anchor.original_timestamp
            && record
                .header()
                .filter(|raw| raw.len() < 4096)
                .is_some_and(|raw| {
                    mailparse::parse_headers(raw).is_ok_and(|(headers, _)| {
                        let ids = headers.get_all_values("Message-ID");
                        let senders = parsed_addresses(headers.get_first_value("From"))
                            .into_iter()
                            .map(|address| address.email.to_ascii_lowercase())
                            .collect::<Vec<_>>();
                        ids.len() == 1
                            && ids[0].trim() == anchor.message_id
                            && !anchor.original_senders.is_empty()
                            && senders == anchor.original_senders
                    })
                })
    });
    let id = exact
        .next()
        .and_then(|record| record.uid)
        .map(|uid| email_id(&folder_id(&name), epoch, uid));
    Ok(if exact.next().is_some() { None } else { id })
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Script {
        output: std::io::Cursor<Vec<u8>>,
        commands: std::sync::Arc<std::sync::Mutex<Vec<u8>>>,
    }
    impl Read for Script {
        fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
            self.output.read(bytes)
        }
    }
    impl Write for Script {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.commands.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    fn session_fixture(
        script: &str,
    ) -> (
        imap::Session<Script>,
        std::sync::Arc<std::sync::Mutex<Vec<u8>>>,
    ) {
        let commands = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let mut client = imap::Client::new(Script {
            output: std::io::Cursor::new(
                format!("* OK Offline fixture\r\na1 OK LOGIN\r\n{script}").into_bytes(),
            ),
            commands: commands.clone(),
        });
        client.read_greeting().unwrap();
        (
            client
                .login("me@example.test", "fixture-only")
                .ok()
                .unwrap(),
            commands,
        )
    }
    fn fetch(uid: u32, line: &str, kind: &str, received: &str) -> String {
        format!("* 1 FETCH (UID {uid} INTERNALDATE \"{received}\" BODY[HEADER.FIELDS ({kind})]<0> {{{}}}\r\n{line})\r\n", line.len())
    }

    #[test]
    fn inbox_reply_verification_is_header_only_and_rejects_older_messages() {
        let original = "Subject: Initial question\r\nFrom: me@example.test\r\nTo: other@example.test, me@example.test\r\nMessage-ID: <origin@example.test>\r\n\r\n";
        let headers = "From: other@example.test\r\nIn-Reply-To: <origin@example.test>\r\n\r\n";
        let header_fields = "FROM IN-REPLY-TO REFERENCES AUTO-SUBMITTED";
        let first = fetch(
            9,
            original,
            "SUBJECT FROM TO CC MESSAGE-ID",
            "02-Dec-2026 09:30:00 +0000",
        );
        let older = fetch(31, headers, header_fields, "01-Dec-2026 09:30:00 +0000");
        let newer = fetch(42, headers, header_fields, "03-Dec-2026 09:30:00 +0000");
        let examined = "* 1 EXISTS\r\n* OK [UIDVALIDITY 42] UIDs valid\r\n";
        let fixture = format!(
            "{examined}a2 OK [READ-ONLY] EXAMINE\r\n{first}a3 OK FETCH\r\n\
             {examined}a4 OK [READ-ONLY] EXAMINE\r\n* SEARCH 31\r\na5 OK SEARCH\r\n{older}a6 OK FETCH\r\n\
             {examined}a7 OK [READ-ONLY] EXAMINE\r\n* SEARCH 42\r\na8 OK SEARCH\r\n{newer}a9 OK FETCH\r\n"
        );
        let (mut client, log) = session_fixture(&fixture);
        let original = read_original(
            &mut client,
            &email_id(&folder_id("[Gmail]/Sent Mail"), 42, 9),
            "me@example.test",
        )
        .unwrap();
        let anchor = original.anchor.unwrap();
        assert_eq!(anchor.recipients, vec!["other@example.test"]);
        assert!(!check_inbox(&mut client, &anchor, "me@example.test").unwrap());
        assert!(check_inbox(&mut client, &anchor, "me@example.test").unwrap());
        let wire = String::from_utf8(log.lock().unwrap().clone()).unwrap();
        assert!(wire.contains(r#"EXAMINE "INBOX""#));
        assert!(wire.contains(r#"OR HEADER In-Reply-To "<origin@example.test>" HEADER References "<origin@example.test>""#));
        assert!(wire.contains("BODY.PEEK[HEADER.FIELDS"));
        assert!(!wire.contains("BODY.PEEK[]") && !wire.contains(" STORE "));
    }

    #[test]
    fn all_mail_rebind_uses_special_use_folder_and_exact_sender_id_and_time() {
        let raw = "Message-ID: <fixture@example.test>\r\nFrom: sender@example.test\r\n\r\n";
        let wrong = "Message-ID: <fixture@example.test>\r\nFrom: other@example.test\r\n\r\n";
        let date = "02-Dec-2026 09:30:00 +0000";
        let first = fetch(99, wrong, "MESSAGE-ID FROM", date);
        let second = fetch(100, raw, "MESSAGE-ID FROM", date);
        let fixture = format!(
            "* LIST (\\HasNoChildren) \"/\" \"All Mail\"\r\n\
             * LIST (\\HasNoChildren \\All) \"/\" \"[Gmail]/Alle Nachrichten\"\r\na2 OK LIST\r\n\
             * 2 EXISTS\r\n* OK [UIDVALIDITY 84] UIDs valid\r\na3 OK [READ-ONLY] EXAMINE\r\n\
             * SEARCH 99 100\r\na4 OK SEARCH\r\n{first}{second}a5 OK FETCH\r\n"
        );
        let (mut client, log) = session_fixture(&fixture);
        let anchor = FollowupAnchor {
            message_id: "<fixture@example.test>".into(),
            original_timestamp: Some(1_796_203_800),
            recipients: vec![],
            original_senders: vec!["sender@example.test".into()],
        };
        assert_eq!(
            resolve_all_mail(&mut client, &anchor).unwrap(),
            Some(email_id(&folder_id("[Gmail]/Alle Nachrichten"), 84, 100))
        );
        assert!(String::from_utf8(log.lock().unwrap().clone())
            .unwrap()
            .contains(r#"EXAMINE "[Gmail]/Alle Nachrichten""#));
    }

    #[test]
    fn only_exact_thread_ids_from_known_recipients_count() {
        let anchor = FollowupAnchor {
            message_id: "<original@example.test>".into(),
            original_timestamp: Some(100),
            recipients: vec!["other@example.test".into()],
            original_senders: vec!["me@example.test".into()],
        };
        let matches = |text: &str| is_reply(text.as_bytes(), &anchor, "me@example.test");
        let long_tail = (0..25)
            .map(|i| format!(" <message{i}@example.test>"))
            .collect::<String>();
        assert!(matches(&format!(
            "From: other@example.test\r\nReferences: <original@example.test>{long_tail}\r\n\r\n"
        )));
        assert!(matches(
            "From: Other <other@example.test>\r\nIn-Reply-To: <original@example.test>\r\n\r\n"
        ));
        assert!(matches("From: Other <OTHER@example.test>\r\nReferences: <old@example.test> <original@example.test>\r\n\r\n"));
        assert!(!matches(
            "From: other@example.test\r\nSubject: Re: Hello\r\n\r\n"
        ));
        assert!(!matches(
            "From: other@example.test\r\nIn-Reply-To: <extra-original@example.test>\r\n\r\n"
        ));
        assert!(!matches(
            "From: me@example.test\r\nIn-Reply-To: <original@example.test>\r\n\r\n"
        ));
        assert!(!matches(
            "From: unknown@example.test\r\nReferences: <original@example.test>\r\n\r\n"
        ));
        assert!(!matches("From: other@example.test\r\nIn-Reply-To: <original@example.test>\r\nAuto-Submitted: auto-replied\r\n\r\n"));
    }
}
