//! Who fills the Inbox, and clearing one sender out of it.
//! Nothing here deletes mail: archiving moves it to All Mail.
use super::{
    because,
    cleanup::{candidates, cleanup_sender, exact_sender, imap_date, uid_set, DAY},
    gmail_actions::archive_found,
    mailbox_epoch, pool, session,
    subscriptions::clean,
    summary, Cleared, GmailState, Result, SmartCategory, HEADERS,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    io::{Read, Write},
};

pub const MAX_KEPT_OUT: usize = 200;
/// The newest Inbox mail that is counted.
const COUNTED: u32 = 20_000;
const PER_READ: u32 = 2_000;
/// Fewer emails than this don't fill anything.
const FEWEST: u32 = 3;
const LISTED: usize = 50;
/// Newest emails read from each sender, to tell what they are and find an unsubscribe action.
const SAMPLED: usize = 3;
const MAX_TICK: usize = 200;
const COUNT_FIELDS: &str = "(UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM)]<0.8192>)";

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sender {
    pub address: String,
    pub name: Option<String>,
    /// Emails in the Inbox, without starred ones, which always stay.
    pub total: u32,
    pub unread: u32,
    pub latest_at: i64,
    /// The email whose verified unsubscribe action `host` answers.
    pub email_id: Option<String>,
    pub host: Option<String>,
}

/// A sender whose new mail is archived as it arrives.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeptOut {
    pub sender: String,
    /// Mail that arrived before this is left alone.
    pub since: i64,
}

impl KeptOut {
    pub fn valid(&self) -> bool {
        self.since > 0 && cleanup_sender(&self.sender).as_ref() == Some(&self.sender)
    }
}

/// The automated senders with the most mail in the Inbox, or just the one asked about.
pub fn scan_senders(state: &GmailState, account: &str, only: Option<&str>) -> Result<Vec<Sender>> {
    let only = only.map(exact).transpose()?;
    let own = session(state, account)?.username.to_ascii_lowercase();
    pool::with_session(state, account, |imap| scan(imap, only.as_deref(), &own))
}

fn exact(sender: &str) -> Result<String> {
    cleanup_sender(sender).ok_or("This sender’s address can’t be cleared out.")
}

#[derive(Default)]
struct Tally {
    name: Option<String>,
    total: u32,
    unread: u32,
    latest_at: i64,
    uids: Vec<u32>,
}

