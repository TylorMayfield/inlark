//! Notices what others do on watched tickets, also while the Jira tab is closed. It runs on its
//! own thread, because the UI's timers slow down when the window is hidden.
use super::{http, Client, Error, ErrorKind, JiraState, Request, Result};
use crate::event_log::{self, Event as Entry, State as Outcome};
use chrono::DateTime;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, Ordering},
        Condvar, Mutex, MutexGuard,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// Jira's search can lag behind a change, so each check looks a little further back.
const OVERLAP: i64 = 5 * 60_000;
/// After a long time away, older news is no longer worth an alert.
const LOOK_BACK: i64 = 24 * 60 * 60_000;
const TICKETS: usize = 20;
/// Leaves the app alone while it starts.
const FIRST: Duration = Duration::from_secs(15);
const LONGEST_WAIT: Duration = Duration::from_secs(30 * 60);
const BODY_LIMIT: usize = 180;

/// What happened on one ticket since the last check.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct News {
    /// Empty for news about the alerts themselves.
    pub key: String,
    pub title: String,
    /// The latest comment, or else the latest change, with the number of others.
    pub text: String,
}

/// Holds times and ticket keys, but nothing that was written in Jira.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    on: bool,
    /// Minutes between checks. None happen by themselves at 0.
    every: u32,
    account: String,
    /// Alerts were turned on then. Earlier changes are old news.
    start: i64,
    checked: i64,
    /// How far the news of each recent ticket has been told.
    told: HashMap<String, i64>,
}

pub(super) struct Alerts {
    path: PathBuf,
    saved: Mutex<Saved>,
    changed: Condvar,
    /// Failed checks in a row.
    failures: AtomicU32,
}

impl Alerts {
    pub fn new(profile: &Path) -> Self {
        let path = profile.join("jira-alerts.json");
        let saved = fs::read(&path)
            .ok()
            .and_then(|saved| serde_json::from_slice(&saved).ok())
            .unwrap_or_default();
        Self {
            path,
            saved: Mutex::new(saved),
            changed: Condvar::new(),
            failures: AtomicU32::new(0),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Saved> {
        self.saved.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn write(&self, saved: &Saved) -> std::io::Result<()> {
        if let Some(folder) = self.path.parent() {
            fs::create_dir_all(folder)?;
        }
        let temporary = self.path.with_extension("json.tmp");
        fs::write(&temporary, serde_json::to_vec(saved)?)?;
        fs::rename(&temporary, &self.path)
    }

    fn set(&self, on: bool, every: u32, account: String, now: i64) -> std::io::Result<()> {
        let mut saved = self.lock();
        let before = (saved.on, saved.every, saved.account.clone());
        if on && (!saved.on || saved.account != account) {
            saved.start = now;
            saved.checked = now;
            saved.told.clear();
        }
        // Nothing was checked meanwhile, and it isn't news any more.
        if every > 0 && before.1 == 0 {
            saved.start = now;
        }
        saved.on = on;
        saved.every = every;
        saved.account = account;
        if before == (saved.on, saved.every, saved.account.clone()) {
            return Ok(());
        }
        self.changed.notify_all();
        self.write(&saved)
    }

    /// There is a new sign-in, so the pauses after failures are over.
    pub(super) fn signed_in(&self) {
        let _saved = self.lock();
        self.failures.store(0, Ordering::Relaxed);
        self.changed.notify_all();
    }

    pub(super) fn signed_out(&self) {
        let every = self.lock().every;
        // The next check would find no sign-in anyway.
        let _ = self.set(false, every, String::new(), now());
    }

    /// Waits until a check is due and returns what it needs.
    fn due(&self, started: Instant, last: Option<Instant>) -> Saved {
        let mut saved = self.lock();
        loop {
            if !saved.on || saved.every == 0 {
                saved = self.changed.wait(saved).unwrap_or_else(|e| e.into_inner());
                continue;
            }
            let every = Duration::from_secs(u64::from(saved.every) * 60);
            let failures = self.failures.load(Ordering::Relaxed);
            let next = match last {
                // A failing connection is asked less and less often.
                Some(last) => {
                    last + (every * 2u32.pow(failures.min(5))).min(LONGEST_WAIT.max(every))
                }
                None => started + FIRST,
            };
            let left = next.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return saved.clone();
            }
            saved = self
                .changed
                .wait_timeout(saved, left)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }

    /// Keeps what a check found, unless alerts were changed while it ran.
    fn finish(&self, asked: &Saved, now: i64, told: HashMap<String, i64>) -> bool {
        let mut saved = self.lock();
        if !saved.on || saved.account != asked.account || saved.start != asked.start {
            return false;
        }
        saved.checked = now;
        saved.told = told;
        // Without the file a restart could tell the same news again, which is no reason to stop.
        let _ = self.write(&saved);
        true
    }
}

fn since(saved: &Saved, now: i64) -> i64 {
    (saved.checked - OVERLAP)
        .max(now - LOOK_BACK)
        .max(saved.start)
}

pub(super) fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as i64)
}

impl JiraState {
    /// Turns alerts on or off and sets how often they are checked, in minutes.
    pub fn set_alerts(&self, on: bool, every: u32) -> Result<()> {
        let account = self.status()?;
        let name = account.map(|account| format!("{} {}", account.site, account.id));
        self.alerts
            .set(
                on && name.is_some(),
                every.min(24 * 60),
                name.unwrap_or_default(),
                now(),
            )
            .map_err(|_| Error::other("Could not save your choice about Jira alerts."))
    }

