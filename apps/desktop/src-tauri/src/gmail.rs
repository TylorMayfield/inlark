//! Fixed Gmail endpoints, session-only credentials and bounded plain-text rendering.
#[path = "gmail_files.rs"]
mod files;
pub use files::{attachment_get, AttachmentBytes, OutboundAttachment};
#[path = "gmail_followup_mail.rs"]
mod followup_mail;
pub use followup_mail::{
    followup_has_reply, followup_metadata, followup_resolve, FollowupAnchor, FollowupMetadata,
};
use lettre::{
    message::{header, Mailbox as SmtpMailbox},
    transport::smtp::authentication::Credentials,
    Message, SmtpTransport, Transport,
};
use mailparse::{MailAddr, MailHeaderMap};
use native_tls::{TlsConnector, TlsStream};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    net::{TcpStream, ToSocketAddrs},
    sync::{Arc, Mutex},
    time::Duration,
};

#[path = "gmail_threads.rs"]
mod threads;
pub use threads::{conversation, Conversation};
mod gmail_actions;
pub use gmail_actions::{archive, set_read};
mod unsubscribe;
pub use unsubscribe::{
    checked_target as unsubscribe_target, resolve_public as unsubscribe_resolve,
    submit as unsubscribe_submit,
};

#[path = "gmail_cleanup.rs"]
mod cleanup;
pub use cleanup::{cleanup_sender, run_cleanup, CleanupRule, MAX_CLEANUP_RULES};

