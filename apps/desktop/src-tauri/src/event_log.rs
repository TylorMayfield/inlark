//! Keeps a list of what inlark did, whether it worked, and why not, for Settings → Activity log.
//!
//! It stays on this device and never holds anything private: no email text, subjects, addresses,
//! file names or keys. What is written down is the name of the command, fixed wording, counts and
//! the numbers of Jira tickets and Zephyr tests. Words from a server pass through `scrub` first.
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, VecDeque},
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, OnceLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const MOST: usize = 5_000;
const KEEP: i64 = 7 * 86_400_000;
/// The same thing again within this time adds to its entry instead of making another.
const TOGETHER: i64 = 10 * 60_000;
/// How long one entry keeps growing, so that hours of checking still show when they happened.
const LONGEST_RUN: i64 = 60 * 60_000;
/// Other events may come between two of the same kind.
const LOOK_BACK: usize = 24;
const TEXT: usize = 240;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    #[default]
    Done,
    Failed,
    /// It failed, and inlark is about to try again.
    Retrying,
    /// Worth knowing, and neither a success nor a failure.
    Noted,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Event {
    pub id: u64,
    /// When it last happened, and first did, in milliseconds.
    pub at: i64,
    pub since: i64,
    /// The command, or a name from the list in `event-log/catalog.ts`.
    pub what: String,
    pub state: State,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ms: Option<u32>,
    /// What inlark said about it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// What was behind that.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cause: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// The start of the account's id, which doesn't say whose it is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    pub times: u32,
    /// Part of the app's routine, so repeats are only counted.
    #[serde(skip_serializing)]
    pub routine: bool,
    /// Grows with every change to the list, so a screen can ask for what is new.
    #[serde(skip_deserializing)]
    pub rev: u64,
}

impl Event {
    pub fn new(what: &str, state: State) -> Self {
        Self {
            what: what.into(),
            state,
            ..Self::default()
        }
    }
    pub fn routine(mut self) -> Self {
        self.routine = true;
        self
    }
    pub fn detail(mut self, text: impl Into<String>) -> Self {
        self.detail = Some(text.into());
        self
    }
    /// Says why, with the cause noted for these words.
    pub fn because(mut self, reason: &str) -> Self {
        self.reason = Some(reason.into());
        self
    }
    pub fn account(mut self, id: &str) -> Self {
        self.account = Some(id.into());
        self
    }

    /// Nothing gets past this, whoever made the event.
    fn cleaned(mut self, now: i64) -> Option<Self> {
        let named = (1..=60).contains(&self.what.len())
            && self
                .what
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
        if !named {
            return None;
        }
        if self.at <= 0 || self.at > now {
            self.at = now;
        }
        self.since = self.at;
        self.times = 1;
        if self.cause.is_none() {
            self.cause = self.reason.as_deref().and_then(cause_of);
        }
        let text = |text: Option<String>| text.map(|t| scrub(&t)).filter(|t| !t.is_empty());
        self.reason = text(self.reason);
        self.cause = text(self.cause).filter(|cause| Some(cause) != self.reason.as_ref());
        self.detail = text(self.detail);
        self.account = self.account.map(|id| short_account(&id));
        Some(self)
    }
}

fn short_account(id: &str) -> String {
    let id = id.rsplit('-').next().unwrap_or_default();
    id.chars()
        .filter(char::is_ascii_alphanumeric)
        .take(6)
        .collect()
}

