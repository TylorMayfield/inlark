use super::super::pool::Session;
use super::super::Result;
use super::query::Search;
use super::store::{first_id, Progress, Store};
use super::sync::{turn, Mailbox, Pace, Turn};
use super::Change;
use serde_json::{json, Value};
use std::{
    cell::Cell,
    io::{Read, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

const KEY: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const ARCHIVE: &str = "[Gmail]/All Mail";

#[derive(Clone, Default)]
struct Mail {
    uid: u32,
    thread: u64,
    from: &'static str,
    subject: String,
    body: String,
    html: bool,
    flags: &'static str,
    labels: &'static str,
    day: u32,
    headers: &'static str,
    file: Option<&'static str>,
    modseq: u64,
    /// Answers with a structure that can't be parsed.
    broken: bool,
}

#[derive(Default)]
struct Server {
    mail: Vec<Mail>,
    validity: u32,
    next: u32,
    modseq: u64,
    log: String,
    down: bool,
}

/// A small Gmail: enough of IMAP to answer what the copy asks for.
struct Wire {
    server: Arc<Mutex<Server>>,
    input: Vec<u8>,
    output: Vec<u8>,
}
impl Read for Wire {
    fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
        let length = bytes.len().min(self.output.len());
        bytes[..length].copy_from_slice(&self.output[..length]);
        self.output.drain(..length);
        Ok(length)
    }
}
impl Write for Wire {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.input.extend_from_slice(bytes);
        while let Some(end) = self.input.windows(2).position(|pair| pair == b"\r\n") {
            let line = String::from_utf8(self.input.drain(..end + 2).collect()).unwrap();
            let answer = self.server.lock().unwrap().answer(line.trim_end());
            self.output.extend(answer.into_bytes());
        }
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn wanted(set: &str, uid: u32) -> bool {
    set.split(',').any(|range| match range.split_once(':') {
        Some((from, to)) => {
            uid >= from.parse().unwrap() && (to == "*" || uid <= to.parse().unwrap())
        }
        None => range.parse() == Ok(uid),
    })
}

impl Server {
    fn answer(&mut self, line: &str) -> String {
        self.log.push_str(line);
        self.log.push('\n');
        let (tag, command) = line.split_once(' ').unwrap();
        if self.down {
            return format!("{tag} BAD [UNAVAILABLE] gone\r\n");
        }
        let ok = format!("{tag} OK done\r\n");
        let words: Vec<&str> = command.split(' ').collect();
        match words[..] {
            ["CAPABILITY"] => format!("* CAPABILITY IMAP4rev1 X-GM-EXT-1\r\n{ok}"),
            ["LIST", ..] => format!("* LIST (\\All) \"/\" \"{ARCHIVE}\"\r\n{ok}"),
            ["EXAMINE", ..] => format!(
                "* {} EXISTS\r\n* OK [UIDVALIDITY {}] x\r\n* OK [UIDNEXT {}] x\r\n\
                 * OK [HIGHESTMODSEQ {}] x\r\n{ok}",
                self.mail.len(),
                self.validity,
                self.next,
                self.modseq
            ),
            ["UID", "SEARCH", ref query @ ..] => {
                let range = query.iter().position(|word| *word == "UID");
                let found: String = self
                    .mail
                    .iter()
                    .filter(|mail| range.is_none_or(|at| wanted(query[at + 1], mail.uid)))
                    .filter(|mail| !query.contains(&"UNDRAFT") || !mail.flags.contains("Draft"))
                    .map(|mail| format!(" {}", mail.uid))
                    .collect();
                format!("* SEARCH{found}\r\n{ok}")
            }
            ["UID", "FETCH", set, ..] => {
                let since = command
                    .split_once("CHANGEDSINCE ")
                    .map(|(_, since)| since.trim_end_matches(')').parse::<u64>().unwrap());
                let rows: String = self
                    .mail
                    .iter()
                    .enumerate()
                    .filter(|(_, mail)| wanted(set, mail.uid))
                    .filter(|(_, mail)| since.is_none_or(|since| mail.modseq > since))
                    .map(|(at, mail)| format!("* {} FETCH ({})\r\n", at + 1, mail.fetch(command)))
                    .collect();
                rows + &ok
            }
            _ => ok,
        }
    }
}

impl Mail {
    fn fetch(&self, command: &str) -> String {
        let mut out = format!("UID {} FLAGS ({})", self.uid, self.flags);
        if command.contains("X-GM-THRID") {
            out += &format!(" X-GM-THRID {} X-GM-MSGID {}", self.thread, 9000 + self.uid);
        }
        if command.contains("X-GM-LABELS") {
            out += &format!(" X-GM-LABELS ({})", self.labels);
        }
        if command.contains("INTERNALDATE") {
            out += &format!(" INTERNALDATE \"{:02}-Dec-2026 09:30:00 +0000\"", self.day);
        }
        if command.contains("HEADER.FIELDS") {
            let header = format!(
                "From: {}\r\nTo: Me <me@example.test>\r\nSubject: {}\r\n{}\r\n",
                self.from, self.subject, self.headers
            );
            out += &format!(
                " BODY[HEADER.FIELDS (FROM)]<0> {{{}}}\r\n{header}",
                header.len()
            );
        }
        let kind = if self.html { "HTML" } else { "PLAIN" };
        if command.contains("BODYSTRUCTURE") {
            if self.broken {
                return out + " BODYSTRUCTURE (oops";
            }
            let text = format!(
                "(\"TEXT\" \"{kind}\" (\"CHARSET\" \"UTF-8\") NIL NIL \"8BIT\" {} 1 NIL NIL NIL)",
                self.body.len()
            );
            out += &match self.file {
                Some(file) => format!(
                    " BODYSTRUCTURE ({text}(\"APPLICATION\" \"PDF\" (\"NAME\" \"{file}\") NIL NIL \
                     \"BASE64\" 900 NIL (\"ATTACHMENT\" (\"FILENAME\" \"{file}\")) NIL) \"MIXED\")"
                ),
                None => format!(" BODYSTRUCTURE {text}"),
            };
        }
        if command.contains("BODY.PEEK[1]") {
            out += &format!(" BODY[1]<0> {{{}}}\r\n{}", self.body.len(), self.body);
        }
        out
    }
}

struct Gmail(Arc<Mutex<Server>>);
impl Mailbox for Gmail {
    fn read<R>(&self, mut work: impl FnMut(&mut Session) -> Result<R>) -> Result<R> {
        let stream: Box<dyn super::super::pool::ReadWrite> = Box::new(Wire {
            server: self.0.clone(),
            input: vec![],
            output: b"* OK hi\r\n".to_vec(),
        });
        let mut client = imap::Client::new(stream);
        client.read_greeting().unwrap();
        let mut session = client.login("a", "b").map_err(|_| "offline")?;
        work(&mut session)
    }
}

struct Fixture {
    path: PathBuf,
    store: Store,
    gmail: Gmail,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.store.destroy();
    }
}

fn path() -> PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    std::env::temp_dir().join(format!(
        "inlark-mail-search-{}-{}.db",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ))
}