const USER_IDENTITY: &str = "gmail";
const IMAP_HOST: &str = "imap.gmail.com";
const SMTP_HOST: &str = "smtp.gmail.com";
const TIMEOUT: Duration = Duration::from_secs(20);
const HEADERS: &str = "(UID FLAGS INTERNALDATE BODY.PEEK[HEADER]<0.32768> RFC822.SIZE)";
const MAX_BODY: u32 = 1024 * 1024;
const MAX_QUERY_RESULTS: usize = 200_000;
type Result<T> = std::result::Result<T, &'static str>;
type Imap = imap::Session<TlsStream<TcpStream>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connected {
    accounts: Vec<Account>,
    primary_account_id: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    id: String,
    name: String,
    is_read_only: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folders {
    state: String,
    mailboxes: Vec<Folder>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Folder {
    id: String,
    name: String,
    parent_id: Option<String>,
    role: Option<&'static str>,
    sort_order: u32,
    total_emails: u32,
    unread_emails: u32,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Address {
    pub email: String,
    name: Option<String>,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum SmartCategory {
    People,
    Notifications,
    Newsletters,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Email {
    id: String,
    thread_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    thread_size: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sent: Option<bool>,
    subject: String,
    from: Vec<Address>,
    to: Vec<Address>,
    received_at: Option<String>,
    preview: String,
    has_attachment: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    attachments: Option<Vec<files::AttachmentInfo>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unsubscribe: Option<unsubscribe::UnsubscribeInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reply_to: Option<Vec<Address>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    references: Option<Vec<String>>,
    keywords: Value,
    mailbox_ids: Value,
    smart_category: SmartCategory,
    is_important: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    text_body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    html_body: Option<String>,
}
#[derive(Serialize)]
pub struct Page {
    position: u64,
    total: Option<u64>,
    emails: Vec<Email>,
}
#[derive(Serialize)]
pub struct Identity {
    id: &'static str,
    name: String,
    email: String,
}
#[derive(Serialize)]
#[serde(
    tag = "status",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum SendOutcome {
    Submitted {
        email_id: Option<String>,
        sent_copy: &'static str,
    },
    Rejected {
        reason: &'static str,
    },
    Uncertain {
        reason: &'static str,
    },
}

struct CredentialsOnly {
    account_id: String,
    username: String,
    password: String,
}
#[derive(Default)]
struct SessionSlot {
    generation: u64,
    credential: Option<Arc<CredentialsOnly>>,
}
#[derive(Clone, Default)]
pub struct GmailState(Arc<Mutex<SessionSlot>>);

fn valid_username(value: &str) -> bool {
    value.len() <= 254
        && !value.chars().any(|c| c.is_whitespace() || c.is_control())
        && value.parse::<lettre::Address>().is_ok()
}
fn app_password(password: &str) -> Result<String> {
    if password.len() > 64 {
        return Err("Enter a Google App Password, not your normal Google password.");
    }
    let value: String = password.chars().filter(|&c| c != ' ').collect();
    if value.len() != 16 || !value.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err("Enter the 16-character Google App Password, not your normal Google password.");
    }
    Ok(value)
}

fn imap_session(credentials: &CredentialsOnly) -> Result<Imap> {
    let tls = TlsConnector::new().map_err(|_| "Could not initialize trusted TLS certificates.")?;
    let addresses = (IMAP_HOST, 993)
        .to_socket_addrs()
        .map_err(|_| "Could not locate Gmail IMAP.")?;
    let tcp = addresses
        .take(3)
        .find_map(|addr| TcpStream::connect_timeout(&addr, Duration::from_secs(5)).ok())
        .ok_or("Could not reach Gmail IMAP.")?;
    tcp.set_read_timeout(Some(TIMEOUT))
        .map_err(|_| "Could not initialize Gmail IMAP.")?;
    tcp.set_write_timeout(Some(TIMEOUT))
        .map_err(|_| "Could not initialize Gmail IMAP.")?;
    let stream = tls
        .connect(IMAP_HOST, tcp)
        .map_err(|_| "Gmail's secure IMAP connection could not be verified.")?;
    let mut client = imap::Client::new(stream);
    client
        .read_greeting()
        .map_err(|_| "Gmail did not return an IMAP greeting.")?;
    client.login(&credentials.username, &credentials.password)
        .map_err(|_| "Gmail rejected IMAP sign-in. Check the email, App Password and your account's IMAP policy.")
}

fn account_key(username: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(username.to_lowercase().as_bytes());
    let suffix: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    format!("gmail-{suffix}")
}

fn session(state: &GmailState, account: &str) -> Result<Arc<CredentialsOnly>> {
    let credential = state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?
        .credential
        .clone()
        .ok_or("Connect your Gmail account first.")?;
    if credential.account_id != account {
        return Err("This Gmail account is not connected.");
    }
    Ok(credential)
}

pub fn require_account(state: &GmailState, account: &str) -> Result<()> {
    session(state, account).map(|_| ())
}

pub fn connect(state: &GmailState, username: String, password: String) -> Result<Connected> {
    let username = username.trim().to_owned();
    if !valid_username(&username) {
        return Err("Enter a valid Gmail or Google Workspace email address.");
    }
    let password = app_password(&password)?;
    let account_id = account_key(&username);
    let credential = Arc::new(CredentialsOnly {
        account_id: account_id.clone(),
        username: username.clone(),
        password,
    });
    let generation = {
        let mut slot = state
            .0
            .lock()
            .map_err(|_| "The Gmail session is unavailable.")?;
        slot.generation = slot.generation.wrapping_add(1);
        slot.credential = None;
        slot.generation
    };
    let mut provider = imap_session(&credential)?;
    provider
        .examine("INBOX")
        .map_err(|_| "Gmail authenticated, but the Inbox is unavailable.")?;
    let _ = provider.logout();
    let mut slot = state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?;
    if generation != slot.generation {
        return Err("The Gmail sign-in was replaced or canceled.");
    }
    slot.credential = Some(credential);
    Ok(Connected {
        accounts: vec![Account {
            id: account_id.clone(),
            name: username,
            is_read_only: false,
        }],
        primary_account_id: account_id,
    })
}

pub fn disconnect(state: &GmailState) -> Result<()> {
    let mut slot = state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?;
    slot.generation = slot.generation.wrapping_add(1);
    slot.credential = None;
    Ok(())
}

fn folder_id(name: &str) -> String {
    name.as_bytes().iter().map(|b| format!("{b:02x}")).collect()
}
fn folder_name(id: &str) -> Result<String> {
    if id.len() < 2 || id.len() > 512 || !id.len().is_multiple_of(2) || !id.is_ascii() {
        return Err("Invalid Gmail folder.");
    }
    let mut bytes = Vec::new();
    for pos in (0..id.len()).step_by(2) {
        bytes.push(u8::from_str_radix(&id[pos..pos + 2], 16).map_err(|_| "Invalid Gmail folder.")?);
    }
    let name = String::from_utf8(bytes).map_err(|_| "Invalid Gmail folder.")?;
    if name.chars().any(char::is_control) || folder_id(&name) != id {
        return Err("Invalid Gmail folder.");
    }
    Ok(name)
}
fn email_id(folder_id: &str, validity: u32, uid: u32) -> String {
    format!("{folder_id}-{validity}-{uid}")
}
fn email_location(id: &str) -> Result<(&str, String, u32, u32)> {
    let mut parts = id.split('-');
    let folder = parts.next().ok_or("Invalid Gmail message.")?;
    let number = |part: Option<&str>| {
        part.and_then(|p| p.parse::<u32>().ok())
            .filter(|i| *i > 0)
            .ok_or("Invalid Gmail message.")
    };
    let validity = number(parts.next())?;
    let uid = number(parts.next())?;
    if parts.next().is_some() {
        return Err("Invalid Gmail message.");
    }
    Ok((folder, folder_name(folder)?, validity, uid))
}
fn folder_role(
    name: &str,
    attributes: &[imap_proto::types::NameAttribute<'_>],
) -> Option<&'static str> {
    if name.eq_ignore_ascii_case("INBOX") {
        return Some("inbox");
    }
    // Gmail advertises RFC 6154 special-use flags, even for localized display names.
    use imap_proto::types::NameAttribute;
    for attribute in attributes {
        match attribute {
            NameAttribute::All => return Some("archive"),
            NameAttribute::Sent => return Some("sent"),
            NameAttribute::Drafts => return Some("drafts"),
            NameAttribute::Trash => return Some("trash"),
            NameAttribute::Junk => return Some("junk"),
            NameAttribute::Flagged => return Some("flagged"),
            _ => {}
        }
        if let imap_proto::types::NameAttribute::Extension(flag) = attribute {
            for (wire, role) in [
                ("\\Sent", "sent"),
                ("\\Drafts", "drafts"),
                ("\\Trash", "trash"),
                ("\\Junk", "junk"),
                ("\\All", "archive"),
                ("\\Flagged", "flagged"),
                ("\\Important", "important"),
            ] {
                if flag.eq_ignore_ascii_case(wire) {
                    return Some(role);
                }
            }
        }
    }
    None
}

pub fn mailboxes(state: &GmailState, account: &str) -> Result<Folders> {
    let creds = session(state, account)?;
    let mut imap = imap_session(&creds)?;
    let result = list_folders(&mut imap)?;
    let _ = imap.logout();
    Ok(result)
}

fn list_folders<T: std::io::Read + std::io::Write>(imap: &mut imap::Session<T>) -> Result<Folders> {
    let names = imap
        .list(None, Some("*"))
        .map_err(|_| "Gmail could not list folders.")?;
    let mut candidates: Vec<_> = names
        .iter()
        .filter(|n| {
            !n.attributes()
                .contains(&imap_proto::types::NameAttribute::NoSelect)
        })
        .filter(|n| n.name().len() <= 256 && !n.name().chars().any(char::is_control))
        .map(|n| {
            (
                n.name().to_owned(),
                folder_role(n.name(), n.attributes()),
                n.delimiter().map(String::from),
            )
        })
        .collect();
    if candidates.len() > 500 {
        return Err("This Gmail account exceeds the current folder limit.");
    }
    candidates.sort_by_key(|(name, role, _)| {
        (
            if *role == Some("inbox") { 0 } else { 1 },
            name.to_lowercase(),
        )
    });
    let known: std::collections::HashSet<_> =
        candidates.iter().map(|(n, _, _)| n.clone()).collect();
    let mut mailboxes = Vec::new();
    for (index, (raw, role, delimiter)) in candidates.into_iter().enumerate() {
        let parent_id = delimiter
            .as_deref()
            .and_then(|separator| raw.rsplit_once(separator))
            .filter(|(prefix, _)| known.contains(*prefix))
            .map(|(prefix, _)| folder_id(prefix));
        let (total_emails, unread_emails) = if role == Some("inbox") {
            imap.status(&raw, "(MESSAGES UNSEEN)")
                .map(|status| (status.exists, status.unseen.unwrap_or(0)))
                .unwrap_or_default()
        } else {
            (0, 0)
        };
        let name = raw
            .rsplit('/')
            .next()
            .unwrap_or(&raw)
            .chars()
            .take(256)
            .collect();
        mailboxes.push(Folder {
            id: folder_id(&raw),
            name,
            parent_id,
            role,
            sort_order: index as u32,
            total_emails,
            unread_emails,
        });
    }
    Ok(Folders {
        state: "gmail".into(),
        mailboxes,
    })
}

fn query_text(text: Option<&str>) -> Result<String> {
    match text.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok("ALL".into()),
        Some(text) if text.len() <= 400 && !text.chars().any(char::is_control) => Ok(format!(
            "CHARSET UTF-8 TEXT \"{}\"",
            text.replace('\\', "\\\\").replace('"', "\\\"")
        )),
        _ => Err("Search is limited to 400 bytes and cannot include control characters."),
    }
}
fn parsed_addresses(raw: Option<String>) -> Vec<Address> {
    raw.and_then(|v| mailparse::addrparse(&v).ok())
        .into_iter()
        .flat_map(|v| v.into_inner())
        .flat_map(|a| match a {
            MailAddr::Single(a) => vec![a],
            MailAddr::Group(g) => g.addrs,
        })
        .take(100)
        .map(|a| Address {
            email: a.addr.chars().take(384).collect(),
            name: a.display_name.map(|s| s.chars().take(256).collect()),
        })
        .collect()
}
fn flags(fetch: &imap::types::Fetch) -> Value {
    let mut keys = serde_json::Map::new();
    for (flag, name) in [
        (imap::types::Flag::Seen, "$seen"),
        (imap::types::Flag::Flagged, "$flagged"),
        (imap::types::Flag::Answered, "$answered"),
        (imap::types::Flag::Draft, "$draft"),
    ] {
        if fetch.flags().contains(&flag) {
            keys.insert(name.into(), Value::Bool(true));
        }
    }
    Value::Object(keys)
}
/// Use only bounded headers already fetched for the inbox. This is a local heuristic,
/// not Gmail's Primary/Updates/Promotions categorization and not proof of sender identity.
fn smart_category(
    headers: Option<&[mailparse::MailHeader<'_>]>,
    from: &[Address],
) -> SmartCategory {
    let header = |key| headers.and_then(|headers| headers.get_first_value(key));
    let has = |key| header(key).is_some_and(|value| !value.trim().is_empty());
    let token = |key| {
        header(key).map(|value| {
            value
                .split(';')
                .next()
                .unwrap_or_default()
                .trim()
                .to_ascii_lowercase()
        })
    };
    let precedence = token("Precedence");
    // A list identifier or explicit bulk/list precedence provides stronger evidence
    // than a no-reply sender, which newsletters and transactional messages share.
    if has("List-ID") || matches!(precedence.as_deref(), Some("bulk" | "list")) {
        return SmartCategory::Newsletters;
    }
    let machine_sender = from.iter().any(|sender| {
        let local = sender
            .email
            .split_once('@')
            .map(|(local, _)| local)
            .unwrap_or_default();
        let normalized: String = local
            .split('+')
            .next()
            .unwrap_or_default()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .map(|c| c.to_ascii_lowercase())
            .collect();
        matches!(
            normalized.as_str(),
            "noreply"
                | "donotreply"
                | "mailerdaemon"
                | "notifications"
                | "notification"
                | "postmaster"
                | "bounce"
                | "bounces"
        )
    });
    if machine_sender
        || token("Auto-Submitted").is_some_and(|value| !value.is_empty() && value != "no")
    {
        return SmartCategory::Notifications;
    }
    if has("List-Unsubscribe") || has("List-Unsubscribe-Post") {
        return SmartCategory::Newsletters;
    }
    SmartCategory::People
}

fn explicit_important(fetch: &imap::types::Fetch) -> bool {
    fetch.flags().iter().any(|flag| match flag {
        imap::types::Flag::Custom(value) => {
            value.eq_ignore_ascii_case("\\Important") || value.eq_ignore_ascii_case("$Important")
        }
        _ => false,
    })
}

/// Gmail's Important label is not a standard IMAP flag. Query it for just the
/// currently fetched UIDs, without loading bodies or mutating any labels.
fn gmail_important<T: std::io::Read + std::io::Write>(
    imap: &mut imap::Session<T>,
    uids: impl IntoIterator<Item = u32>,
) -> std::collections::HashSet<u32> {
    let sequence_set = uids
        .into_iter()
        .take(100)
        .map(|uid| uid.to_string())
        .collect::<Vec<_>>()
        .join(",");
    if sequence_set.is_empty() {
        return std::collections::HashSet::new();
    }
    // A failure here must not discard otherwise valid inbox rows. Retain any
    // importance flags the provider supplied with those rows.
    imap.uid_search(format!("UID {sequence_set} X-GM-RAW \"is:important\""))
        .unwrap_or_default()
}

fn summary(fetch: &imap::types::Fetch, folder: &str, validity: u32) -> Result<Email> {
    let uid = fetch.uid.ok_or("Gmail omitted a message identifier.")?;
    let id = email_id(folder, validity, uid);
    let headers = fetch
        .header()
        .and_then(|h| mailparse::parse_headers(h).ok().map(|(headers, _)| headers));
    let get = |key| headers.as_ref().and_then(|h| h.get_first_value(key));
    let from = parsed_addresses(get("From"));
    let smart_category = smart_category(headers.as_deref(), &from);
    Ok(Email {
        id: id.clone(),
        thread_id: id,
        thread_size: None,
        sent: None,
        subject: get("Subject")
            .unwrap_or_default()
            .chars()
            .take(1024)
            .collect(),
        from,
        to: parsed_addresses(get("To")),
        received_at: fetch.internal_date().map(|d| d.to_rfc3339()),
        preview: String::new(),
        has_attachment: false,
        attachments: None,
        unsubscribe: None,
        message_id: None,
        reply_to: None,
        references: None,
        keywords: flags(fetch),
        mailbox_ids: json!({(folder):true}),
        smart_category,
        is_important: explicit_important(fetch),
        text_body: None,
        html_body: None,
    })
}
fn mailbox_epoch(mailbox: &imap::types::Mailbox) -> Result<u32> {
    mailbox
        .uid_validity
        .filter(|&x| x > 0)
        .ok_or("Gmail omitted the mailbox UID validity.")
}
pub fn email_query(
    state: &GmailState,
    account: &str,
    folder: &str,
    position: u64,
    limit: u32,
    search: Option<&str>,
) -> Result<Page> {
    if !(1..=100).contains(&limit) || position > MAX_QUERY_RESULTS as u64 {
        return Err("Invalid Gmail page request.");
    }
    let folder_name = folder_name(folder)?;
    let search = query_text(search)?;
    let creds = session(state, account)?;
    let mut imap = imap_session(&creds)?;
    let page = if folder_name.eq_ignore_ascii_case("INBOX") {
        match threads::inbox_page(&mut imap, &folder_name, folder, position, limit, &search)? {
            Some(page) => page,
            None => read_page(&mut imap, &folder_name, folder, position, limit, &search)?,
        }
    } else {
        read_page(&mut imap, &folder_name, folder, position, limit, &search)?
    };
    let _ = imap.logout();
    Ok(page)
}

fn read_page<T: std::io::Read + std::io::Write>(
    imap: &mut imap::Session<T>,
    name: &str,
    folder: &str,
    position: u64,
    limit: u32,
    search: &str,
) -> Result<Page> {
    let mailbox = imap
        .examine(name)
        .map_err(|_| "Gmail could not open that folder.")?;
    let validity = mailbox_epoch(&mailbox)?;
    if search == "ALL" {
        let total = mailbox.exists;
        let end = total.saturating_sub(position as u32);
        if end == 0 {
            return Ok(Page {
                position,
                total: Some(total.into()),
                emails: vec![],
            });
        }
        let start = (end + 1).saturating_sub(limit).max(1);
        let fetches = imap
            .fetch(format!("{start}:{end}"), HEADERS)
            .map_err(|_| "Gmail could not read those message headers.")?;
        let mut rows: Vec<_> = fetches
            .iter()
            .filter(|f| f.uid.is_some() && (start..=end).contains(&f.message))
            .collect();
        rows.sort_unstable_by_key(|f| std::cmp::Reverse(f.message));
        let important = gmail_important(imap, rows.iter().filter_map(|f| f.uid));
        let emails = rows
            .into_iter()
            .map(|f| {
                let mut email = summary(f, folder, validity)?;
                email.is_important |= f.uid.is_some_and(|uid| important.contains(&uid));
                Ok(email)
            })
            .collect::<Result<_>>()?;
        return Ok(Page {
            position,
            total: Some(total.into()),
            emails,
        });
    }
    let hits = imap
        .uid_search(&search)
        .map_err(|_| "Gmail could not search that folder.")?;
    if hits.len() > MAX_QUERY_RESULTS {
        return Err("That folder search exceeds the current message limit.");
    }
    let mut ids: Vec<_> = hits.into_iter().collect();
    ids.sort_unstable_by(|a, b| b.cmp(a));
    let total = ids.len() as u64;
    let page: Vec<_> = ids
        .into_iter()
        .skip(position as usize)
        .take(limit as usize)
        .collect();
    if page.is_empty() {
        return Ok(Page {
            position,
            total: Some(total),
            emails: vec![],
        });
    }
    let seq = page
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let fetches = imap
        .uid_fetch(seq, HEADERS)
        .map_err(|_| "Gmail could not read those message headers.")?;
    let mut by_id = HashMap::new();
    for row in fetches.iter() {
        let m = summary(row, folder, validity)?;
        if let Some(uid) = row.uid {
            by_id.insert(uid, m);
        }
    }
    let important = gmail_important(
        imap,
        page.iter().copied().filter(|uid| by_id.contains_key(uid)),
    );
    let emails = page
        .iter()
        .filter_map(|uid| {
            by_id.remove(uid).map(|mut email| {
                email.is_important |= important.contains(uid);
                email
            })
        })
        .collect();
    Ok(Page {
        position,
        total: Some(total),
        emails,
    })
}
pub fn email_get(state: &GmailState, account: &str, id: &str) -> Result<Email> {
    let creds = session(state, account)?;
    let mut imap = imap_session(&creds)?;
    let result = read_email(&mut imap, id)?;
    let _ = imap.logout();
    Ok(result)
}

fn read_email<T: std::io::Read + std::io::Write>(
    imap: &mut imap::Session<T>,
    id: &str,
) -> Result<Email> {
    let (folder, name, validity, uid) = email_location(id)?;
    let mailbox = imap
        .examine(name)
        .map_err(|_| "Gmail could not open that folder.")?;
    if mailbox_epoch(&mailbox)? != validity {
        return Err("The Gmail folder changed; reload it before opening this message.");
    }
    let header = imap
        .uid_fetch(uid.to_string(), HEADERS)
        .map_err(|_| "Gmail could not open that message.")?;
    let result = header
        .iter()
        .find(|r| r.uid == Some(uid))
        .ok_or("This Gmail message is no longer available.")?;
    let mut m = summary(result, folder, validity)?;
    if let Some(raw_headers) = result.header() {
        m.unsubscribe = unsubscribe::info(raw_headers);
        if let Ok((headers, _)) = mailparse::parse_headers(raw_headers) {
            m.message_id = headers
                .get_first_value("Message-ID")
                .filter(|id| valid_message_id(id));
            m.reply_to = Some(parsed_addresses(headers.get_first_value("Reply-To")));
            m.references = Some(reference_ids(
                headers
                    .get_first_value("References")
                    .as_deref()
                    .unwrap_or(""),
            ));
        }
    }
    let parts = files::message_parts(imap, uid)?;
    let info = parts
        .0
        .into_iter()
        .map(|part| part.info)
        .collect::<Vec<_>>();
    m.has_attachment = !info.is_empty();
    m.attachments = Some(info);
    if let Some(part) = parts.1 {
        let is_html = part.subtype == "html";
        let text = files::read_text(imap, uid, &part)?;
        if is_html {
            m.html_body = Some(text);
        } else {
            m.text_body = Some(text);
        }
    }
    m.is_important |= gmail_important(imap, [uid]).contains(&uid);
    Ok(m)
}

pub fn identities(state: &GmailState, account: &str) -> Result<Vec<Identity>> {
    let creds = session(state, account)?;
    Ok(vec![Identity {
        id: USER_IDENTITY,
        name: creds.username.clone(),
        email: creds.username.clone(),
    }])
}
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Recipients {
    pub to: Vec<Address>,
    #[serde(default)]
    pub cc: Vec<Address>,
    #[serde(default)]
    pub bcc: Vec<Address>,
}

impl Recipients {
    pub fn validate(&self) -> Result<()> {
        if self.to.is_empty() || self.to.len() + self.cc.len() + self.bcc.len() > 50 {
            return Err("Enter at least one To recipient and no more than 50 recipients total.");
        }
        let mut seen = HashSet::new();
        for address in self.to.iter().chain(&self.cc).chain(&self.bcc) {
            if !valid_username(&address.email) {
                return Err("Invalid recipient email address.");
            }
            if !seen.insert(address.email.to_lowercase()) {
                return Err("List each recipient only once across To, Cc and Bcc.");
            }
            if address
                .name
                .as_ref()
                .is_some_and(|name| name.len() > 256 || name.chars().any(char::is_control))
            {
                return Err("Invalid recipient display name.");
            }
        }
        Ok(())
    }
}

pub fn validate_submission(
    state: &GmailState,
    account: &str,
    identity: &str,
    recipients: &Recipients,
    subject: &str,
    body: &str,
) -> Result<()> {
    require_account(state, account)?;
    if identity != USER_IDENTITY {
        return Err("This Gmail sender is unavailable.");
    }
    validate_content(recipients, subject, body)
}

fn validate_content(recipients: &Recipients, subject: &str, body: &str) -> Result<()> {
    recipients.validate()?;
    if body.len() > 256_000 || subject.len() > 998 || subject.chars().any(char::is_control) {
        return Err("Check the subject and message length.");
    }
    Ok(())
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Threading {
    pub in_reply_to: String,
    #[serde(default)]
    pub references: Vec<String>,
}

impl Threading {
    pub fn validate(&self) -> Result<()> {
        if !valid_message_id(&self.in_reply_to)
            || self.references.len() > 16
            || self.references.iter().map(String::len).sum::<usize>() > 3000
            || self.references.iter().any(|id| !valid_message_id(id))
        {
            return Err("This reply contains invalid threading headers.");
        }
        Ok(())
    }
}

fn valid_message_id(id: &str) -> bool {
    if id.len() > 254 {
        return false;
    }
    let Some((left, right)) = id
        .strip_prefix('<')
        .and_then(|id| id.strip_suffix('>'))
        .and_then(|id| id.split_once('@'))
    else {
        return false;
    };
    !left.is_empty()
        && !right.is_empty()
        && left
            .bytes()
            .chain(right.bytes())
            .all(|b| b.is_ascii_alphanumeric() || b".!#$%&'*+-/=?^_`{|}~".contains(&b))
}

fn reference_ids(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    for piece in raw.split_inclusive('>') {
        if let Some((_, tail)) = piece.rsplit_once('<') {
            let id = format!("<{tail}");
            if valid_message_id(&id) && !out.contains(&id) {
                out.push(id);
            }
        }
    }
    let mut budget = 2500usize;
    let mut recent = out
        .into_iter()
        .rev()
        .take(12)
        .take_while(|id| {
            if id.len() > budget {
                return false;
            }
            budget -= id.len();
            true
        })
        .collect::<Vec<_>>();
    recent.reverse();
    recent
}

#[derive(Default)]
pub struct SubmissionOptions {
    pub threading: Option<Threading>,
    pub attachments: Vec<OutboundAttachment>,
}

fn message(
    creds: &CredentialsOnly,
    recipients: Recipients,
    subject: String,
    body: String,
    message_id: Option<&str>,
    options: SubmissionOptions,
) -> Result<Message> {
    validate_content(&recipients, &subject, &body)?;
    let sender = creds
        .username
        .parse()
        .map_err(|_| "Invalid Gmail sender.")?;
    let mut builder = Message::builder().from(sender).subject(subject);
    if let Some(id) = message_id {
        builder = builder.message_id(Some(id.to_owned()));
    }
    if let Some(thread) = options.threading {
        thread.validate()?;
        builder = builder.in_reply_to(thread.in_reply_to);
        if !thread.references.is_empty() {
            builder = builder.references(thread.references.join(" "));
        }
    }
    let mailbox = |address: Address| {
        address
            .email
            .parse()
            .map(|email| SmtpMailbox::new(address.name, email))
            .map_err(|_| "Invalid recipient email address.")
    };
    for address in recipients.to {
        builder = builder.to(mailbox(address)?);
    }
    for address in recipients.cc {
        builder = builder.cc(mailbox(address)?);
    }
    // Lettre adds these addresses to the envelope but omits the Bcc header by default.
    for address in recipients.bcc {
        builder = builder.bcc(mailbox(address)?);
    }
    if options.attachments.is_empty() {
        builder.header(header::ContentType::TEXT_PLAIN).body(body)
    } else {
        use lettre::message::{MultiPart, SinglePart};
        let mut mixed = MultiPart::mixed().singlepart(SinglePart::plain(body));
        for file in files::outbound_parts(options.attachments)? {
            mixed = mixed.singlepart(file);
        }
        builder.multipart(mixed)
    }
    .map_err(|_| "Could not compose the message.")
}
pub fn send(
    state: &GmailState,
    account: &str,
    identity: &str,
    recipients: Recipients,
    subject: String,
    body: String,
    options: SubmissionOptions,
) -> Result<SendOutcome> {
    send_options(
        state, account, identity, recipients, subject, body, None, options,
    )
}

pub fn send_with_id(
    state: &GmailState,
    account: &str,
    identity: &str,
    recipients: Recipients,
    subject: String,
    body: String,
    message_id: Option<&str>,
) -> Result<SendOutcome> {
    send_options(
        state,
        account,
        identity,
        recipients,
        subject,
        body,
        message_id,
        SubmissionOptions::default(),
    )
}

fn send_options(
    state: &GmailState,
    account: &str,
    identity: &str,
    recipients: Recipients,
    subject: String,
    body: String,
    message_id: Option<&str>,
    options: SubmissionOptions,
) -> Result<SendOutcome> {
    if identity != USER_IDENTITY {
        return Err("This Gmail sender is unavailable.");
    }
    let creds = session(state, account)?;
    let msg = message(&creds, recipients, subject, body, message_id, options)?;
    // Implicit TLS. No client retry, no IMAP append duplicating Gmail's own Sent filing.
    let smtp = SmtpTransport::relay(SMTP_HOST)
        .map_err(|_| "Could not start secure Gmail SMTP.")?
        .credentials(Credentials::new(
            creds.username.clone(),
            creds.password.clone(),
        ))
        .timeout(Some(TIMEOUT))
        .build();
    if !Arc::ptr_eq(&creds, &session(state, account)?) {
        return Err("The Gmail account changed before sending.");
    }
    Ok(deliver(&smtp, &msg, |error| error.is_permanent()))
}

/// Verify the exact RFC Message-ID in an actual Gmail Sent mailbox without
/// changing flags, reading bodies or ever retrying SMTP.
pub fn find_in_sent(state: &GmailState, account: &str, message_id: &str) -> Result<bool> {
    let creds = session(state, account)?;
    let mut imap = imap_session(&creds)?;
    let result = sent_contains_id(&mut imap, message_id);
    let _ = imap.logout();
    result
}

fn sent_contains_id<T: std::io::Read + std::io::Write>(
    imap: &mut imap::Session<T>,
    message_id: &str,
) -> Result<bool> {
    let unique = message_id
        .strip_prefix('<')
        .and_then(|value| value.strip_suffix("@scheduled.inlark.invalid>"))
        .filter(|value| value.len() == 32 && value.bytes().all(|byte| byte.is_ascii_hexdigit()));
    if unique.is_none() {
        return Err("Invalid scheduled Gmail Message-ID.");
    }
    let folders = imap
        .list(None, Some("*"))
        .map_err(|_| "Could not locate Gmail Sent.")?;
    let mut sent = folders
        .iter()
        .filter(|name| folder_role(name.name(), name.attributes()) == Some("sent"));
    let name = sent
        .next()
        .ok_or("Gmail did not identify its Sent folder.")?;
    if sent.next().is_some() {
        return Err("Gmail identified more than one Sent folder.");
    }
    let name = name.name().to_owned();
    drop(folders);
    imap.examine(&name)
        .map_err(|_| "Could not read Gmail Sent.")?;
    let query = format!(r#"HEADER Message-ID "{message_id}""#);
    let matches = imap
        .uid_search(&query)
        .map_err(|_| "Could not search Gmail Sent.")?;
    if matches.len() > 32 {
        return Err("Gmail returned too many potential Sent matches.");
    }
    if matches.is_empty() {
        return Ok(false);
    }
    let sequence = matches
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let headers = imap
        .uid_fetch(
            &sequence,
            "(UID BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)]<0.4096>)",
        )
        .map_err(|_| "Could not confirm Gmail Sent headers.")?;
    Ok(headers.iter().any(|item| {
        item.uid.is_some_and(|uid| matches.contains(&uid))
            && item.header().is_some_and(|bytes| {
                mailparse::parse_headers(bytes).is_ok_and(|(headers, _)| {
                    let ids = headers.get_all_values("Message-ID");
                    ids.len() == 1 && ids[0].trim() == message_id
                })
            })
    }))
}

fn deliver<T: Transport>(
    transport: &T,
    message: &Message,
    definitive_failure: impl FnOnce(&T::Error) -> bool,
) -> SendOutcome {
    match transport.send(message) {
        Ok(_)=>SendOutcome::Submitted{email_id:None,sent_copy:"unknown"},
        Err(error) if definitive_failure(&error)=>SendOutcome::Rejected{reason:"Gmail explicitly rejected the message. Check the recipients and your account's SMTP permissions."},
        Err(_)=>SendOutcome::Uncertain{reason:"Gmail did not confirm submission. Check Sent before retrying; no automatic retry was performed."},
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn account_keys_are_stable_but_stale_accounts_are_rejected() {
        let first = account_key("Account.One@example.test");
        assert_eq!(first, account_key("account.one@EXAMPLE.TEST"));
        assert!(!first.contains("example"));
        let second = account_key("account.two@example.test");
        assert_ne!(first, second);
        let state = GmailState::default();
        assert!(require_account(&state, &first).is_err());
        state.0.lock().unwrap().credential = Some(Arc::new(CredentialsOnly {
            account_id: second.clone(),
            username: "account.two@example.test".into(),
            password: "fixture".into(),
        }));
        assert!(require_account(&state, &first).is_err());
        assert!(require_account(&state, &second).is_ok());
        assert!(require_account(&state, "gmail").is_err());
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
            Ok("CHARSET UTF-8 TEXT \"a \\\"b\\\"\"".into())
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
    struct ScriptedImap {
        responses: std::io::Cursor<Vec<u8>>,
        requests: std::sync::Arc<std::sync::Mutex<Vec<u8>>>,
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
    fn outgoing_binary_attachment_and_reply_headers_do_not_expose_bcc() {
        let credentials = CredentialsOnly {
            account_id: account_key("fixture@example.test"),
            username: "fixture@example.test".into(),
            password: "fixture-only".into(),
        };
        let recipients: Recipients = serde_json::from_str(
            r#"{"to":[{"email":"sender@example.test"}],"bcc":[{"email":"secret@example.test"}]}"#,
        )
        .unwrap();
        let attachments = serde_json::from_str(
            r#"[{"filename":"notes.bin","contentType":"application/octet-stream","base64":"AAL/"}]"#
        ).unwrap();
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
        let header = "Subject: Fixture subject\r\nFrom: Sender <sender@example.test>\r\nTo: tester@example.test\r\nList-ID: Fixture list <fixture.example.test>\r\nMessage-ID: <actual@example.test>\r\nReply-To: replies@example.test\r\nReferences: <earlier@example.test>\r\n\r\n";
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
        let page = read_page(&mut imap, "INBOX", &folders[0].id, 0, 1, "ALL").unwrap();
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
            classify(
                b"From: Real Name <named@example.test>\r\nAuto-Submitted: auto-generated\r\n\r\n"
            ),
            SmartCategory::Notifications
        );
        assert_eq!(classify(b"From: List <notifications@example.test>\r\nList-ID: <releases.example.test>\r\n\r\n"), SmartCategory::Newsletters);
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
}
