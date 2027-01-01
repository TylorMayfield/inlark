//! Header-only, bounded subscription discovery. Never returns unsubscribe tokens.
use super::{
    because, email_id, folder_id, folder_name, folder_role, imap_session, mailbox_epoch, session,
    unsubscribe, GmailState, Result,
};
use mailparse::MailHeaderMap;
use serde::{Deserialize, Serialize};

pub const SCAN_LIMIT: u32 = 1000;
pub(super) const LIST_HEADERS: &str = "(UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT LIST-ID LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST DKIM-SIGNATURE AUTHENTICATION-RESULTS)]<0.32768>)";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Subscription {
    pub list_id: String,
    pub label: String,
    pub seen_at: i64,
    pub(crate) email_id: String,
    pub host: Option<String>,
    /// Sender address of the newest message, used to offer sender cleanup.
    #[serde(default)]
    pub sender: Option<String>,
    #[serde(default)]
    pub sender_name: Option<String>,
    /// Newest subject lines from this list, newest first.
    #[serde(default)]
    pub samples: Vec<Sample>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Sample {
    pub subject: String,
    pub at: i64,
}

const SAMPLES: usize = 3;

pub(super) fn clean(text: &str, max: usize) -> String {
    text.chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect::<String>()
        .trim()
        .to_owned()
}

fn sender_details(raw: &[u8]) -> (Option<String>, Option<String>, Option<String>) {
    let Ok((headers, _)) = mailparse::parse_headers(raw) else {
        return (None, None, None);
    };
    let subject = headers
        .get_first_value("Subject")
        .map(|v| clean(&v, 140))
        .filter(|v| !v.is_empty());
    let from = headers
        .get_first_value("From")
        .and_then(|v| mailparse::addrparse(&v).ok());
    let Some(mailparse::MailAddr::Single(info)) = from.as_ref().and_then(|a| a.first()) else {
        return (None, None, subject);
    };
    let addr = info.addr.trim().to_ascii_lowercase();
    let addr = (addr.len() <= 254 && addr.contains('@') && !addr.chars().any(char::is_control))
        .then_some(addr);
    let name = info
        .display_name
        .as_deref()
        .map(|n| clean(n, 96))
        .filter(|n| !n.is_empty());
    (addr, name, subject)
}

impl Subscription {
    pub fn same_source(&self, other: &Self) -> bool {
        self.email_id == other.email_id && self.list_id == other.list_id && self.host == other.host
    }
}

pub(super) fn list_identity(raw: &[u8]) -> Option<(String, String)> {
    if raw.len() >= 32768 || !(raw.ends_with(b"\r\n\r\n") || raw.ends_with(b"\n\n")) {
        return None;
    }
    let (headers, _) = mailparse::parse_headers(raw).ok()?;
    let vals = headers.get_all_headers("List-ID");
    let [field] = vals.as_slice() else {
        return None;
    };
    let val = field.get_value();
    let (label, rest) = val.trim().split_once('<')?;
    let key = rest.strip_suffix('>')?.to_ascii_lowercase();
    if key.len() > 253
        || !key.contains('.')
        || key.split('.').any(|part| {
            part.is_empty()
                || part.len() > 63
                || !part
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        })
    {
        return None;
    }
    let label: String = label
        .trim()
        .trim_matches('"')
        .chars()
        .filter(|c| !c.is_control())
        .take(96)
        .collect();
    Some((key.clone(), if label.is_empty() { key } else { label }))
}

pub fn checked_list_target(
    state: &GmailState,
    account: &str,
    entry: &Subscription,
) -> Result<reqwest::Url> {
    let host = entry
        .host
        .as_deref()
        .ok_or("No verified one-click action is available.")?;
    unsubscribe::checked_target_for(state, account, &entry.email_id, host, Some(&entry.list_id))
}

pub fn scan_subscriptions(state: &GmailState, account: &str) -> Result<Vec<Subscription>> {
    let creds = session(state, account)?;
    let mut imap = imap_session(&creds)?;
    let result = scan(&mut imap);
    let _ = imap.logout();
    result
}

fn scan<T: std::io::Read + std::io::Write>(
    imap: &mut imap::Session<T>,
) -> Result<Vec<Subscription>> {
    let names = imap
        .list(None, Some("*"))
        .map_err(because("Could not find Gmail All Mail."))?;
    let mut all = names.iter().filter(|n| {
        !n.attributes()
            .contains(&imap_proto::types::NameAttribute::NoSelect)
            && folder_role(n.name(), n.attributes()) == Some("archive")
    });
    let name = all
        .next()
        .filter(|_| all.next().is_none())
        .map_or("INBOX", |n| n.name());
    let folder = folder_id(name);
    folder_name(&folder)?;
    let mailbox = imap
        .examine(name)
        .map_err(because("Could not open the Gmail mailbox for scanning."))?;
    let epoch = mailbox_epoch(&mailbox)?;
    if mailbox.exists == 0 {
        return Ok(vec![]);
    }
    let start = mailbox.exists.saturating_sub(SCAN_LIMIT - 1).max(1);
    let rows = imap
        .fetch(format!("{start}:{}", mailbox.exists), LIST_HEADERS)
        .map_err(because("Could not scan recent Gmail headers."))?;
    let mut found = std::collections::BTreeMap::<String, Subscription>::new();
    let mut rows: Vec<_> = rows
        .iter()
        .filter(|row| (start..=mailbox.exists).contains(&row.message))
        .collect();
    rows.sort_unstable_by_key(|row| std::cmp::Reverse(row.message));
    for row in rows {
        if row
            .flags()
            .iter()
            .any(|flag| matches!(flag, imap::types::Flag::Draft))
        {
            continue;
        }
        let (Some(raw), Some(uid), Some(seen)) = (row.header(), row.uid, row.internal_date())
        else {
            continue;
        };
        let Some((list_id, label)) = list_identity(raw) else {
            continue;
        };
        let host = unsubscribe::list_destination(raw, true)
            .and_then(|url| url.host_str().map(str::to_owned));
        let (sender, sender_name, subject) = sender_details(raw);
        let next = Subscription {
            list_id: list_id.clone(),
            label,
            seen_at: seen.timestamp(),
            email_id: email_id(&folder, epoch, uid),
            host,
            sender,
            sender_name,
            samples: vec![],
        };
        let sample = subject.map(|subject| Sample {
            subject,
            at: seen.timestamp(),
        });
        let entry = found.entry(list_id).or_insert_with(|| next.clone());
        if next.seen_at > entry.seen_at {
            let samples = std::mem::take(&mut entry.samples);
            *entry = Subscription { samples, ..next };
        }
        if let Some(sample) = sample {
            if entry.samples.len() < SAMPLES
                && !entry.samples.iter().any(|s| s.subject == sample.subject)
            {
                entry.samples.push(sample);
                entry.samples.sort_by_key(|s| std::cmp::Reverse(s.at));
            }
        }
    }
    // Only lists with a verified one-click unsubscribe are actionable.
    Ok(found.into_values().filter(|s| s.host.is_some()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requires_unambiguous_list_id_and_header_boundary() {
        assert_eq!(
            list_identity(b"List-ID: Weekly Picks <news.Picks.com>\r\n\r\n"),
            Some(("news.picks.com".into(), "Weekly Picks".into()))
        );
        assert!(
            list_identity(b"List-ID: <n.example.com>\r\nList-ID: <n2.example.com>\r\n\r\n")
                .is_none()
        );
        assert!(list_identity(b"List-ID: <n.example.com>\r\n").is_none());
    }
    #[test]
    fn discovers_distinct_newest_lists_read_only_and_never_returns_tokens() {
        use super::super::tests::ScriptedImap;
        let raw = |label: &str, id: &str, signed_id: bool| {
            format!("From: Sender <news@sender.com>\r\nSubject: Hello {label}\r\nList-ID: {label} <{id}>\r\nList-Unsubscribe: <https://sender.com/u?private=token>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\nAuthentication-Results: mx.google.com; dkim=pass header.i=@sender.com header.s=key header.b=12345678\r\nDKIM-Signature: v=1; d=sender.com; s=key; h=from:list-unsubscribe:list-unsubscribe-post{}; b=123456789012\r\n\r\n", if signed_id {":list-id"} else {""})
        };
        let row = |seq: u32, uid: u32, day: usize, flags: &str, header: String| {
            format!("* {seq} FETCH (UID {uid} FLAGS ({flags}) INTERNALDATE \"{:02}-Dec-2026 09:31:00 +0000\" BODY[HEADER.FIELDS (FROM SUBJECT LIST-ID LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST DKIM-SIGNATURE AUTHENTICATION-RESULTS)]<0> {{{}}}\r\n{} RFC822.SIZE 100)\r\n",
                day, header.len(), header)
        };
        let script = format!("* OK Offline IMAP fixture\r\na1 OK Logged in\r\n* LIST (\\All) \"/\" \"[Gmail]/Archive local\"\r\na2 OK LIST\r\n* 1203 EXISTS\r\n* OK [UIDVALIDITY 42] UIDs valid\r\na3 OK EXAMINE\r\n{}{}{}{}a4 OK FETCH\r\n",
            row(1199, 50, 1, "", raw("Older","news.sender.com",true)),
            row(1201, 52, 2, "", raw("Latest","news.sender.com",true)),
            row(1202, 53, 2, "", raw("Unsigned ID","other.sender.com",false)),
            row(1203, 54, 2, "\\Draft", raw("Draft","draft.sender.com",true)));
        let wire = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let mut client = imap::Client::new(ScriptedImap {
            responses: std::io::Cursor::new(script.into_bytes()),
            requests: wire.clone(),
        });
        client.read_greeting().unwrap();
        let mut session = client
            .login("tester@example.test", "test-only-password")
            .ok()
            .unwrap();
        let entries = scan(&mut session).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].label, "Latest");
        assert_eq!(entries[0].host.as_deref(), Some("sender.com"));
        assert_eq!(entries[0].sender.as_deref(), Some("news@sender.com"));
        assert_eq!(entries[0].samples.len(), 2);
        assert!(!serde_json::to_string(&entries)
            .unwrap()
            .contains("private=token"));
        let commands = String::from_utf8(wire.lock().unwrap().clone()).unwrap();
        assert!(commands.contains("EXAMINE \"[Gmail]/Archive local\""));
        assert!(commands.contains("FETCH 204:1203"));
        assert!(commands.contains("BODY.PEEK[HEADER.FIELDS (FROM SUBJECT LIST-ID"));
        assert!(!commands.contains(" STORE "));
    }
}
