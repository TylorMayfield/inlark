use super::{
    files, imap_session, reference_ids, session, threads, unsubscribe, valid_message_id, Address,
    Email, Folder, Folders, GmailState, Identity, Page, Result, SmartCategory, HEADERS,
    MAX_QUERY_RESULTS, USER_IDENTITY,
};
use mailparse::{MailAddr, MailHeaderMap};
use serde_json::{json, Value};

pub(super) fn folder_id(name: &str) -> String {
    name.as_bytes().iter().map(|b| format!("{b:02x}")).collect()
}
pub(super) fn folder_name(id: &str) -> Result<String> {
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
pub(super) fn email_id(folder_id: &str, validity: u32, uid: u32) -> String {
    format!("{folder_id}-{validity}-{uid}")
}
pub(super) fn email_location(id: &str) -> Result<(&str, String, u32, u32)> {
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
pub(super) fn folder_role(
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

pub(super) fn list_folders<T: std::io::Read + std::io::Write>(
    imap: &mut imap::Session<T>,
) -> Result<Folders> {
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

pub(super) fn query_text(text: Option<&str>) -> Result<String> {
    let Some(text) = text else {
        return Ok("ALL".into());
    };
    // Validate before trimming so even leading/trailing wire controls are rejected.
    if text.len() > 400 || text.chars().any(char::is_control) {
        return Err("Search is limited to 400 bytes and cannot include control characters.");
    }
    let text = text.trim();
    if text.is_empty() {
        return Ok("ALL".into());
    }
    let charset = if text.is_ascii() {
        ""
    } else {
        "CHARSET UTF-8 "
    };
    Ok(format!(
        "{charset}UNDRAFT X-GM-RAW \"{}\"",
        text.replace('\\', "\\\\").replace('"', "\\\"")
    ))
}
pub(super) fn parsed_addresses(raw: Option<String>) -> Vec<Address> {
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
pub(super) fn flags(fetch: &imap::types::Fetch) -> Value {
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
pub(super) fn smart_category(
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

pub(super) fn explicit_important(fetch: &imap::types::Fetch) -> bool {
    fetch.flags().iter().any(|flag| match flag {
        imap::types::Flag::Custom(value) => {
            value.eq_ignore_ascii_case("\\Important") || value.eq_ignore_ascii_case("$Important")
        }
        _ => false,
    })
}

/// Gmail's Important label is not a standard IMAP flag. Query it for just the
/// currently fetched UIDs, without loading bodies or mutating any labels.
pub(super) fn gmail_important<T: std::io::Read + std::io::Write>(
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

pub(super) fn summary(fetch: &imap::types::Fetch, folder: &str, validity: u32) -> Result<Email> {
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
        cc: parsed_addresses(get("Cc")),
        received_at: fetch.internal_date().map(|d| d.to_rfc3339()),
        preview: String::new(),
        has_attachment: false,
        attachments: None,
        unsubscribe: fetch.header().and_then(unsubscribe::info),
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
pub(super) fn mailbox_epoch(mailbox: &imap::types::Mailbox) -> Result<u32> {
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
    let page = query_page(
        &mut imap,
        Some(account),
        &folder_name,
        folder,
        position,
        limit,
        &search,
    )?;
    let _ = imap.logout();
    Ok(page)
}

/// Resolve special-use roles on the server so localized Starred folders use the
/// same Gmail conversation identities and pagination as Inbox.
pub(super) fn query_page<T: std::io::Read + std::io::Write>(
    imap: &mut imap::Session<T>,
    account: Option<&str>,
    name: &str,
    folder: &str,
    position: u64,
    limit: u32,
    search: &str,
) -> Result<Page> {
    if search != "ALL" {
        return threads::search_page(imap, name, folder, position, limit, search);
    }
    let grouped = name.eq_ignore_ascii_case("INBOX")
        || imap.list(None, Some("*")).is_ok_and(|entries| {
            entries.iter().any(|entry| {
                entry.name() == name
                    && folder_role(entry.name(), entry.attributes()) == Some("flagged")
            })
        });
    if grouped {
        if let Some(page) = threads::folder_page(imap, account, name, folder, position, limit)? {
            return Ok(page);
        }
    }
    read_page(imap, name, folder, position, limit)
}

pub(super) fn read_page<T: std::io::Read + std::io::Write>(
    imap: &mut imap::Session<T>,
    name: &str,
    folder: &str,
    position: u64,
    limit: u32,
) -> Result<Page> {
    let mailbox = imap
        .examine(name)
        .map_err(|_| "Gmail could not open that folder.")?;
    let validity = mailbox_epoch(&mailbox)?;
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
    Ok(Page {
        position,
        total: Some(total.into()),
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

pub(super) fn read_email<T: std::io::Read + std::io::Write>(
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
        .attachments
        .into_iter()
        .map(|part| part.info)
        .collect::<Vec<_>>();
    m.has_attachment = !info.is_empty();
    m.attachments = Some(info);
    let mut body_error = None;
    for (part, body) in [
        (parts.plain, &mut m.text_body),
        (parts.html, &mut m.html_body),
    ] {
        if let Some(part) = part {
            match files::read_text(imap, uid, &part) {
                Ok(text) => *body = Some(text),
                Err(error) => body_error = Some(error),
            }
        }
    }
    // One broken alternative must not hide the other readable version.
    if m.text_body.is_none() && m.html_body.is_none() {
        if let Some(error) = body_error {
            return Err(error);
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
