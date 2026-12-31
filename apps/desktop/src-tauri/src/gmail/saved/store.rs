//! One encrypted SQLite file per account: what each email says, and an index of its words.
use super::super::mailbox::email_id;
use super::super::model::{Email, SmartCategory};
use super::super::threads::thread_key;
use super::super::Result;
use super::query::{compile, Search};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Transaction};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

const FAILED: &str = "The search copy on this device couldn’t be read.";
/// Raised when the tables change. Older copies are thrown away and downloaded again.
const VERSION: i64 = 1;
/// UIDs of one mailbox stay far below this, so ids sort by time and stay unique.
const UID_BITS: u32 = 24;
const PREVIEW: usize = 240;

const TABLES: &str = "
CREATE TABLE about (name TEXT PRIMARY KEY, value INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE waiting (uid INTEGER PRIMARY KEY);
CREATE TABLE mail (
    id INTEGER PRIMARY KEY, uid INTEGER NOT NULL UNIQUE, thread INTEGER NOT NULL,
    automated INTEGER NOT NULL, sent INTEGER NOT NULL, seen INTEGER NOT NULL,
    starred INTEGER NOT NULL, important INTEGER NOT NULL, attachment INTEGER NOT NULL DEFAULT 0,
    complete INTEGER NOT NULL DEFAULT 0, sender TEXT NOT NULL);
CREATE INDEX mail_thread ON mail (thread);
CREATE INDEX mail_sent ON mail (thread) WHERE sent = 1;
CREATE INDEX mail_incomplete ON mail (id) WHERE complete = 0;
CREATE TABLE content (
    id INTEGER PRIMARY KEY, summary TEXT NOT NULL, sender TEXT NOT NULL,
    recipients TEXT NOT NULL, subject TEXT NOT NULL, files TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '');
CREATE VIRTUAL TABLE words USING fts5 (
    sender, recipients, subject, files, body, content = 'content', content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 2', prefix = '2', columnsize = 0);
CREATE TRIGGER content_added AFTER INSERT ON content BEGIN
    INSERT INTO words (rowid, sender, recipients, subject, files, body)
    VALUES (new.id, new.sender, new.recipients, new.subject, new.files, new.body);
END;
CREATE TRIGGER content_removed AFTER DELETE ON content BEGIN
    INSERT INTO words (words, rowid, sender, recipients, subject, files, body)
    VALUES ('delete', old.id, old.sender, old.recipients, old.subject, old.files, old.body);
END;
CREATE TRIGGER content_changed AFTER UPDATE ON content BEGIN
    INSERT INTO words (words, rowid, sender, recipients, subject, files, body)
    VALUES ('delete', old.id, old.sender, old.recipients, old.subject, old.files, old.body);
    INSERT INTO words (rowid, sender, recipients, subject, files, body)
    VALUES (new.id, new.sender, new.recipients, new.subject, new.files, new.body);
END;
";

/// The lowest id an email that arrived at this moment can have.
pub(super) fn first_id(seconds: i64) -> i64 {
    seconds.clamp(0, 1 << 38) << UID_BITS
}

/// An email's headers, before its text is known.
pub(super) struct Header {
    pub uid: u32,
    pub thread: u64,
    pub received: i64,
    pub email: Email,
}

pub(super) struct Text {
    pub uid: u32,
    pub files: Vec<String>,
    pub attachment: bool,
    pub body: String,
}

pub(super) struct Flags {
    pub uid: u32,
    pub seen: bool,
    pub starred: bool,
    /// Missing when Gmail reported the flags without the labels.
    pub important: Option<bool>,
}

/// What Gmail said about All Mail when it was last compared.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct Known {
    pub validity: u32,
    pub last_uid: u32,
    pub exists: u32,
    pub modseq: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Emails that can be found, at least by subject and people.
    pub saved: i64,
    /// Emails whose headers or text are still to come.
    pub remaining: i64,
    /// Whether everything in the account has been saved once. New mail follows within a minute.
    pub whole: bool,
    /// Everything since this moment is saved in full, in seconds.
    pub complete_since: Option<i64>,
    pub bytes: u64,
}

#[derive(Debug, Serialize)]
pub struct SavedPage {
    pub position: u64,
    pub total: u64,
    pub emails: Vec<Value>,
}

pub(super) struct Store {
    path: PathBuf,
    folder: Mutex<String>,
    /// Downloads write here while searches read, so neither waits for the other.
    writer: Mutex<Option<Connection>>,
    reader: Mutex<Option<Connection>>,
}

fn connect(path: &Path, key: &str) -> rusqlite::Result<Connection> {
    let db = Connection::open(path)?;
    // A raw key: it is already random, so there is no password to stretch.
    db.pragma_update(None, "key", format!("x'{key}'"))?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(()))?;
    db.execute_batch(
        "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY;
         PRAGMA cache_size = -24000; PRAGMA journal_size_limit = 8000000;",
    )?;
    Ok(db)
}

