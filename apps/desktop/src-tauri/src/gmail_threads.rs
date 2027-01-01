//! Gmail assigns the only conversation identity used here. Subjects and other
//! sender-controlled headers never group two messages.
use super::*;
use imap_proto::{
    parser::parse_response,
    types::{AttributeValue, Response},
};
use serde::Serialize;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex};
use std::{
    collections::BTreeMap,
    io::{Read, Write},
};

const MAX_FOLDER_SCAN: u32 = 20_000;
const MAX_SEARCH_HITS: usize = 5_000;
const SEARCH_FETCH_BATCH: usize = 400;
const THREAD_FIELDS: &str = "(UID FLAGS X-GM-THRID X-GM-MSGID)";
const MAX_HISTORY: usize = 100;

/// Folder scans kept between page requests; each holds a few bytes per message.
const MAX_SAVED_SCANS: usize = 16;

/// A folder as Gmail last described it. New mail raises UIDNEXT, any flag change raises
/// HIGHESTMODSEQ, and removals lower EXISTS, so a match means the folder holds the same
/// messages with the same flags as when it was scanned.
#[derive(Clone, Copy, PartialEq, Eq)]
struct FolderState {
    validity: u32,
    next: u32,
    exists: u32,
    modseq: u64,
}

struct SavedScan {
    state: FolderState,
    rows: Arc<Vec<Meta>>,
    used: u64,
}

#[derive(Default)]
struct SavedScans {
    scans: HashMap<(String, String), SavedScan>,
    clock: u64,
}

/// Per account and folder, so paging reuses one scan instead of reading every message's
/// conversation identity again for each page.
static SAVED_SCANS: LazyLock<Mutex<SavedScans>> = LazyLock::new(Default::default);

fn saved_scan(account: &str, name: &str, state: FolderState) -> Option<Arc<Vec<Meta>>> {
    let mut saved = SAVED_SCANS.lock().ok()?;
    saved.clock += 1;
    let clock = saved.clock;
    let scan = saved
        .scans
        .get_mut(&(account.to_owned(), name.to_owned()))?;
    if scan.state != state {
        return None;
    }
    scan.used = clock;
    Some(scan.rows.clone())
}

fn save_scan(account: &str, name: &str, state: FolderState, rows: Arc<Vec<Meta>>) {
    let Ok(mut saved) = SAVED_SCANS.lock() else {
        return;
    };
    saved.clock += 1;
    let used = saved.clock;
    let key = (account.to_owned(), name.to_owned());
    if !saved.scans.contains_key(&key) && saved.scans.len() >= MAX_SAVED_SCANS {
        if let Some(oldest) = saved
            .scans
            .iter()
            .min_by_key(|(_, scan)| scan.used)
            .map(|(key, _)| key.clone())
        {
            saved.scans.remove(&oldest);
        }
    }
    saved.scans.insert(key, SavedScan { state, rows, used });
}

/// Drop saved scans for one account, or for every account when `account` is None.
pub(super) fn forget_scans(account: Option<&str>) {
    if let Ok(mut saved) = SAVED_SCANS.lock() {
        match account {
            Some(account) => saved.scans.retain(|(owner, _), _| owner != account),
            None => saved.scans.clear(),
        }
    }
}

#[derive(Clone, Copy, Default)]
pub(super) struct Meta {
    seq: u32,
    pub(super) uid: u32,
    pub(super) thread: u64,
    message: u64,
    unread: bool,
    starred: bool,
    draft: bool,
}

pub(super) fn metadata<T: Read + Write>(
    imap: &mut imap::Session<T>,
    command: &str,
) -> Result<Vec<Meta>> {
    let response = imap
        .run_command_and_read_response(command)
        .map_err(because("Gmail could not read conversation identifiers."))?;
    let mut input = response.as_slice();
    let mut entries = BTreeMap::new();
    while !input.is_empty() {
        let (remaining, row) = parse_response(input)
            .map_err(|_| "Gmail returned invalid conversation identifiers.")?;
        input = remaining;
        if let Response::Fetch(seq, attrs) = row {
            let mut meta = Meta {
                seq,
                ..Meta::default()
            };
            for a in attrs {
                match a {
                    AttributeValue::Uid(uid) => meta.uid = uid,
                    AttributeValue::GmailThrId(id) => meta.thread = id,
                    AttributeValue::GmailMsgId(id) => meta.message = id,
                    AttributeValue::Flags(flags) => {
                        meta.unread = !flags.iter().any(|f| f.eq_ignore_ascii_case("\\Seen"));
                        meta.starred = flags.iter().any(|f| f.eq_ignore_ascii_case("\\Flagged"));
                        meta.draft = flags.iter().any(|f| f.eq_ignore_ascii_case("\\Draft"));
                    }
                    _ => {}
                }
            }
            if meta.seq > 0 && meta.uid > 0 && meta.thread > 0 && meta.message > 0 {
                if entries.insert(meta.uid, meta).is_some() {
                    return Err("Gmail returned duplicate conversation metadata.");
                }
            }
        }
    }
    Ok(entries.into_values().collect())
}

pub(super) fn thread_key(thread: u64) -> String {
    format!("gmail-thread:{thread}")
}

/// Stable Gmail identities survive a move, unlike folder-local IMAP UIDs.
pub(super) fn action_message_ids<T: Read + Write>(
    imap: &mut imap::Session<T>,
    uids: &[u32],
) -> Result<Vec<(u32, u64)>> {
    let mut identities = Vec::with_capacity(uids.len());
    let mut unique = HashSet::new();
    for batch in uids.chunks(SEARCH_FETCH_BATCH) {
        let set = batch
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let rows = metadata(imap, &format!("UID FETCH {set} {THREAD_FIELDS}"))?;
        for uid in batch {
            let row = rows
                .iter()
                .find(|row| row.uid == *uid)
                .ok_or("Gmail could not identify these messages for retry.")?;
            if !unique.insert(row.message) {
                return Err("Gmail returned duplicate message identifiers.");
            }
            identities.push((*uid, row.message));
        }
    }
    Ok(identities)
}

