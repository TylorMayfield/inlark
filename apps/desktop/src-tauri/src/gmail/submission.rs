use super::{
    because, files, folder_role, imap_session, require_account, session, valid_username, Address,
    CredentialsOnly, GmailState, OutboundAttachment, Result, SendOutcome, SMTP_HOST, TIMEOUT,
    USER_IDENTITY,
};
use crate::event_log;
use lettre::{
    message::{header, Mailbox as SmtpMailbox},
    transport::smtp::authentication::Credentials,
    Message, SmtpTransport, Transport,
};
use mailparse::MailHeaderMap;
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, sync::Arc};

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

pub(super) fn validate_content(recipients: &Recipients, subject: &str, body: &str) -> Result<()> {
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

pub(super) fn valid_message_id(id: &str) -> bool {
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

pub(super) fn reference_ids(raw: &str) -> Vec<String> {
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
    /// An iCalendar answer, sent as an alternative to the text so calendars act on it.
    pub calendar_reply: Option<String>,
}

pub(super) fn message(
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
    if let Some(calendar) = options.calendar_reply {
        use lettre::message::{MultiPart, SinglePart};
        validate_calendar_reply(&calendar)?;
        let kind = header::ContentType::parse("text/calendar; charset=utf-8; method=REPLY")
            .map_err(|_| "Could not compose the answer.")?;
        builder.multipart(
            MultiPart::alternative()
                .singlepart(SinglePart::plain(body))
                .singlepart(SinglePart::builder().header(kind).body(calendar)),
        )
    } else if options.attachments.is_empty() {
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

fn validate_calendar_reply(calendar: &str) -> Result<()> {
    let has = |line: &str| calendar.lines().filter(|value| *value == line).count() == 1;
    if calendar.len() > 64_000
        || !calendar.starts_with("BEGIN:VCALENDAR\r\n")
        || !has("METHOD:REPLY")
        || !has("BEGIN:VEVENT")
    {
        return Err("This answer to the invite is not valid.");
    }
    Ok(())
}

/// One organizer, one attempt. The caller reports an unconfirmed send instead of repeating it.
pub fn answer_invite(
    state: &GmailState,
    account: &str,
    to: String,
    subject: String,
    body: String,
    calendar: String,
) -> Result<SendOutcome> {
    let recipients = Recipients {
        to: vec![Address {
            name: None,
            email: to,
        }],
        ..Default::default()
    };
    send_options(
        state,
        account,
        USER_IDENTITY,
        recipients,
        subject,
        body,
        None,
        SubmissionOptions {
            calendar_reply: Some(calendar),
            ..Default::default()
        },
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

const REJECTED: &str = "Gmail explicitly rejected the message. Check the recipients and your account's SMTP permissions.";
const UNCONFIRMED: &str = "Gmail did not confirm submission. Check Sent before retrying; no automatic retry was performed.";

pub(super) fn send_options(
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
    let secret = match &creds.google {
        Some(google) => google.access_token().map_err(|e| e.message())?,
        None => creds.password.clone(),
    };
    let mut builder =
        SmtpTransport::relay(SMTP_HOST).map_err(|_| "Could not start secure Gmail SMTP.")?;
    if creds.google.is_some() {
        builder = builder.authentication(vec![
            lettre::transport::smtp::authentication::Mechanism::Xoauth2,
        ]);
    }
    let smtp = builder
        .credentials(Credentials::new(creds.username.clone(), secret))
        .timeout(Some(TIMEOUT))
        .build();
    if !Arc::ptr_eq(&creds, &session(state, account)?) {
        return Err("The Gmail account changed before sending.");
    }
    Ok(deliver(&smtp, &msg, |error| {
        let cause = match error.status() {
            Some(code) => format!("Gmail answered with code {code}."),
            None if error.is_timeout() => "No answer in time.".into(),
            None => "The connection dropped.".into(),
        };
        event_log::note_cause(REJECTED, cause.as_str());
        event_log::note_cause(UNCONFIRMED, cause);
        error.is_permanent()
    }))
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

pub(super) fn sent_contains_id<T: std::io::Read + std::io::Write>(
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
        .map_err(because("Could not locate Gmail Sent."))?;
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
        .map_err(because("Could not read Gmail Sent."))?;
    let query = format!(r#"HEADER Message-ID "{message_id}""#);
    let matches = imap
        .uid_search(&query)
        .map_err(because("Could not search Gmail Sent."))?;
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
        .map_err(because("Could not confirm Gmail Sent headers."))?;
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

pub(super) fn deliver<T: Transport>(
    transport: &T,
    message: &Message,
    definitive_failure: impl FnOnce(&T::Error) -> bool,
) -> SendOutcome {
    match transport.send(message) {
        Ok(_) => SendOutcome::Submitted {
            email_id: None,
            sent_copy: "unknown",
        },
        Err(error) if definitive_failure(&error) => SendOutcome::Rejected { reason: REJECTED },
        Err(_) => SendOutcome::Uncertain {
            reason: UNCONFIRMED,
        },
    }
}
