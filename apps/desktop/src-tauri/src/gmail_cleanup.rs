//! Opt-in Inbox retention. The only mutation is UID MOVE to Gmail's advertised Trash.
use super::{folder_role, imap_session, mailbox_epoch, session, GmailState, Result};
use chrono::{DateTime, FixedOffset, Utc};
use imap_proto::{
    parser::parse_response,
    types::{AttributeValue, NameAttribute, Response},
};
use mailparse::{MailAddr, MailHeaderMap};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    io::{Read, Write},
    sync::Arc,
};

pub const MAX_CLEANUP_RULES: usize = 12;
const MAX_CANDIDATES: usize = 240;
const MAX_MOVES: usize = 25;
const DAY: i64 = 86_400;

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CleanupRule {
    pub sender: String,
    pub days: u16,
    pub keep_unread: bool,
    pub created_at: i64,
}

pub fn cleanup_sender(input: &str) -> Option<String> {
    let input = input.trim();
    // Restrict an automatic destructive rule to an ordinary, full address.
    let (local, domain) = input.split_once('@')?;
    if input.len() > 254
        || local.len() > 64
        || local.is_empty()
        || !domain.contains('.')
        || !local
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".!#$%&'+-/=?^_`{|}~".contains(&b))
        || !domain.split('.').all(|s| {
            !s.is_empty()
                && !s.starts_with('-')
                && !s.ends_with('-')
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        || input.parse::<lettre::Address>().is_err()
    {
        return None;
    }
    Some(input.to_ascii_lowercase())
}

impl CleanupRule {
    pub fn valid(&self) -> bool {
        self.created_at > 0
            && (1..=365).contains(&self.days)
            && cleanup_sender(&self.sender).as_ref() == Some(&self.sender)
    }

    fn cutoff(&self, now: i64) -> i64 {
        now.saturating_sub(i64::from(self.days) * DAY)
    }

    fn matches(&self, sender: &str, received: i64, seen: bool, now: i64) -> bool {
        self.sender.eq_ignore_ascii_case(sender)
            && received > self.created_at
            && received <= self.cutoff(now)
            && (!self.keep_unread || seen)
    }
}

fn imap_date(timestamp: i64) -> Option<String> {
    Some(
        DateTime::<Utc>::from_timestamp(timestamp, 0)?
            .format("%d-%b-%Y")
            .to_string(),
    )
}

fn exact_from(bytes: &[u8]) -> Option<String> {
    if bytes.len() >= 8192 || !bytes.ends_with(b"\r\n\r\n") {
        return None;
    }
    let (headers, _) = mailparse::parse_headers(bytes).ok()?;
    let values = headers.get_all_values("From");
    let [header] = values.as_slice() else {
        return None;
    };
    let addresses = mailparse::addrparse(header).ok()?.into_inner();
    let [MailAddr::Single(address)] = addresses.as_slice() else {
        return None;
    };
    cleanup_sender(&address.addr)
}

fn uid_set(uids: impl IntoIterator<Item = u32>) -> String {
    uids.into_iter()
        .map(|u| u.to_string())
        .collect::<Vec<_>>()
        .join(",")
}

fn plan<T: Read + Write>(
    imap: &mut imap::Session<T>,
    rules: &[&CleanupRule],
    reserved: &HashSet<u64>,
    now: i64,
) -> Result<Vec<(u32, u64)>> {
    let mut candidates = HashSet::new();
    for rule in rules {
        // IMAP search compares day-level server dates. Add timezone slack, then
        // use exact server INTERNALDATE, never a sender-controlled Date header.
        let floor =
            imap_date(rule.created_at.saturating_sub(2 * DAY)).ok_or("Invalid cleanup date.")?;
        let ceiling =
            imap_date(rule.cutoff(now).saturating_add(2 * DAY)).ok_or("Invalid cleanup date.")?;
        let seen = if rule.keep_unread { " SEEN" } else { "" };
        let filter = format!(
            r#"FROM "{}" SINCE {floor} BEFORE {ceiling} UNFLAGGED UNDRAFT UNDELETED{seen}"#,
            rule.sender
        );
        let found = imap
            .uid_search(filter)
            .map_err(|_| "Gmail could not search for cleanup candidates.")?;
        candidates.extend(found.into_iter().filter(|&u| u > 0));
        if candidates.len() > MAX_CANDIDATES {
            return Err("Too many matches to clean up safely; no mail was moved.");
        }
    }
    let mut uids: Vec<_> = candidates.iter().copied().collect();
    uids.sort_unstable();
    let mut selected = BTreeMap::new();
    for batch in uids.chunks(40) {
        let set = uid_set(batch.iter().copied());
        let response = imap.run_command_and_read_response(
            format!("UID FETCH {set} (UID FLAGS INTERNALDATE X-GM-MSGID X-GM-LABELS BODY.PEEK[HEADER.FIELDS (FROM)]<0.8192>)"),
        ).map_err(|_| "Gmail could not verify cleanup candidate headers.")?;
        let mut input = response.as_slice();
        while !input.is_empty() {
            let (rest, row) = parse_response(input)
                .map_err(|_| "Gmail returned unreadable cleanup candidate headers.")?;
            input = rest;
            let Response::Fetch(_, attrs) = row else {
                continue;
            };
            let mut uid = None;
            let mut id = None;
            let mut date = None;
            let mut flags = None;
            let mut labels = None;
            let mut header = None;
            for attr in &attrs {
                match attr {
                    AttributeValue::Uid(u) => uid = Some(*u),
                    AttributeValue::GmailMsgId(m) => id = Some(*m),
                    AttributeValue::GmailLabels(values) => labels = Some(values),
                    AttributeValue::Flags(values) => flags = Some(values),
                    AttributeValue::InternalDate(value) => {
                        date =
                            DateTime::<FixedOffset>::parse_from_str(value, "%d-%b-%Y %H:%M:%S %z")
                                .ok()
                    }
                    AttributeValue::BodySection {
                        section: Some(_),
                        data: Some(data),
                        ..
                    } => header = exact_from(data),
                    _ => {}
                }
            }
            let (Some(uid), Some(id), Some(date), Some(flags), Some(labels), Some(sender)) =
                (uid, id, date, flags, labels, header)
            else {
                continue;
            };
            if id == 0 || reserved.contains(&id) || !batch.contains(&uid) {
                continue;
            }
            if flags.iter().any(|f| {
                ["\\Flagged", "\\Draft", "\\Deleted"]
                    .iter()
                    .any(|p| f.eq_ignore_ascii_case(p))
            }) || labels.iter().any(|l| {
                ["\\Sent", "\\Draft", "\\Drafts", "\\Trash", "\\Spam"]
                    .iter()
                    .any(|p| l.eq_ignore_ascii_case(p))
            }) {
                continue;
            }
            let seen = flags.iter().any(|f| f.eq_ignore_ascii_case("\\Seen"));
            if rules
                .iter()
                .any(|rule| rule.matches(&sender, date.timestamp(), seen, now))
            {
                if selected.insert(uid, id).is_some() {
                    return Err("Gmail returned ambiguous cleanup candidates. No mail was moved.");
                }
            }
        }
    }
    let mut unique_ids = HashSet::new();
    Ok(selected
        .into_iter()
        .filter(|(_, id)| unique_ids.insert(*id))
        .take(MAX_MOVES)
        .collect())
}

fn apply<T: Read + Write>(
    imap: &mut imap::Session<T>,
    rules: &[&CleanupRule],
    reserved: &HashSet<u64>,
    now: i64,
    commit: impl FnOnce(&mut imap::Session<T>, &[(u32, u64)], &str) -> Result<()>,
) -> Result<usize> {
    let capabilities = imap
        .capabilities()
        .map_err(|_| "Could not verify Gmail's Trash support.")?;
    if !capabilities.has_str("MOVE") || !capabilities.has_str("X-GM-EXT-1") {
        return Err("Gmail did not advertise safe Trash moves. No mail was moved.");
    }
    let folders = imap
        .list(None, Some("*"))
        .map_err(|_| "Could not locate Gmail Trash.")?;
    let mut trash = folders.iter().filter(|f| {
        !f.attributes().contains(&NameAttribute::NoSelect)
            && folder_role(f.name(), f.attributes()) == Some("trash")
            && !f.name().is_empty()
            && f.name().len() <= 256
            && !f.name().chars().any(char::is_control)
    });
    let destination = trash
        .next()
        .map(|f| f.name().to_owned())
        .ok_or("Gmail Trash is not available.")?;
    if trash.next().is_some() {
        return Err("Gmail advertised multiple Trash folders. No mail was moved.");
    }
    let mailbox = imap
        .select("INBOX")
        .map_err(|_| "Could not open Gmail Inbox for cleanup.")?;
    mailbox_epoch(&mailbox)?;
    if mailbox.is_read_only {
        return Err("Gmail Inbox is read-only. No mail was moved.");
    }
    let targets = plan(imap, rules, reserved, now)?;
    if targets.is_empty() {
        return Ok(0);
    }
    commit(imap, &targets, &destination)?;
    Ok(targets.len())
}

pub fn run_cleanup(
    state: &GmailState,
    account: &str,
    rules: &[CleanupRule],
    reserved: &HashSet<u64>,
    now: i64,
    reserve: impl FnOnce(Vec<u64>) -> Result<()>,
) -> Result<usize> {
    if rules.len() > MAX_CLEANUP_RULES || rules.iter().any(|r| !r.valid()) {
        return Err("Cleanup rules could not be verified. No mail was moved.");
    }
    let mature: Vec<_> = rules
        .iter()
        .filter(|r| r.cutoff(now) > r.created_at)
        .collect();
    if mature.is_empty() {
        return Ok(0);
    }
    let credentials = session(state, account)?;
    let mut imap = imap_session(&credentials)?;
    let result = apply(
        &mut imap,
        &mature,
        reserved,
        now,
        |imap, targets, destination| {
            let slot = state.0.lock().map_err(|_| "Gmail session unavailable.")?;
            if !slot
                .credentials
                .get(&credentials.account_id)
                .is_some_and(|active| Arc::ptr_eq(active, &credentials))
            {
                return Err("Gmail account changed. No mail was moved.");
            }
            // Record candidates BEFORE submitting MOVE. Restored mail and a request
            // with an unknown delivery result are never automatically moved again.
            reserve(targets.iter().map(|(_, id)| *id).collect())?;
            let set = uid_set(targets.iter().map(|(uid, _)| *uid));
            imap.uid_mv(&set, destination).map_err(|_| "Gmail did not confirm the move. Check Inbox and Trash; those messages will not be retried automatically.")
        },
    );
    if result.is_ok() {
        let _ = imap.logout();
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io, sync::Mutex};

    fn stamp(iso: &str) -> i64 {
        DateTime::parse_from_rfc3339(iso).unwrap().timestamp()
    }
    fn rule(keep_unread: bool) -> CleanupRule {
        CleanupRule {
            sender: "shipment-tracking@amazon.com".into(),
            days: 3,
            keep_unread,
            created_at: stamp("2026-12-02T00:00:00Z"),
        }
    }

    #[test]
    fn validates_single_addresses_and_exact_receipt_age() {
        let now = stamp("2026-12-08T00:00:00Z");
        let r = rule(false);
        assert_eq!(
            cleanup_sender(" Shipment-Tracking@Amazon.COM ").as_deref(),
            Some(r.sender.as_str())
        );
        for input in [
            "@amazon.com",
            "*@amazon.com",
            "amazon.com",
            "name <s@amazon.com>",
            "x@a.com\r\ny@b.com",
            "x@amazon.com, y@example.com",
        ] {
            assert!(cleanup_sender(input).is_none(), "{input}");
        }
        assert!(r.matches(&r.sender, now - 3 * DAY, false, now));
        assert!(!r.matches(&r.sender, now - 3 * DAY + 1, true, now));
        assert!(!r.matches(&r.sender, r.created_at, true, now));
        assert!(!r.matches(
            "shipment-tracking@amazon.com.example",
            now - 3 * DAY,
            true,
            now
        ));
        assert!(!rule(true).matches(&r.sender, now - 3 * DAY, false, now));
        assert!(exact_from(b"From: X <x@a.com>\r\nFrom: Y <y@b.com>\r\n\r\n").is_none());
        assert!(exact_from(b"From: x@a.com, y@b.com\r\n\r\n").is_none());
        assert!(exact_from(b"From: x@a.com").is_none());
    }

    struct Fixture(io::Cursor<Vec<u8>>, Arc<Mutex<Vec<u8>>>);
    impl Read for Fixture {
        fn read(&mut self, dst: &mut [u8]) -> io::Result<usize> {
            self.0.read(dst)
        }
    }
    impl Write for Fixture {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.1.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    fn fixture(responses: &str) -> (imap::Session<Fixture>, Arc<Mutex<Vec<u8>>>) {
        let wire = Arc::new(Mutex::new(Vec::new()));
        let mut imap = imap::Client::new(Fixture(
            io::Cursor::new(format!("* OK Fixture\r\na1 OK LOGIN\r\n{responses}").into_bytes()),
            wire.clone(),
        ));
        imap.read_greeting().unwrap();
        (
            imap.login("local@example.test", "fixture").ok().unwrap(),
            wire,
        )
    }

    #[test]
    fn only_eligible_inbox_uid_moves_to_localized_trash_once() {
        let mut response = concat!(
            "* CAPABILITY IMAP4rev1 MOVE X-GM-EXT-1\r\na2 OK CAPABILITY\r\n",
            "* LIST (\\HasNoChildren \\Trash) \"/\" \"[Gmail]/Corbeille\"\r\na3 OK LIST\r\n",
            "* 7 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na4 OK [READ-WRITE] SELECT\r\n",
            "* SEARCH 40 41 42 43 44 45 46\r\na5 OK SEARCH\r\n"
        )
        .to_owned();
        for uid in 40..=46 {
            let sender = if uid == 41 {
                "shipment-tracking@amazon.com.example"
            } else {
                "shipment-tracking@amazon.com"
            };
            let header = format!("From: Shipping <{sender}>\r\n\r\n");
            let date = if uid == 42 {
                "06-Dec-2026"
            } else if uid == 45 {
                "01-Dec-2026"
            } else {
                "04-Dec-2026"
            };
            let flags = if uid == 43 {
                "\\Seen \\Flagged"
            } else {
                "\\Seen"
            };
            let mail_labels = if uid == 46 {
                "\\Inbox \\Sent"
            } else {
                "\\Inbox"
            };
            response.push_str(&format!("* {} FETCH (UID {uid} FLAGS ({flags}) INTERNALDATE \"{date} 00:00:00 +0000\" X-GM-MSGID {} X-GM-LABELS ({mail_labels}) BODY[HEADER.FIELDS (FROM)]<0> {{{}}}\r\n{header})\r\n", uid - 39, 3000 + uid, header.len()));
        }
        response.push_str("a6 OK FETCH\r\n* 1 EXPUNGE\r\na7 OK MOVE\r\n");
        let (mut imap, wire) = fixture(&response);
        let outcome = apply(
            &mut imap,
            &[&rule(false)],
            &HashSet::from([3044]),
            stamp("2026-12-08T00:00:00Z"),
            |imap, targets, folder| {
                assert_eq!(targets, &[(40, 3040)]);
                assert_eq!(folder, "[Gmail]/Corbeille");
                imap.uid_mv(uid_set(targets.iter().map(|(uid, _)| *uid)), folder)
                    .map_err(|_| "fixture MOVE")
            },
        );
        assert_eq!(outcome, Ok(1));
        let sent = String::from_utf8(wire.lock().unwrap().clone()).unwrap();
        assert!(
            sent.contains(r#"UID MOVE 40 "[Gmail]/Corbeille""#),
            "{sent}"
        );
        assert_eq!(sent.matches("UID MOVE ").count(), 1);
        for forbidden in ["UID STORE", "UID COPY", "UID EXPUNGE", " BODY[]"] {
            assert!(!sent.contains(forbidden));
        }
    }

    #[test]
    fn never_falls_back_when_server_does_not_advertise_move() {
        let (mut imap, wire) = fixture("* CAPABILITY IMAP4rev1 X-GM-EXT-1\r\na2 OK CAPABILITY\r\n");
        let outcome = apply(
            &mut imap,
            &[&rule(false)],
            &HashSet::new(),
            stamp("2026-12-08T00:00:00Z"),
            |_, _, _| panic!("must not mutate"),
        );
        assert!(outcome.is_err());
        assert!(!String::from_utf8_lossy(&wire.lock().unwrap()).contains("UID MOVE"));
    }
}