    /// Runs for as long as the app does.
    pub fn watch_for_news(&self, tell: impl Fn(Vec<News>)) {
        let started = Instant::now();
        let mut last = None;
        loop {
            let asked = self.alerts.due(started, last);
            let time = now();
            let found = self
                .client()
                .and_then(|client| client.news(since(&asked, time), time, &asked.told));
            last = Some(Instant::now());
            match found {
                Ok((news, told)) => {
                    event_log::add(Entry::new("jira_alerts_check", Outcome::Done).routine());
                    self.alerts.failures.store(0, Ordering::Relaxed);
                    if self.alerts.finish(&asked, time, told) && !news.is_empty() {
                        tell(news);
                    }
                }
                Err(error) => {
                    event_log::add(
                        Entry::new("jira_alerts_check", Outcome::Failed).because(&error.message),
                    );
                    let failures = self.alerts.failures.fetch_add(1, Ordering::Relaxed);
                    // Silence would look like nothing happened. Lost connections pass by themselves.
                    if failures == 0 && error.kind == ErrorKind::SignIn {
                        tell(vec![News {
                            key: String::new(),
                            title: "Jira alerts are paused".into(),
                            text: error.message,
                        }]);
                    }
                }
            }
        }
    }
}

struct Event {
    at: i64,
    text: String,
    comment: bool,
}

fn moment(value: &Value) -> Option<i64> {
    let text = value.as_str()?;
    DateTime::parse_from_str(text, "%Y-%m-%dT%H:%M:%S%.f%z")
        .ok()
        .map(|time| time.timestamp_millis())
}

impl Client<'_> {
    /// One request when nothing changed, and one more for each ticket that did.
    fn news(
        &self,
        since: i64,
        now: i64,
        told: &HashMap<String, i64>,
    ) -> Result<(Vec<News>, HashMap<String, i64>)> {
        // Minutes ago, as dates in a query are read in the time zone of the Jira profile.
        let minutes = (now - since).max(0) / 60_000 + 1;
        let response = self.send(Request::json(
            Method::POST,
            "/rest/api/3/search/jql",
            json!({
                "jql": format!("watcher = currentUser() AND updated >= \"-{minutes}m\" ORDER BY updated DESC"),
                "maxResults": TICKETS,
                "fields": ["summary", "updated"],
                "expand": "changelog",
            }),
        ))?;
        response.check()?;
        let page = response.json()?;
        let mut news = Vec::new();
        let mut kept = HashMap::new();
        for issue in page["issues"].as_array().into_iter().flatten() {
            let (Some(key), Some(updated)) =
                (issue["key"].as_str(), moment(&issue["fields"]["updated"]))
            else {
                continue;
            };
            let from = told.get(key).copied().unwrap_or(i64::MIN);
            if updated <= from {
                kept.insert(key.to_owned(), from);
                continue;
            }
            let from = from.max(since);
            let mut events = self.changes(&issue["changelog"], from);
            events.extend(self.new_comments(key, from)?);
            let latest = events.iter().map(|event| event.at).max();
            kept.insert(key.to_owned(), updated.max(latest.unwrap_or(updated)));
            events.retain(|event| !event.text.is_empty());
            // What someone says matters more than the changes that came with it.
            events.sort_by_key(|event| (event.comment, event.at));
            let Some(event) = events.last() else { continue };
            let more = match events.len() - 1 {
                0 => String::new(),
                1 => " (and 1 more)".into(),
                count => format!(" (and {count} more)"),
            };
            news.push(News {
                key: key.to_owned(),
                title: issue["fields"]["summary"]
                    .as_str()
                    .unwrap_or(key)
                    .to_owned(),
                text: format!("{}{more}", event.text),
            });
        }
        Ok((news, kept))
    }

