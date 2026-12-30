//! Jira Cloud, talked to directly from this device. The UI sends plain requests such as
//! "tickets I watch"; queries, authentication and document formats stay on this side.
mod alerts;
mod credentials;
mod http;
mod model;
mod sprints;
#[cfg(test)]
mod tests;

pub use alerts::News;
pub use credentials::{Connection, CredentialStore};
pub use model::{
    Account, Board, BoardNames, Branches, Comment, CommentPage, CommentPart, Person, Relation,
    Release, ReleaseName, Stage, Status, Team, Ticket, TicketDetail, TicketPage, Transition,
};
pub use sprints::BoardSprint;

use http::{Host, JiraHttp, Request, Transport};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::Path,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    /// There is no usable sign-in; the person has to connect again.
    SignIn,
    Network,
    /// The request may have gone through, so repeating it could do it twice.
    Unconfirmed,
    Other,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Error {
    pub kind: ErrorKind,
    pub message: String,
}

impl Error {
    pub(crate) fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
    pub fn other(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Other, message)
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum View {
    Mine,
    Watching,
    Reported,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketQuery {
    /// One of the person's own lists. Without it, a board, a team or a release, `text` searches everything
    /// they can see.
    pub view: Option<View>,
    pub board: Option<String>,
    /// The board's running sprints. Without any, a board shows its unfinished and recent work.
    #[serde(default)]
    pub sprints: Vec<String>,
    pub team: Option<String>,
    /// The names a release goes by. Each is found in every project that has one called this.
    pub release: Option<Vec<String>>,
    #[serde(default)]
    pub text: String,
    /// Narrows a search to tickets assigned to, reported by or watched by the person.
    #[serde(default)]
    pub involved: bool,
    #[serde(default)]
    pub open_only: bool,
    pub page: Option<String>,
}

const TEXT_LIMIT: usize = 200;
const COMMENT_LIMIT: usize = 30_000;
const PAGE: u32 = 50;
/// The person's own lists are meant to be seen whole.
const LIST_PAGE: u32 = 100;
const LIST_FIELDS: &[&str] = &[
    "summary",
    "status",
    "priority",
    "assignee",
    "reporter",
    "issuetype",
    "project",
    "updated",
    "created",
    "duedate",
    "watches",
    "fixVersions",
];
const DETAIL_FIELDS: &[&str] = &[
    "description",
    "labels",
    "parent",
    "subtasks",
    "issuelinks",
    "attachment",
];
/// Jira's search index lags behind writes. Naming a changed ticket makes it answer with the
/// current values, so a ticket doesn't jump back to its old status on the next refresh.
const RECONCILE_FOR: Duration = Duration::from_secs(300);
const RECONCILE_MAX: usize = 50;
/// Half a board is misleading, so several pages are read before it is shown.
const BOARD_PAGES: usize = 3;
const TEAM_PAGES: usize = 3;
/// What is left in a release only means something once all of it is counted.
const RELEASE_PAGES: usize = 5;
const UPCOMING_PAGES: usize = 3;
const RELEASE_NAMES: usize = 20;
/// A ticket rarely has code in more than one place, such as GitHub and Bitbucket.
const CODE_HOSTS: usize = 4;
const RECENT: &str = "(statusCategory != Done OR updated >= -14d)";
const MEDIA_MAX: usize = 100;
const MEDIA_AT_ONCE: usize = 6;

enum Session {
    Unread,
    Known(Option<Connection>),
}

pub struct JiraState {
    store: CredentialStore,
    session: Mutex<Session>,
    changed: Mutex<VecDeque<(u64, Instant)>>,
    http: OnceLock<JiraHttp>,
    alerts: alerts::Alerts,
}

impl JiraState {
    pub fn new(profile: &Path) -> Self {
        Self {
            store: CredentialStore::new(profile),
            session: Mutex::new(Session::Unread),
            changed: Mutex::default(),
            http: OnceLock::new(),
            alerts: alerts::Alerts::new(profile),
        }
    }

    fn transport(&self) -> Result<&dyn Transport> {
        if self.http.get().is_none() {
            let _ = self.http.set(JiraHttp::new()?);
        }
        Ok(self.http.get().expect("just set"))
    }

    fn saved(&self) -> Result<Option<Connection>> {
        let mut session = self.session.lock().unwrap_or_else(|e| e.into_inner());
        if let Session::Unread = *session {
            *session = Session::Known(self.store.load()?);
        }
        match &*session {
            Session::Known(connection) => Ok(connection.clone()),
            Session::Unread => Ok(None),
        }
    }

    fn client(&self) -> Result<Client<'_>> {
        let connection = self
            .saved()?
            .ok_or_else(|| Error::new(ErrorKind::SignIn, "Connect Jira to see your tickets."))?;
        Ok(Client {
            http: self.transport()?,
            connection,
        })
    }

    /// The first call reads the system credential store, so it waits until Jira is opened.
    pub fn status(&self) -> Result<Option<Account>> {
        Ok(self.saved()?.map(|connection| connection.account()))
    }

    pub fn connect(&self, site: &str, email: &str, token: &str) -> Result<Account> {
        let connection = connect(self.transport()?, site, email, token)?;
        self.store.save(&connection)?;
        let account = connection.account();
        *self.session.lock().unwrap_or_else(|e| e.into_inner()) = Session::Known(Some(connection));
        self.alerts.signed_in();
        self.changed
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        Ok(account)
    }

    pub fn disconnect(&self) -> Result<()> {
        self.store.delete()?;
        *self.session.lock().unwrap_or_else(|e| e.into_inner()) = Session::Known(None);
        self.alerts.signed_out();
        Ok(())
    }

    pub fn tickets(&self, query: &TicketQuery) -> Result<TicketPage> {
        let changed: Vec<u64> = {
            let mut changed = self.changed.lock().unwrap_or_else(|e| e.into_inner());
            changed.retain(|(_, at)| at.elapsed() < RECONCILE_FOR);
            changed.iter().map(|(id, _)| *id).collect()
        };
        self.client()?.tickets(query, &changed)
    }

    pub fn ticket(&self, key: &str) -> Result<TicketDetail> {
        self.client()?.ticket(key)
    }

    pub fn image(&self, id: &str, thumbnail: bool) -> Result<Vec<u8>> {
        self.client()?.image(id, thumbnail)
    }

    pub fn media(&self, attachments: &[String]) -> Result<HashMap<String, String>> {
        self.client()?.media(attachments)
    }

    pub fn comments(&self, key: &str, start: u32) -> Result<CommentPage> {
        self.client()?.comments(key, start)
    }

    pub fn comment(&self, key: &str, parts: &[CommentPart], internal: bool) -> Result<Comment> {
        self.client()?.comment(key, parts, internal)
    }

    /// People who can be tagged on a ticket: those who can see it and match what is typed.
    pub fn people_for(&self, key: &str, text: &str) -> Result<Vec<Person>> {
        self.client()?.people_for(key, text)
    }

    pub fn transitions(&self, key: &str) -> Result<Vec<Transition>> {
        self.client()?.transitions(key)
    }

    pub fn transition(&self, key: &str, id: &str, resolution: Option<&str>) -> Result<Ticket> {
        let client = self.client()?;
        client.transition(key, id, resolution)?;
        self.current(&client, key)
    }

    pub fn watch(&self, key: &str, watching: bool) -> Result<Ticket> {
        let client = self.client()?;
        client.watch(key, watching)?;
        self.current(&client, key)
    }

    pub fn assign_to_me(&self, key: &str) -> Result<Ticket> {
        let client = self.client()?;
        client.assign_to_me(key)?;
        self.current(&client, key)
    }

    pub fn boards(&self, text: &str, project: Option<&str>, start: u32) -> Result<BoardNames> {
        self.client()?.boards(text, project, start)
    }

    pub fn board(&self, id: &str) -> Result<Board> {
        self.client()?.board(id)
    }

    /// Branches with work for a ticket, by the ticket's numeric id.
    pub fn branches(&self, id: &str) -> Result<Branches> {
        self.client()?.branches(id)
    }

    pub fn teams(&self) -> Result<Vec<Team>> {
        self.client()?.teams()
    }

    pub fn releases(&self) -> Result<Vec<ReleaseName>> {
        self.client()?.releases()
    }

    /// Names of any release, however old, that match what is typed.
    pub fn release_names(&self, text: &str) -> Result<Vec<String>> {
        self.client()?.suggestions("fixVersion", text)
    }

    pub fn relations(&self) -> Result<Vec<Relation>> {
        self.client()?.relations()
    }

    /// For Zephyr, which names tickets by id only. Tickets the person can't see are left out.
    pub(crate) fn tickets_by_id(&self, ids: &[u64]) -> Result<Vec<Ticket>> {
        self.client()?.tickets_by_id(ids)
    }

    /// For Zephyr, which names people by account id only.
    pub(crate) fn people(&self, ids: &[String]) -> Result<Vec<Person>> {
        self.client()?.people(ids)
    }

    pub fn labels(&self, text: &str) -> Result<Vec<String>> {
        self.client()?.suggestions("labels", text)
    }

    pub fn link(&self, key: &str, other: &str, kind: &str, outward: bool) -> Result<TicketDetail> {
        let client = self.client()?;
        client.link(key, other, kind, outward)?;
        self.current_detail(&client, key)
    }

    pub fn unlink(&self, key: &str, link: &str) -> Result<TicketDetail> {
        let client = self.client()?;
        client.unlink(link)?;
        self.current_detail(&client, key)
    }

    pub fn label(&self, key: &str, label: &str, add: bool) -> Result<TicketDetail> {
        let client = self.client()?;
        client.label(key, label, add)?;
        self.current_detail(&client, key)
    }

    fn current(&self, client: &Client, key: &str) -> Result<Ticket> {
        let ticket = client.summary(key).map_err(|_| not_reloaded())?;
        self.reconcile(&ticket);
        Ok(ticket)
    }

    fn current_detail(&self, client: &Client, key: &str) -> Result<TicketDetail> {
        let detail = client.ticket(key).map_err(|_| not_reloaded())?;
        self.reconcile(&detail.ticket);
        Ok(detail)
    }

    fn reconcile(&self, ticket: &Ticket) {
        if let Ok(id) = ticket.id.parse() {
            let mut changed = self.changed.lock().unwrap_or_else(|e| e.into_inner());
            changed.retain(|(other, _)| *other != id);
            changed.push_back((id, Instant::now()));
            while changed.len() > RECONCILE_MAX {
                changed.pop_front();
            }
        }
    }
}

/// The change itself is done by now, so a failed read must not look like a failed change.
fn not_reloaded() -> Error {
    Error::new(
        ErrorKind::Unconfirmed,
        "The change was sent, but the ticket could not be reloaded. Refresh to check it.",
    )
}

/// Accepts what people have at hand: `acme`, `acme.atlassian.net` or any link into the site.
fn site_host(input: &str) -> Result<String> {
    let input = input.trim().to_ascii_lowercase();
    let host = input
        .strip_prefix("https://")
        .or_else(|| input.strip_prefix("http://"))
        .unwrap_or(&input);
    let host = host.split(['/', '?', '#']).next().unwrap_or_default();
    let name = host.strip_suffix(".atlassian.net").unwrap_or(host);
    let valid = !name.is_empty()
        && name.len() <= 63
        && !name.starts_with('-')
        && !name.ends_with('-')
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if !valid {
        return Err(Error::other(
            "Enter your Jira address, such as your-team.atlassian.net.",
        ));
    }
    Ok(format!("{name}.atlassian.net"))
}

fn connect(http: &dyn Transport, site: &str, email: &str, token: &str) -> Result<Connection> {
    let site = site_host(site)?;
    let email = email.trim();
    let token = token.trim();
    if email.len() > 254
        || !email.contains('@')
        || email.contains(':')
        || email.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(Error::other("Enter the email you use for Jira."));
    }
    if token.is_empty() || token.len() > 1024 || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(Error::other("Paste the whole API key, without spaces."));
    }
    let mut connection = Connection {
        site,
        cloud_id: None,
        email: email.to_owned(),
        token: token.to_owned(),
        account_id: String::new(),
        name: String::new(),
    };
    let myself = |connection: &Connection| {
        http.send(
            &connection.host(),
            Some(connection),
            Request::get("/rest/api/3/myself"),
        )
    };
    let mut response = myself(&connection)?;
    // Tokens created with scopes only work through Atlassian's shared address.
    if response.auth_failed || matches!(response.status, 401 | 403) {
        let tenant = http.send(
            &Host::Site(connection.site.clone()),
            None,
            Request::get("/_edge/tenant_info"),
        )?;
        let cloud_id = tenant
            .json()
            .ok()
            .and_then(|body| body["cloudId"].as_str().map(str::to_owned))
            .filter(|id| {
                !id.is_empty()
                    && id.len() <= 128
                    && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            });
        if let Some(cloud_id) = cloud_id {
            connection.cloud_id = Some(cloud_id);
            response = myself(&connection)?;
        }
    }
    if response.auth_failed || matches!(response.status, 401 | 403) {
        return Err(Error::new(
            ErrorKind::SignIn,
            "Jira did not accept that email and API key. Check both. A key with scopes needs read:jira-user, read:jira-work and write:jira-work.",
        ));
    }
    if response.status == 404 {
        return Err(Error::other(format!(
            "There is no Jira at {}. Check the address.",
            connection.site
        )));
    }
    response.check()?;
    let me = response.json()?;
    connection.account_id = me["accountId"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or_else(http::unreadable)?
        .to_owned();
    connection.name = me["displayName"].as_str().unwrap_or(email).to_owned();
    Ok(connection)
}