impl Fixture {
    fn new(mail: Vec<Mail>) -> Self {
        let path = path();
        Self {
            store: Store::open(path.clone(), KEY).unwrap(),
            path,
            gmail: Gmail(Arc::new(Mutex::new(Server {
                next: mail.iter().map(|mail| mail.uid).max().unwrap_or(0) + 1,
                mail,
                validity: 7,
                modseq: 100,
                ..Server::default()
            }))),
        }
    }

    fn server(&self) -> std::sync::MutexGuard<'_, Server> {
        self.gmail.0.lock().unwrap()
    }

    fn turn(&self) -> Result<Turn> {
        let pace = Pace {
            now: 1_798_700_000,
            rest: Duration::ZERO,
            stop: &|| false,
        };
        turn(&self.gmail, &self.store, &pace)
    }

    fn find(&self, search: Value) -> Vec<Value> {
        let search: Search = serde_json::from_value(search).unwrap();
        self.store.search(&search, 0, 50).unwrap().emails
    }

    fn subjects(&self, search: Value) -> Vec<String> {
        self.find(search)
            .iter()
            .map(|email| email["subject"].as_str().unwrap().to_owned())
            .collect()
    }

    fn progress(&self) -> Progress {
        self.store.progress().unwrap()
    }
}

fn mail(uid: u32, thread: u64, from: &'static str, subject: &str, body: &str) -> Mail {
    Mail {
        uid,
        thread,
        from,
        subject: subject.into(),
        body: body.into(),
        flags: "\\Seen",
        day: uid,
        modseq: 1,
        ..Mail::default()
    }
}

