//! Zephyr Cloud, the test management app for Jira, talked to directly from this device.
//!
//! Zephyr can't be asked for "my tests", limits how often it is asked, and names people, tickets,
//! results and cycles by id only. So each project is read once, only changes are fetched after
//! that, and names are filled in here. All of it stays in memory.
mod credentials;
mod http;
mod library;
mod model;
mod picture;
#[cfg(test)]
mod tests;
mod text;
mod write;

pub use credentials::{Connection, CredentialStore};
pub use model::{
    Cycle, CycleList, CycleName, CycleTests, Entry, EntryDetail, EntryStep, Failed, Folder,
    Library, Outcome, Picture, Pictures, Project, Status, Step, Test, TestDetail, TestList,
};
pub use write::{CaseChange, CycleDraft, Form, Options, Priority, RunDraft, Saved, StepDraft};

use crate::jira::{
    Account, Error, ErrorKind, JiraState, Person, Result, Ticket, TicketQuery, View,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{DateTime, Utc};
use http::{Region, Request, Transport, ZephyrHttp};
use model::{Case, Execution, RawCycle, RawScript, RawStep};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    path::Path,
    sync::{Arc, Mutex, MutexGuard, OnceLock},
    time::{Duration, Instant, SystemTime},
};

const PAGE: usize = 1000;
const PROJECTS_MAX: usize = 10;
/// Tried in turn until one is small enough to read in `PAGES_MAX` requests.
const WINDOWS: [u32; 3] = [180, 30, 7];
const PAGES_MAX: usize = 20;
const CYCLE_PAGES: usize = 5;
/// Changes don't mention deleted tests, so everything is read again now and then.
const FULL_EVERY: Duration = Duration::from_secs(60 * 60);
const STATUSES_FOR: Duration = Duration::from_secs(60 * 60);
/// Clocks differ, and a change can land while a list is being read.
const OVERLAP: i64 = 5 * 60;
/// What a test says changes rarely, and is asked for again with every result otherwise.
const CASES_FOR: Duration = Duration::from_secs(10 * 60);
const RECENT_DAYS: i64 = 14;
/// Above this many unknown names, reading the project's whole list takes fewer requests.
const NAMES_ONE_BY_ONE: usize = 20;
const NAMES_AT_ONCE: usize = 4;
const TEXT_LIMIT: usize = 30_000;

/// What Zephyr leaves to Jira: who the person is, and what ids stand for.
trait Jira: Send + Sync {
    fn account(&self) -> Result<Option<Account>>;
    fn tickets(&self) -> Result<Vec<Ticket>>;
    fn tickets_by_id(&self, ids: &[u64]) -> Result<Vec<Ticket>>;
    fn people(&self, ids: &[String]) -> Result<Vec<Person>>;
    fn picture(&self, id: &str) -> Result<Vec<u8>>;
}