/// Ticket keys go into addresses and queries, so nothing else is let through.
fn ticket_key(input: &str) -> Option<String> {
    let input = input.trim();
    let input = input
        .split_once("/browse/")
        .map_or(input, |(_, rest)| rest)
        .split(['?', '#', '/'])
        .next()?
        .to_ascii_uppercase();
    let (project, number) = input.rsplit_once('-')?;
    let valid = project.len() >= 2
        && project.len() <= 64
        && project.starts_with(|c: char| c.is_ascii_uppercase())
        && project
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
        && !number.is_empty()
        && number.len() <= 12
        && number.bytes().all(|b| b.is_ascii_digit());
    valid.then_some(input)
}

fn required_key(key: &str) -> Result<String> {
    ticket_key(key).ok_or_else(|| Error::other("That is not a ticket key."))
}

/// Words only: Jira gives most punctuation a meaning of its own inside a text search.
fn search_words(text: &str) -> String {
    let words: String = text
        .chars()
        .take(TEXT_LIMIT)
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '_' | '.' | '@' | '\'') {
                c
            } else {
                ' '
            }
        })
        .collect();
    words.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A release name as a query value. Teams call releases anything, quotes included.
fn release_name(name: &str) -> Result<String> {
    if name.trim().is_empty() || name.chars().count() > 255 || name.chars().any(char::is_control) {
        return Err(Error::other("That release is no longer available."));
    }
    Ok(format!(
        "\"{}\"",
        name.replace('\\', "\\\\").replace('"', "\\\"")
    ))
}

