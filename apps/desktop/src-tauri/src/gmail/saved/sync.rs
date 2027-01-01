//! Keeps the search copy level with Gmail's All Mail: headers for everything first, so any email
//! can soon be found by who and what, then the text of each one, newest first.
use super::super::files::{self, BodyChoice};
use super::super::mailbox::{folder_id, folder_role, mailbox_epoch, summary};
use super::super::pool::Session;
use super::super::threads::{has_extension, metadata};
use super::super::{because, Result};
use super::store::{Flags, Header, Known, Store, Text};
use super::text;
use imap_proto::{
    parser::parse_response,
    types::{AttributeValue, Response, SectionPath},
};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    time::{Duration, Instant},
};

const HEADER_BATCH: usize = 200;
const TEXT_BATCH: usize = 40;
const HEADERS: &str = "(UID FLAGS INTERNALDATE X-GM-LABELS BODY.PEEK[HEADER.FIELDS (FROM TO CC \
    SUBJECT LIST-ID PRECEDENCE AUTO-SUBMITTED LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST)]<0.16384>)";
/// Plain text past this is quoted history. HTML spends far more on markup.
const MAX_PLAIN: usize = 64 * 1024;
const MAX_HTML: usize = 200 * 1024;
/// Gmail cuts off an account that downloads 2.5 GB in a day, shared by every mail app on it.
const DAILY_BYTES: u64 = 600 * 1024 * 1024;
/// New mail stays searchable even on a day that reached the limit.
const RECENT: i64 = 2 * 86_400;
/// How long one account works before new mail and the other accounts get a turn.
const TURN: Duration = Duration::from_secs(20);

/// Reads from an account's Gmail connection. The work may run twice.
pub(super) trait Mailbox {
    fn read<R>(&self, work: impl FnMut(&mut Session) -> Result<R>) -> Result<R>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Turn {
    /// Everything is saved.
    Done,
    /// There is more to fetch now.
    More,
    /// The rest waits until tomorrow.
    Limited,
    Stopped,
}

pub(super) struct Pace<'a> {
    pub now: i64,
    pub rest: Duration,
    pub stop: &'a dyn Fn() -> bool,
}

pub(super) fn turn(mailbox: &impl Mailbox, store: &Store, pace: &Pace) -> Result<Turn> {
    let started = Instant::now();
    let archive = compare(mailbox, store)?;
    loop {
        if (pace.stop)() {
            return Ok(Turn::Stopped);
        }
        if started.elapsed() > TURN {
            return Ok(Turn::More);
        }
        let uids = store.waiting_headers(HEADER_BATCH)?;
        if !uids.is_empty() {
            let (headers, bytes) = split(mailbox, &uids, &|session, uids| {
                read_headers(session, &archive, uids)
            })?;
            store.add_headers(&uids, &headers)?;
            store.downloaded(pace.now / 86_400, bytes)?;
            std::thread::sleep(pace.rest);
            continue;
        }
        let mut waiting = store.waiting_text(TEXT_BATCH)?;
        if waiting.is_empty() {
            store.set_whole()?;
            return Ok(Turn::Done);
        }
        if store.downloaded(pace.now / 86_400, 0)? > DAILY_BYTES {
            waiting.retain(|(_, received)| *received > pace.now - RECENT);
            if waiting.is_empty() {
                return Ok(Turn::Limited);
            }
        }
        let uids: Vec<u32> = waiting.into_iter().map(|(uid, _)| uid).collect();
        let (mut texts, bytes) = split(mailbox, &uids, &|session, uids| {
            read_texts(session, &archive, uids)
        })?;
        // One that Gmail can't describe keeps its headers, and isn't asked for again.
        let found: HashSet<u32> = texts.iter().map(|text| text.uid).collect();
        texts.extend(
            uids.iter()
                .filter(|uid| !found.contains(uid))
                .map(|uid| Text {
                    uid: *uid,
                    files: vec![],
                    attachment: false,
                    body: String::new(),
                }),
        );
        store.add_text(&texts)?;
        store.downloaded(pace.now / 86_400, bytes)?;
        std::thread::sleep(pace.rest);
    }
}

type Batch<T> = (Vec<T>, u64);

/// Reads a batch, halving it when Gmail's answer can't be used, until only the emails that can't
/// be read are left out. A connection that is down stops the turn instead.
fn split<T>(
    mailbox: &impl Mailbox,
    uids: &[u32],
    read: &dyn Fn(&mut Session, &[u32]) -> Result<Batch<T>>,
) -> Result<Batch<T>> {
    let error = match mailbox.read(|session| read(session, uids)) {
        Ok(batch) => return Ok(batch),
        Err(error) => error,
    };
    mailbox.read(|session| session.noop().map(|_| ()).map_err(|_| error))?;
    if uids.len() < 2 {
        return Ok((vec![], 0));
    }
    let (first, second) = uids.split_at(uids.len() / 2);
    let (mut items, bytes) = split(mailbox, first, read)?;
    let (more, more_bytes) = split(mailbox, second, read)?;
    items.extend(more);
    Ok((items, bytes + more_bytes))
}