fn words(text: &str) -> Value {
    json!({ "all": text.split(' ').map(|word| json!({ "any": [{ "field": "any", "text": word }] })).collect::<Vec<_>>() })
}

fn sample() -> Fixture {
    Fixture::new(vec![
        mail(
            1,
            10,
            "Priya Shah <priya@example.test>",
            "Lease renewal",
            "The café signs on Friday.",
        ),
        Mail {
            flags: "",
            labels: "\"\\\\Important\"",
            ..mail(
                2,
                10,
                "Priya Shah <priya@example.test>",
                "Re: Lease renewal",
                "Attached the signed lease.",
            )
        },
        Mail {
            headers: "List-Unsubscribe: <https://news.example.test/u>\r\n",
            html: true,
            ..mail(
                3,
                11,
                "Deals <deals@shop.example.test>",
                "Weekend sale",
                "<style>p{}</style><p>Coffee <b>ma</b>kers for your lease</p>",
            )
        },
        Mail {
            file: Some("floorplan-final.pdf"),
            labels: "\"\\\\Sent\"",
            ..mail(4, 12, "Me <me@example.test>", "Plans", "Have a look")
        },
        Mail {
            flags: "\\Draft",
            ..mail(5, 13, "Me <me@example.test>", "Unfinished lease", "draft")
        },
    ])
}

#[test]
fn saves_everything_once_and_finds_it() {
    let all = sample();
    assert_eq!(all.turn(), Ok(Turn::Done));
    let progress = all.progress();
    assert_eq!(
        (progress.saved, progress.remaining, progress.whole),
        (4, 0, true)
    );

    // Newest first, one row per conversation, and drafts are left out.
    let found = all.find(words("lease"));
    assert_eq!(found.len(), 2);
    assert_eq!(found[0]["subject"], "Weekend sale");
    assert_eq!(found[0]["preview"], "Coffee makers for your lease");
    let lease = &found[1];
    assert_eq!(
        lease["id"],
        json!(format!("{}-7-2", super::super::mailbox::folder_id(ARCHIVE)))
    );
    assert_eq!(lease["threadId"], "gmail-thread:10");
    assert_eq!(lease["threadSize"], 2);
    assert_eq!(lease["keywords"]["$seen"], false);
    assert_eq!(lease["isImportant"], true);
    assert_eq!(lease["from"][0]["name"], "Priya Shah");

    // Beginnings of words, accents, addresses, and files.
    assert_eq!(all.subjects(words("lea fri")), ["Lease renewal"]);
    assert_eq!(all.subjects(words("cafe")), ["Lease renewal"]);
    assert_eq!(
        all.subjects(words("priya@example.test ren")),
        ["Re: Lease renewal"]
    );
    assert_eq!(all.subjects(words("floorplan")), ["Plans"]);
    assert!(all.subjects(words("unfinished")).is_empty());

    // Nothing is asked for again while Gmail reports no change.
    all.server().log.clear();
    assert_eq!(all.turn(), Ok(Turn::Done));
    assert!(!all.server().log.contains("UID"));
}