fn jql(query: &TicketQuery) -> Option<String> {
    if let Some(team) = &query.team {
        // Jira finds teams by id only, and takes it without quotes.
        return Some(format!(
            "\"Team[Team]\" = {team} AND {RECENT} ORDER BY updated DESC"
        ));
    }
    let clause = match query.view {
        Some(View::Mine) => format!("assignee = currentUser() AND {RECENT}"),
        Some(View::Watching) => format!("watcher = currentUser() AND {RECENT}"),
        Some(View::Reported) => format!("reporter = currentUser() AND {RECENT}"),
        None => {
            let mut clause = if let Some(key) = ticket_key(&query.text) {
                format!("key = \"{key}\"")
            } else {
                let words = search_words(&query.text);
                if words.is_empty() {
                    return None;
                }
                // The last word may still be half typed. Jira only extends plain words.
                let open = words.chars().last().is_some_and(char::is_alphanumeric);
                format!("text ~ \"{words}{}\"", if open { "*" } else { "" })
            };
            if query.involved {
                clause += " AND (assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser())";
            }
            if query.open_only {
                clause += " AND statusCategory != Done";
            }
            clause
        }
    };
    Some(clause + " ORDER BY updated DESC")
}

fn number(id: &str) -> Result<&str> {
    (!id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()))
        .then_some(id)
        .ok_or_else(|| Error::other("That board is no longer available."))
}