impl Jira for JiraState {
    fn account(&self) -> Result<Option<Account>> {
        self.status()
    }
    fn tickets(&self) -> Result<Vec<Ticket>> {
        let list = |view| {
            JiraState::tickets(
                self,
                &TicketQuery {
                    view: Some(view),
                    board: None,
                    sprints: Vec::new(),
                    team: None,
                    release: None,
                    text: String::new(),
                    involved: false,
                    open_only: false,
                    page: None,
                },
            )
        };
        let mut tickets = list(View::Mine)?.tickets;
        tickets.extend(list(View::Reported)?.tickets);
        Ok(tickets)
    }
    fn tickets_by_id(&self, ids: &[u64]) -> Result<Vec<Ticket>> {
        JiraState::tickets_by_id(self, ids)
    }
    fn people(&self, ids: &[String]) -> Result<Vec<Person>> {
        JiraState::people(self, ids)
    }
    fn picture(&self, id: &str) -> Result<Vec<u8>> {
        self.image(id, false)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Connected {
    pub site: String,
}

/// What to change about one step. Whatever is left out stays as it is.
#[derive(Clone, Debug, Deserialize)]
pub struct StepChange {
    pub index: usize,
    /// The step the person was looking at, in case the steps have moved since.
    pub step: Option<String>,
    pub status: Option<u64>,
    pub actual: Option<String>,
}

enum Session {
    Unread,
    Known(Option<Connection>),
}

/// The newest run of every test, by cycle and test case. Runs outside a cycle stand alone.
type Runs = HashMap<(Option<u64>, String, u64), Execution>;

fn run_key(run: &Execution) -> (Option<u64>, String, u64) {
    (
        run.cycle,
        run.case.clone(),
        if run.cycle.is_some() { 0 } else { run.id },
    )
}

struct Synced {
    full: Instant,
    /// Zephyr's `updatedAfter` for the next look.
    since: String,
    days: u32,
}

#[derive(Clone)]
struct Latest {
    run: u64,
    status: u64,
    ended: Option<String>,
}

#[derive(Default)]
struct ProjectCache {
    results: Vec<Status>,
    cycle_states: Vec<Status>,
    statuses_at: Option<Instant>,
    cycles: HashMap<u64, RawCycle>,
    cycles_synced: Option<Synced>,
    mine: Runs,
    mine_synced: Option<Synced>,
    /// Finished lately, by anyone.
    recent: Runs,
    /// The newest result of every test case, whoever it was for.
    latest: HashMap<String, Latest>,
    shelf: library::Shelf,
    names: HashMap<String, String>,
    cases: HashMap<(String, u64), (Case, Instant)>,
}

#[derive(Default)]
struct Cache {
    /// The Jira account everything here belongs to.
    owner: String,
    projects: HashMap<String, Arc<Mutex<ProjectCache>>>,
    people: HashMap<String, Person>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

pub struct ZephyrState {
    jira: Arc<dyn Jira>,
    store: CredentialStore,
    session: Mutex<Session>,
    http: OnceLock<ZephyrHttp>,
    cache: Mutex<Cache>,
}

impl ZephyrState {
    pub fn new(profile: &Path, jira: Arc<JiraState>) -> Self {
        Self {
            jira,
            store: CredentialStore::new(profile),
            session: Mutex::new(Session::Unread),
            http: OnceLock::new(),
            cache: Mutex::default(),
        }
    }

    fn transport(&self) -> Result<&dyn Transport> {
        if self.http.get().is_none() {
            let _ = self.http.set(ZephyrHttp::new()?);
        }
        Ok(self.http.get().expect("just set"))
    }

    fn saved(&self) -> Result<Option<Connection>> {
        let mut session = lock(&self.session);
        if let Session::Unread = *session {
            *session = Session::Known(self.store.load()?);
        }
        match &*session {
            Session::Known(connection) => Ok(connection.clone()),
            Session::Unread => Ok(None),
        }
    }

    fn client(&self) -> Result<Client<'_>> {
        let me = signed_in(&*self.jira)?;
        let connection = self.saved()?.ok_or_else(|| {
            Error::new(ErrorKind::SignIn, "Add your Zephyr key to see your tests.")
        })?;
        if connection.site != me.site {
            return Err(Error::new(
                ErrorKind::SignIn,
                format!(
                    "Your Zephyr key belongs to {}, and Jira is connected to {}. Add a key for this one.",
                    connection.site, me.site
                ),
            ));
        }
        Ok(Client {
            http: self.transport()?,
            jira: &*self.jira,
            cache: &self.cache,
            connection,
            me,
        })
    }

    /// The first call reads the system credential store, so it waits until Zephyr is opened.
    pub fn status(&self) -> Result<Option<Connected>> {
        Ok(self.saved()?.map(|connection| Connected {
            site: connection.site,
        }))
    }

    pub fn connect(&self, token: &str) -> Result<Connected> {
        let me = signed_in(&*self.jira)?;
        let connection = connect(self.transport()?, &me.site, token)?;
        self.store.save(&connection)?;
        let connected = Connected {
            site: connection.site.clone(),
        };
        *lock(&self.session) = Session::Known(Some(connection));
        *lock(&self.cache) = Cache::default();
        Ok(connected)
    }

    pub fn disconnect(&self) -> Result<()> {
        self.store.delete()?;
        *lock(&self.session) = Session::Known(None);
        *lock(&self.cache) = Cache::default();
        Ok(())
    }

    pub fn projects(&self) -> Result<Vec<Project>> {
        self.client()?.projects()
    }

    pub fn mine(&self, projects: &[String]) -> Result<TestList> {
        self.client()?.mine(projects)
    }

    pub fn cycles(&self, projects: &[String]) -> Result<CycleList> {
        self.client()?.cycles(projects)
    }

    pub fn cycle(&self, key: &str) -> Result<CycleTests> {
        self.client()?.cycle(key)
    }

    pub fn library(&self, projects: &[String]) -> Result<Library> {
        self.client()?.library(projects)
    }

    pub fn entry(&self, key: &str) -> Result<EntryDetail> {
        self.client()?.entry(key)
    }

    pub fn recent(&self, projects: &[String]) -> Result<TestList> {
        self.client()?.recent(projects)
    }

    pub fn options(&self, project: &str, form: Form) -> Result<Options> {
        self.client()?.options(project, form)
    }

    pub fn create_case(&self, project: &str, change: &CaseChange) -> Result<Saved> {
        self.client()?.create_case(project, change)
    }

    pub fn save_case(&self, key: &str, revision: &str, change: &CaseChange) -> Result<Saved> {
        self.client()?.save_case(key, revision, change)
    }

    pub fn create_cycle(&self, draft: &CycleDraft) -> Result<Cycle> {
        self.client()?.create_cycle(draft)
    }

    pub fn plan(&self, cycle: &str, case: &str, assign: bool) -> Result<()> {
        self.client()?.plan(cycle, case, assign)
    }

    pub fn log_run(&self, draft: &RunDraft) -> Result<TestDetail> {
        self.client()?.log_run(draft)
    }

    pub fn picture(&self, src: &str) -> Result<Vec<u8>> {
        self.client()?.picture(src)
    }

    pub fn test(&self, id: &str) -> Result<TestDetail> {
        self.client()?.test(id)
    }

    pub fn set_result(&self, id: &str, status: u64) -> Result<TestDetail> {
        self.client()?.set_result(id, status)
    }

    pub fn set_comment(&self, id: &str, text: &str) -> Result<TestDetail> {
        self.client()?.set_comment(id, text)
    }

    pub fn set_steps(&self, id: &str, changes: &[StepChange]) -> Result<TestDetail> {
        self.client()?.set_steps(id, changes)
    }
}

fn signed_in(jira: &dyn Jira) -> Result<Account> {
    jira.account()?.ok_or_else(|| {
        Error::new(
            ErrorKind::SignIn,
            "Connect Jira first. Zephyr needs it to know which tests are yours.",
        )
    })
}

/// The Jira site a key was made for, when the key says so.
fn token_site(token: &str) -> Option<String> {
    let claims = URL_SAFE_NO_PAD
        .decode(token.split('.').nth(1)?.trim_end_matches('='))
        .ok()?;
    let claims: Value = serde_json::from_slice(&claims).ok()?;
    let url = url::Url::parse(claims["context"]["baseUrl"].as_str()?).ok()?;
    url.host_str()
        .filter(|host| host.ends_with(".atlassian.net"))
        .map(str::to_owned)
}

fn connect(http: &dyn Transport, site: &str, token: &str) -> Result<Connection> {
    let token = token.trim();
    let token = token.strip_prefix("Bearer ").unwrap_or(token).trim();
    if token.is_empty() || token.len() > 8192 || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(Error::other("Paste the whole key, without spaces."));
    }
    if let Some(other) = token_site(token).filter(|other| other != site) {
        return Err(Error::other(format!(
            "This key is for {other}, and Jira is connected to {site}. Create one there."
        )));
    }
    // Zephyr doesn't say where a company's data is kept, so the place that knows its projects wins.
    let mut accepted = None;
    let mut problem = None;
    for region in Region::ALL {
        let answer = http.send(
            region,
            token,
            Request::get("/projects")
                .query("maxResults", 1)
                .query("startAt", 0),
        );
        match answer.and_then(|response| {
            response.check()?;
            response.json()
        }) {
            Ok(page) if model::values(&page).next().is_some() => {
                accepted = Some(region);
                break;
            }
            Ok(_) => accepted = accepted.or(Some(region)),
            // A key that is wrong here can be right elsewhere, but an outage hides the answer.
            Err(error) if error.kind != ErrorKind::SignIn => problem = problem.or(Some(error)),
            Err(_) => {}
        }
    }
    match (accepted, problem) {
        (Some(region), _) => Ok(Connection {
            site: site.to_owned(),
            region,
            token: token.to_owned(),
        }),
        (None, Some(error)) => Err(error),
        (None, None) => Err(Error::new(
            ErrorKind::SignIn,
            "Zephyr did not accept this key. Keys for Jira, Zephyr Squad and Zephyr Essential don’t work here.",
        )),
    }
}

/// Keys and ids go into addresses, so nothing else is let through.
fn entity_key<'a>(key: &'a str, letter: &str) -> Option<(&'a str, &'a str)> {
    let (project, number) = key.rsplit_once('-')?;
    let number = number.strip_prefix(letter)?;
    let valid = project.len() <= 64
        && project.starts_with(|c: char| c.is_ascii_uppercase())
        && project
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
        && !number.is_empty()
        && number.len() <= 12
        && number.bytes().all(|b| b.is_ascii_digit());
    valid.then_some((project, key))
}