pub(super) fn remove_files(path: &Path) {
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        let _ = fs::remove_file(PathBuf::from(name));
    }
}

fn number(db: &Connection, name: &str) -> rusqlite::Result<i64> {
    Ok(db
        .query_row("SELECT value FROM about WHERE name = ?", [name], |row| {
            row.get(0)
        })
        .optional()?
        .unwrap_or(0))
}

fn set_number(db: &Connection, name: &str, value: i64) -> rusqlite::Result<()> {
    db.prepare_cached("INSERT OR REPLACE INTO about VALUES (?, ?)")?
        .execute(params![name, value])?;
    Ok(())
}

impl Store {
    /// Opens the copy, starting over when it is damaged, outdated or made with another key.
    pub fn open(path: PathBuf, key: &str) -> Result<Self> {
        let usable = |db: &Connection| {
            db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .is_ok_and(|version| version == VERSION)
        };
        let mut writer = connect(&path, key).ok().filter(usable);
        if writer.is_none() {
            remove_files(&path);
            let db = connect(&path, key).map_err(|_| FAILED)?;
            restrict(&path);
            db.execute_batch(&format!(
                "BEGIN; {TABLES} PRAGMA user_version = {VERSION}; COMMIT;"
            ))
            .map_err(|_| FAILED)?;
            writer = Some(db);
        }
        let reader = connect(&path, key).map_err(|_| FAILED)?;
        Ok(Self {
            path,
            folder: Mutex::default(),
            writer: Mutex::new(writer),
            reader: Mutex::new(Some(reader)),
        })
    }

    /// Closes and deletes the copy. Anything still using it gets an error from now on.
    pub fn destroy(&self) {
        // Poisoned or not, the files have to go.
        *self.writer.lock().unwrap_or_else(|lock| lock.into_inner()) = None;
        *self.reader.lock().unwrap_or_else(|lock| lock.into_inner()) = None;
        remove_files(&self.path);
    }

    fn write<R>(&self, work: impl FnOnce(&Transaction) -> rusqlite::Result<R>) -> Result<R> {
        let mut writer = self.writer.lock().map_err(|_| FAILED)?;
        let writer = writer.as_mut().ok_or(FAILED)?;
        let change = writer.transaction().map_err(|_| FAILED)?;
        let result = work(&change).map_err(|_| FAILED)?;
        change.commit().map_err(|_| FAILED)?;
        Ok(result)
    }

    fn read<R>(&self, work: impl FnOnce(&Connection) -> rusqlite::Result<R>) -> Result<R> {
        let reader = self.reader.lock().map_err(|_| FAILED)?;
        work(reader.as_ref().ok_or(FAILED)?).map_err(|_| FAILED)
    }

    /// The All Mail folder's id, which every email's own id starts with.
    pub fn set_folder(&self, folder: &str) -> Result<()> {
        let changed = {
            let mut known = self.folder.lock().map_err(|_| FAILED)?;
            let changed = *known != folder;
            *known = folder.to_owned();
            changed
        };
        if changed {
            self.write(|db| {
                db.execute("DELETE FROM about WHERE name LIKE 'folder:%'", [])?;
                set_number(db, &format!("folder:{folder}"), 1)
            })?;
        }
        Ok(())
    }

    pub fn known(&self) -> Result<Known> {
        self.read(|db| {
            Ok(Known {
                validity: number(db, "validity")? as u32,
                last_uid: number(db, "last_uid")? as u32,
                exists: number(db, "exists")? as u32,
                modseq: number(db, "modseq")? as u64,
            })
        })
    }