fn team_id(id: &str) -> Result<&str> {
    (!id.is_empty()
        && id.len() <= 64
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && id.starts_with(|c: char| c.is_ascii_alphanumeric()))
    .then_some(id)
    .ok_or_else(|| Error::other("That team is no longer available."))
}

/// Whether a key made with scopes lacks one, which Jira answers like an expired sign-in.
fn lacks_scope(response: &http::Response) -> bool {
    matches!(response.status, 401 | 403)
        && String::from_utf8_lossy(&response.body)
            .to_ascii_lowercase()
            .contains("scope")
}

fn board_allowed(response: &http::Response) -> Result<()> {
    if lacks_scope(response) {
        return Err(Error::other(
            "Your Jira API key can’t read boards. Use a key without scopes, or add read:board-scope:jira-software, read:board-scope.admin:jira-software, read:sprint:jira-software, read:project:jira, read:issue-details:jira and read:jql:jira.",
        ));
    }
    if response.status == 404 {
        return Err(Error::other(
            "This board doesn’t exist any more, or you don’t have access to it.",
        ));
    }
    response.check()
}

/// Jira offers no documented way to read a ticket's branches. This is the one its own pages use,
/// so a refusal says nothing about the sign-in as a whole.
fn branches_allowed(response: &http::Response, scoped: bool) -> Result<()> {
    if !response.auth_failed && matches!(response.status, 401 | 403 | 404) {
        return Err(Error::other(if scoped || lacks_scope(response) {
            "Jira only shares branches with an API key made without scopes."
        } else if response.status == 404 {
            "Jira didn’t share this ticket’s branches."
        } else {
            "Your Jira account can’t see branches. An administrator can allow “View development tools”."
        }));
    }
    response.check()
}

fn link_id(id: &str) -> Result<&str> {
    (!id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()))
        .then_some(id)
        .ok_or_else(|| Error::other("That link is no longer available."))
}

/// Jira answers a missing "Link issues" permission like an expired sign-in, but with a reason.
fn link_allowed(response: &http::Response) -> Result<()> {
    match response.status {
        401 if !response.auth_failed => response.reason().map_or(Ok(()), |reason| {
            Err(Error::other(format!("Jira didn’t allow this. {reason}")))
        }),
        404 => Err(Error::other(
            "Jira couldn’t do this. The link or ticket may be gone, or you may not have access.",
        )),
        _ => Ok(()),
    }
}

fn attachment_id(id: &str) -> Result<&str> {
    (!id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()))
        .then_some(id)
        .ok_or_else(|| Error::other("That is not a Jira attachment."))
}

/// The id a ticket's text uses for a file, taken from `…/file/<id>/binary?token=…`.
fn media_id(location: &str) -> Option<String> {
    let url = url::Url::parse(location).ok()?;
    let mut parts = url.path_segments()?;
    parts.find(|part| *part == "file")?;
    let id = parts.next()?;
    (id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'))
        .then(|| id.to_ascii_lowercase())
}

struct Client<'a> {
    http: &'a dyn Transport,
    connection: Connection,
}