fn set(uids: &[u32]) -> String {
    uids.iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",")
}

fn open(session: &mut Session, archive: &str) -> Result<imap::types::Mailbox> {
    session
        .examine(archive)
        .map_err(because("Gmail could not open All Mail."))
}

fn find_archive(session: &mut Session) -> Result<String> {
    if !has_extension(session) {
        return Err("Gmail’s conversation details are unavailable for this connection.");
    }
    let names = session
        .list(None, Some("*"))
        .map_err(because("Gmail could not locate All Mail."))?;
    let mut all = names
        .iter()
        .filter(|name| folder_role(name.name(), name.attributes()) == Some("archive"));
    all.next()
        .filter(|_| all.next().is_none())
        .map(|name| name.name().to_owned())
        .ok_or("Gmail All Mail is not available over IMAP.")
}

struct Changes {
    known: Known,
    new: Vec<u32>,
    gone: Vec<u32>,
    flags: Vec<Flags>,
}

/// Notes which emails arrived, left or changed since the last look. Returns All Mail's name.
fn compare(mailbox: &impl Mailbox, store: &Store) -> Result<String> {
    let before = store.known()?;
    let (archive, changes) = mailbox.read(|session| {
        let archive = find_archive(session)?;
        let changes = read_changes(session, store, &archive, before)?;
        Ok((archive, changes))
    })?;
    store.set_folder(&folder_id(&archive))?;
    if let Some(changes) = changes {
        store.set_flags(&changes.flags)?;
        store.compare(changes.known, &changes.new, &changes.gone)?;
    }
    Ok(archive)
}

fn read_changes(
    session: &mut Session,
    store: &Store,
    archive: &str,
    before: Known,
) -> Result<Option<Changes>> {
    let selected = open(session, archive)?;
    let validity = mailbox_epoch(&selected)?;
    let next = selected
        .uid_next
        .filter(|next| *next > 0)
        .ok_or("Gmail omitted the next message identifier.")?;
    let known = Known {
        validity,
        last_uid: next - 1,
        exists: selected.exists,
        modseq: selected.highest_mod_seq.unwrap_or(0),
    };
    if known == before {
        return Ok(None);
    }
    let same = before.validity == validity;
    let last = if same { before.last_uid } else { 0 };
    let mut search = |query: String| -> Result<Vec<u32>> {
        Ok(session
            .uid_search(query)
            .map_err(because("Gmail could not list your mail."))?
            .into_iter()
            .collect())
    };
    let (mut new, mut arrived) = (vec![], 0);
    if next - 1 > last {
        // A range past the end answers with the last message, and mail can arrive meanwhile.
        let fresh = |uid: &u32| *uid > last && *uid < next;
        arrived = search(format!("UID {}:*", last + 1))?
            .iter()
            .filter(|uid| fresh(uid))
            .count() as u32;
        new = search(format!("UID {}:* UNDRAFT", last + 1))?;
        new.retain(fresh);
    }
    let mut gone = vec![];
    if same && before.exists + arrived != selected.exists {
        let here: HashSet<u32> = search("UNDRAFT".into())?.into_iter().collect();
        let saved: HashSet<u32> = store.uids()?.into_iter().collect();
        gone = saved.difference(&here).copied().collect();
        new.extend(here.difference(&saved).filter(|uid| **uid <= last).copied());
    }
    let flags = if same && last > 0 && before.modseq > 0 && known.modseq != before.modseq {
        read_flags(session, last, before.modseq)?
    } else {
        vec![]
    };
    Ok(Some(Changes {
        known,
        new,
        gone,
        flags,
    }))
}