/// Takes out whatever could be private: quoted names, addresses, links, files and long codes.
pub fn scrub(text: &str) -> String {
    let mut plain = String::new();
    let mut letters = text.chars().peekable();
    let mut before = ' ';
    while let Some(letter) = letters.next() {
        let close = match letter {
            '“' => Some('”'),
            '‘' => Some('’'),
            '"' => Some('"'),
            '\'' => Some('\''),
            _ => None,
        };
        // An apostrophe inside a word, as in Gmail's, opens nothing.
        if let Some(close) = close.filter(|_| !before.is_alphanumeric()) {
            let rest: Vec<char> = letters.clone().collect();
            let end = (0..rest.len()).find(|&at| {
                rest[at] == close && rest.get(at + 1).is_none_or(|next| !next.is_alphanumeric())
            });
            if let Some(end) = end {
                letters.nth(end);
                plain.push('…');
                before = '…';
                continue;
            }
        }
        plain.push(if letter.is_control() { ' ' } else { letter });
        before = letter;
    }
    let words: Vec<String> = plain.split_whitespace().map(scrub_word).collect();
    words.join(" ").chars().take(TEXT).collect()
}

fn scrub_word(word: &str) -> String {
    if let Some((scheme, rest)) = word.split_once("://") {
        let host = rest
            .split(['/', '?', '#'])
            .next()
            .and_then(|host| host.rsplit('@').next())
            .unwrap_or_default();
        let scheme: String = scheme
            .chars()
            .rev()
            .take_while(char::is_ascii_alphanumeric)
            .collect();
        let scheme: String = scheme.chars().rev().collect();
        return format!("{scheme}://{host}");
    }
    if word.contains('@') {
        return "(address)".into();
    }
    let bare = word.trim_start_matches(['(', '[', ':', '=']);
    if bare.starts_with("~/") || bare.contains(":\\") || (bare.starts_with('/') && bare.len() > 1) {
        return "(file)".into();
    }
    // Keys and ids, unlike words, are long and mix letters with digits.
    let long = word
        .split(|c: char| !c.is_ascii_alphanumeric() && !"-_+/=".contains(c))
        .any(|part| part.len() >= 16 && part.bytes().any(|b| b.is_ascii_digit()));
    if long {
        return "…".into();
    }
    word.to_owned()
}

/// Why something failed, kept for a moment under the words the person is shown.
static CAUSES: Mutex<Option<HashMap<String, (String, Instant)>>> = Mutex::new(None);
const CAUSE_LASTS: Duration = Duration::from_secs(120);

/// Notes what was behind a message whose wording leaves it out.
pub fn note_cause(message: &str, cause: impl Into<String>) {
    let mut causes = CAUSES.lock().unwrap_or_else(|held| held.into_inner());
    let causes = causes.get_or_insert_default();
    causes.retain(|_, (_, at)| at.elapsed() < CAUSE_LASTS);
    causes.insert(message.to_owned(), (cause.into(), Instant::now()));
}

pub fn cause_of(message: &str) -> Option<String> {
    let causes = CAUSES.lock().unwrap_or_else(|held| held.into_inner());
    let (cause, at) = causes.as_ref()?.get(message)?;
    (at.elapsed() < CAUSE_LASTS).then(|| cause.clone())
}

/// Gives a message that replaces another the same cause, or the other message as its cause.
pub fn carry_cause(from: &str, to: &str) {
    note_cause(to, cause_of(from).unwrap_or_else(|| from.to_owned()));
}

/// A connection problem in plain words.
pub fn describe_io(error: &std::io::Error) -> String {
    use std::io::ErrorKind::*;
    match error.kind() {
        TimedOut | WouldBlock => "No answer in time.".into(),
        ConnectionReset | ConnectionAborted | BrokenPipe | UnexpectedEof => {
            "The connection dropped.".into()
        }
        kind => format!("Connection problem: {kind}."),
    }
}

pub fn describe_http(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "No answer in time."
    } else if error.is_connect() {
        "Couldn’t connect."
    } else {
        "The connection dropped."
    }
    .into()
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as i64)
}

#[derive(Default)]
struct Inner {
    events: VecDeque<Event>,
    rev: u64,
    file: Option<File>,
    lines: usize,
}

pub struct Log {
    path: PathBuf,
    inner: Mutex<Inner>,
}

#[derive(Serialize)]
pub struct Changes {
    /// New and changed events, oldest first.
    events: Vec<Event>,
    /// Events before this one are gone.
    oldest: u64,
    rev: u64,
}