/// Resolve a grouped row within the already-selected source mailbox. Every
/// candidate is verified again before a mutation can use the resulting UID set.
pub(super) fn action_uids<T: Read + Write>(
    imap: &mut imap::Session<T>,
    uid: u32,
) -> Result<Vec<u32>> {
    let anchor = metadata(imap, &format!("UID FETCH {uid} {THREAD_FIELDS}"))?
        .into_iter()
        .find(|row| row.uid == uid && !row.draft)
        .ok_or("Gmail did not identify this conversation. Reload the folder to check.")?;
    let mut ids = imap
        .uid_search(format!("X-GM-THRID {} UNDRAFT", anchor.thread))
        .map_err(because("Could not identify this conversation's messages."))?
        .into_iter()
        .filter(|id| *id > 0)
        .collect::<Vec<_>>();
    if !ids.contains(&uid) || ids.len() > MAX_SEARCH_HITS {
        return Err("The Gmail conversation changed or is too large. Reload the folder to check.");
    }
    ids.sort_unstable();
    for batch in ids.chunks(SEARCH_FETCH_BATCH) {
        let set = batch
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let rows = metadata(imap, &format!("UID FETCH {set} {THREAD_FIELDS}"))?;
        if batch.iter().any(|uid| {
            !rows
                .iter()
                .any(|row| row.uid == *uid && row.thread == anchor.thread && !row.draft)
        }) {
            return Err("The Gmail conversation changed. No messages were changed.");
        }
    }
    Ok(ids)
}

#[derive(Clone, Copy)]
struct Group {
    latest: Meta,
    size: usize,
    unread: bool,
    starred: bool,
}

fn group_messages(mut rows: Vec<Meta>) -> Vec<Group> {
    rows.sort_unstable_by_key(|row| std::cmp::Reverse(row.seq));
    let mut groups: Vec<Group> = Vec::new();
    let mut by_thread = HashMap::new();
    for row in rows.into_iter().filter(|row| !row.draft) {
        let index = *by_thread.entry(row.thread).or_insert_with(|| {
            groups.push(Group {
                latest: row,
                size: 0,
                unread: false,
                starred: false,
            });
            groups.len() - 1
        });
        let group = &mut groups[index];
        group.size += 1;
        group.unread |= row.unread;
        group.starred |= row.starred;
    }
    groups
}

fn get_summaries<T: Read + Write>(
    imap: &mut imap::Session<T>,
    folder: &str,
    epoch: u32,
    wanted: &[u32],
    query: &str,
) -> Result<HashMap<u32, Email>> {
    if wanted.is_empty() {
        return Ok(HashMap::new());
    }
    let uids = wanted
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let requested = wanted.iter().copied().collect::<HashSet<_>>();
    let fetched = imap
        .uid_fetch(uids, query)
        .map_err(because("Gmail could not load conversation headers."))?;
    let mut out = HashMap::new();
    for fetch in fetched.iter() {
        if let Some(uid) = fetch.uid.filter(|uid| requested.contains(uid)) {
            // Gmail may send unsolicited flag-only FETCH responses.
            if fetch.header().is_none() && fetch.internal_date().is_none() {
                continue;
            }
            let mut email = summary(fetch, folder, epoch)?;
            email.sent = fetch
                .gmail_labels()
                .map(|mut labels| labels.any(|label| label.eq_ignore_ascii_case("\\Sent")));
            out.insert(uid, email);
        }
    }
    Ok(out)
}

pub(super) fn folder_page<T: Read + Write>(
    imap: &mut imap::Session<T>,
    account: Option<&str>,
    name: &str,
    folder: &str,
    position: u64,
    limit: u32,
) -> Result<Option<Page>> {
    let mailbox = imap
        .examine(name)
        .map_err(because("Gmail could not open that folder."))?;
    let epoch = mailbox_epoch(&mailbox)?;
    if mailbox.exists == 0 {
        return Ok(Some(Page {
            position,
            total: Some(0),
            emails: vec![],
        }));
    }
    // Fail open to the standard message list on very large mailboxes or if
    // the server cannot supply complete metadata. Never hide a folder row.
    if mailbox.exists > MAX_FOLDER_SCAN {
        return Ok(None);
    }
    // Without every one of these, a change could go unnoticed: scan each time instead.
    let state = match (account, mailbox.uid_next, mailbox.highest_mod_seq) {
        (Some(_), Some(next), Some(modseq)) if next > 0 && modseq > 0 => Some(FolderState {
            validity: epoch,
            next,
            exists: mailbox.exists,
            modseq,
        }),
        _ => None,
    };
    if let (Some(account), Some(state)) = (account, state) {
        if let Some(rows) = saved_scan(account, name, state) {
            return grouped_page(imap, folder, epoch, position, limit, (*rows).clone()).map(Some);
        }
    }
    if !has_extension(imap) {
        return Ok(None);
    }
    let command = format!("FETCH 1:{} {THREAD_FIELDS}", mailbox.exists);
    let Ok(mut rows) = metadata(imap, &command) else {
        return Ok(None);
    };
    rows.retain(|row| row.seq <= mailbox.exists);
    let unique = rows.iter().map(|row| row.seq).collect::<HashSet<_>>();
    if unique.len() != mailbox.exists as usize || unique.len() != rows.len() {
        return Ok(None);
    }
    if let (Some(account), Some(state)) = (account, state) {
        save_scan(account, name, state, Arc::new(rows.clone()));
    }
    grouped_page(imap, folder, epoch, position, limit, rows).map(Some)
}

pub(super) fn search_page<T: Read + Write>(
    imap: &mut imap::Session<T>,
    name: &str,
    folder: &str,
    position: u64,
    limit: u32,
    query: &str,
) -> Result<Page> {
    let mailbox = imap
        .examine(name)
        .map_err(because("Gmail could not open the search mailbox."))?;
    let epoch = mailbox_epoch(&mailbox)?;
    let mut ids = imap
        .uid_search(query)
        .map_err(because("Gmail could not run that search."))?;
    ids.remove(&0);
    if ids.len() > MAX_SEARCH_HITS {
        return Err("Too many matching messages. Narrow your search with a sender or date.");
    }
    let mut sorted = ids.iter().copied().collect::<Vec<_>>();
    sorted.sort_unstable();
    let mut rows = Vec::with_capacity(sorted.len());
    for batch in sorted.chunks(SEARCH_FETCH_BATCH) {
        let sequence = batch
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let fetched = metadata(imap, &format!("UID FETCH {sequence} {THREAD_FIELDS}"))?;
        rows.extend(
            fetched
                .into_iter()
                .filter(|row| batch.binary_search(&row.uid).is_ok()),
        );
    }
    // A concurrent mailbox change or missing IDs must not silently hide a match.
    if rows.len() != ids.len() {
        return Err("Gmail search results changed or could not be grouped. Try Refresh.");
    }
    grouped_page(imap, folder, epoch, position, limit, rows)
}