fn scan<T: Read + Write>(
    imap: &mut imap::Session<T>,
    only: Option<&str>,
    own: &str,
) -> Result<Vec<Sender>> {
    let mailbox = imap
        .examine("INBOX")
        .map_err(because("Gmail could not open your inbox."))?;
    let validity = mailbox_epoch(&mailbox)?;
    let mut tallies = HashMap::<String, Tally>::new();
    let mut count = |rows: &imap::types::Fetches| {
        for row in rows.iter() {
            use imap::types::Flag;
            let (Some(uid), Some((address, name))) = (row.uid, row.header().and_then(exact_sender))
            else {
                continue;
            };
            let has = |flag| row.flags().contains(&flag);
            if address == own
                || only.is_some_and(|sender| sender != address)
                || has(Flag::Flagged)
                || has(Flag::Draft)
                || has(Flag::Deleted)
            {
                continue;
            }
            let at = row.internal_date().map_or(0, |date| date.timestamp());
            let tally = tallies.entry(address).or_default();
            tally.total += 1;
            tally.unread += u32::from(!has(Flag::Seen));
            tally.uids.push(uid);
            if at >= tally.latest_at {
                tally.latest_at = at;
                tally.name = name.map(|name| clean(&name, 96)).filter(|n| !n.is_empty());
            }
        }
    };
    const UNREADABLE: &str = "Gmail could not read who your inbox is from.";
    if let Some(sender) = only {
        let mut uids: Vec<_> = imap
            .uid_search(format!(r#"FROM "{sender}" UNFLAGGED UNDRAFT UNDELETED"#))
            .map_err(because(UNREADABLE))?
            .into_iter()
            .collect();
        uids.sort_unstable();
        for batch in uids.chunks(500) {
            let rows = imap
                .uid_fetch(uid_set(batch.iter().copied()), COUNT_FIELDS)
                .map_err(because(UNREADABLE))?;
            count(&rows);
        }
    } else {
        let first = mailbox.exists.saturating_sub(COUNTED - 1).max(1);
        let mut end = mailbox.exists;
        while end >= first {
            let start = end.saturating_sub(PER_READ - 1).max(first);
            let rows = imap
                .fetch(format!("{start}:{end}"), COUNT_FIELDS)
                .map_err(because(UNREADABLE))?;
            count(&rows);
            end = start - 1;
        }
    }

    let mut ranked: Vec<_> = tallies
        .into_iter()
        .filter(|(_, tally)| only.is_some() || tally.total >= FEWEST)
        .collect();
    ranked.sort_by(|(a, x), (b, y)| {
        (y.total, y.latest_at)
            .cmp(&(x.total, x.latest_at))
            .then_with(|| a.cmp(b))
    });
    // Some of these turn out to be people, who are not listed.
    ranked.truncate(LISTED * 2);
    for (_, tally) in &mut ranked {
        tally
            .uids
            .sort_unstable_by_key(|uid| std::cmp::Reverse(*uid));
        tally.uids.truncate(SAMPLED);
    }
    let sampled: Vec<_> = ranked.iter().flat_map(|(_, t)| t.uids.clone()).collect();
    let mut newest = HashMap::new();
    for batch in sampled.chunks(40) {
        let rows = imap
            .uid_fetch(uid_set(batch.iter().copied()), HEADERS)
            .map_err(because(UNREADABLE))?;
        for row in rows.iter() {
            if let Some(uid) = row.uid {
                newest.insert(uid, summary(row, &super::folder_id("INBOX"), validity)?);
            }
        }
    }
    Ok(ranked
        .into_iter()
        .filter_map(|(address, tally)| {
            let emails: Vec<_> = tally
                .uids
                .iter()
                .filter_map(|uid| newest.get(uid))
                .collect();
            if only.is_none()
                && emails
                    .iter()
                    .all(|email| email.smart_category == SmartCategory::People)
            {
                return None;
            }
            let offer = emails.iter().find_map(|email| {
                Some((email.id.clone(), email.unsubscribe.as_ref()?.host.clone()))
            });
            let (email_id, host) = offer.unzip();
            Some(Sender {
                address,
                name: tally.name,
                total: tally.total,
                unread: tally.unread,
                latest_at: tally.latest_at,
                email_id,
                host,
            })
        })
        .take(LISTED)
        .collect())
}

/// Archives everything the Inbox has from one address. Starred mail stays.
pub fn clear_sender(state: &GmailState, account: &str, sender: &str) -> Result<Cleared> {
    let sender = exact(sender)?;
    archive_found(
        state,
        account,
        |imap| from_sender(imap, &sender),
        |_| Ok(()),
    )
}

fn from_sender<T: Read + Write>(
    imap: &mut imap::Session<T>,
    sender: &str,
) -> Result<Vec<(u32, u64)>> {
    let found = imap
        .uid_search(format!(r#"FROM "{sender}" UNFLAGGED UNDRAFT UNDELETED"#))
        .map_err(because("Gmail could not find this sender’s mail."))?;
    // Gmail's search also finds addresses that only contain this one.
    verified(imap, found, |mail| mail.sender == sender)
}

fn verified<T: Read + Write>(
    imap: &mut imap::Session<T>,
    found: HashSet<u32>,
    mut accept: impl FnMut(&super::cleanup::Candidate) -> bool,
) -> Result<Vec<(u32, u64)>> {
    let mut uids: Vec<_> = found.into_iter().filter(|uid| *uid > 0).collect();
    uids.sort_unstable();
    let mut seen = HashSet::new();
    let mut targets = Vec::new();
    for batch in uids.chunks(200) {
        for mail in candidates(imap, batch)? {
            if accept(&mail) && seen.insert(mail.id) {
                targets.push((mail.uid, mail.id));
            }
        }
    }
    Ok(targets)
}

/// Archives new mail from senders that are kept out. `handled` mail was archived before, so
/// finding it in the Inbox again means someone put it back.
pub fn archive_kept_out(
    state: &GmailState,
    account: &str,
    kept_out: &[KeptOut],
    handled: &HashSet<u64>,
    reserve: impl FnOnce(&[(u32, u64)]) -> Result<()>,
) -> Result<usize> {
    if kept_out.len() > MAX_KEPT_OUT || kept_out.iter().any(|entry| !entry.valid()) {
        return Err("The senders kept out of your inbox could not be verified.");
    }
    if kept_out.is_empty() {
        return Ok(0);
    }
    let cleared = archive_found(
        state,
        account,
        |imap| arrived(imap, kept_out, handled),
        reserve,
    )?;
    Ok(cleared.receipt.map_or(0, |receipt| receipt.count()))
}

fn arrived<T: Read + Write>(
    imap: &mut imap::Session<T>,
    kept_out: &[KeptOut],
    handled: &HashSet<u64>,
) -> Result<Vec<(u32, u64)>> {
    let mut found = HashSet::new();
    for group in kept_out.chunks(20) {
        // Server dates have no time of day, so ask for more and check the exact time below.
        let since = group.iter().map(|entry| entry.since).min().unwrap_or(0);
        let since = imap_date(since.saturating_sub(2 * DAY)).ok_or("Invalid date.")?;
        let mut from = format!(r#"FROM "{}""#, group[0].sender);
        for entry in &group[1..] {
            from = format!(r#"OR FROM "{}" {from}"#, entry.sender);
        }
        found.extend(
            imap.uid_search(format!("SINCE {since} UNFLAGGED UNDRAFT UNDELETED {from}"))
                .map_err(because(
                    "Gmail could not look for new mail from these senders.",
                ))?,
        );
    }
    let mut targets = verified(imap, found, |mail| {
        !handled.contains(&mail.id)
            && kept_out
                .iter()
                .any(|entry| entry.sender == mail.sender && mail.received >= entry.since)
    })?;
    targets.truncate(MAX_TICK);
    Ok(targets)
}

#[cfg(test)]
mod tests {
    use super::super::tests::ScriptedImap;
    use super::*;
    use std::sync::{Arc, Mutex};

    fn session(script: &str) -> (imap::Session<ScriptedImap>, Arc<Mutex<Vec<u8>>>) {
        let wire = Arc::new(Mutex::new(Vec::new()));
        let mut client = imap::Client::new(ScriptedImap {
            responses: std::io::Cursor::new(
                format!("* OK Fixture\r\na1 OK LOGIN\r\n{script}").into_bytes(),
            ),
            requests: wire.clone(),
        });
        client.read_greeting().unwrap();
        (
            client.login("me@example.test", "fixture").ok().unwrap(),
            wire,
        )
    }
    fn sent(wire: &Arc<Mutex<Vec<u8>>>) -> String {
        String::from_utf8(wire.lock().unwrap().clone()).unwrap()
    }
    fn counted(seq: u32, uid: u32, flags: &str, from: &str) -> String {
        let header = format!("From: {from}\r\n\r\n");
        format!(
            "* {seq} FETCH (UID {uid} FLAGS ({flags}) INTERNALDATE \"{:02}-Dec-2026 09:00:00 +0000\" BODY[HEADER.FIELDS (FROM)]<0> {{{}}}\r\n{header})\r\n",
            seq, header.len()
        )
    }
    fn full(seq: u32, uid: u32, header: &str) -> String {
        format!(
            "* {seq} FETCH (UID {uid} FLAGS () INTERNALDATE \"{:02}-Dec-2026 09:00:00 +0000\" BODY[HEADER]<0> {{{}}}\r\n{header} RFC822.SIZE 100)\r\n",
            seq, header.len()
        )
    }
    fn candidate(uid: u32, id: u64, flags: &str, day: u32, from: &str) -> String {
        let header = format!("From: {from}\r\n\r\n");
        format!(
            "* {uid} FETCH (UID {uid} FLAGS ({flags}) INTERNALDATE \"{day:02}-Dec-2026 09:00:00 +0000\" X-GM-MSGID {id} X-GM-LABELS (\\Inbox) BODY[HEADER.FIELDS (FROM)]<0> {{{}}}\r\n{header})\r\n",
            header.len()
        )
    }

    #[test]
    fn ranks_automated_senders_by_inbox_mail_and_leaves_people_and_starred_mail_out() {
        let deals = "Daily Deals <Deals@shop.example>";
        let mut script = "* 13 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na2 OK EXAMINE\r\n".to_owned();
        for seq in 1..=4 {
            script += &counted(seq, 100 + seq, "", deals);
        }
        script += &counted(5, 105, "\\Seen \\Flagged", deals);
        for seq in 6..=8 {
            script += &counted(seq, 100 + seq, "\\Seen", "A Friend <friend@people.example>");
        }
        for seq in 9..=11 {
            let flags = if seq == 9 { "\\Seen" } else { "" };
            script += &counted(seq, 100 + seq, flags, "no-reply@bank.example");
        }
        script += &counted(12, 112, "", "Rare <rare@list.example>");
        script += &counted(13, 113, "", "Me <me@example.test>");
        script += "a3 OK FETCH\r\n";
        // The newest deal has no unsubscribe action, so the one before it is offered.
        script += &full(
            4,
            104,
            "From: deals@shop.example\r\nList-ID: <d.shop.example>\r\n\r\n",
        );
        script += &full(3, 103, "From: news@sender.com\r\nList-Unsubscribe: <https://sender.com/u?private=token>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\nAuthentication-Results: mx.google.com; dkim=pass header.i=@sender.com header.s=key header.b=12345678\r\nDKIM-Signature: v=1; d=sender.com; s=key; h=from:list-unsubscribe:list-unsubscribe-post; b=123456789012\r\n\r\n");
        script += &full(8, 108, "From: A Friend <friend@people.example>\r\n\r\n");
        script += &full(11, 111, "From: no-reply@bank.example\r\n\r\n");
        script += "a4 OK FETCH\r\n* SEARCH\r\na5 OK SEARCH\r\n";
        let (mut imap, wire) = session(&script);
        let senders = scan(&mut imap, None, "me@example.test").unwrap();
        assert_eq!(
            senders
                .iter()
                .map(|s| (s.address.as_str(), s.total, s.unread))
                .collect::<Vec<_>>(),
            [
                ("deals@shop.example", 4, 4),
                ("no-reply@bank.example", 3, 2)
            ]
        );
        assert_eq!(senders[0].name.as_deref(), Some("Daily Deals"));
        assert_eq!(senders[0].host.as_deref(), Some("sender.com"));
        assert_eq!(senders[0].email_id.as_deref(), Some("494e424f58-42-103"));
        assert_eq!(senders[1].host, None);
        assert!(!serde_json::to_string(&senders).unwrap().contains("token"));
        let commands = sent(&wire);
        assert!(commands.contains("EXAMINE \"INBOX\""), "{commands}");
        assert!(!commands.contains("STORE") && !commands.contains("SELECT"));
    }

    #[test]
    fn an_empty_inbox_has_no_senders() {
        let (mut imap, _) = session("* 0 EXISTS\r\n* OK [UIDVALIDITY 42]\r\na2 OK EXAMINE\r\n");
        assert_eq!(scan(&mut imap, None, "me@example.test"), Ok(vec![]));
    }

    #[test]
    fn one_sender_means_that_exact_address_and_never_starred_mail() {
        let script = format!(
            "* SEARCH 1 2 3\r\na2 OK SEARCH\r\n{}{}{}a3 OK FETCH\r\n",
            candidate(1, 901, "", 1, "deals@shop.example"),
            candidate(2, 902, "", 1, "more-deals@shop.example"),
            candidate(3, 903, "\\Flagged", 1, "deals@shop.example"),
        );
        let (mut imap, wire) = session(&script);
        assert_eq!(
            from_sender(&mut imap, "deals@shop.example"),
            Ok(vec![(1, 901)])
        );
        assert!(sent(&wire).contains(r#"FROM "deals@shop.example" UNFLAGGED"#));
        assert!(exact("*@shop.example").is_err());
    }

    #[test]
    fn keeps_out_only_new_mail_and_leaves_mail_that_was_put_back() {
        let since = 1_796_990_400; // 2026-12-11
        let entry = |sender: &str| KeptOut {
            sender: sender.into(),
            since,
        };
        let script = format!(
            "* SEARCH 1 2 3 4\r\na2 OK SEARCH\r\n{}{}{}{}a3 OK FETCH\r\n",
            candidate(1, 901, "", 10, "deals@shop.example"),
            candidate(2, 902, "", 12, "deals@shop.example"),
            candidate(3, 903, "", 12, "news@list.example"),
            candidate(4, 904, "", 13, "news@list.example"),
        );
        let (mut imap, wire) = session(&script);
        assert_eq!(
            arrived(
                &mut imap,
                &[entry("deals@shop.example"), entry("news@list.example")],
                &HashSet::from([903]),
            ),
            Ok(vec![(2, 902), (4, 904)])
        );
        assert!(sent(&wire).contains(
            r#"SINCE 09-Dec-2026 UNFLAGGED UNDRAFT UNDELETED OR FROM "news@list.example" FROM "deals@shop.example""#
        ), "{}", sent(&wire));
    }
}