impl Log {
    /// Never fails: without a file the list still works until inlark closes.
    pub fn open(path: PathBuf) -> Self {
        let mut events: std::collections::BTreeMap<u64, Event> = Default::default();
        let text = fs::read(&path).unwrap_or_default();
        for line in text.split(|byte| *byte == b'\n') {
            // A later line about the same event replaces the earlier one.
            if let Ok(event) = serde_json::from_slice::<Event>(line) {
                events.insert(event.id, event);
            }
        }
        let log = Self {
            path,
            inner: Mutex::default(),
        };
        {
            let mut inner = log.lock();
            inner.rev = events.keys().next_back().copied().unwrap_or(0);
            inner.events = events
                .into_values()
                .map(|event| Event {
                    rev: event.id,
                    ..event
                })
                .collect();
            trim(&mut inner.events, now());
            log.rewrite(&mut inner);
        }
        log
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|held| held.into_inner())
    }

    pub fn add(&self, event: Event) {
        self.add_at(event, now());
    }

    fn add_at(&self, event: Event, now: i64) {
        let Some(event) = event.cleaned(now) else {
            return;
        };
        let mut inner = self.lock();
        inner.rev += 1;
        let rev = inner.rev;
        let same = inner
            .events
            .iter_mut()
            .rev()
            .take(LOOK_BACK)
            .find(|old| {
                old.what == event.what
                    && old.state == event.state
                    && old.reason == event.reason
                    && old.cause == event.cause
                    && old.account == event.account
                    && (event.routine || old.detail == event.detail)
            })
            .filter(|old| {
                (event.routine || event.state == State::Failed)
                    && event.at - old.at < TOGETHER
                    && event.at - old.since < LONGEST_RUN
            });
        let changed = match same {
            Some(old) => {
                old.at = old.at.max(event.at);
                old.times += 1;
                old.ms = event.ms;
                old.detail = event.detail;
                old.rev = rev;
                old.clone()
            }
            None => {
                let event = Event {
                    id: rev,
                    rev,
                    ..event
                };
                inner.events.push_back(event.clone());
                trim(&mut inner.events, now);
                event
            }
        };
        if inner.lines > 2 * MOST {
            self.rewrite(&mut inner);
        } else if let (Some(file), Ok(mut line)) =
            (inner.file.as_mut(), serde_json::to_vec(&changed))
        {
            line.push(b'\n');
            let _ = file.write_all(&line);
            inner.lines += 1;
        }
    }

    fn rewrite(&self, inner: &mut Inner) {
        inner.file = None;
        inner.lines = inner.events.len();
        let mut text = Vec::new();
        for event in &inner.events {
            if serde_json::to_writer(&mut text, event).is_ok() {
                text.push(b'\n');
            }
        }
        inner.file = replace(&self.path, &text).ok();
    }

    /// What changed after `rev`, which is 0 the first time.
    pub fn changes(&self, rev: u64) -> Changes {
        let inner = self.lock();
        Changes {
            events: inner
                .events
                .iter()
                .filter(|event| event.rev > rev)
                .cloned()
                .collect(),
            oldest: inner.events.front().map_or(inner.rev + 1, |event| event.id),
            rev: inner.rev,
        }
    }

    pub fn clear(&self) {
        let mut inner = self.lock();
        inner.events.clear();
        self.rewrite(&mut inner);
    }

    /// Notes the start, and whether the last session ended without closing.
    pub fn started(&self, version: &str) {
        let open = self
            .lock()
            .events
            .iter()
            .rev()
            .find(|event| event.what == "app_start" || event.what == "app_close")
            .is_some_and(|event| event.what == "app_start");
        if open {
            self.add(Event::new("app_lost", State::Failed));
        }
        self.add(Event::new("app_start", State::Noted).detail(format!("Version {version}")));
    }
}

fn trim(events: &mut VecDeque<Event>, now: i64) {
    while events.len() > MOST || events.front().is_some_and(|event| event.at < now - KEEP) {
        events.pop_front();
    }
}