#[test]
fn narrows_by_field_date_state_and_people() {
    let all = sample();
    all.turn().unwrap();
    let field =
        |field: &str, text: &str| json!({ "all": [{ "any": [{ "field": field, "text": text }] }] });
    assert_eq!(
        all.subjects(field("from", "shop.example")),
        ["Weekend sale"]
    );
    assert_eq!(all.subjects(field("subject", "sale")), ["Weekend sale"]);
    assert!(all.subjects(field("subject", "coffee")).is_empty());
    let exact = |text: &str| json!({ "all": [{ "any": [{ "field": "any", "text": text, "exact": true }] }] });
    assert_eq!(all.subjects(exact("signed lease")), ["Re: Lease renewal"]);
    assert!(all.subjects(exact("signed lea")).is_empty());
    // A quote or operator in the text is only text.
    assert!(all.subjects(exact("x\" OR \"lease")).is_empty());
    let mut without = words("lease");
    without["all"]
        .as_array_mut()
        .unwrap()
        .push(json!({ "not": true, "any": [{ "field": "any", "text": "coffee" }] }));
    assert_eq!(all.subjects(without), ["Re: Lease renewal"]);
    assert_eq!(
        all.subjects(
            json!({ "all": [{ "not": true, "any": [{ "field": "any", "text": "lease" }] }] })
        ),
        ["Plans"]
    );
    assert_eq!(all.subjects(json!({ "attachment": true })), ["Plans"]);
    assert_eq!(
        all.subjects(json!({ "read": false })),
        ["Re: Lease renewal"]
    );
    // 3 December 2026.
    assert_eq!(
        all.subjects(json!({ "after": 1_796_256_000 })),
        ["Plans", "Weekend sale"]
    );
    assert_eq!(
        all.subjects(json!({ "before": 1_796_256_000, "all": [] })),
        ["Re: Lease renewal"]
    );

    let mut people = words("lease");
    people["people"] = json!([]);
    assert_eq!(all.subjects(people.clone()), ["Re: Lease renewal"]);
    people["people"] = json!(["Deals@shop.example.test"]);
    assert_eq!(all.subjects(people).len(), 2);
}

#[test]
fn follows_new_changed_and_removed_mail() {
    let all = sample();
    all.turn().unwrap();
    {
        let mut server = all.server();
        server.mail.remove(0);
        server.mail[0].flags = "\\Seen \\Flagged";
        server.mail[0].labels = "";
        server.mail[0].modseq = 101;
        server
            .mail
            .push(mail(6, 14, "Sam <sam@example.test>", "Lease again", "New"));
        (server.next, server.modseq) = (7, 102);
    }
    all.turn().unwrap();
    let found = all.find(words("lease"));
    assert_eq!(found.len(), 3);
    assert_eq!(found[0]["subject"], "Lease again");
    assert_eq!(found[2]["threadSize"], 1);
    assert_eq!(found[2]["keywords"]["$flagged"], true);
    assert_eq!(found[2]["keywords"]["$seen"], true);
    assert_eq!(found[2]["isImportant"], false);
    assert!(all.find(words("friday")).is_empty());

    // Gmail renumbered the folder: the old copy is replaced, not mixed in.
    all.server().validity = 8;
    assert_eq!(all.turn(), Ok(Turn::Done));
    assert_eq!(all.progress().saved, 4);
    assert!(all.find(words("lease"))[0]["id"]
        .as_str()
        .unwrap()
        .contains("-8-"));
}

#[test]
fn an_unreadable_email_does_not_hold_up_the_rest() {
    let all = Fixture::new(
        (1..=9)
            .map(|uid| Mail {
                broken: uid == 4,
                ..mail(
                    uid,
                    uid.into(),
                    "Sam <sam@example.test>",
                    &format!("Note {uid}"),
                    "hello there",
                )
            })
            .collect(),
    );
    assert_eq!(all.turn(), Ok(Turn::Done));
    assert_eq!(all.find(words("hello")).len(), 8);
    assert_eq!(all.find(words("note")).len(), 9);
}