fn case_key(key: &str) -> Result<&str> {
    entity_key(key, "T")
        .map(|(_, key)| key)
        .ok_or_else(|| Error::other("That is not a test."))
}

fn project_of(key: &str) -> &str {
    key.rsplit_once('-').map_or(key, |(project, _)| project)
}

fn test_id(id: &str) -> Result<&str> {
    (!id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()))
        .then_some(id)
        .ok_or_else(|| Error::other("That is not a test."))
}

fn time(seconds_from_now: i64) -> String {
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs() as i64);
    DateTime::<Utc>::from_timestamp(now + seconds_from_now, 0)
        .unwrap_or_default()
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}

/// Zephyr has no documented links of its own; these are the addresses its pages in Jira use.
fn page(site: &str, project: &str, place: &str) -> String {
    format!("https://{site}/projects/{project}?selectedItem=com.atlassian.plugins.atlassian-connect-plugin:com.kanoah.test-manager__main-project-page#!/v2/{place}")
}

/// The change itself is done by now, so a failed read must not look like a failed change.
fn not_reloaded() -> Error {
    Error::new(
        ErrorKind::Unconfirmed,
        "The change was sent, but the test could not be reloaded. Refresh to check it.",
    )
}

struct Client<'a> {
    http: &'a dyn Transport,
    jira: &'a dyn Jira,
    cache: &'a Mutex<Cache>,
    connection: Connection,
    me: Account,
}