fn read_flags(session: &mut Session, last: u32, since: u64) -> Result<Vec<Flags>> {
    const ERROR: &str = "Gmail could not list what changed.";
    let response = session
        .run_command_and_read_response(format!(
            "UID FETCH 1:{last} (UID FLAGS X-GM-LABELS) (CHANGEDSINCE {since})"
        ))
        .map_err(because(ERROR))?;
    let mut input = response.as_slice();
    let mut changes = BTreeMap::new();
    while !input.is_empty() {
        let (rest, row) = parse_response(input).map_err(|_| ERROR)?;
        input = rest;
        let Response::Fetch(_, attributes) = row else {
            continue;
        };
        let (mut uid, mut flags, mut important) = (0, None, None);
        for attribute in attributes {
            match attribute {
                AttributeValue::Uid(value) => uid = value,
                AttributeValue::Flags(value) => {
                    let has = |name: &str| value.iter().any(|flag| flag.eq_ignore_ascii_case(name));
                    flags = Some((has("\\Seen"), has("\\Flagged")));
                }
                AttributeValue::GmailLabels(labels) => {
                    important = Some(labels.iter().any(|label| is_label(label, "Important")));
                }
                _ => {}
            }
        }
        if let (true, Some((seen, starred))) = (uid > 0, flags) {
            changes.insert(
                uid,
                Flags {
                    uid,
                    seen,
                    starred,
                    important,
                },
            );
        }
    }
    Ok(changes.into_values().collect())
}

/// Gmail's own labels start with a backslash, which some answers escape.
fn is_label(label: &str, name: &str) -> bool {
    label.starts_with('\\') && label.trim_start_matches('\\').eq_ignore_ascii_case(name)
}

fn read_headers(session: &mut Session, archive: &str, uids: &[u32]) -> Result<Batch<Header>> {
    let validity = mailbox_epoch(&open(session, archive)?)?;
    let folder = folder_id(archive);
    let set = set(uids);
    let threads: HashMap<u32, u64> = metadata(
        session,
        &format!("UID FETCH {set} (UID FLAGS X-GM-THRID X-GM-MSGID)"),
    )?
    .into_iter()
    .map(|row| (row.uid, row.thread))
    .collect();
    let fetched = session
        .uid_fetch(set, HEADERS)
        .map_err(because("Gmail could not read those message headers."))?;
    let mut headers = Vec::with_capacity(uids.len());
    let mut bytes = 0;
    for fetch in fetched.iter() {
        let (Some(uid), Some(header)) = (fetch.uid, fetch.header()) else {
            continue;
        };
        let Some(thread) = threads.get(&uid) else {
            continue;
        };
        bytes += header.len() as u64 + 400;
        let mut email = summary(fetch, &folder, validity)?;
        let labels: Vec<_> = fetch.gmail_labels().into_iter().flatten().collect();
        email.sent = Some(labels.iter().any(|label| is_label(label, "Sent")));
        email.is_important |= labels.iter().any(|label| is_label(label, "Important"));
        headers.push(Header {
            uid,
            thread: *thread,
            received: fetch.internal_date().map_or(0, |date| date.timestamp()),
            email,
        });
    }
    Ok((headers, bytes))
}

fn read_texts(session: &mut Session, archive: &str, uids: &[u32]) -> Result<Batch<Text>> {
    const ERROR: &str = "Gmail could not read those messages.";
    open(session, archive)?;
    let mut texts = BTreeMap::new();
    let mut parts: BTreeMap<(String, usize), Vec<(u32, BodyChoice)>> = BTreeMap::new();
    let mut bytes = 0;
    {
        let fetched = session
            .uid_fetch(set(uids), "(UID BODYSTRUCTURE)")
            .map_err(because(ERROR))?;
        for fetch in fetched.iter() {
            let (Some(uid), Some(structure)) = (fetch.uid, fetch.bodystructure()) else {
                continue;
            };
            bytes += 800;
            let Ok(message) = files::parts(structure) else {
                continue;
            };
            let (files, attachment) = message.file_names();
            texts.insert(
                uid,
                Text {
                    uid,
                    files,
                    attachment,
                    body: String::new(),
                },
            );
            if let Some(body) = message.body_choice() {
                let limit = if body.html { MAX_HTML } else { MAX_PLAIN };
                parts
                    .entry((body.section(), limit))
                    .or_default()
                    .push((uid, body));
            }
        }
    }
    // Most emails keep their text in the same place, so a few requests cover the batch.
    for ((section, limit), wanted) in parts {
        let uids: Vec<u32> = wanted.iter().map(|(uid, _)| *uid).collect();
        let fetched = session
            .uid_fetch(set(&uids), format!("(UID BODY.PEEK[{section}]<0.{limit}>)"))
            .map_err(because(ERROR))?;
        for (uid, body) in wanted {
            let path = SectionPath::Part(body.path(), None);
            let Some(payload) = fetched
                .iter()
                .find(|fetch| fetch.uid == Some(uid) && fetch.section(&path).is_some())
                .and_then(|fetch| fetch.section(&path))
            else {
                continue;
            };
            bytes += payload.len() as u64;
            if let (Some(text), Some(decoded)) = (texts.get_mut(&uid), body.decode(payload)) {
                text.body = if body.html {
                    text::from_html(&decoded)
                } else {
                    text::tidy(&decoded)
                };
            }
        }
    }
    Ok((texts.into_values().collect(), bytes))
}