#[test]
fn a_lost_connection_leaves_the_rest_for_later() {
    let all = sample();
    all.turn().unwrap();
    all.server()
        .mail
        .push(mail(6, 14, "Sam <sam@example.test>", "Later", "text"));
    all.server().next = 7;
    all.server().down = true;
    assert!(all.turn().is_err());
    // What is saved still answers.
    assert_eq!(all.find(words("lease")).len(), 2);
    all.server().down = false;
    all.turn().unwrap();
    assert_eq!(all.find(words("later")).len(), 1);
}

#[test]
fn stopping_ends_the_turn_between_requests() {
    let all = sample();
    let asked = Cell::new(0);
    let stop = || {
        asked.set(asked.get() + 1);
        asked.get() > 1
    };
    let pace = Pace {
        now: 0,
        rest: Duration::ZERO,
        stop: &stop,
    };
    assert_eq!(turn(&all.gmail, &all.store, &pace), Ok(Turn::Stopped));
    let progress = all.progress();
    assert_eq!(
        (progress.saved, progress.remaining, progress.whole),
        (4, 4, false)
    );
    // Headers alone are enough to find an email by who and what.
    assert_eq!(all.find(words("priya")).len(), 1);
}

#[test]
fn the_daily_limit_only_holds_back_older_text() {
    let all = sample();
    let day = 1_798_700_000 / 86_400;
    all.store.downloaded(day, 700 * 1024 * 1024).unwrap();
    assert_eq!(all.turn(), Ok(Turn::Limited));
    assert_eq!(all.progress().remaining, 4);
    assert_eq!(all.store.downloaded(day + 1, 5).unwrap(), 5);
}

#[test]
fn changes_made_in_inlark_show_at_once() {
    let all = sample();
    all.turn().unwrap();
    all.store.changed(2, true, Change::Read(true)).unwrap();
    all.store.changed(1, false, Change::Starred(true)).unwrap();
    let lease = &all.find(words("renewal"))[0];
    assert_eq!(lease["keywords"]["$seen"], true);
    assert_eq!(lease["keywords"]["$flagged"], true);
    all.store.changed(1, true, Change::Removed).unwrap();
    assert!(all.find(words("renewal")).is_empty());
}

#[test]
fn the_file_is_encrypted_private_and_goes_when_asked() {
    let all = sample();
    all.turn().unwrap();
    let mut bytes = std::fs::read(&all.path).unwrap();
    let wal = PathBuf::from(format!("{}-wal", all.path.display()));
    bytes.extend(std::fs::read(&wal).unwrap_or_default());
    assert!(bytes.len() > 4096);
    for text in ["SQLite format", "Lease", "priya", "CREATE TABLE"] {
        assert!(
            !bytes
                .windows(text.len())
                .any(|part| part.eq_ignore_ascii_case(text.as_bytes())),
            "{text}"
        );
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&all.path).unwrap().permissions().mode() & 0o077,
            0
        );
    }
    let folder = super::super::mailbox::folder_id(ARCHIVE);
    assert_eq!(
        all.store.text(&folder, 7, 2).unwrap().unwrap(),
        "Attached the signed lease."
    );
    assert_eq!(all.store.text(&folder, 6, 2).unwrap(), None);
    all.store.destroy();
    assert!(!all.path.exists() && !wal.exists());
    assert!(all.store.progress().is_err());
}

#[test]
fn a_copy_made_with_another_key_is_replaced() {
    let path = path();
    let first = Store::open(path.clone(), KEY).unwrap();
    first.set_whole().unwrap();
    drop(first);
    assert!(
        Store::open(path.clone(), KEY)
            .unwrap()
            .progress()
            .unwrap()
            .whole
    );
    let other = Store::open(path, &KEY.replace('0', "9")).unwrap();
    assert!(!other.progress().unwrap().whole);
    other.destroy();
}