    /// Records what Gmail has now, with the emails that are new and those that are gone.
    pub fn compare(&self, known: Known, new: &[u32], gone: &[u32]) -> Result<()> {
        self.write(|db| {
            if number(db, "validity")? != i64::from(known.validity) {
                // Gmail renumbered the folder, so nothing saved can be matched to it.
                db.execute_batch(
                    "DELETE FROM content; DELETE FROM mail; DELETE FROM waiting; \
                     DELETE FROM about WHERE name = 'whole';",
                )?;
            }
            let mut add = db.prepare_cached(
                "INSERT OR IGNORE INTO waiting SELECT ?1 WHERE NOT EXISTS \
                 (SELECT 1 FROM mail WHERE uid = ?1)",
            )?;
            for uid in new {
                add.execute([uid])?;
            }
            for uid in gone {
                remove(db, *uid)?;
            }
            set_number(db, "validity", known.validity.into())?;
            set_number(db, "last_uid", known.last_uid.into())?;
            set_number(db, "exists", known.exists.into())?;
            set_number(db, "modseq", known.modseq as i64)
        })
    }

    pub fn set_whole(&self) -> Result<()> {
        self.write(|db| set_number(db, "whole", 1))
    }

    /// Every email known here, saved or still to be fetched.
    pub fn uids(&self) -> Result<Vec<u32>> {
        self.read(|db| {
            db.prepare("SELECT uid FROM mail UNION ALL SELECT uid FROM waiting")?
                .query_map([], |row| row.get(0))?
                .collect()
        })
    }

    pub fn waiting_headers(&self, limit: usize) -> Result<Vec<u32>> {
        self.read(|db| {
            db.prepare_cached("SELECT uid FROM waiting ORDER BY uid DESC LIMIT ?")?
                .query_map([limit as i64], |row| row.get(0))?
                .collect()
        })
    }

    /// Emails without their text, newest first, with when they arrived.
    pub fn waiting_text(&self, limit: usize) -> Result<Vec<(u32, i64)>> {
        self.read(|db| {
            db.prepare_cached(
                "SELECT uid, id FROM mail WHERE complete = 0 ORDER BY id DESC LIMIT ?",
            )?
            .query_map([limit as i64], |row| {
                Ok((row.get(0)?, row.get::<_, i64>(1)? >> UID_BITS))
            })?
            .collect()
        })
    }