    /// Whoever did something, unless it was the person themselves.
    fn other<'a>(&self, author: &'a Value) -> Option<&'a str> {
        (author["accountId"].as_str() != Some(&self.connection.account_id))
            .then(|| author["displayName"].as_str().unwrap_or("Someone"))
    }

    fn changes(&self, log: &Value, from: i64) -> Vec<Event> {
        let histories = log["histories"].as_array().into_iter().flatten();
        histories
            .filter_map(|entry| {
                let at = moment(&entry["created"]).filter(|at| *at > from)?;
                let who = self.other(&entry["author"]);
                let items = entry["items"].as_array()?;
                // One edit can change several fields. The first in this order says the most.
                let text = who.and_then(|who| {
                    let me = &self.connection.account_id;
                    let what = items.iter().filter_map(|item| change(item, me)).min()?;
                    Some(format!("{who} {}", what.1))
                });
                Some(Event {
                    at,
                    text: text.unwrap_or_default(),
                    comment: false,
                })
            })
            .collect()
    }

    fn new_comments(&self, key: &str, from: i64) -> Result<Vec<Event>> {
        let response = self.send(
            Request::get(format!("/rest/api/3/issue/{key}/comment"))
                .query("orderBy", "-created")
                .query("maxResults", "20"),
        )?;
        // It was deleted or closed off since the search. The other tickets still count.
        if matches!(response.status, 403 | 404) {
            return Ok(Vec::new());
        }
        response.check()?;
        let page = response.json()?;
        let comments = page["comments"].as_array().ok_or_else(http::unreadable)?;
        Ok(comments
            .iter()
            .filter_map(|comment| {
                let at = moment(&comment["created"]).filter(|at| *at > from)?;
                let text = self.other(&comment["author"]).map(|who| {
                    let body = &comment["body"];
                    let said = shorten(&plain(body));
                    if said.is_empty() {
                        format!("{who} added a comment")
                    } else if mentions(body, &self.connection.account_id) {
                        format!("{who} mentioned you: {said}")
                    } else {
                        format!("{who}: {said}")
                    }
                });
                Some(Event {
                    at,
                    text: text.unwrap_or_default(),
                    comment: true,
                })
            })
            .collect())
    }
}

/// The words of a rich text, on one line.
fn plain(node: &Value) -> String {
    fn collect(node: &Value, text: &mut String) {
        let attrs = &node["attrs"];
        match node["type"].as_str().unwrap_or_default() {
            "text" => text.push_str(node["text"].as_str().unwrap_or_default()),
            "mention" | "status" | "date" => {
                text.push_str(attrs["text"].as_str().unwrap_or_default());
            }
            "emoji" => text.push_str(
                attrs["text"]
                    .as_str()
                    .or(attrs["shortName"].as_str())
                    .unwrap_or_default(),
            ),
            "inlineCard" => {
                let url = attrs["url"].as_str().unwrap_or_default();
                // A ticket's key says enough.
                let key = url.split_once("/browse/").map(|(_, key)| key);
                text.push_str(key.unwrap_or(url));
            }
            "hardBreak" => text.push(' '),
            _ => {
                for child in node["content"].as_array().into_iter().flatten() {
                    collect(child, text);
                }
                text.push(' ');
            }
        }
    }
    let mut text = String::new();
    collect(node, &mut text);
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn mentions(node: &Value, id: &str) -> bool {
    (node["type"] == "mention" && node["attrs"]["id"] == id)
        || node["content"]
            .as_array()
            .is_some_and(|nodes| nodes.iter().any(|child| mentions(child, id)))
}

fn shorten(text: &str) -> String {
    if text.chars().count() <= BODY_LIMIT {
        return text.to_owned();
    }
    let short: String = text.chars().take(BODY_LIMIT).collect();
    format!("{}…", short.trim_end())
}

/// Says what changed, with how much it matters. Boards, automation and time tracking also write
/// to this history, and what isn't named here is left out.
fn change(item: &Value, me: &str) -> Option<(u8, String)> {
    let field = item["fieldId"].as_str().or(item["field"].as_str())?;
    let to = item["toString"].as_str().filter(|to| !to.is_empty());
    let set = |yes: &str, no: &str| match to {
        Some(to) => format!("{yes} {}", shorten(to)),
        None => no.to_owned(),
    };
    Some(match field {
        "status" => (0, set("moved this to", "changed the status")),
        "assignee" if item["to"].as_str() == Some(me) => (1, "assigned this to you".into()),
        "assignee" => (1, set("assigned this to", "removed the assignee")),
        "priority" => (2, set("changed the priority to", "removed the priority")),
        "duedate" => (
            3,
            match item["to"].as_str().filter(|to| !to.is_empty()) {
                Some(date) => format!("set the due date to {}", day(date)),
                None => "removed the due date".into(),
            },
        ),
        "fixVersions" | "Fix Version" => (4, set("added this to", "took this out of a release")),
        "summary" => (6, "changed the title".into()),
        "description" => (7, "edited the description".into()),
        "attachment" | "Attachment" => (8, set("attached", "removed an attachment")),
        _ if item["field"].as_str() == Some("Sprint") => {
            // The names of all its sprints so far, the newest one last.
            let sprint = to.and_then(|names| names.rsplit(", ").next());
            let text = sprint.map_or("took this out of the sprint".into(), |name| {
                format!("moved this to {}", shorten(name))
            });
            (5, text)
        }
        _ => return None,
    })
}

fn day(date: &str) -> String {
    chrono::NaiveDate::parse_from_str(date.get(..10).unwrap_or(date), "%Y-%m-%d").map_or_else(
        |_| date.to_owned(),
        |date| date.format("%b %-d").to_string(),
    )
}

#[cfg(test)]
#[path = "alerts_tests.rs"]
mod tests;