fn blank_email() -> super::super::Email {
    super::super::Email {
        id: String::new(),
        thread_id: String::new(),
        thread_size: None,
        sent: None,
        subject: String::new(),
        from: vec![],
        to: vec![],
        cc: vec![],
        received_at: None,
        preview: String::new(),
        has_attachment: false,
        attachments: None,
        unsubscribe: None,
        message_id: None,
        reply_to: None,
        references: None,
        keywords: json!({}),
        mailbox_ids: json!({}),
        smart_category: super::super::SmartCategory::People,
        is_important: false,
        text_body: None,
        html_body: None,
    }
}

/// Run by hand to see how size and speed grow:
/// `cargo test --release --lib saved_search_at_scale -- --ignored --nocapture`
#[test]
#[ignore = "takes a minute"]
fn saved_search_at_scale() {
    use super::super::mailbox::parsed_addresses;
    use super::store::{Header, Known, Text};
    const COUNT: u32 = 20_000;
    // A vocabulary shaped like language: a few words everywhere, most of them rare.
    let mut seed = 42u64;
    let mut random = move || {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (seed >> 33) as f64 / (1u64 << 31) as f64
    };
    let vocabulary: Vec<String> = (0..40_000)
        .map(|_| {
            (0..3 + (random() * 7.0) as usize)
                .map(|_| char::from(b'a' + (random() * random() * 26.0) as u8))
                .collect()
        })
        .collect();
    let path = path();
    let store = Store::open(path.clone(), KEY).unwrap();
    store.set_folder("5b476d61696c5d").unwrap();
    store
        .compare(
            Known {
                validity: 1,
                last_uid: COUNT,
                exists: COUNT,
                modseq: 1,
            },
            &[],
            &[],
        )
        .unwrap();
    let mut text = |length: usize| {
        (0..length)
            .map(|_| vocabulary[(random().powi(4) * 40_000.0) as usize].as_str())
            .collect::<Vec<_>>()
            .join(" ")
    };
    let started = std::time::Instant::now();
    let mut characters = 0;
    for batch in (1..=COUNT).collect::<Vec<_>>().chunks(1000) {
        let headers: Vec<_> = batch
            .iter()
            .map(|uid| {
                let mut email = blank_email();
                email.subject = text(7);
                email.from =
                    parsed_addresses(Some(format!("{} <{}@{}.test>", text(2), text(1), text(1))));
                Header {
                    uid: *uid,
                    thread: u64::from(uid / 2) + 1,
                    received: 1_600_000_000 + i64::from(*uid) * 3000,
                    email,
                }
            })
            .collect();
        store.add_headers(batch, &headers).unwrap();
        let texts: Vec<_> = batch
            .iter()
            .map(|uid| {
                let body = text(60 + (uid % 10) as usize * 60);
                characters += body.len();
                Text {
                    uid: *uid,
                    files: vec![],
                    attachment: false,
                    body,
                }
            })
            .collect();
        store.add_text(&texts).unwrap();
    }
    println!(
        "{COUNT} emails, {} MB of text, saved in {:?}",
        characters / 1_000_000,
        started.elapsed()
    );
    println!(
        "size on disk: {} MB",
        store.progress().unwrap().bytes / 1_000_000
    );
    let common = vocabulary[0].clone();
    let rare = vocabulary[20_000].clone();
    for query in [
        &common[..1],
        &common[..2],
        &common,
        &rare[..2],
        &rare[..3],
        &rare,
        &format!("{common} {rare}"),
    ] {
        for people in [false, true] {
            let mut search = words(query);
            if people {
                search["people"] = json!([]);
            }
            let search: Search = serde_json::from_value(search).unwrap();
            let started = std::time::Instant::now();
            let page = store.search(&search, 0, 100).unwrap();
            println!(
                "{query:>14} people={people:<5} {:>6} conversations in {:?}",
                page.total,
                started.elapsed()
            );
        }
    }
    assert!(first_id(1) > 0);
    store.destroy();
}