fn grouped_page<T: Read + Write>(
    imap: &mut imap::Session<T>,
    folder: &str,
    epoch: u32,
    position: u64,
    limit: u32,
    rows: Vec<Meta>,
) -> Result<Page> {
    let all = group_messages(rows);
    let total = all.len() as u64;
    let page = all
        .into_iter()
        .skip(position as usize)
        .take(limit as usize)
        .collect::<Vec<_>>();
    let ids = page
        .iter()
        .map(|group| group.latest.uid)
        .collect::<Vec<_>>();
    let mut summaries = get_summaries(imap, folder, epoch, &ids, HEADERS)?;
    let important = gmail_important(imap, ids);
    let emails = page
        .into_iter()
        .filter_map(|group| {
            let mut email = summaries.remove(&group.latest.uid)?;
            email.thread_id = thread_key(group.latest.thread);
            email.thread_size = Some(group.size);
            email.keywords["$seen"] = json!(!group.unread);
            email.keywords["$flagged"] = json!(group.starred);
            email.is_important |= important.contains(&group.latest.uid);
            Some(email)
        })
        .collect();
    Ok(Page {
        position,
        total: Some(total),
        emails,
    })
}

pub(super) fn has_extension<T: Read + Write>(imap: &mut imap::Session<T>) -> bool {
    imap.capabilities()
        .is_ok_and(|cap| cap.has_str("X-GM-EXT-1"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    messages: Vec<Email>,
    truncated: bool,
}

pub fn conversation(state: &GmailState, account: &str, id: &str) -> Result<Conversation> {
    pool::with_session(state, account, |imap| read_conversation(imap, id))
}

fn read_conversation<T: Read + Write>(
    imap: &mut imap::Session<T>,
    id: &str,
) -> Result<Conversation> {
    let (_, name, epoch, uid) = email_location(id)?;
    if !has_extension(imap) {
        return Err("Gmail conversation history is unavailable for this connection.");
    }
    let selected = imap
        .examine(&name)
        .map_err(because("Gmail could not open that folder."))?;
    if mailbox_epoch(&selected)? != epoch {
        return Err("The Gmail folder changed; reload to open this conversation.");
    }
    let anchor = metadata(
        imap,
        &format!("UID FETCH {uid} (UID FLAGS X-GM-THRID X-GM-MSGID)"),
    )?
    .into_iter()
    .find(|entry| entry.uid == uid)
    .ok_or("Gmail did not identify the selected conversation.")?;
    let names = imap
        .list(None, Some("*"))
        .map_err(because("Gmail could not locate All Mail."))?;
    let mut all = names.iter().filter(|n| {
        !n.attributes()
            .contains(&imap_proto::types::NameAttribute::NoSelect)
            && folder_role(n.name(), n.attributes()) == Some("archive")
    });
    let archive = all
        .next()
        .filter(|_| all.next().is_none())
        .map(|n| n.name().to_owned())
        .ok_or("Gmail All Mail is not available over IMAP.")?;
    let folder = folder_id(&archive);
    // Use the same validation as the routed message ID before passing it to IMAP.
    folder_name(&folder)?;
    let mailbox = imap
        .examine(&archive)
        .map_err(because("Gmail could not open All Mail."))?;
    let epoch = mailbox_epoch(&mailbox)?;
    let found = imap
        .uid_search(format!("X-GM-THRID {} UNDRAFT", anchor.thread))
        .map_err(because("Gmail could not load this conversation."))?;
    let mut ids = found.into_iter().filter(|id| *id > 0).collect::<Vec<_>>();
    ids.sort_unstable_by(|a, b| b.cmp(a));
    let truncated = ids.len() > MAX_HISTORY;
    ids.truncate(MAX_HISTORY);
    let sequence = ids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let expected = ids.iter().copied().collect::<HashSet<_>>();
    let verified = if ids.is_empty() {
        Vec::new()
    } else {
        metadata(
            imap,
            &format!("UID FETCH {sequence} (UID FLAGS X-GM-THRID X-GM-MSGID)"),
        )?
    };
    // Keep the caller's original folder handle for the active row, so message
    // actions stay message-specific. Identify its cross-folder copy by X-GM-MSGID.
    let mut unique = HashSet::new();
    let mut wanted = Vec::new();
    let mut anchor_copy = None;
    for row in verified {
        if row.thread != anchor.thread
            || row.draft
            || !expected.contains(&row.uid)
            || !unique.insert(row.message)
        {
            continue;
        }
        if row.message == anchor.message {
            anchor_copy = Some(row.uid);
        }
        wanted.push(row.uid);
    }
    let mut summaries = get_summaries(
        imap,
        &folder,
        epoch,
        &wanted,
        "(UID FLAGS INTERNALDATE BODY.PEEK[HEADER]<0.32768> RFC822.SIZE X-GM-LABELS)",
    )?;
    let messages = wanted
        .into_iter()
        .filter_map(|uid| {
            let mut message = summaries.remove(&uid)?;
            if Some(uid) == anchor_copy {
                message.id = id.to_owned();
            }
            message.thread_id = thread_key(anchor.thread);
            Some(message)
        })
        .collect::<Vec<_>>();
    // UID assignment is Gmail's stable ordering within All Mail. The UI
    // additionally sorts by absolute time (not the sender's Date header).
    Ok(Conversation {
        messages,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::sync::{Arc, Mutex};

    struct Wire(Cursor<Vec<u8>>, Arc<Mutex<Vec<u8>>>);
    impl Read for Wire {
        fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
            self.0.read(bytes)
        }
    }
    impl Write for Wire {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.1.lock().unwrap().write(bytes)
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    /// A scripted connection for the session pool, signed in like [`wire`].
    fn pooled_wire(script: String) -> (pool::Conn, Arc<Mutex<Vec<u8>>>) {
        let log = Arc::new(Mutex::new(Vec::new()));
        let stream: Box<dyn pool::ReadWrite> = Box::new(Wire(
            Cursor::new(format!("* OK fixture\r\na1 OK login\r\n{script}").into_bytes()),
            log.clone(),
        ));
        let mut client = imap::Client::new(stream);
        client.read_greeting().unwrap();
        let session = client.login("test@example.test", "fixture").ok().unwrap();
        (pool::Conn::new(session, None), log)
    }

    fn wire(script: String) -> (imap::Session<Wire>, Arc<Mutex<Vec<u8>>>) {
        let log = Arc::new(Mutex::new(Vec::new()));
        let mut client = imap::Client::new(Wire(
            Cursor::new(format!("* OK fixture\r\na1 OK login\r\n{script}").into_bytes()),
            log.clone(),
        ));
        client.read_greeting().unwrap();
        (
            client.login("test@example.test", "fixture").ok().unwrap(),
            log,
        )
    }
    /// One page of a plain folder, answered with tags starting at `a{tag}`.
    fn plain_page(tag: u32) -> String {
        format!(
            "* 1 EXISTS\r\n* OK [UIDVALIDITY 42] fixture\r\na{} OK examine\r\n{}a{} OK headers\r\n\
             * SEARCH\r\na{} OK importance\r\n",
            tag,
            header(1, 501, "only", ""),
            tag + 1,
            tag + 2
        )
    }

    struct Pooled {
        state: GmailState,
        account: String,
        scripts: Vec<String>,
        connects: usize,
        logs: Vec<Arc<Mutex<Vec<u8>>>>,
    }

    impl Pooled {
        fn new(account: &str, scripts: Vec<String>) -> Self {
            let state = GmailState::default();
            sign_in_again(&state, account);
            Self {
                state,
                account: account.to_owned(),
                scripts,
                connects: 0,
                logs: vec![],
            }
        }

        fn page(&mut self) -> Result<Page> {
            let folder = folder_id("Receipts");
            let (scripts, connects, logs) = (&mut self.scripts, &mut self.connects, &mut self.logs);
            pool::run(
                &self.state,
                &self.account,
                |_| {
                    *connects += 1;
                    let (conn, log) = pooled_wire(scripts.remove(0));
                    logs.push(log);
                    Ok(conn)
                },
                |imap| mailbox::read_page(imap, "Receipts", &folder, 0, 1),
            )
        }

        fn idle(&self) -> usize {
            self.state.0.lock().unwrap().pool.idle_count(&self.account)
        }

        fn commands(&self, connection: usize) -> String {
            String::from_utf8(self.logs[connection].lock().unwrap().clone()).unwrap()
        }
    }

    fn sign_in_again(state: &GmailState, account: &str) {
        state.0.lock().unwrap().credentials.insert(
            account.to_owned(),
            Arc::new(CredentialsOnly {
                account_id: account.to_owned(),
                username: "test@example.test".to_owned(),
                password: "fixture".to_owned(),
                google: None,
            }),
        );
    }

    #[test]
    fn repeated_page_loads_reuse_one_signed_in_session() {
        let mut pooled = Pooled::new("gmail-reuse", vec![plain_page(2) + &plain_page(5)]);
        for _ in 0..2 {
            assert_eq!(
                pooled.page().unwrap().emails[0].id,
                email_id(&folder_id("Receipts"), 42, 501)
            );
            assert_eq!(pooled.idle(), 1);
        }
        assert_eq!(pooled.connects, 1);
        // Each borrower opens its own folder instead of trusting an earlier selection.
        let commands = pooled.commands(0);
        assert_eq!(commands.matches("EXAMINE \"Receipts\"").count(), 2);
        assert!(!commands.contains("NOOP"));
        assert!(!commands.contains("LOGOUT"));
    }

    #[test]
    fn a_dead_pooled_session_is_replaced_and_the_request_retried_once() {
        // Gmail closes the first connection after one page; the next read and NOOP hit EOF.
        let mut pooled = Pooled::new("gmail-dead", vec![plain_page(2), plain_page(2)]);
        pooled.page().unwrap();
        pooled.page().unwrap();
        assert_eq!(pooled.connects, 2);
        assert!(pooled.commands(0).contains("a5 EXAMINE \"Receipts\""));
        assert!(pooled.commands(0).contains("a6 NOOP"));
        assert_eq!(pooled.idle(), 1);
    }

    #[test]
    fn a_failed_request_on_a_live_session_is_not_retried() {
        let mut pooled = Pooled::new(
            "gmail-live",
            vec![plain_page(2) + "a5 NO [NONEXISTENT] Unknown folder\r\na6 OK noop\r\n"],
        );
        pooled.page().unwrap();
        assert_eq!(
            pooled.page().err().unwrap(),
            "Gmail could not open that folder."
        );
        assert_eq!(pooled.connects, 1);
        // The answer was genuine, so the session stays available.
        assert_eq!(pooled.idle(), 1);
    }

    #[test]
    fn a_permanent_rejection_of_a_pooled_session_is_not_retried() {
        let refused = "NO [AUTHENTICATIONFAILED] Invalid credentials\r\n";
        // Checked after a long idle.
        let mut pooled = Pooled::new("gmail-refused", vec![plain_page(2) + "a5 " + refused]);
        pooled.page().unwrap();
        pooled
            .state
            .0
            .lock()
            .unwrap()
            .pool
            .age(std::time::Duration::from_secs(2 * 60));
        assert!(pooled.page().is_err());
        assert_eq!((pooled.connects, pooled.idle()), (1, 0));
        // Checked after a failed request: the request's own error is kept.
        let mut pooled = Pooled::new(
            "gmail-refused-later",
            vec![plain_page(2) + "a5 NO [NONEXISTENT] Unknown folder\r\na6 " + refused],
        );
        pooled.page().unwrap();
        assert_eq!(
            pooled.page().err().unwrap(),
            "Gmail could not open that folder."
        );
        assert_eq!((pooled.connects, pooled.idle()), (1, 0));
    }

    #[test]
    fn a_long_idle_session_is_checked_before_reuse_and_expires_later() {
        let mut pooled = Pooled::new(
            "gmail-idle",
            vec![
                plain_page(2) + "a5 OK noop\r\n" + &plain_page(6),
                plain_page(2),
            ],
        );
        pooled.page().unwrap();
        pooled
            .state
            .0
            .lock()
            .unwrap()
            .pool
            .age(std::time::Duration::from_secs(2 * 60));
        pooled.page().unwrap();
        assert!(pooled.commands(0).contains("a5 NOOP"));
        assert_eq!(pooled.connects, 1);
        pooled
            .state
            .0
            .lock()
            .unwrap()
            .pool
            .age(std::time::Duration::from_secs(10 * 60));
        pooled.page().unwrap();
        assert_eq!(pooled.connects, 2);
    }

    #[test]
    fn disconnecting_or_signing_in_again_drops_pooled_sessions() {
        let mut pooled = Pooled::new(
            "gmail-gone",
            vec![plain_page(2), plain_page(2), plain_page(2)],
        );
        pooled.page().unwrap();
        // New credentials for the same account never inherit the old session.
        sign_in_again(&pooled.state, "gmail-gone");
        pooled.page().unwrap();
        assert_eq!(pooled.connects, 2);
        assert_eq!(pooled.idle(), 1);
        disconnect_account(&pooled.state, "gmail-gone").unwrap();
        assert_eq!(pooled.idle(), 0);
        assert_eq!(
            pooled.page().err().unwrap(),
            "This Gmail account is not connected."
        );
        sign_in_again(&pooled.state, "gmail-gone");
        pooled.page().unwrap();
        assert_eq!(pooled.connects, 3);
        // `disconnect` also clears every account's saved scans, which other tests share.
        pool::forget(&mut pooled.state.0.lock().unwrap(), None);
        assert_eq!(pooled.idle(), 0);
    }

    #[test]
    fn concurrent_borrowers_never_share_a_session() {
        let state = GmailState::default();
        sign_in_again(&state, "gmail-busy");
        let connects = std::sync::atomic::AtomicUsize::new(0);
        let folder = folder_id("Receipts");
        // The outer request still holds its session while the inner one runs.
        pool::run(
            &state,
            "gmail-busy",
            |_| {
                connects.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                Ok(pooled_wire(plain_page(2)).0)
            },
            |outer| {
                pool::run(
                    &state,
                    "gmail-busy",
                    |_| {
                        connects.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                        Ok(pooled_wire(plain_page(2)).0)
                    },
                    |inner| mailbox::read_page(inner, "Receipts", &folder, 0, 1),
                )?;
                mailbox::read_page(outer, "Receipts", &folder, 0, 1)
            },
        )
        .unwrap();
        assert_eq!(connects.into_inner(), 2);
        assert_eq!(state.0.lock().unwrap().pool.idle_count("gmail-busy"), 2);
    }

    #[test]
    fn project_links_identity_and_reopens_a_verified_uid_after_archive() {
        let (mut stale, log) =
            wire("* 2 EXISTS\r\n* OK [UIDVALIDITY 88] fixture\r\na2 OK examine\r\n".to_string());
        let original = email_id(&folder_id("INBOX"), 42, 501);
        assert!(project_thread_key_at(&mut stale, &original).is_err());
        assert!(!String::from_utf8(log.lock().unwrap().clone())
            .unwrap()
            .contains("UID FETCH"));

        let (mut source, _) = wire(
            "* 2 EXISTS\r\n* OK [UIDVALIDITY 42] fixture\r\na2 OK examine\r\n* 1 FETCH (UID 501 FLAGS (\\Seen) X-GM-THRID 18446744073709551615 X-GM-MSGID 900)\r\na3 OK fetch\r\n".to_string()
        );
        assert_eq!(
            project_thread_key_at(&mut source, &original).unwrap(),
            "18446744073709551615"
        );

        let (mut archive, log) = wire(concat!(
            "* LIST (\\HasNoChildren \\All) \"/\" \"[Gmail]/Localized Archive\"\r\na2 OK list\r\n",
            "* 4 EXISTS\r\n* OK [UIDVALIDITY 919] fixture\r\na3 OK examine\r\n",
            "* SEARCH 700 701 702\r\na4 OK search\r\n",
            "* 1 FETCH (UID 700 FLAGS (\\Seen) X-GM-THRID 18446744073709551615 X-GM-MSGID 900)\r\n",
            "* 2 FETCH (UID 701 FLAGS (\\Draft) X-GM-THRID 18446744073709551615 X-GM-MSGID 901)\r\n",
            "* 3 FETCH (UID 702 FLAGS () X-GM-THRID 777 X-GM-MSGID 902)\r\n",
            "* 4 FETCH (UID 999 FLAGS () X-GM-THRID 18446744073709551615 X-GM-MSGID 903)\r\na5 OK fetch\r\n",
        ).to_owned());
        assert_eq!(
            project_resolve_thread_at(&mut archive, u64::MAX).unwrap(),
            email_id(&folder_id("[Gmail]/Localized Archive"), 919, 700)
        );
        let commands = String::from_utf8(log.lock().unwrap().clone()).unwrap();
        assert!(commands.contains("UID SEARCH X-GM-THRID 18446744073709551615 UNDRAFT"));
        assert!(!commands.contains(" STORE "));
        assert!(!commands.contains("BODY"));
    }

    fn header(seq: u32, uid: u32, sender: &str, labels: &str) -> String {
        // All fixtures deliberately share the same subject.
        let header = format!(
            "Subject: Same subject\r\nFrom: {sender}@example.test\r\nTo: test@example.test\r\n\r\n"
        );
        format!("* {seq} FETCH (UID {uid} FLAGS (\\Seen) INTERNALDATE \"02-Dec-2026 12:23:00 +0000\" BODY[HEADER]<0> {{{}}}\r\n{header} RFC822.SIZE 150{labels})\r\n",header.len())
    }
    const CAPABILITY: &str = "* CAPABILITY IMAP4rev1 X-GM-EXT-1\r\n";

    #[test]
    fn wire_groups_inbox_before_pagination_and_aggregates_unread() {
        let (mut client, log) = wire(format!(
            "* 4 EXISTS\r\n* OK [UIDVALIDITY 42] fixture\r\na2 OK examine\r\n{CAPABILITY}a3 OK capabilities\r\n\
            * 4 FETCH (X-GM-THRID 18446744073709551614 UID 504 X-GM-MSGID 6004 FLAGS (\\Seen))\r\n\
            * 1 FETCH (UID 501 FLAGS (\\Flagged) X-GM-THRID 18446744073709551614 X-GM-MSGID 6001)\r\n\
            * 3 FETCH (UID 503 FLAGS () X-GM-THRID 80 X-GM-MSGID 6003)\r\n\
            * 2 FETCH (UID 502 FLAGS (\\Seen) X-GM-THRID 80 X-GM-MSGID 6002)\r\n\
            a4 OK metadata\r\n{}a5 OK headers\r\n* SEARCH 504\r\na6 OK importance\r\n",
            header(4,504,"newest","")
        ));
        let page = folder_page(&mut client, None, "INBOX", &folder_id("INBOX"), 0, 1)
            .unwrap()
            .unwrap();
        assert_eq!(page.total, Some(2));
        assert_eq!(page.emails.len(), 1);
        let row = &page.emails[0];
        assert_eq!(row.thread_id, "gmail-thread:18446744073709551614");
        assert_eq!(row.thread_size, Some(2));
        assert_eq!(row.keywords["$seen"], false);
        assert_eq!(row.keywords["$flagged"], true);
        assert_eq!(row.from[0].email, "newest@example.test");
        let commands = String::from_utf8(log.lock().unwrap().clone()).unwrap();
        assert!(commands.contains("FETCH 1:4 (UID FLAGS X-GM-THRID X-GM-MSGID)"));
        assert!(commands.contains("UID FETCH 504 (UID FLAGS INTERNALDATE BODY.PEEK[HEADER]"));
        assert!(!commands.contains("UID FETCH 501"));
        assert!(!commands.contains(" STORE "));
    }

    fn cached_inbox(modseq: u64, scan: bool) -> String {
        let examine = format!(
            "* 4 EXISTS\r\n* OK [UIDVALIDITY 42] fixture\r\n* OK [UIDNEXT 505] next\r\n\
             * OK [HIGHESTMODSEQ {modseq}] modseq\r\na2 OK examine\r\n"
        );
        if !scan {
            return format!(
                "{examine}{}a3 OK headers\r\n* SEARCH\r\na4 OK importance\r\n",
                header(4, 504, "newest", "")
            );
        }
        format!(
            "{examine}{CAPABILITY}a3 OK capabilities\r\n\
             * 1 FETCH (UID 501 FLAGS () X-GM-THRID 70 X-GM-MSGID 6001)\r\n\
             * 2 FETCH (UID 502 FLAGS () X-GM-THRID 80 X-GM-MSGID 6002)\r\n\
             * 3 FETCH (UID 503 FLAGS () X-GM-THRID 80 X-GM-MSGID 6003)\r\n\
             * 4 FETCH (UID 504 FLAGS () X-GM-THRID 90 X-GM-MSGID 6004)\r\n\
             a4 OK metadata\r\n{}a5 OK headers\r\n* SEARCH\r\na6 OK importance\r\n",
            header(4, 504, "newest", "")
        )
    }

    #[test]
    fn paging_reuses_a_folder_scan_until_gmail_reports_a_change() {
        let account = "scan-cache@example.test";
        let inbox = folder_id("INBOX");
        let page = |modseq, scan| {
            let (mut client, log) = wire(cached_inbox(modseq, scan));
            let page = folder_page(&mut client, Some(account), "INBOX", &inbox, 0, 1)
                .unwrap()
                .unwrap();
            assert_eq!(page.total, Some(3));
            assert_eq!(page.emails[0].thread_id, "gmail-thread:90");
            let commands = String::from_utf8(log.lock().unwrap().clone()).unwrap();
            commands
        };
        assert!(page(7, true).contains("FETCH 1:4 (UID FLAGS X-GM-THRID X-GM-MSGID)"));
        assert!(!page(7, false).contains("FETCH 1:4"));
        // A flag change anywhere in the folder raises HIGHESTMODSEQ: scan again.
        assert!(page(8, true).contains("FETCH 1:4 (UID FLAGS X-GM-THRID X-GM-MSGID)"));
        forget_scans(Some(account));
        assert!(page(8, true).contains("FETCH 1:4 (UID FLAGS X-GM-THRID X-GM-MSGID)"));
    }

    #[test]
    fn a_folder_without_a_change_counter_is_scanned_every_time() {
        for _ in 0..2 {
            let (mut client, log) = wire(format!(
                "* 1 EXISTS\r\n* OK [UIDVALIDITY 42] fixture\r\n* OK [UIDNEXT 502] next\r\n\
                 a2 OK examine\r\n{CAPABILITY}a3 OK capabilities\r\n\
                 * 1 FETCH (UID 501 FLAGS () X-GM-THRID 70 X-GM-MSGID 6001)\r\n\
                 a4 OK metadata\r\n{}a5 OK headers\r\n* SEARCH\r\na6 OK importance\r\n",
                header(1, 501, "only", "")
            ));
            folder_page(
                &mut client,
                Some("no-modseq@example.test"),
                "INBOX",
                &folder_id("INBOX"),
                0,
                1,
            )
            .unwrap()
            .unwrap();
            assert!(String::from_utf8(log.lock().unwrap().clone())
                .unwrap()
                .contains("FETCH 1:1"));
        }
    }

    #[test]
    fn localized_starred_groups_before_paging_using_gmail_identity() {
        let name = "[Gmail]/Suivis";
        let folder = folder_id(name);
        for (position, uid, size, thread) in [(0, 504, 3, 700), (1, 502, 1, 800)] {
            let (mut client, log) = wire(format!(
                "* LIST (\\HasNoChildren \\Flagged) \"/\" \"{name}\"\r\na2 OK list\r\n\
                 * 4 EXISTS\r\n* OK [UIDVALIDITY 42] fixture\r\na3 OK examine\r\n\
                 {CAPABILITY}a4 OK capabilities\r\n\
                 * 4 FETCH (UID 504 FLAGS (\\Seen \\Flagged) X-GM-THRID 700 X-GM-MSGID 6004)\r\n\
                 * 1 FETCH (UID 501 FLAGS (\\Flagged) X-GM-THRID 700 X-GM-MSGID 6001)\r\n\
                 * 3 FETCH (UID 503 FLAGS (\\Seen \\Flagged) X-GM-THRID 700 X-GM-MSGID 6003)\r\n\
                 * 2 FETCH (UID 502 FLAGS (\\Seen \\Flagged) X-GM-THRID 800 X-GM-MSGID 6002)\r\n\
                 a5 OK metadata\r\n{}a6 OK headers\r\n* SEARCH\r\na7 OK importance\r\n",
                header(if uid == 504 { 4 } else { 2 }, uid, "latest", "")
            ));
            let page =
                mailbox::query_page(&mut client, None, name, &folder, position, 1, "ALL").unwrap();
            assert_eq!((page.position, page.total), (position, Some(2)));
            assert_eq!(page.emails.len(), 1);
            let row = &page.emails[0];
            assert_eq!(row.id, email_id(&folder, 42, uid));
            assert_eq!(row.thread_id, format!("gmail-thread:{thread}"));
            assert_eq!(row.thread_size, Some(size));
            assert_eq!(row.keywords["$flagged"], true);
            assert_eq!(row.keywords["$seen"], position != 0);
            let commands = String::from_utf8(log.lock().unwrap().clone()).unwrap();
            assert!(commands.contains("FETCH 1:4 (UID FLAGS X-GM-THRID X-GM-MSGID)"));
            assert!(commands.contains(&format!("UID FETCH {uid} (UID FLAGS INTERNALDATE")));
            assert!(!commands.contains(" STORE "));
        }
    }

    #[test]
    fn a_folder_named_starred_without_the_special_use_role_stays_message_based() {
        let name = "Starred";
        let folder = folder_id(name);
        let (mut client, _) = wire(format!(
            "* LIST (\\HasNoChildren) \"/\" \"{name}\"\r\na2 OK list\r\n\
             * 1 EXISTS\r\n* OK [UIDVALIDITY 42] fixture\r\na3 OK examine\r\n\
             {}a4 OK headers\r\n* SEARCH\r\na5 OK importance\r\n",
            header(1, 501, "single", "")
        ));
        let page = mailbox::query_page(&mut client, None, name, &folder, 0, 30, "ALL").unwrap();
        assert_eq!(page.total, Some(1));
        assert_eq!(page.emails[0].thread_size, None);
    }

    #[test]
    fn search_forwards_gmail_operators_and_pages_unique_conversations() {
        let (mut client, log) = wire(format!(
            "* 5900 EXISTS\r\n* OK [UIDVALIDITY 99] fixture\r\na2 OK examine\r\n\
             * SEARCH 412 205 731 915\r\na3 OK search\r\n\
             * 20 FETCH (UID 205 FLAGS () X-GM-THRID 84 X-GM-MSGID 6001)\r\n\
             * 60 FETCH (UID 412 FLAGS (\\Seen) X-GM-THRID 84 X-GM-MSGID 6002)\r\n\
             * 90 FETCH (UID 731 FLAGS () X-GM-THRID 712 X-GM-MSGID 6003)\r\n\
             * 91 FETCH (UID 915 FLAGS (\\Draft) X-GM-THRID 311 X-GM-MSGID 6004)\r\n\
             a4 OK metadata\r\n{}a5 OK headers\r\n* SEARCH\r\na6 OK importance\r\n",
            header(60, 412, "latest-match", "")
        ));
        let expr = "from:amazon.com has:attachment newer_than:30d";
        let name = "[Gmail]/Tous les messages";
        let folder = folder_id(name);
        let page = search_page(
            &mut client,
            name,
            &folder,
            1,
            1,
            &query_text(Some(expr)).unwrap(),
        )
        .unwrap();
        assert_eq!((page.position, page.total), (1, Some(2)));
        assert_eq!(page.emails[0].id, email_id(&folder, 99, 412));
        assert_eq!(page.emails[0].thread_id, "gmail-thread:84");
        assert_eq!(page.emails[0].thread_size, Some(2));
        let commands = String::from_utf8(log.lock().unwrap().clone()).unwrap();
        assert!(commands.contains(&format!("UID SEARCH UNDRAFT X-GM-RAW \"{expr}\"")));
        assert!(commands.contains("UID FETCH 205,412,731,915 (UID FLAGS X-GM-THRID X-GM-MSGID)"));
        assert!(commands.contains("EXAMINE \"[Gmail]/Tous les messages\""));
        assert!(!commands.contains(" STORE "));
    }

    #[test]
    fn empty_search_results_do_not_fetch_headers() {
        let (mut client, log) = wire(
            "* 3 EXISTS\r\n* OK [UIDVALIDITY 99] fixture\r\na2 OK examine\r\n\
             * SEARCH\r\na3 OK search\r\n"
                .into(),
        );
        let result = search_page(
            &mut client,
            "INBOX",
            &folder_id("INBOX"),
            0,
            30,
            &query_text(Some("subject:café")).unwrap(),
        )
        .unwrap();
        assert_eq!(result.total, Some(0));
        assert!(result.emails.is_empty());
        let commands = String::from_utf8(log.lock().unwrap().clone()).unwrap();
        assert!(commands.contains("UID SEARCH CHARSET UTF-8 UNDRAFT X-GM-RAW \"subject:café\""));
        assert!(!commands.contains("FETCH"));
    }

    #[test]
    fn wire_loads_received_and_sent_from_localized_all_mail_without_bodies() {
        let (mut client, log) = wire(format!(
            "{CAPABILITY}a2 OK capabilities\r\n* 1 EXISTS\r\n* OK [UIDVALIDITY 42] fixture\r\na3 OK examine\r\n\
            * 1 FETCH (UID 504 FLAGS () X-GM-THRID 700 X-GM-MSGID 6004)\r\na4 OK anchor\r\n\
            * LIST (\\HasNoChildren \\All) \"/\" \"[Gmail]/Tous les messages\"\r\na5 OK list\r\n\
            * 4 EXISTS\r\n* OK [UIDVALIDITY 99] fixture\r\na6 OK examine\r\n\
            * SEARCH 801 802 803 804\r\na7 OK search\r\n\
            * 1 FETCH (UID 801 FLAGS () X-GM-THRID 700 X-GM-MSGID 6004)\r\n\
            * 2 FETCH (UID 802 FLAGS (\\Seen) X-GM-THRID 700 X-GM-MSGID 6005)\r\n\
            * 3 FETCH (UID 803 FLAGS () X-GM-THRID 701 X-GM-MSGID 6006)\r\n\
            * 4 FETCH (UID 804 FLAGS (\\Draft) X-GM-THRID 700 X-GM-MSGID 6007)\r\na8 OK verified\r\n\
            {}{}a9 OK headers\r\n",
            header(1,801,"friend",r" X-GM-LABELS (\Inbox)"),
            header(2,802,"me",r" X-GM-LABELS (\Sent)")
        ));
        let anchor = email_id(&folder_id("INBOX"), 42, 504);
        let thread = read_conversation(&mut client, &anchor).unwrap();
        assert!(!thread.truncated);
        assert_eq!(thread.messages.len(), 2);
        assert_eq!(thread.messages[0].id, anchor);
        assert_eq!(thread.messages[0].sent, Some(false));
        assert_eq!(thread.messages[1].sent, Some(true));
        assert_eq!(thread.messages[1].thread_id, "gmail-thread:700");
        assert!(thread
            .messages
            .iter()
            .all(|m| m.text_body.is_none() && m.html_body.is_none()));
        let commands = String::from_utf8(log.lock().unwrap().clone()).unwrap();
        assert!(commands.contains("UID SEARCH X-GM-THRID 700 UNDRAFT"));
        assert!(commands.contains("UID FETCH 801,802 (UID FLAGS INTERNALDATE"));
        assert!(!commands.contains("BODYSTRUCTURE"));
        assert!(!commands.contains(" STORE "));
    }

    #[test]
    fn stale_folder_or_missing_gmail_extension_fails_without_searching_all_mail() {
        let (mut client,log) = wire(format!("{CAPABILITY}a2 OK capabilities\r\n* 1 EXISTS\r\n* OK [UIDVALIDITY 43] changed\r\na3 OK examine\r\n"));
        assert!(read_conversation(&mut client, &email_id(&folder_id("INBOX"), 42, 504)).is_err());
        assert!(!String::from_utf8(log.lock().unwrap().clone())
            .unwrap()
            .contains("UID FETCH"));
        let (mut client, log) = wire("* CAPABILITY IMAP4rev1\r\na2 OK capabilities\r\n".into());
        assert!(read_conversation(&mut client, &email_id(&folder_id("INBOX"), 42, 504)).is_err());
        assert!(!String::from_utf8(log.lock().unwrap().clone())
            .unwrap()
            .contains("EXAMINE"));
    }
}

/// Return only Gmail's server-issued conversation identity, after verifying the
/// original mailbox generation. Mailbox UIDs are deliberately not persisted.
pub fn project_thread_key(state: &GmailState, account: &str, id: &str) -> Result<String> {
    pool::with_session(state, account, |imap| project_thread_key_at(imap, id))
}

fn project_thread_key_at<T: Read + Write>(imap: &mut imap::Session<T>, id: &str) -> Result<String> {
    let (_, folder, expected_epoch, uid) = email_location(id)?;
    let mailbox = imap
        .examine(&folder)
        .map_err(|_| "Could not open the original Gmail folder.")?;
    if mailbox_epoch(&mailbox)? != expected_epoch {
        return Err("The original Gmail folder changed. Reopen the message before linking it.");
    }
    let rows = metadata(imap, &format!("UID FETCH {uid} {THREAD_FIELDS}"))?;
    rows.into_iter()
        .find(|row| row.uid == uid && !row.draft)
        .map(|row| row.thread.to_string())
        .ok_or("Gmail could not identify this conversation.")
}

pub fn project_resolve_thread(state: &GmailState, account: &str, thread: u64) -> Result<String> {
    pool::with_session(state, account, |imap| {
        project_resolve_thread_at(imap, thread)
    })
}

fn project_resolve_thread_at<T: Read + Write>(
    imap: &mut imap::Session<T>,
    thread: u64,
) -> Result<String> {
    if thread == 0 {
        return Err("The linked conversation is invalid.");
    }
    let names = imap
        .list(None, Some("*"))
        .map_err(|_| "Could not locate Gmail All Mail.")?;
    let mut all = names.iter().filter(|n| {
        !n.attributes()
            .contains(&imap_proto::types::NameAttribute::NoSelect)
            && folder_role(n.name(), n.attributes()) == Some("archive")
    });
    let archive = all
        .next()
        .filter(|_| all.next().is_none())
        .map(|n| n.name().to_owned())
        .ok_or("Gmail All Mail is not available over IMAP.")?;
    let folder = folder_id(&archive);
    folder_name(&folder)?;
    let mailbox = imap
        .examine(&archive)
        .map_err(|_| "Could not open Gmail All Mail.")?;
    let epoch = mailbox_epoch(&mailbox)?;
    let mut ids = imap
        .uid_search(format!("X-GM-THRID {thread} UNDRAFT"))
        .map_err(|_| "Could not find this Gmail conversation.")?
        .into_iter()
        .filter(|id| *id > 0)
        .collect::<Vec<_>>();
    ids.sort_unstable_by(|a, b| b.cmp(a));
    ids.truncate(24);
    if ids.is_empty() {
        return Err("This conversation is no longer available in Gmail All Mail.");
    }
    let sequence = ids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let rows = metadata(imap, &format!("UID FETCH {sequence} {THREAD_FIELDS}"))?;
    rows.into_iter()
        .filter(|row| row.thread == thread && !row.draft && ids.contains(&row.uid))
        .map(|row| row.uid)
        .max()
        .map(|uid| email_id(&folder, epoch, uid))
        .ok_or("Could not verify the linked conversation in Gmail.")
}