/// Writes the whole file next to the old one first, then leaves it open for more.
fn replace(path: &Path, text: &[u8]) -> std::io::Result<File> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    let draft = path.with_extension("new");
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&draft)?;
    file.write_all(text)?;
    drop(file);
    fs::rename(&draft, path)?;
    OpenOptions::new().append(true).open(path)
}

static LOG: OnceLock<Log> = OnceLock::new();

/// Starts the list. Until then, and in tests, nothing is kept.
pub fn start(profile: &Path, version: &str) {
    // A development build shares this folder with the installed app, and both can be open.
    let name = if cfg!(debug_assertions) {
        "events-dev.jsonl"
    } else {
        "events.jsonl"
    };
    let log = LOG.get_or_init(|| Log::open(profile.join("activity-log").join(name)));
    log.started(version);
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |crash| {
        let place = crash.location().map_or(String::new(), |at| {
            let file = at.file().rsplit(['/', '\\']).next().unwrap_or_default();
            format!("{file}, line {}", at.line())
        });
        // The message can hold anything, so only the place is kept.
        add(Event::new("app_crash", State::Failed).detail(place));
        before(crash);
    }));
}

pub fn get() -> Option<&'static Log> {
    LOG.get()
}

pub fn add(event: Event) {
    if let Some(log) = get() {
        log.add(event);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Folder {
        fn new(name: &str) -> Self {
            let folder =
                std::env::temp_dir().join(format!("inlark-log-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&folder);
            Self(folder)
        }
        fn log(&self) -> Log {
            Log::open(self.0.join("events.jsonl"))
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn all(log: &Log) -> Vec<Event> {
        log.changes(0).events
    }

    #[test]
    fn takes_out_what_could_be_private() {
        for (text, kept) in [
            (
                "Gmail's connection was interrupted during sign-in.",
                "Gmail's connection was interrupted during sign-in.",
            ),
            (
                "No mailbox for dana@example.test (Failure)",
                "No mailbox for (address) (Failure)",
            ),
            (
                "There is no bucket named “family-photos”.",
                "There is no bucket named ….",
            ),
            (
                "The value 'Secret plan' does not exist.",
                "The value … does not exist.",
            ),
            (
                "See https://example.test/reset?token=abc now",
                "See https://example.test now",
            ),
            ("https://sam:pass@example.test/a", "https://example.test"),
            (
                "Could not open /Users/sam/Taxes.pdf",
                "Could not open (file)",
            ),
            ("Key ATATT3xFfGF0abcd1234 refused", "Key … refused"),
            (
                "[AUTHENTICATIONFAILED] Invalid credentials",
                "[AUTHENTICATIONFAILED] Invalid credentials",
            ),
            ("HTTP 429", "HTTP 429"),
        ] {
            assert_eq!(scrub(text), kept);
        }
        assert_eq!(scrub(&"word ".repeat(200)).chars().count(), TEXT);
    }

    #[test]
    fn cleans_events_whoever_made_them() {
        let folder = Folder::new("clean");
        let log = folder.log();
        log.add(Event::new("Subject: hello", State::Done));
        log.add(
            Event::new("gmail_archive", State::Failed)
                .because("Refused for dana@example.test")
                .account("gmail-0123456789abcdef"),
        );
        let events = all(&log);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].reason.as_deref(), Some("Refused for (address)"));
        assert_eq!(events[0].account.as_deref(), Some("012345"));
        let saved = fs::read_to_string(folder.0.join("events.jsonl")).unwrap();
        assert!(!saved.contains("dana") && !saved.contains("789abc"));
    }

    #[test]
    fn counts_routine_work_and_repeated_failures() {
        let folder = Folder::new("count");
        let log = folder.log();
        let start = now() - 2 * LONGEST_RUN;
        let minute = |n: i64| start + n * 60_000;
        for n in 0..3 {
            log.add_at(
                Event::new("gmail_mailboxes", State::Done).routine(),
                minute(n),
            );
            log.add_at(Event::new("gmail_archive", State::Done), minute(n));
            log.add_at(
                Event::new("jira_ticket", State::Failed).because("Offline"),
                minute(n),
            );
        }
        let times = |what: &str| -> Vec<u32> {
            all(&log)
                .iter()
                .filter(|event| event.what == what)
                .map(|event| event.times)
                .collect()
        };
        assert_eq!(times("gmail_mailboxes"), [3]);
        assert_eq!(times("gmail_archive"), [1, 1, 1]);
        assert_eq!(times("jira_ticket"), [3]);
        // A long pause, or an hour of repeats, starts a new entry.
        log.add_at(
            Event::new("gmail_mailboxes", State::Done).routine(),
            minute(30),
        );
        assert_eq!(times("gmail_mailboxes"), [3, 1]);
        for n in 31..95 {
            log.add_at(
                Event::new("gmail_mailboxes", State::Done).routine(),
                minute(n),
            );
        }
        assert_eq!(times("gmail_mailboxes"), [3, 60, 5]);
    }

    #[test]
    fn survives_a_restart_and_reports_only_what_changed() {
        let folder = Folder::new("restart");
        let log = folder.log();
        log.add(Event::new("gmail_mailboxes", State::Done).routine());
        log.add(Event::new("gmail_trash", State::Done).detail("2 emails"));
        let seen = log.changes(0).rev;
        log.add(Event::new("gmail_mailboxes", State::Done).routine());
        let changes = log.changes(seen);
        assert_eq!(changes.events.len(), 1);
        assert_eq!(changes.events[0].times, 2);
        assert_eq!(changes.events[0].id, 1);
        drop(log);
        // A line cut off by a crash costs only itself.
        let path = folder.0.join("events.jsonl");
        let mut text = fs::read(&path).unwrap();
        text.extend(b"{\"id\":9,\"wh");
        fs::write(&path, text).unwrap();
        let log = folder.log();
        let events = all(&log);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].times, 2);
        assert_eq!(events[1].detail.as_deref(), Some("2 emails"));
        log.add(Event::new("gmail_send", State::Done));
        let newest = all(&log).pop().unwrap();
        assert!(newest.id > events[1].id);
        log.clear();
        let cleared = log.changes(0);
        assert!(cleared.events.is_empty() && cleared.oldest > newest.id);
        assert!(all(&folder.log()).is_empty());
    }

    #[test]
    fn forgets_old_events_and_keeps_the_file_small() {
        let folder = Folder::new("old");
        let log = folder.log();
        log.add_at(Event::new("gmail_send", State::Done), now() - KEEP - 1);
        for _ in 0..(2 * MOST + 20) {
            log.add(Event::new("gmail_archive", State::Done));
        }
        let events = all(&log);
        assert_eq!(events.len(), MOST);
        assert!(events.iter().all(|event| event.what == "gmail_archive"));
        let lines = fs::read_to_string(folder.0.join("events.jsonl")).unwrap();
        assert!(lines.lines().count() <= 2 * MOST + 1);
    }

    #[test]
    fn notices_a_session_that_never_closed() {
        let folder = Folder::new("lost");
        let log = folder.log();
        let names = || -> Vec<String> { all(&log).into_iter().map(|event| event.what).collect() };
        log.started("1");
        log.add(Event::new("app_close", State::Noted));
        log.started("2");
        assert_eq!(names(), ["app_start", "app_close", "app_start"]);
        log.started("3");
        assert_eq!(names()[3..], ["app_lost", "app_start"]);
    }

    #[test]
    fn finds_the_cause_behind_a_message() {
        note_cause("fixture: first", "No answer in time.");
        carry_cause("fixture: first", "fixture: last");
        assert_eq!(
            cause_of("fixture: last").as_deref(),
            Some("No answer in time.")
        );
        carry_cause("fixture: unknown", "fixture: other");
        assert_eq!(
            cause_of("fixture: other").as_deref(),
            Some("fixture: unknown")
        );
        assert_eq!(cause_of("fixture: unknown"), None);
    }
}