impl Client<'_> {
    fn send(&self, request: Request) -> Result<http::Response> {
        self.http
            .send(self.connection.region, &self.connection.token, request)
    }

    fn get(&self, request: Request) -> Result<Value> {
        let response = self.send(request)?;
        response.check()?;
        response.json()
    }

    fn cache(&self) -> MutexGuard<'_, Cache> {
        let mut cache = lock(self.cache);
        if cache.owner != self.me.id {
            *cache = Cache {
                owner: self.me.id.clone(),
                ..Cache::default()
            };
        }
        cache
    }

    fn project(&self, key: &str) -> Arc<Mutex<ProjectCache>> {
        self.cache()
            .projects
            .entry(key.to_owned())
            .or_default()
            .clone()
    }

    /// Reads numbered pages, for the few lists that have no other kind.
    fn pages(&self, request: impl Fn() -> Request, most: usize) -> Result<Vec<Value>> {
        self.pages_unless(request, most, None)
    }

    /// The same, where one answer stands for there being no such list.
    fn pages_unless(
        &self,
        request: impl Fn() -> Request,
        most: usize,
        none: Option<u16>,
    ) -> Result<Vec<Value>> {
        let mut found = Vec::new();
        for _ in 0..most {
            let response = self.send(
                request()
                    .query("maxResults", PAGE)
                    .query("startAt", found.len()),
            )?;
            if none == Some(response.status) {
                break;
            }
            response.check()?;
            let page = response.json()?;
            let before = found.len();
            found.extend(model::values(&page).cloned());
            let last = page["isLast"] == true
                || page["total"]
                    .as_u64()
                    .is_some_and(|total| found.len() as u64 >= total);
            if last || found.len() == before {
                break;
            }
        }
        Ok(found)
    }

    /// Reads pages that continue from an id. False when there are more than `most` of them.
    fn walk(
        &self,
        request: impl Fn() -> Request,
        most: usize,
        mut each: impl FnMut(&Value),
    ) -> Result<bool> {
        let mut start = 0;
        for _ in 0..most {
            let page = self.get(request().query("limit", PAGE).query("startAtId", start))?;
            model::values(&page).for_each(&mut each);
            match page["nextStartAtId"].as_u64() {
                Some(next) if next > start => start = next,
                _ => return Ok(true),
            }
        }
        Ok(false)
    }

    fn projects(&self) -> Result<Vec<Project>> {
        let all = self.pages(|| Request::get("/projects"), 5)?;
        // Without tickets to go by, the person still gets the whole list to choose from.
        let names: HashMap<String, String> = self
            .jira
            .tickets()
            .unwrap_or_default()
            .into_iter()
            .map(|ticket| (project_of(&ticket.key).to_owned(), ticket.project))
            .collect();
        let mut projects: Vec<_> = all
            .iter()
            .filter(|project| project["enabled"] != false)
            .filter_map(|project| project["key"].as_str())
            .map(|key| Project {
                key: key.to_owned(),
                name: names.get(key).cloned(),
                mine: names.contains_key(key),
            })
            .collect();
        projects.sort_by(|a, b| (!a.mine, &a.key).cmp(&(!b.mine, &b.key)));
        Ok(projects)
    }

    fn statuses(&self, project: &str, cache: &mut ProjectCache) -> Result<()> {
        if cache
            .statuses_at
            .is_some_and(|at| at.elapsed() < STATUSES_FOR)
        {
            return Ok(());
        }
        let list = |kind: &str| -> Result<Vec<Status>> {
            Ok(self
                .pages(
                    || {
                        Request::get("/statuses")
                            .query("projectKey", project)
                            .query("statusType", kind)
                    },
                    2,
                )?
                .iter()
                .filter_map(model::status)
                .collect())
        };
        cache.results = list("TEST_EXECUTION")?;
        cache.cycle_states = list("TEST_CYCLE")?;
        cache.statuses_at = Some(Instant::now());
        Ok(())
    }

    /// Runs `read` for everything once and for changes after that. It gets the moment to start from.
    fn sync(
        &self,
        synced: &mut Option<Synced>,
        mut read: impl FnMut(&str, bool) -> Result<bool>,
    ) -> Result<()> {
        let next = time(-OVERLAP);
        if let Some(last) = synced
            .as_mut()
            .filter(|last| last.full.elapsed() < FULL_EVERY)
        {
            if read(&last.since, false)? {
                last.since = next;
                return Ok(());
            }
        }
        for (index, days) in WINDOWS.into_iter().enumerate() {
            let whole = read(&time(-i64::from(days) * 86_400), true)?;
            if whole || index + 1 == WINDOWS.len() {
                *synced = Some(Synced {
                    full: Instant::now(),
                    since: next,
                    days,
                });
                break;
            }
        }
        Ok(())
    }

    /// Reads everything a project has of one kind, and only what changed after that. Tells whether
    /// that was all of it, unless only changes were read.
    fn changes<T>(
        &self,
        path: &str,
        project: &str,
        known: &mut HashMap<u64, T>,
        synced: &mut Option<Synced>,
        parse: impl Fn(&Value) -> Option<(u64, T)>,
    ) -> Result<Option<bool>> {
        // Age says nothing about whether these still matter, so there is no window as with runs.
        let since = synced
            .as_ref()
            .filter(|last| last.full.elapsed() < FULL_EVERY)
            .map(|last| last.since.clone());
        let next = time(-OVERLAP);
        let mut found = HashMap::new();
        let whole = self.walk(
            || {
                let request = Request::get(path).query("projectKey", project);
                match &since {
                    Some(since) => request.query("updatedAfter", since),
                    None => request,
                }
            },
            PAGES_MAX,
            |value| found.extend(parse(value)),
        )?;
        match synced {
            Some(last) if since.is_some() => {
                known.extend(found);
                last.since = next;
                Ok(None)
            }
            _ => {
                *known = found;
                *synced = Some(Synced {
                    full: Instant::now(),
                    since: next,
                    days: 0,
                });
                Ok(Some(whole))
            }
        }
    }

    fn sync_cycles(&self, project: &str, cache: &mut ProjectCache) -> Result<()> {
        self.changes(
            "/testcycles/nextgen",
            project,
            &mut cache.cycles,
            &mut cache.cycles_synced,
            |value| model::cycle(value).map(|cycle| (cycle.id, cycle)),
        )?;
        Ok(())
    }

    fn is_mine(&self, run: &Execution) -> bool {
        match &run.assigned {
            Some(person) => *person == self.me.id,
            None => run.ran_by.as_deref() == Some(&self.me.id),
        }
    }

    fn sync_mine(&self, project: &str, cache: &mut ProjectCache) -> Result<()> {
        let ProjectCache {
            mine,
            mine_synced,
            latest,
            results,
            recent,
            ..
        } = cache;
        let fresh = time(-RECENT_DAYS * 86_400);
        self.sync(mine_synced, |since, full| {
            let mut found = if full { Runs::new() } else { mine.clone() };
            let mut last = if full { HashMap::new() } else { latest.clone() };
            let mut done = if full { Runs::new() } else { recent.clone() };
            let whole = self.walk(
                || {
                    Request::get("/testexecutions/nextgen")
                        .query("projectKey", project)
                        .query("onlyLastExecutions", true)
                        .query("updatedAfter", since)
                },
                PAGES_MAX,
                |value| {
                    if let Some(run) = model::execution(value) {
                        keep_latest(&mut last, &run, results);
                        keep_newest(&mut done, run.clone(), |run| {
                            is_recent(run, results, &fresh)
                        });
                        keep_newest(&mut found, run, |run| self.is_mine(run));
                    }
                },
            )?;
            *mine = found;
            *latest = last;
            *recent = done;
            Ok(whole)
        })
    }

    fn mine(&self, projects: &[String]) -> Result<TestList> {
        let mut list = TestList {
            tests: Vec::new(),
            days: None,
            failed: Vec::new(),
        };
        let recent = time(-RECENT_DAYS * 86_400);
        let failed = self.each_project(projects, &mut |project, cache| {
            self.statuses(project, cache)?;
            self.sync_cycles(project, cache)?;
            self.sync_mine(project, cache)?;
            let runs: Vec<_> = cache
                .mine
                .values()
                .filter(|run| {
                    // Work that is behind the person only matters while it is fresh.
                    status(&cache.results, run.status).outcome != Outcome::Pass
                        || run.ended.as_ref().is_some_and(|ended| *ended >= recent)
                })
                .cloned()
                .collect();
            let days = cache.mine_synced.as_ref().map_or(0, |synced| synced.days);
            if days < WINDOWS[0] {
                list.days = Some(list.days.map_or(days, |before| before.min(days)));
            }
            self.names(project, cache, &runs)?;
            list.tests.extend(self.tests(&runs, cache));
            Ok(())
        })?;
        list.failed = failed;
        Ok(list)
    }

    fn cycles(&self, projects: &[String]) -> Result<CycleList> {
        let mut cycles = Vec::new();
        let failed = self.each_project(projects, &mut |project, cache| {
            self.statuses(project, cache)?;
            self.sync_cycles(project, cache)?;
            cycles.extend(
                cache
                    .cycles
                    .values()
                    .map(|cycle| self.shown_cycle(project, cycle, cache)),
            );
            Ok(())
        })?;
        Ok(CycleList { cycles, failed })
    }

    fn shown_cycle(&self, project: &str, cycle: &RawCycle, cache: &ProjectCache) -> Cycle {
        Cycle {
            url: page(
                &self.connection.site,
                project,
                &format!("testCycle/{}", cycle.key),
            ),
            key: cycle.key.clone(),
            name: cycle.name.clone(),
            project: project.to_owned(),
            status: cycle.status.map(|id| status(&cache.cycle_states, id)),
            owned: cycle.owner.as_deref() == Some(&self.me.id),
            start: cycle.start.clone(),
            end: cycle.end.clone(),
        }
    }

    /// One project the person can't open must not hide the others.
    fn each_project(
        &self,
        projects: &[String],
        run: &mut dyn FnMut(&str, &mut ProjectCache) -> Result<()>,
    ) -> Result<Vec<Failed>> {
        let projects: BTreeSet<_> = projects.iter().take(PROJECTS_MAX).collect();
        let count = projects.len();
        let mut failed = Vec::new();
        for project in projects {
            // Checked as part of a key, which has the same rules.
            if entity_key(&format!("{project}-T1"), "T").is_none() {
                return Err(Error::other("That is not a project."));
            }
            let cache = self.project(project);
            let result = run(project, &mut lock(&cache));
            match result {
                Err(error) if error.kind == ErrorKind::Other && count > 1 => failed.push(Failed {
                    project: project.clone(),
                    reason: error.message,
                }),
                other => other?,
            }
        }
        if count > 0 && failed.len() == count {
            return Err(Error::other(failed.remove(0).reason));
        }
        Ok(failed)
    }

    fn cycle(&self, key: &str) -> Result<CycleTests> {
        let (project, key) =
            entity_key(key, "R").ok_or_else(|| Error::other("That is not a test cycle."))?;
        let mut runs = Runs::new();
        let whole = self.walk(
            || {
                Request::get("/testexecutions/nextgen")
                    .query("testCycle", key)
                    .query("onlyLastExecutions", true)
            },
            CYCLE_PAGES,
            |value| {
                if let Some(run) = model::execution(value) {
                    keep_newest(&mut runs, run, |_| true);
                }
            },
        )?;
        let mut runs: Vec<_> = runs.into_values().collect();
        runs.sort_by_key(|run| run.id);
        let cache = self.project(project);
        let cache = &mut lock(&cache);
        self.statuses(project, cache)?;
        if cache.cycles_synced.is_none() {
            self.sync_cycles(project, cache)?;
        }
        self.names(project, cache, &runs)?;
        Ok(CycleTests {
            tests: self.tests(&runs, cache),
            more: !whole,
        })
    }

    /// Finds out what the tests are called. A name that can't be read leaves the key in its place.
    fn names(&self, project: &str, cache: &mut ProjectCache, runs: &[Execution]) -> Result<()> {
        let missing = |cache: &ProjectCache| -> Vec<String> {
            let unique: BTreeSet<_> = runs
                .iter()
                .map(|run| &run.case)
                .filter(|case| !cache.names.contains_key(*case))
                .collect();
            unique.into_iter().cloned().collect()
        };
        if missing(cache).len() > NAMES_ONE_BY_ONE {
            self.sync_cases(project, cache)?;
        }
        for group in missing(cache)
            .iter()
            .take(NAMES_ONE_BY_ONE)
            .collect::<Vec<_>>()
            .chunks(NAMES_AT_ONCE)
        {
            let answers: Vec<_> = std::thread::scope(|scope| {
                let running: Vec<_> = group
                    .iter()
                    .map(|case| {
                        (
                            *case,
                            scope.spawn(move || {
                                self.get(Request::get(format!("/testcases/{case}")))
                            }),
                        )
                    })
                    .collect();
                running
                    .into_iter()
                    .map(|(case, answer)| (case, answer.join()))
                    .collect()
            });
            for (case, answer) in answers {
                if let Some(name) = answer
                    .ok()
                    .and_then(Result::ok)
                    .and_then(|value| value["name"].as_str().map(str::to_owned))
                {
                    cache.names.insert(case.clone(), name);
                }
            }
        }
        Ok(())
    }

    /// Jira being unreachable is no reason to hide a test, so unknown people stay unnamed.
    fn people(&self, ids: impl Iterator<Item = String>) -> HashMap<String, Person> {
        let ids: BTreeSet<_> = ids.collect();
        let mut known: HashMap<_, _> = {
            let cache = self.cache();
            ids.iter()
                .filter_map(|id| Some((id.clone(), cache.people.get(id)?.clone())))
                .collect()
        };
        known.insert(
            self.me.id.clone(),
            Person {
                id: self.me.id.clone(),
                name: self.me.name.clone(),
                me: true,
            },
        );
        let missing: Vec<_> = ids
            .into_iter()
            .filter(|id| !known.contains_key(id))
            .collect();
        for group in missing.chunks(100) {
            let Ok(people) = self.jira.people(group) else {
                break;
            };
            let mut cache = self.cache();
            for person in people {
                cache.people.insert(person.id.clone(), person.clone());
                known.insert(person.id.clone(), person);
            }
        }
        known
    }

    fn tests(&self, runs: &[Execution], cache: &ProjectCache) -> Vec<Test> {
        let people = self.people(
            runs.iter()
                .flat_map(|run| [run.assigned.clone(), run.ran_by.clone()])
                .flatten(),
        );
        let person = |id: &Option<String>| id.as_ref().map(|id| named(&people, id));
        runs.iter()
            .map(|run| {
                let project = project_of(&run.case).to_owned();
                Test {
                    id: run.id.to_string(),
                    name: cache
                        .names
                        .get(&run.case)
                        .cloned()
                        .unwrap_or_else(|| run.case.clone()),
                    status: status(&cache.results, run.status),
                    cycle: run
                        .cycle
                        .and_then(|id| cache.cycles.get(&id))
                        .map(|cycle| CycleName {
                            key: cycle.key.clone(),
                            name: cycle.name.clone(),
                        }),
                    assignee: person(&run.assigned),
                    ran_by: person(&run.ran_by),
                    ended: run.ended.clone(),
                    url: page(
                        &self.connection.site,
                        &project,
                        &format!("testCase/{}", run.case),
                    ),
                    case: run.case.clone(),
                    project,
                }
            })
            .collect()
    }

    fn execution(&self, id: &str) -> Result<Execution> {
        let id = test_id(id)?;
        let value = self.get(Request::get(format!("/testexecutions/{id}")))?;
        model::execution(&value).ok_or_else(http::unreadable)
    }

    fn steps(&self, id: u64) -> Result<Vec<RawStep>> {
        let path = format!("/testexecutions/{id}/teststeps");
        Ok(self
            .pages(|| Request::get(path.clone()), 5)?
            .iter()
            .map(model::step)
            .collect())
    }

    fn case(&self, run: &Execution) -> Result<Case> {
        // The version that is being run, which can be older than the newest.
        let version = (run.case.clone(), run.version);
        let cache = self.project(project_of(&run.case));
        if let Some((case, _)) = lock(&cache)
            .cases
            .get(&version)
            .filter(|(_, at)| at.elapsed() < CASES_FOR)
        {
            return Ok(case.clone());
        }
        let path = format!("/testcases/{}/versions/{}", run.case, run.version);
        let case = model::case(&self.get(Request::get(path))?).ok_or_else(http::unreadable)?;
        lock(&cache)
            .cases
            .insert(version, (case.clone(), Instant::now()));
        Ok(case)
    }

    /// Instructions written as text. A test with steps, or without either, has none.
    fn raw_script(&self, case: &str) -> Result<Option<RawScript>> {
        let response = self.send(Request::get(format!("/testcases/{case}/testscript")))?;
        if response.status == 404 {
            return Ok(None);
        }
        response.check()?;
        let script = response.json()?;
        let script = RawScript {
            kind: script["type"].as_str().unwrap_or("bdd").to_owned(),
            text: script["text"].as_str().unwrap_or_default().to_owned(),
        };
        Ok((!script.plain().is_empty()).then_some(script))
    }

    fn test(&self, id: &str) -> Result<TestDetail> {
        let run = self.execution(id)?;
        let steps = self.steps(run.id)?;
        self.detail(&run, steps)
    }

    fn detail(&self, run: &Execution, steps: Vec<RawStep>) -> Result<TestDetail> {
        let case = self.case(run)?;
        let script = if steps.is_empty() {
            self.raw_script(&run.case)?
        } else {
            None
        };
        let mut known = HashSet::new();
        let issues: Vec<_> = run
            .issues
            .iter()
            .chain(&case.issues)
            .copied()
            .filter(|id| known.insert(*id))
            .collect();
        let tickets = self.jira.tickets_by_id(&issues).unwrap_or_default();

        let project = project_of(&run.case);
        let cache = self.project(project);
        let cache = &mut lock(&cache);
        self.statuses(project, cache)?;
        if run
            .cycle
            .is_some_and(|cycle| !cache.cycles.contains_key(&cycle))
        {
            self.sync_cycles(project, cache)?;
        }
        cache.names.insert(run.case.clone(), case.name);
        // A change made here shows in the list at once, without asking for the list again.
        if cache.mine_synced.is_some() {
            keep_newest(&mut cache.mine, run.clone(), |run| self.is_mine(run));
            let known: &mut ProjectCache = cache;
            keep_latest(&mut known.latest, run, &known.results);
            let fresh = time(-RECENT_DAYS * 86_400);
            keep_newest(&mut known.recent, run.clone(), |run| {
                is_recent(run, &known.results, &fresh)
            });
        }
        let test = self
            .tests(std::slice::from_ref(run), cache)
            .pop()
            .ok_or_else(http::unreadable)?;
        let comment = text::plain(&run.comment);
        let mut pictures = case.pictures;
        for (name, found) in [
            ("comment", comment.pictures),
            (
                "script",
                script.as_ref().map_or_else(Vec::new, RawScript::pictures),
            ),
        ] {
            if !found.is_empty() {
                pictures.insert(name, found);
            }
        }
        Ok(TestDetail {
            test,
            objective: case.objective,
            precondition: case.precondition,
            script: script.as_ref().map(RawScript::plain),
            pictures,
            steps_locked: steps.iter().any(|step| step.from_test_data),
            steps: steps
                .into_iter()
                .map(|step| {
                    let actual = text::plain(&step.actual);
                    Step {
                        id: step.id.map(|id| id.to_string()),
                        action: text::plain(&step.action).text,
                        data: text::plain(&step.data).text,
                        expected: text::plain(&step.expected).text,
                        pictures: model::pictures([
                            ("action", &*step.action),
                            ("data", &*step.data),
                            ("expected", &*step.expected),
                            ("actual", &*step.actual),
                        ]),
                        actual: actual.text,
                        actual_locked: actual.formatted,
                        status: step.status.map(|id| status(&cache.results, id)),
                    }
                })
                .collect(),
            comment: comment.text,
            comment_locked: comment.formatted,
            hidden_tickets: issues.len().saturating_sub(tickets.len()),
            tickets,
            choices: cache
                .results
                .iter()
                .filter(|status| !status.archived)
                .cloned()
                .collect(),
        })
    }

    /// Zephyr takes results by name, and only those of the test's own project.
    fn choice(&self, project: &str, id: u64) -> Result<Status> {
        let cache = self.project(project);
        let cache = &mut lock(&cache);
        self.statuses(project, cache)?;
        cache
            .results
            .iter()
            .find(|status| status.id == id && !status.archived)
            .cloned()
            .ok_or_else(|| {
                Error::other("That result is no longer available. Refresh and try again.")
            })
    }

    fn put(&self, id: u64, path: &str, body: Value) -> Result<()> {
        self.send(Request::put(format!("/testexecutions/{id}{path}"), body))?
            .check_write()
    }

    fn write(&self, id: u64, body: Value) -> Result<TestDetail> {
        self.put(id, "", body)?;
        self.test(&id.to_string()).map_err(|_| not_reloaded())
    }

    fn set_result(&self, id: &str, choice: u64) -> Result<TestDetail> {
        let run = self.execution(id)?;
        let choice = self.choice(project_of(&run.case), choice)?;
        // Left out, Zephyr may take the result for one from an automated run.
        let mut body = json!({ "statusName": choice.name, "automated": false });
        if !matches!(choice.outcome, Outcome::Todo | Outcome::Active) {
            body["executedById"] = json!(self.me.id);
            body["actualEndDate"] = json!(time(0));
        }
        self.write(run.id, body)
    }

    fn set_comment(&self, id: &str, comment: &str) -> Result<TestDetail> {
        if comment.chars().count() > TEXT_LIMIT {
            return Err(Error::other("This comment is too long for Zephyr."));
        }
        let run = self.execution(id)?;
        if text::plain(&run.comment).formatted {
            return Err(Error::other(
                "This comment has formatting that would be lost here. Change it in Jira.",
            ));
        }
        self.write(
            run.id,
            json!({ "comment": text::html(comment), "automated": run.automated }),
        )
    }

    /// Zephyr only takes all steps at once, so the others are sent back exactly as they are now.
    fn set_steps(&self, id: &str, changes: &[StepChange]) -> Result<TestDetail> {
        let run = self.execution(id)?;
        let mut steps = self.steps(run.id)?;
        if steps.iter().any(|step| step.from_test_data) {
            return Err(Error::other(
                "Zephyr only lets you change these steps in Jira, because the test uses test data.",
            ));
        }
        for change in changes {
            let choice = change
                .status
                .map(|id| self.choice(project_of(&run.case), id))
                .transpose()?;
            let target = steps
                .get_mut(change.index)
                .filter(|found| found.id.map(|id| id.to_string()) == change.step)
                .ok_or_else(|| {
                    Error::other("The steps of this test have changed. Refresh and try again.")
                })?;
            if let Some(actual) = &change.actual {
                if actual.chars().count() > TEXT_LIMIT {
                    return Err(Error::other("This is too long for Zephyr."));
                }
                if text::plain(&target.actual).formatted {
                    return Err(Error::other(
                        "This result has formatting that would be lost here. Change it in Jira.",
                    ));
                }
                target.actual = text::html(actual);
            }
            if let Some(choice) = choice {
                target.status = Some(choice.id);
            }
        }
        let body = {
            let cache = self.project(project_of(&run.case));
            let cache = &mut lock(&cache);
            self.statuses(project_of(&run.case), cache)?;
            steps
                .iter()
                .map(|step| {
                    let mut value = json!({ "actualResult": step.actual });
                    if let Some(id) = step.status {
                        let known = cache.results.iter().find(|status| status.id == id);
                        // Guessing would change a step the person never touched.
                        let known = known.ok_or_else(|| {
                            Error::other(
                                "A step has a result inlark doesn’t know. Change these steps in Jira.",
                            )
                        })?;
                        value["statusName"] = json!(known.name);
                    }
                    Ok(value)
                })
                .collect::<Result<Vec<_>>>()?
        };
        let body = json!({ "steps": body });
        write::keeps_pictures(&body)?;
        self.put(run.id, "/teststeps", body)?;
        self.steps(run.id)
            .and_then(|steps| self.detail(&run, steps))
            .map_err(|_| not_reloaded())
    }
}

