//! Gmail MIME part metadata and explicit bounded part retrieval.
use super::{because, email_location, mailbox_epoch, GmailState, Result, MAX_BODY};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use imap_proto::types::{
    BodyContentCommon, BodyContentSinglePart, BodyParams, BodyStructure, ContentEncoding,
    SectionPath,
};
use lettre::message::{header::ContentType, Attachment, SinglePart};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};

const MAX_DECODED: usize = 8 * 1024 * 1024;
const MAX_WIRE: usize = 12 * 1024 * 1024;
const MAX_FILES: usize = 8;
const MAX_INVITE: usize = 128 * 1024;
const MAX_INVITES: usize = 4;
const MAX_NODES: usize = 250;
const MAX_DEPTH: usize = 12;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct AttachmentInfo {
    id: String,
    filename: String,
    content_type: String,
    size: u32,
    /// Lets the reader tell pictures the message shows in place from attached files.
    #[serde(skip_serializing_if = "Option::is_none")]
    content_id: Option<String>,
    /// Decoded contents, as Base64. Only small calendar files, which show with the message.
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentBytes {
    filename: String,
    content_type: String,
    base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OutboundAttachment {
    filename: String,
    content_type: String,
    base64: String,
}

struct Encoding(&'static str);
impl Encoding {
    fn new(value: &ContentEncoding<'_>) -> Self {
        Self(match value {
            ContentEncoding::SevenBit => "7bit",
            ContentEncoding::EightBit => "8bit",
            ContentEncoding::Binary => "binary",
            ContentEncoding::Base64 => "base64",
            ContentEncoding::QuotedPrintable => "quoted-printable",
            ContentEncoding::Other(_) => "unsupported",
        })
    }
}

pub(super) struct Part {
    pub(super) info: AttachmentInfo,
    path: Vec<u32>,
    charset: String,
    encoding: Encoding,
}

fn token(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
}

fn mime_type(value: &str) -> String {
    match value.split_once('/') {
        Some((major, minor)) if token(major) && token(minor) => value.to_ascii_lowercase(),
        _ => "application/octet-stream".into(),
    }
}

fn clean_filename(value: &str, default: &str) -> String {
    let mut room = 200usize;
    let normalized = value
        .chars()
        .take_while(|ch| {
            if ch.len_utf8() > room {
                return false;
            }
            room -= ch.len_utf8();
            true
        })
        .map(|ch| {
            if ch.is_control()
                || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'
            | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{200B}'..='\u{200F}' | '\u{FEFF}')
            {
                '_'
            } else {
                ch
            }
        })
        .collect::<String>();
    let cleaned = normalized.trim_matches(|ch: char| ch.is_whitespace() || ch == '.');
    if cleaned.is_empty() {
        return default.to_owned();
    }
    let stem = cleaned
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit());
    if reserved {
        format!("_{cleaned}")
    } else {
        cleaned.to_owned()
    }
}

fn clean_content_id(value: &str) -> Option<String> {
    let id = value.trim().trim_start_matches('<').trim_end_matches('>');
    (!id.is_empty()
        && id.len() <= 250
        && !id.chars().any(|ch| ch.is_control() || ch.is_whitespace()))
    .then(|| id.to_owned())
}

fn param<'a>(params: &'a BodyParams<'a>, wanted: &str) -> Option<&'a str> {
    params
        .as_ref()?
        .iter()
        .find_map(|(key, value)| key.eq_ignore_ascii_case(wanted).then_some(value.as_ref()))
}

fn attachment_name<'a>(common: &'a BodyContentCommon<'a>) -> Option<&'a str> {
    common
        .disposition
        .as_ref()
        .and_then(|value| {
            param(&value.params, "filename").or_else(|| param(&value.params, "filename*"))
        })
        .or_else(|| param(&common.ty.params, "name").or_else(|| param(&common.ty.params, "name*")))
}

fn explicit_attachment(common: &BodyContentCommon<'_>) -> bool {
    attachment_name(common).is_some()
        || common
            .disposition
            .as_ref()
            .is_some_and(|value| value.ty.eq_ignore_ascii_case("attachment"))
}

fn part(
    common: &BodyContentCommon<'_>,
    other: &BodyContentSinglePart<'_>,
    path: &[u32],
    embedded: bool,
) -> Part {
    let path = if path.is_empty() {
        vec![1]
    } else {
        path.to_vec()
    };
    let id = path
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(".");
    let default = if embedded {
        format!("attachment-{id}.eml")
    } else {
        format!("attachment-{id}")
    };
    let filename = clean_filename(attachment_name(common).unwrap_or(""), &default);
    Part {
        info: AttachmentInfo {
            id,
            filename,
            content_type: mime_type(&format!("{}/{}", common.ty.ty, common.ty.subtype)),
            size: other.octets,
            content_id: other.id.as_deref().and_then(clean_content_id),
            data: None,
        },
        path,
        encoding: Encoding::new(&other.transfer_encoding),
        charset: param(&common.ty.params, "charset")
            .filter(|value| token(value))
            .unwrap_or("utf-8")
            .to_owned(),
    }
}

#[derive(Default)]
struct Walk {
    attachments: Vec<Part>,
    plain: Option<Part>,
    html: Option<Part>,
    nodes: usize,
}

pub(super) struct MessageParts {
    pub(super) attachments: Vec<Part>,
    pub(super) plain: Option<Part>,
    pub(super) html: Option<Part>,
}

impl Walk {
    fn visit(&mut self, value: &BodyStructure<'_>, path: &mut Vec<u32>) -> Result<()> {
        self.nodes += 1;
        if self.nodes > MAX_NODES || path.len() > MAX_DEPTH {
            return Err("This Gmail message has too many MIME parts to open safely.");
        }
        match value {
            BodyStructure::Multipart { common, bodies, .. } => {
                // Do not traverse multipart containers labelled as attachments.
                if !explicit_attachment(common) {
                    for (i, child) in bodies.iter().enumerate() {
                        path.push((i + 1) as u32);
                        self.visit(child, path)?;
                        path.pop();
                    }
                }
            }
            BodyStructure::Message { common, other, .. } => {
                // Treat embedded emails as downloadable only; never render their contents.
                self.attachments.push(part(common, other, path, true));
            }
            BodyStructure::Basic { common, other, .. } => {
                self.attachments.push(part(common, other, path, false));
            }
            BodyStructure::Text { common, other, .. } => {
                if explicit_attachment(common) {
                    self.attachments.push(part(common, other, path, false));
                } else if other.octets <= MAX_BODY {
                    let slot = if common.ty.subtype.eq_ignore_ascii_case("plain") {
                        &mut self.plain
                    } else if common.ty.subtype.eq_ignore_ascii_case("html") {
                        &mut self.html
                    } else {
                        self.attachments.push(part(common, other, path, false));
                        return Ok(());
                    };
                    if slot.is_none() {
                        *slot = Some(part(common, other, path, false));
                    }
                }
            }
        }
        Ok(())
    }
}

pub(super) fn message_parts<T: Read + Write>(
    imap: &mut imap::Session<T>,
    uid: u32,
) -> Result<MessageParts> {
    let found = imap
        .uid_fetch(uid.to_string(), "(UID BODYSTRUCTURE)")
        .map_err(because("Gmail could not list this message's MIME parts."))?;
    let structure = found
        .iter()
        .find(|value| value.uid == Some(uid))
        .and_then(|value| value.bodystructure())
        .ok_or("Gmail did not return the attachment and body structure.")?;
    parts(structure)
}

pub(super) fn parts(structure: &BodyStructure<'_>) -> Result<MessageParts> {
    let mut walker = Walk::default();
    walker.visit(structure, &mut Vec::new())?;
    // Keep both alternatives: the reader displays HTML by default and uses the
    // sender's plain text for its fallback, replies and forwards.
    Ok(MessageParts {
        attachments: walker.attachments,
        plain: walker.plain,
        html: walker.html,
    })
}

/// Plain text shorter than this is often only "view this email in your browser".
const MIN_PLAIN: u32 = 200;

/// The part of a message that holds its words, for the search copy.
pub(super) struct BodyChoice {
    part: Part,
    pub(super) html: bool,
}

impl MessageParts {
    /// Names of attached files, and whether any is more than a picture shown in the text.
    pub(super) fn file_names(&self) -> (Vec<String>, bool) {
        let attached = |part: &&Part| {
            part.info.content_id.is_none() || !part.info.content_type.starts_with("image/")
        };
        let names = self
            .attachments
            .iter()
            .filter(attached)
            .map(|part| part.info.filename.clone())
            .collect::<Vec<_>>();
        let any = !names.is_empty();
        (names, any)
    }

    pub(super) fn body_choice(self) -> Option<BodyChoice> {
        let choice = |part, html| BodyChoice { part, html };
        match (self.plain, self.html) {
            (Some(plain), Some(html)) if plain.info.size < MIN_PLAIN => Some(choice(html, true)),
            (Some(plain), _) => Some(choice(plain, false)),
            (None, html) => html.map(|html| choice(html, true)),
        }
    }
}

impl BodyChoice {
    pub(super) fn section(&self) -> String {
        self.part.info.id.clone()
    }

    pub(super) fn path(&self) -> Vec<u32> {
        self.part.path.clone()
    }

    /// The text, from the whole part or only its beginning.
    pub(super) fn decode(&self, payload: &[u8]) -> Option<String> {
        let mime = if self.part.encoding.0 == "base64" {
            let mut packed: Vec<u8> = payload
                .iter()
                .copied()
                .filter(|byte| !byte.is_ascii_whitespace())
                .collect();
            packed.truncate(packed.len() / 4 * 4);
            synthetic(&self.part, &packed).ok()?
        } else {
            synthetic(&self.part, payload).ok()?
        };
        mailparse::parse_mail(&mime).ok()?.get_body().ok()
    }
}

fn part_bytes<T: Read + Write>(
    imap: &mut imap::Session<T>,
    uid: u32,
    part: &Part,
    maximum: usize,
) -> Result<Vec<u8>> {
    if part.info.size as usize > maximum {
        return Err("This Gmail part exceeds the local size limit.");
    }
    let query = format!("(UID BODY.PEEK[{}]<0.{}>)", part.info.id, maximum + 1);
    let response = imap
        .uid_fetch(uid.to_string(), query)
        .map_err(because("Gmail could not retrieve this message part."))?;
    let section = SectionPath::Part(part.path.clone(), None);
    let content = response
        .iter()
        .find(|part| part.uid == Some(uid))
        .and_then(|part| part.section(&section))
        .ok_or("Gmail did not return this message part.")?;
    if content.len() > maximum || content.len() != part.info.size as usize {
        return Err("Gmail returned incomplete data or a part above the size limit.");
    }
    Ok(content.to_vec())
}

fn synthetic(part: &Part, payload: &[u8]) -> Result<Vec<u8>> {
    if part.encoding.0 == "unsupported" {
        return Err("This Gmail part uses an unsupported transfer encoding.");
    }
    let mut buffer = format!(
        "Content-Type: text/plain; charset={}\r\nContent-Transfer-Encoding: {}\r\n\r\n",
        part.charset, part.encoding.0
    )
    .into_bytes();
    buffer.extend_from_slice(payload);
    Ok(buffer)
}

pub(super) fn read_text<T: Read + Write>(
    imap: &mut imap::Session<T>,
    uid: u32,
    part: &Part,
) -> Result<String> {
    let bytes = part_bytes(imap, uid, part, MAX_BODY as usize)?;
    let mime = synthetic(part, &bytes)?;
    let parsed =
        mailparse::parse_mail(&mime).map_err(|_| "Gmail returned unreadable message text.")?;
    let text = parsed
        .get_body()
        .map_err(|_| "Gmail returned unreadable message text.")?;
    // The wire fetch is already bounded by MAX_BODY. Cutting HTML at an arbitrary
    // character can remove its layout or leave the document inside a style tag.
    if part.info.content_type == "text/html" {
        Ok(text)
    } else {
        Ok(text.chars().take(128_000).collect())
    }
}

fn decoded(part: &Part, bytes: &[u8]) -> Result<Vec<u8>> {
    let mime = synthetic(part, bytes)?;
    mailparse::parse_mail(&mime)
        .and_then(|p| p.get_body_raw())
        .map_err(|_| "Gmail returned unreadable attachment data.")
}

/// Brings small calendar files along with their message, so an invite never loads after it.
/// One that fails is left out, and can still be asked for like any other attachment.
pub(super) fn include_invites<T: Read + Write>(
    imap: &mut imap::Session<T>,
    uid: u32,
    parts: &mut [Part],
) {
    let invites = parts.iter_mut().filter(|part| {
        part.info.size as usize <= MAX_INVITE
            && (matches!(
                part.info.content_type.as_str(),
                "text/calendar" | "application/ics"
            ) || part.info.filename.to_ascii_lowercase().ends_with(".ics"))
    });
    for part in invites.take(MAX_INVITES) {
        part.info.data = part_bytes(imap, uid, part, MAX_INVITE)
            .and_then(|bytes| decoded(part, &bytes))
            .ok()
            .map(|payload| STANDARD.encode(payload));
    }
}

pub fn attachment_get(
    state: &GmailState,
    account: &str,
    email_id: &str,
    part_id: &str,
) -> Result<AttachmentBytes> {
    if part_id.is_empty()
        || part_id.len() > 72
        || !part_id.bytes().all(|b| b.is_ascii_digit() || b == b'.')
    {
        return Err("Invalid Gmail attachment.");
    }
    super::pool::with_session(state, account, |imap| {
        read_attachment(imap, email_id, part_id)
    })
}

pub(super) fn read_attachment<T: Read + Write>(
    imap: &mut imap::Session<T>,
    email_id: &str,
    part_id: &str,
) -> Result<AttachmentBytes> {
    let (_, name, validity, uid) = email_location(email_id)?;
    let mailbox = imap
        .examine(&name)
        .map_err(because("Gmail could not open that folder."))?;
    if mailbox_epoch(&mailbox)? != validity {
        return Err("The Gmail folder changed; reload before downloading this attachment.");
    }
    let part = message_parts(imap, uid)?
        .attachments
        .into_iter()
        .find(|part| part.info.id == part_id)
        .ok_or("This Gmail attachment is no longer available.")?;
    let bytes = part_bytes(imap, uid, &part, MAX_WIRE)?;
    let payload = decoded(&part, &bytes)?;
    if payload.len() > MAX_DECODED {
        return Err("Gmail attachments over 8 MiB cannot be downloaded here.");
    }
    Ok(AttachmentBytes {
        filename: part.info.filename,
        content_type: part.info.content_type,
        base64: STANDARD.encode(payload),
    })
}

pub(super) fn outbound_parts(files: Vec<OutboundAttachment>) -> Result<Vec<SinglePart>> {
    if files.len() > MAX_FILES {
        return Err("Attach at most eight files.");
    }
    let mut remaining = MAX_DECODED;
    let mut parts = Vec::with_capacity(files.len());
    for file in files {
        if file.filename.trim().is_empty()
            || file.filename.len() > 700
            || file.base64.len() > remaining.div_ceil(3) * 4
        {
            return Err("Gmail attachments must have names and total at most 8 MiB.");
        }
        let bytes = STANDARD
            .decode(file.base64)
            .map_err(|_| "A Gmail attachment has invalid data.")?;
        remaining = remaining
            .checked_sub(bytes.len())
            .ok_or("Gmail attachments may total at most 8 MiB.")?;
        let content_type = ContentType::parse(&mime_type(&file.content_type))
            .map_err(|_| "Invalid Gmail attachment type.")?;
        let part =
            Attachment::new(clean_filename(&file.filename, "attachment")).body(bytes, content_type);
        parts.push(part);
    }
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filenames_cannot_be_paths_or_disguise_their_extensions() {
        assert_eq!(clean_filename("../file.txt", "unused"), "_file.txt");
        assert_eq!(clean_filename("LPT1.txt", "unused"), "_LPT1.txt");
        assert_eq!(clean_filename("..", "unnamed"), "unnamed");
        assert_eq!(
            clean_filename("foo\u{202E}Bar.txt", "unused"),
            "foo_Bar.txt"
        );
    }

    #[test]
    fn content_ids_lose_their_brackets_and_reject_anything_malformed() {
        assert_eq!(
            clean_content_id("<logo@mail>").as_deref(),
            Some("logo@mail")
        );
        assert_eq!(clean_content_id("logo").as_deref(), Some("logo"));
        assert_eq!(clean_content_id("<>"), None);
        assert_eq!(clean_content_id("<a\r\nb>"), None);
        assert_eq!(clean_content_id(&"a".repeat(251)), None);
    }

    #[test]
    fn rejects_excess_attachments_before_encoding_mime() {
        let file = || OutboundAttachment {
            filename: "test.bin".into(),
            content_type: "application/octet-stream".into(),
            base64: "AAL/".into(),
        };
        assert!(outbound_parts((0..9).map(|_| file()).collect()).is_err());
        assert!(outbound_parts(vec![OutboundAttachment {
            base64: STANDARD.encode(vec![0; MAX_DECODED + 1]),
            ..file()
        }])
        .is_err());
    }

    #[test]
    fn invalid_base64_is_rejected() {
        assert!(outbound_parts(vec![OutboundAttachment {
            filename: "file.txt".into(),
            content_type: "text/plain".into(),
            base64: "!!!".into(),
        }])
        .is_err());
    }
}