impl Client<'_> {
    fn send(&self, request: Request) -> Result<http::Response> {
        self.http
            .send(&self.connection.host(), Some(&self.connection), request)
    }

    fn boards(&self, text: &str, project: Option<&str>, start: u32) -> Result<BoardNames> {
        let mut request = Request::get("/rest/agile/1.0/board")
            .query("startAt", start.to_string())
            .query("maxResults", PAGE.to_string())
            .query("orderBy", "name");
        let text: String = text.trim().chars().take(TEXT_LIMIT).collect();
        if !text.is_empty() {
            request = request.query("name", text);
        }
        if let Some(project) = project {
            request = request.query("projectKeyOrId", project);
        }
        let response = self.send(request)?;
        board_allowed(&response)?;
        Ok(model::board_names(&response.json()?))
    }

    fn board(&self, id: &str) -> Result<Board> {
        let id = number(id)?;
        let columns = || -> Result<Vec<model::Column>> {
            let response = self.send(Request::get(format!(
                "/rest/agile/1.0/board/{id}/configuration"
            )))?;
            // The setup can be private while the tickets aren't. They are then shown by progress.
            if lacks_scope(&response) || response.status == 403 {
                return Ok(Vec::new());
            }
            board_allowed(&response)?;
            Ok(model::columns(&response.json()?))
        };
        let sprints = || -> Result<Vec<model::Sprint>> {
            let response = self.send(
                Request::get(format!("/rest/agile/1.0/board/{id}/sprint")).query("state", "active"),
            )?;
            // Boards that don't work in sprints refuse the question.
            if response.status == 400 {
                return Ok(Vec::new());
            }
            board_allowed(&response)?;
            Ok(model::sprints(&response.json()?))
        };
        let (columns, sprints) = std::thread::scope(|scope| {
            let columns = scope.spawn(columns);
            (columns.join(), sprints())
        });
        Ok(Board {
            columns: columns.map_err(|_| http::unreadable())??,
            sprints: sprints?,
        })
    }

    fn board_tickets(&self, id: &str, query: &TicketQuery, changed: &[u64]) -> Result<TicketPage> {
        let id = number(id)?;
        let jql = if query.sprints.is_empty() {
            RECENT.to_owned()
        } else {
            let sprints = query
                .sprints
                .iter()
                .map(|sprint| number(sprint))
                .collect::<Result<Vec<_>>>()?;
            format!("sprint in ({})", sprints.join(", "))
        };
        let mut all = TicketPage {
            next: query.page.clone(),
            ..TicketPage::default()
        };
        for _ in 0..BOARD_PAGES {
            let mut request = Request::get(format!("/rest/software/1.0/board/{id}/issue"))
                .query("jql", jql.clone())
                .query("fields", LIST_FIELDS.join(","))
                .query("maxResults", LIST_PAGE.to_string());
            if let Some(page) = all.next.take() {
                request = request.query("nextPageToken", page);
            }
            for id in changed {
                request = request.query("reconcileIssues", id.to_string());
            }
            let response = self.send(request)?;
            board_allowed(&response)?;
            let page = model::ticket_page(&response.json()?, &self.connection);
            all.tickets.extend(page.tickets);
            all.next = page.next;
            if all.next.is_none() {
                break;
            }
        }
        Ok(all)
    }

    fn branches(&self, id: &str) -> Result<Branches> {
        let id = number(id).map_err(|_| Error::other("That ticket is no longer available."))?;
        let scoped = self.connection.cloud_id.is_some();
        let read = |request: Request| -> Result<Value> {
            let response = self.send(request)?;
            branches_allowed(&response, scoped)?;
            response.json()
        };
        let summary = read(
            Request::get("/rest/dev-status/latest/issue/summary").query("issueId", id.to_owned()),
        )?;
        let questions: Vec<_> = ["branch", "pullrequest"]
            .into_iter()
            .flat_map(|kind| {
                model::code_hosts(&summary, kind)
                    .into_iter()
                    .take(CODE_HOSTS)
                    .map(move |host| (kind, host))
            })
            .collect();
        let ask = |(kind, host): &(&str, String)| {
            read(
                Request::get("/rest/dev-status/latest/issue/detail")
                    .query("issueId", id.to_owned())
                    .query("applicationType", host.clone())
                    .query("dataType", *kind),
            )
        };
        let answers: Vec<_> = std::thread::scope(|scope| {
            let running: Vec<_> = questions
                .iter()
                .map(|question| scope.spawn(|| ask(question)))
                .collect();
            running.into_iter().map(|answer| answer.join()).collect()
        });
        let mut read = Vec::new();
        let mut failure = None;
        for answer in answers {
            match answer.map_err(|_| http::unreadable())? {
                Ok(answer) => {
                    // A code host that can't be reached is reported inside a normal answer.
                    if answer["errors"].as_array().is_some_and(|e| !e.is_empty()) {
                        failure.get_or_insert_with(|| {
                            Error::other("Jira couldn’t reach the site with this ticket’s code.")
                        });
                    }
                    read.push(answer);
                }
                Err(error) => {
                    failure.get_or_insert(error);
                }
            }
        }
        let branches = model::branches(&read);
        match failure {
            Some(error) if branches.is_empty() => Err(error),
            failure => Ok(Branches {
                branches,
                incomplete: failure.is_some(),
            }),
        }
    }

    /// Listing teams needs an organisation id that only administrators can look up, so they are
    /// collected from the tickets that name one.
    fn teams(&self) -> Result<Vec<Team>> {
        let response = self.send(Request::get("/rest/api/3/field"))?;
        response.check()?;
        let Some(field) = model::team_field(&response.json()?) else {
            return Ok(Vec::new());
        };
        let collect = |who: &str, pages: usize, mine: bool| -> Result<Vec<Team>> {
            let mut found = Vec::new();
            let mut next: Option<String> = None;
            for _ in 0..pages {
                let mut body = json!({
                    "jql": format!("\"Team[Team]\" IS NOT EMPTY{who} ORDER BY updated DESC"),
                    "maxResults": LIST_PAGE,
                    "fields": [&field],
                });
                if let Some(page) = next.take() {
                    body["nextPageToken"] = json!(page);
                }
                let response =
                    self.send(Request::json(Method::POST, "/rest/api/3/search/jql", body))?;
                response.check()?;
                let page = response.json()?;
                found.extend(model::teams(&page, &field, mine));
                next = model::next_page(&page);
                if next.is_none() {
                    break;
                }
            }
            Ok(found)
        };
        let mut teams = collect(
            " AND (assignee = currentUser() OR reporter = currentUser())",
            1,
            true,
        )?;
        teams.extend(collect("", TEAM_PAGES, false)?);
        let mut known = HashSet::new();
        teams.retain(|team| known.insert(team.id.clone()));
        teams.sort_by_cached_key(|team| (!team.mine, team.name.to_lowercase()));
        Ok(teams)
    }

    /// Releases belong to one project each, and Jira has no list of all of them. They are collected
    /// from the tickets in them, and those with the same name become one.
    fn releases(&self) -> Result<Vec<ReleaseName>> {
        let mut found: Vec<ReleaseName> = Vec::new();
        let mut collect = |clause: &str, pages: usize, mine: bool| -> Result<()> {
            let mut next: Option<String> = None;
            for _ in 0..pages {
                let mut body = json!({
                    "jql": format!("{clause} ORDER BY updated DESC"),
                    "maxResults": LIST_PAGE,
                    "fields": ["fixVersions", "project"],
                });
                if let Some(page) = next.take() {
                    body["nextPageToken"] = json!(page);
                }
                let response =
                    self.send(Request::json(Method::POST, "/rest/api/3/search/jql", body))?;
                response.check()?;
                let page = response.json()?;
                model::add_releases(&mut found, &page, mine);
                next = model::next_page(&page);
                if next.is_none() {
                    break;
                }
            }
            Ok(())
        };
        collect(
            "fixVersion in unreleasedVersions() AND (assignee = currentUser() OR reporter = currentUser())",
            1,
            true,
        )?;
        collect("fixVersion in unreleasedVersions()", UPCOMING_PAGES, false)?;
        collect(
            "fixVersion in releasedVersions() AND updated >= -60d",
            1,
            false,
        )?;
        Ok(found)
    }

    fn release_tickets(
        &self,
        names: &[String],
        query: &TicketQuery,
        changed: &[u64],
    ) -> Result<TicketPage> {
        let gone =
            || Error::other("This release was renamed or removed, or you don’t have access to it.");
        if names.is_empty() || names.len() > RELEASE_NAMES {
            return Err(gone());
        }
        let mut quoted = names
            .iter()
            .map(|name| release_name(name))
            .collect::<Result<Vec<_>>>()?;
        let mut missing = Vec::new();
        let mut all = TicketPage {
            next: query.page.clone(),
            ..TicketPage::default()
        };
        let mut pages = 0;
        while pages < RELEASE_PAGES {
            let jql = format!(
                "fixVersion in ({}) ORDER BY updated DESC",
                quoted.join(", ")
            );
            let mut body = json!({ "jql": jql, "maxResults": LIST_PAGE, "fields": LIST_FIELDS });
            if let Some(page) = &all.next {
                body["nextPageToken"] = json!(page);
            }
            if !changed.is_empty() {
                body["reconcileIssues"] = json!(changed);
            }
            let response =
                self.send(Request::json(Method::POST, "/rest/api/3/search/jql", body))?;
            // Jira refuses a name that no release has. One of several must not hide the others.
            if response.status == 400 {
                if quoted.len() < 2 || !missing.is_empty() {
                    return Err(gone());
                }
                let mut found = Vec::new();
                for (name, value) in names.iter().zip(quoted) {
                    let response = self.send(Request::json(
                        Method::POST,
                        "/rest/api/3/search/jql",
                        json!({ "jql": format!("fixVersion = {value}"), "maxResults": 1, "fields": ["project"] }),
                    ))?;
                    if response.status == 400 {
                        missing.push(name.clone());
                    } else {
                        response.check()?;
                        found.push(value);
                    }
                }
                if found.is_empty() || missing.is_empty() {
                    return Err(gone());
                }
                quoted = found;
                continue;
            }
            response.check()?;
            let page = model::ticket_page(&response.json()?, &self.connection);
            all.tickets.extend(page.tickets);
            all.next = page.next;
            pages += 1;
            if all.next.is_none() {
                break;
            }
        }
        all.missing = missing;
        Ok(all)
    }

    fn tickets(&self, query: &TicketQuery, changed: &[u64]) -> Result<TicketPage> {
        if let Some(release) = &query.release {
            return self.release_tickets(release, query, changed);
        }
        if let Some(board) = &query.board {
            return self.board_tickets(board, query, changed);
        }
        if let Some(team) = &query.team {
            team_id(team)?;
        }
        let Some(jql) = jql(query) else {
            return Ok(TicketPage::default());
        };
        let mut body = json!({ "jql": jql, "maxResults": if query.view.is_some() || query.team.is_some() { LIST_PAGE } else { PAGE }, "fields": LIST_FIELDS });
        if let Some(page) = &query.page {
            body["nextPageToken"] = json!(page);
        }
        if !changed.is_empty() {
            body["reconcileIssues"] = json!(changed);
        }
        let response = self.send(Request::json(Method::POST, "/rest/api/3/search/jql", body))?;
        // Jira answers a search for a ticket that doesn't exist with an error.
        if response.status == 400 && query.view.is_none() && ticket_key(&query.text).is_some() {
            return Ok(TicketPage::default());
        }
        response.check()?;
        Ok(model::ticket_page(&response.json()?, &self.connection))
    }

    fn ticket(&self, key: &str) -> Result<TicketDetail> {
        let key = required_key(key)?;
        let fields = [LIST_FIELDS, DETAIL_FIELDS].concat().join(",");
        let response =
            self.send(Request::get(format!("/rest/api/3/issue/{key}")).query("fields", fields))?;
        response.check()?;
        model::ticket_detail(&response.json()?, &self.connection).ok_or_else(http::unreadable)
    }

    fn image(&self, id: &str, thumbnail: bool) -> Result<Vec<u8>> {
        let id = attachment_id(id)?;
        // Jira passes the file on itself, so the sign-in never goes to another address.
        let request = if thumbnail {
            Request::file(format!("/rest/api/3/attachment/thumbnail/{id}"))
                .query("fallbackToDefault", "false")
                .query("width", "320")
                .query("height", "240")
        } else {
            Request::file(format!("/rest/api/3/attachment/content/{id}"))
        };
        let response = self.send(request.query("redirect", "false"))?;
        if response.status == 404 {
            return Err(Error::other("This image is no longer in Jira."));
        }
        response.check()?;
        Ok(response.body)
    }

    /// Ticket text names pictures by an id that no Jira answer explains. Only the redirect of a
    /// download shows which attachment it belongs to.
    fn media(&self, attachments: &[String]) -> Result<HashMap<String, String>> {
        let ids = attachments
            .iter()
            .take(MEDIA_MAX)
            .map(|id| attachment_id(id))
            .collect::<Result<Vec<_>>>()?;
        let find = |id: &str| -> Result<Option<String>> {
            let response = self.send(Request::file(format!(
                "/rest/api/3/attachment/content/{id}"
            )))?;
            if (300..400).contains(&response.status) && !response.auth_failed {
                return Ok(response.location.as_deref().and_then(media_id));
            }
            // One deleted file must not hide the others.
            if response.status == 404 {
                return Ok(None);
            }
            response.check().map(|()| None)
        };
        let mut found = HashMap::new();
        for group in ids.chunks(MEDIA_AT_ONCE) {
            let answers: Vec<_> = std::thread::scope(|scope| {
                let running: Vec<_> = group
                    .iter()
                    .map(|id| (*id, scope.spawn(|| find(id))))
                    .collect();
                running
                    .into_iter()
                    .map(|(id, answer)| (id, answer.join()))
                    .collect()
            });
            for (id, answer) in answers {
                let answer = answer.map_err(|_| http::unreadable())?;
                if let Some(media) = answer? {
                    found.insert(media, id.to_owned());
                }
            }
        }
        Ok(found)
    }

    fn summary(&self, key: &str) -> Result<Ticket> {
        let key = required_key(key)?;
        let response = self.send(
            Request::get(format!("/rest/api/3/issue/{key}")).query("fields", LIST_FIELDS.join(",")),
        )?;
        response.check()?;
        model::ticket(&response.json()?, &self.connection).ok_or_else(http::unreadable)
    }

    fn tickets_by_id(&self, ids: &[u64]) -> Result<Vec<Ticket>> {
        let ids: Vec<_> = ids.iter().take(100).map(u64::to_string).collect();
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let response = self.send(Request::json(
            Method::POST,
            "/rest/api/3/issue/bulkfetch",
            json!({ "issueIdsOrKeys": ids, "fields": LIST_FIELDS }),
        ))?;
        response.check()?;
        Ok(model::ticket_page(&response.json()?, &self.connection).tickets)
    }

    fn people(&self, ids: &[String]) -> Result<Vec<Person>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let mut request = Request::get("/rest/api/3/user/bulk").query("maxResults", "100");
        for id in ids.iter().take(100) {
            request = request.query("accountId", id);
        }
        let response = self.send(request)?;
        response.check()?;
        Ok(model::people(&response.json()?, &self.connection))
    }

    fn comments(&self, key: &str, start: u32) -> Result<CommentPage> {
        let key = required_key(key)?;
        let response = self.send(
            Request::get(format!("/rest/api/3/issue/{key}/comment"))
                .query("orderBy", "-created")
                .query("startAt", start.to_string())
                .query("maxResults", PAGE.to_string()),
        )?;
        response.check()?;
        Ok(model::comment_page(
            &response.json()?,
            start,
            &self.connection,
        ))
    }

    fn people_for(&self, key: &str, text: &str) -> Result<Vec<Person>> {
        let key = required_key(key)?;
        let text: String = text.trim().chars().take(TEXT_LIMIT).collect();
        if text.is_empty() {
            return Ok(Vec::new());
        }
        // Jira applies the limit before it matches, so a small one would miss people.
        let search = |path: &str| {
            let response = self.send(
                Request::get(path)
                    .query("issueKey", &key)
                    .query("query", &text)
                    .query("maxResults", "1000"),
            )?;
            response.check()?;
            Ok(model::taggable(&response.json()?, &self.connection))
        };
        let found = search("/rest/api/3/user/viewissue/search")?;
        if !found.is_empty() {
            return Ok(found);
        }
        // Without the right to browse all users that is always empty, but this one still answers.
        search("/rest/api/3/user/assignable/search")
    }

    fn comment(&self, key: &str, parts: &[CommentPart], internal: bool) -> Result<Comment> {
        let key = required_key(key)?;
        if parts.iter().all(|part| part.text.trim().is_empty()) {
            return Err(Error::other("Write a comment first."));
        }
        let length: usize = parts.iter().map(|part| part.text.chars().count()).sum();
        if length > COMMENT_LIMIT {
            return Err(Error::other("This comment is too long for Jira."));
        }
        let mut body = json!({ "body": model::document(parts, &self.connection.site) });
        // Without this, Jira Service Management shows the comment to the customer.
        if internal {
            body["properties"] =
                json!([{ "key": "sd.public.comment", "value": { "internal": true } }]);
        }
        let response = self.send(Request::json(
            Method::POST,
            format!("/rest/api/3/issue/{key}/comment"),
            body,
        ))?;
        response.check_write()?;
        let mut comment = response
            .json()
            .ok()
            .and_then(|body| model::comment(&body, &self.connection))
            .ok_or_else(http::unconfirmed)?;
        comment.internal |= internal;
        Ok(comment)
    }

    fn transitions(&self, key: &str) -> Result<Vec<Transition>> {
        let key = required_key(key)?;
        let response = self.send(
            Request::get(format!("/rest/api/3/issue/{key}/transitions"))
                .query("expand", "transitions.fields"),
        )?;
        response.check()?;
        Ok(model::transitions(&response.json()?))
    }

    fn transition(&self, key: &str, id: &str, resolution: Option<&str>) -> Result<()> {
        let key = required_key(key)?;
        let number = |value: &str| {
            (!value.is_empty() && value.len() <= 20 && value.bytes().all(|b| b.is_ascii_digit()))
                .then(|| Value::from(value))
                .ok_or_else(|| Error::other("That status is no longer available."))
        };
        let mut body = json!({ "transition": { "id": number(id)? } });
        if let Some(resolution) = resolution {
            body["fields"] = json!({ "resolution": { "id": number(resolution)? } });
        }
        self.send(Request::json(
            Method::POST,
            format!("/rest/api/3/issue/{key}/transitions"),
            body,
        ))?
        .check_write()
    }

    fn watch(&self, key: &str, watching: bool) -> Result<()> {
        let key = required_key(key)?;
        let path = format!("/rest/api/3/issue/{key}/watchers");
        let me = &self.connection.account_id;
        self.send(if watching {
            Request::json(Method::POST, path, json!(me))
        } else {
            Request::new(Method::DELETE, path).query("accountId", me)
        })?
        .check()
    }

    fn relations(&self) -> Result<Vec<Relation>> {
        let response = self.send(Request::get("/rest/api/3/issueLinkType"))?;
        if response.status == 404 {
            return Err(Error::other("Linking is turned off in this Jira."));
        }
        response.check()?;
        Ok(model::relations(&response.json()?))
    }

    /// Known values of a field that match what is typed.
    fn suggestions(&self, field: &str, text: &str) -> Result<Vec<String>> {
        let text: String = text.trim().chars().take(TEXT_LIMIT).collect();
        let response = self.send(
            Request::get("/rest/api/3/jql/autocompletedata/suggestions")
                .query("fieldName", field)
                .query("fieldValue", text),
        )?;
        response.check()?;
        Ok(model::suggestions(&response.json()?))
    }

    /// `outward` reads "key blocks other"; otherwise it is "key is blocked by other".
    fn link(&self, key: &str, other: &str, kind: &str, outward: bool) -> Result<()> {
        let key = required_key(key)?;
        let other = required_key(other)?;
        if key == other {
            return Err(Error::other("A ticket can’t be linked to itself."));
        }
        let kind = link_id(kind)?;
        // Against its name, `inwardIssue` is the end that reads "blocks" when a link is made.
        let (from, to) = if outward { (key, other) } else { (other, key) };
        let response = self.send(Request::json(
            Method::POST,
            "/rest/api/3/issueLink",
            json!({
                "type": { "id": kind },
                "inwardIssue": { "key": from },
                "outwardIssue": { "key": to },
            }),
        ))?;
        link_allowed(&response)?;
        response.check_write()
    }

    fn unlink(&self, link: &str) -> Result<()> {
        let link = link_id(link)?;
        let response = self.send(Request::new(
            Method::DELETE,
            format!("/rest/api/3/issueLink/{link}"),
        ))?;
        link_allowed(&response)?;
        response.check_write()
    }

    fn label(&self, key: &str, label: &str, add: bool) -> Result<()> {
        let key = required_key(key)?;
        let label = label.trim();
        if label.is_empty() || label.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(Error::other("Labels can’t contain spaces."));
        }
        if label.chars().count() > 255 {
            return Err(Error::other("This label is too long for Jira."));
        }
        // Adding or removing one label leaves alone what others changed meanwhile.
        let change = if add { "add" } else { "remove" };
        self.send(Request::json(
            Method::PUT,
            format!("/rest/api/3/issue/{key}"),
            json!({ "update": { "labels": [{ change: label }] } }),
        ))?
        .check_write()
    }

    fn assign_to_me(&self, key: &str) -> Result<()> {
        let key = required_key(key)?;
        self.send(Request::json(
            Method::PUT,
            format!("/rest/api/3/issue/{key}/assignee"),
            json!({ "accountId": self.connection.account_id }),
        ))?
        .check()
    }
}