/// Puts a run in the place of the one it follows. A newer run by someone else also replaces it.
fn keep_newest(runs: &mut Runs, run: Execution, wanted: impl Fn(&Execution) -> bool) {
    let key = run_key(&run);
    if runs.get(&key).is_some_and(|before| before.id > run.id) {
        return;
    }
    if wanted(&run) {
        runs.insert(key, run);
    } else {
        runs.remove(&key);
    }
}

fn is_recent(run: &Execution, results: &[Status], since: &str) -> bool {
    status(results, run.status).outcome != Outcome::Todo
        && run.ended.as_deref().is_some_and(|ended| ended >= since)
}

/// A test that is only planned has no result yet, so the one before it still counts.
fn keep_latest(latest: &mut HashMap<String, Latest>, run: &Execution, results: &[Status]) {
    let planned = status(results, run.status).outcome == Outcome::Todo;
    match latest.get(&run.case) {
        Some(before) if before.run > run.id => {}
        // The result was taken back.
        Some(before) if before.run == run.id && planned => {
            latest.remove(&run.case);
        }
        _ if planned => {}
        _ => {
            latest.insert(
                run.case.clone(),
                Latest {
                    run: run.id,
                    status: run.status,
                    ended: run.ended.clone(),
                },
            );
        }
    }
}

fn named(people: &HashMap<String, Person>, id: &str) -> Person {
    people.get(id).cloned().unwrap_or_else(|| Person {
        id: id.to_owned(),
        name: "Someone".into(),
        me: false,
    })
}

fn status(known: &[Status], id: u64) -> Status {
    known
        .iter()
        .find(|status| status.id == id)
        .cloned()
        .unwrap_or(Status {
            id,
            name: "Unknown result".into(),
            outcome: Outcome::Other,
            archived: false,
        })
}