    /// Saves headers. Emails that were asked for and didn't come are gone from Gmail.
    pub fn add_headers(&self, asked: &[u32], headers: &[Header]) -> Result<()> {
        self.write(|db| {
            for header in headers {
                let Header {
                    uid,
                    thread,
                    received,
                    email,
                } = header;
                let id = first_id(*received) | i64::from(*uid & ((1 << UID_BITS) - 1));
                let people = |addresses: &[super::super::Address]| {
                    addresses
                        .iter()
                        .map(|a| format!("{} {}", a.name.as_deref().unwrap_or(""), a.email))
                        .collect::<Vec<_>>()
                        .join(" ")
                };
                let flag = |name: &str| email.keywords[name].as_bool().unwrap_or(false);
                remove(db, *uid)?;
                db.prepare_cached(
                    "INSERT OR REPLACE INTO mail (id, uid, thread, automated, sent, seen, starred, \
                     important, sender) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                )?
                .execute(params![
                    id,
                    uid,
                    *thread as i64,
                    email.smart_category != SmartCategory::People,
                    email.sent.unwrap_or(false),
                    flag("$seen"),
                    flag("$flagged"),
                    email.is_important,
                    email.from.first().map_or(String::new(), |a| a.email.to_lowercase()),
                ])?;
                db.prepare_cached(
                    "INSERT OR REPLACE INTO content (id, summary, sender, recipients, subject) \
                     VALUES (?, ?, ?, ?, ?)",
                )?
                .execute(params![
                    id,
                    serde_json::to_string(email).unwrap_or_default(),
                    people(&email.from),
                    people(&email.to) + " " + &people(&email.cc),
                    email.subject,
                ])?;
            }
            let mut done = db.prepare_cached("DELETE FROM waiting WHERE uid = ?")?;
            for uid in asked {
                done.execute([uid])?;
            }
            Ok(())
        })
    }

    pub fn add_text(&self, texts: &[Text]) -> Result<()> {
        self.write(|db| {
            for text in texts {
                db.prepare_cached(
                    "UPDATE content SET files = ?, body = ? \
                     WHERE id = (SELECT id FROM mail WHERE uid = ?)",
                )?
                .execute(params![text.files.join(" "), text.body, text.uid])?;
                db.prepare_cached("UPDATE mail SET complete = 1, attachment = ? WHERE uid = ?")?
                    .execute(params![text.attachment, text.uid])?;
            }
            Ok(())
        })
    }

    pub fn set_flags(&self, flags: &[Flags]) -> Result<()> {
        self.write(|db| {
            let mut update = db.prepare_cached(
                "UPDATE mail SET seen = ?, starred = ?, important = coalesce(?, important) \
                 WHERE uid = ?",
            )?;
            for change in flags {
                update.execute(params![
                    change.seen,
                    change.starred,
                    change.important,
                    change.uid
                ])?;
            }
            Ok(())
        })
    }

    /// Shows a change made in inlark at once, instead of after the next look at Gmail.
    pub fn changed(&self, uid: u32, conversation: bool, change: super::Change) -> Result<()> {
        self.write(|db| {
            let uids: Vec<u32> = db
                .prepare_cached(if conversation {
                    "SELECT uid FROM mail WHERE thread = (SELECT thread FROM mail WHERE uid = ?)"
                } else {
                    "SELECT uid FROM mail WHERE uid = ?"
                })?
                .query_map([uid], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            for uid in uids {
                match change {
                    super::Change::Read(read) => {
                        db.execute("UPDATE mail SET seen = ? WHERE uid = ?", params![read, uid])?;
                    }
                    super::Change::Starred(starred) => {
                        db.execute(
                            "UPDATE mail SET starred = ? WHERE uid = ?",
                            params![starred, uid],
                        )?;
                    }
                    super::Change::Removed => remove(db, uid)?,
                }
            }
            Ok(())
        })
    }

    /// Bytes downloaded for this copy on `day`, counting `more`.
    pub fn downloaded(&self, day: i64, more: u64) -> Result<u64> {
        self.write(|db| {
            let before = if number(db, "day")? == day {
                number(db, "downloaded")?
            } else {
                0
            };
            let total = before + more as i64;
            set_number(db, "day", day)?;
            set_number(db, "downloaded", total)?;
            Ok(total as u64)
        })
    }

    pub fn progress(&self) -> Result<Progress> {
        let (saved, headers, texts, newest, whole) = self.read(|db| {
            Ok((
                db.query_row("SELECT count(*) FROM mail", [], |row| row.get::<_, i64>(0))?,
                db.query_row("SELECT count(*) FROM waiting", [], |row| {
                    row.get::<_, i64>(0)
                })?,
                db.query_row("SELECT count(*) FROM mail WHERE complete = 0", [], |row| {
                    row.get::<_, i64>(0)
                })?,
                db.query_row("SELECT max(id) FROM mail WHERE complete = 0", [], |row| {
                    row.get::<_, Option<i64>>(0)
                })?,
                number(db, "whole")? == 1,
            ))
        })?;
        let bytes = ["", "-wal"]
            .iter()
            .filter_map(|suffix| {
                let mut name = self.path.as_os_str().to_owned();
                name.push(suffix);
                fs::metadata(PathBuf::from(name)).ok()
            })
            .map(|file| file.len())
            .sum();
        Ok(Progress {
            saved,
            remaining: headers + texts,
            whole,
            complete_since: newest.map(|id| (id >> UID_BITS) + 1),
            bytes,
        })
    }

    pub fn search(&self, search: &Search, position: u64, limit: usize) -> Result<SavedPage> {
        let compiled = compile(search)?;
        self.read(|db| {
            let source = if compiled.words.is_some() {
                "words CROSS JOIN mail ON mail.id = words.rowid WHERE words MATCH ?"
            } else {
                "mail WHERE 1"
            };
            let order = if compiled.words.is_some() {
                "words.rowid"
            } else {
                "mail.id"
            };
            let mut found = db.prepare_cached(&format!(
                "SELECT mail.id, mail.uid, mail.thread, mail.seen, mail.starred FROM {source}{} \
                 ORDER BY {order} DESC",
                compiled.filter
            ))?;
            let words = compiled.words.clone().map(rusqlite::types::Value::from);
            let mut rows = found.query(params_from_iter(words.iter().chain(&compiled.values)))?;
            let mut groups: Vec<Group> = Vec::new();
            let mut threads = HashMap::new();
            while let Some(row) = rows.next()? {
                let thread: i64 = row.get(2)?;
                let at = *threads.entry(thread).or_insert(groups.len());
                if at == groups.len() {
                    groups.push(Group {
                        id: row.get(0)?,
                        uid: row.get(1)?,
                        thread: thread as u64,
                        size: 0,
                        seen: true,
                        starred: false,
                    });
                }
                let group = &mut groups[at];
                group.size += 1;
                group.seen &= row.get::<_, bool>(3)?;
                group.starred |= row.get::<_, bool>(4)?;
            }
            let folder = folder(db)?;
            let validity = number(db, "validity")? as u32;
            // Around the first match in the text, or its beginning when the match is elsewhere.
            let mut excerpt = db.prepare_cached(
                "SELECT snippet(words, 4, '', '', '…', 28) FROM words WHERE words MATCH ? AND rowid = ?",
            )?;
            let mut content = db.prepare_cached(&format!(
                "SELECT content.summary, substr(content.body, 1, {PREVIEW}), mail.attachment, \
                 mail.important, mail.sent FROM content JOIN mail USING (id) WHERE id = ?"
            ))?;
            let total = groups.len() as u64;
            let emails = groups
                .into_iter()
                .skip(position as usize)
                .take(limit)
                .map(|group| {
                    let (summary, start, attachment, important, sent) =
                        content.query_row([group.id], |row| {
                            Ok((
                                row.get::<_, String>(0)?,
                                row.get::<_, String>(1)?,
                                row.get::<_, bool>(2)?,
                                row.get::<_, bool>(3)?,
                                row.get::<_, bool>(4)?,
                            ))
                        })?;
                    let preview = match &compiled.words {
                        Some(words) => excerpt
                            .query_row(params![words, group.id], |row| row.get::<_, String>(0))
                            .optional()?
                            .unwrap_or(start),
                        None => start,
                    };
                    let mut email: Value = serde_json::from_str(&summary).unwrap_or(json!({}));
                    email["id"] = json!(email_id(&folder, validity, group.uid));
                    email["threadId"] = json!(thread_key(group.thread));
                    email["threadSize"] = json!(group.size);
                    email["preview"] = json!(preview);
                    email["hasAttachment"] = json!(attachment);
                    email["isImportant"] = json!(important);
                    email["sent"] = json!(sent);
                    email["keywords"]["$seen"] = json!(group.seen);
                    email["keywords"]["$flagged"] = json!(group.starred);
                    Ok(email)
                })
                .collect::<rusqlite::Result<_>>()?;
            Ok(SavedPage {
                position,
                total,
                emails,
            })
        })
    }

    /// Whether an email's id is one this copy gave out.
    pub fn is_from(&self, folder_id: &str, validity: u32) -> bool {
        self.read(|db| {
            Ok(folder(db)? == folder_id && number(db, "validity")? == i64::from(validity))
        })
        .unwrap_or(false)
    }

    /// An email's saved text, for reading it without a connection.
    pub fn text(&self, folder_id: &str, validity: u32, uid: u32) -> Result<Option<String>> {
        if !self.is_from(folder_id, validity) {
            return Ok(None);
        }
        self.read(|db| {
            db.query_row(
                "SELECT content.body FROM content JOIN mail USING (id) \
                 WHERE mail.uid = ? AND mail.complete = 1",
                [uid],
                |row| row.get(0),
            )
            .optional()
        })
    }
}

struct Group {
    id: i64,
    uid: u32,
    thread: u64,
    size: usize,
    seen: bool,
    starred: bool,
}

fn folder(db: &Connection) -> rusqlite::Result<String> {
    let name: Option<String> = db
        .query_row(
            "SELECT name FROM about WHERE name LIKE 'folder:%'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    Ok(name.map_or(String::new(), |name| name["folder:".len()..].to_owned()))
}

fn remove(db: &Connection, uid: u32) -> rusqlite::Result<()> {
    db.prepare_cached("DELETE FROM content WHERE id = (SELECT id FROM mail WHERE uid = ?)")?
        .execute([uid])?;
    db.prepare_cached("DELETE FROM mail WHERE uid = ?")?
        .execute([uid])?;
    db.prepare_cached("DELETE FROM waiting WHERE uid = ?")?
        .execute([uid])?;
    Ok(())
}

#[cfg(unix)]
fn restrict(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
}
#[cfg(not(unix))]
fn restrict(_: &Path) {}
