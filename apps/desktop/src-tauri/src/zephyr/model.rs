//! What the UI gets: tests with names and results rather than Zephyr's ids and links.
use super::text::plain;
use crate::jira::{Person, Ticket};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Project {
    pub key: String,
    /// Known for projects the person has tickets in.
    pub name: Option<String>,
    pub mine: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Todo,
    Active,
    Pass,
    Fail,
    Blocked,
    /// A result with a name of the company's own.
    Other,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Status {
    pub id: u64,
    pub name: String,
    pub outcome: Outcome,
    #[serde(skip)]
    pub archived: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct CycleName {
    pub key: String,
    pub name: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cycle {
    pub key: String,
    pub name: String,
    pub project: String,
    pub status: Option<Status>,
    pub owned: bool,
    pub start: Option<String>,
    pub end: Option<String>,
    pub url: String,
}

/// One planned or finished run of a test case.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Test {
    pub id: String,
    /// The test case, such as `SHOP-T12`.
    pub case: String,
    pub name: String,
    pub project: String,
    pub status: Status,
    pub cycle: Option<CycleName>,
    pub assignee: Option<Person>,
    pub ran_by: Option<Person>,
    pub ended: Option<String>,
    pub url: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct TestList {
    pub tests: Vec<Test>,
    /// Set when there was too much to read: only tests changed in this many days are here.
    pub days: Option<u32>,
    /// Projects that could not be read, with the reason.
    pub failed: Vec<Failed>,
}

#[derive(Clone, Debug, Serialize)]
pub struct CycleList {
    pub cycles: Vec<Cycle>,
    pub failed: Vec<Failed>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Failed {
    pub project: String,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct CycleTests {
    pub tests: Vec<Test>,
    /// The cycle has more tests than were read.
    pub more: bool,
}

/// A picture inside a text, which has `[picture]` in its place.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Picture {
    /// Which `[picture]` of the text it is, counted from 0.
    pub at: usize,
    pub src: String,
    pub name: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

/// The pictures of several texts, by the name of the text. Texts without any are left out.
pub type Pictures = BTreeMap<&'static str, Vec<Picture>>;

pub(super) fn pictures<'t>(texts: impl IntoIterator<Item = (&'static str, &'t str)>) -> Pictures {
    texts
        .into_iter()
        .map(|(name, html)| (name, plain(html).pictures))
        .filter(|(_, pictures)| !pictures.is_empty())
        .collect()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub id: Option<String>,
    pub action: String,
    pub data: String,
    pub expected: String,
    pub actual: String,
    /// Changing it here would lose its formatting or pictures.
    pub actual_locked: bool,
    pub pictures: Pictures,
    pub status: Option<Status>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestDetail {
    #[serde(flatten)]
    pub test: Test,
    pub objective: String,
    pub precondition: String,
    /// Instructions written as text instead of steps.
    pub script: Option<String>,
    pub steps: Vec<Step>,
    /// Zephyr doesn't let other apps change the steps of tests that use test data.
    pub steps_locked: bool,
    pub comment: String,
    pub comment_locked: bool,
    pub pictures: Pictures,
    pub tickets: Vec<Ticket>,
    /// Linked tickets that Jira didn't show.
    pub hidden_tickets: usize,
    /// The results this project uses.
    pub choices: Vec<Status>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Folder {
    pub id: u64,
    pub parent: Option<u64>,
    pub name: String,
    pub index: i64,
    pub project: String,
}

/// A test case in the list of all of them.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub key: String,
    pub name: String,
    pub project: String,
    pub folder: Option<u64>,
    /// Such as Draft or Approved.
    pub state: Option<String>,
    pub priority: Option<String>,
    pub labels: Vec<String>,
    pub owner: Option<Person>,
    /// How it last went, in any cycle and for anyone.
    pub last: Option<Status>,
    pub last_at: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Library {
    pub folders: Vec<Folder>,
    pub cases: Vec<Entry>,
    /// Projects with more test cases than were read.
    pub more: Vec<String>,
    /// Results older than this many days are not known.
    pub days: Option<u32>,
    pub failed: Vec<Failed>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct EntryStep {
    pub action: String,
    pub data: String,
    pub expected: String,
    /// Another test case whose steps are run here.
    pub calls: Option<String>,
    pub pictures: Pictures,
    /// Which of these have formatting or pictures that a change here would lose.
    pub locked: Vec<&'static str>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryDetail {
    #[serde(flatten)]
    pub entry: Entry,
    pub objective: String,
    pub precondition: String,
    pub script: Option<String>,
    pub steps: Vec<EntryStep>,
    pub tickets: Vec<Ticket>,
    pub hidden_tickets: usize,
    pub runs: Vec<Test>,
    pub more_runs: bool,
    pub url: String,
    /// What to say when saving, so that nobody else's change is written over.
    pub revision: String,
    pub state_id: Option<u64>,
    pub priority_id: Option<u64>,
    pub pictures: Pictures,
    /// Which texts have formatting or pictures that a change here would lose.
    pub locked: Vec<&'static str>,
}

/// Instructions written as text.
#[derive(Clone, Debug)]
pub(super) struct RawScript {
    pub kind: String,
    pub text: String,
}

impl RawScript {
    pub fn plain(&self) -> String {
        if self.kind == "plain" {
            plain(&self.text).text
        } else {
            self.text.trim().to_owned()
        }
    }

    pub fn pictures(&self) -> Vec<Picture> {
        if self.kind == "plain" {
            plain(&self.text).pictures
        } else {
            Vec::new()
        }
    }

    pub fn formatted(&self) -> bool {
        self.kind == "plain" && plain(&self.text).formatted
    }
}

#[derive(Clone, Debug)]
pub(super) struct LibraryCase {
    pub id: u64,
    pub key: String,
    pub name: String,
    pub folder: Option<u64>,
    pub state: Option<u64>,
    pub priority: Option<u64>,
    pub labels: Vec<String>,
    pub owner: Option<String>,
}

#[derive(Clone, Debug)]
pub(super) struct RawFolder {
    pub id: u64,
    pub parent: Option<u64>,
    pub name: String,
    pub index: i64,
}

impl RawFolder {
    pub fn shown(&self, project: &str) -> Folder {
        Folder {
            id: self.id,
            parent: self.parent,
            name: self.name.clone(),
            index: self.index,
            project: project.to_owned(),
        }
    }
}

/// An execution as Zephyr describes it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Execution {
    pub id: u64,
    pub case: String,
    pub version: u64,
    pub status: u64,
    pub cycle: Option<u64>,
    pub assigned: Option<String>,
    pub ran_by: Option<String>,
    pub ended: Option<String>,
    pub comment: String,
    pub automated: bool,
    pub issues: Vec<u64>,
}

#[derive(Clone, Debug)]
pub(super) struct RawCycle {
    pub id: u64,
    pub key: String,
    pub name: String,
    pub status: Option<u64>,
    pub owner: Option<String>,
    pub start: Option<String>,
    pub end: Option<String>,
}

#[derive(Clone, Debug)]
pub(super) struct RawStep {
    pub id: Option<u64>,
    pub action: String,
    pub data: String,
    pub expected: String,
    pub actual: String,
    pub status: Option<u64>,
    pub from_test_data: bool,
}

#[derive(Clone, Debug, Default)]
pub(super) struct Case {
    pub name: String,
    pub objective: String,
    pub precondition: String,
    pub pictures: Pictures,
    pub issues: Vec<u64>,
}

fn text(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

pub(super) fn values(page: &Value) -> impl Iterator<Item = &Value> {
    page["values"].as_array().into_iter().flatten()
}

pub(super) fn outcome(name: &str, default: bool) -> Outcome {
    let name = name.trim().to_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| name.contains(word));
    if has(&[
        "not exec",
        "unexec",
        "not run",
        "not started",
        "untested",
        "to do",
    ]) {
        Outcome::Todo
    } else if has(&["progress"]) {
        Outcome::Active
    } else if has(&["fail", "not pass"]) {
        Outcome::Fail
    } else if has(&["block"]) {
        Outcome::Blocked
    } else if has(&["pass"]) || matches!(name.as_str(), "ok" | "done" | "completed" | "closed") {
        Outcome::Pass
    } else if default {
        Outcome::Todo
    } else {
        Outcome::Other
    }
}

pub(super) fn status(value: &Value) -> Option<Status> {
    let name = text(&value["name"])?;
    Some(Status {
        id: value["id"].as_u64()?,
        outcome: outcome(&name, value["default"] == true),
        name,
        archived: value["archived"] == true,
    })
}

fn issues(value: &Value) -> Vec<u64> {
    value["links"]["issues"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|link| link["issueId"].as_u64())
        .collect()
}

pub(super) fn execution(value: &Value) -> Option<Execution> {
    // The test case is only named inside a link: …/testcases/SHOP-T12/versions/1
    let link = value["testCase"]["self"].as_str()?;
    let mut parts = link.split('/').skip_while(|part| *part != "testcases");
    let case = super::case_key(parts.nth(1)?).ok()?.to_owned();
    let version = match (parts.next(), parts.next()) {
        (Some("versions"), Some(version)) => version.parse().unwrap_or(1),
        _ => 1,
    };
    Some(Execution {
        id: value["id"].as_u64()?,
        case,
        version,
        status: value["testExecutionStatus"]["id"].as_u64()?,
        cycle: value["testCycle"]["id"].as_u64(),
        assigned: text(&value["assignedToId"]),
        ran_by: text(&value["executedById"]),
        ended: text(&value["actualEndDate"]),
        comment: text(&value["comment"]).unwrap_or_default(),
        automated: value["automated"] == true,
        issues: issues(value),
    })
}

pub(super) fn cycle(value: &Value) -> Option<RawCycle> {
    Some(RawCycle {
        id: value["id"].as_u64()?,
        key: text(&value["key"])?,
        name: text(&value["name"])?,
        status: value["status"]["id"].as_u64(),
        owner: text(&value["owner"]["accountId"]),
        start: text(&value["plannedStartDate"]),
        end: text(&value["plannedEndDate"]),
    })
}

pub(super) fn step(value: &Value) -> RawStep {
    let inline = &value["inline"];
    let field = |name: &str| text(&inline[name]).unwrap_or_default();
    RawStep {
        id: value["id"].as_u64(),
        action: field("description"),
        data: field("testData"),
        expected: field("expectedResult"),
        actual: field("actualResult"),
        status: inline["status"]["id"].as_u64(),
        from_test_data: !inline["testDataRowNumber"].is_null(),
    }
}

pub(super) fn library_case(value: &Value) -> Option<LibraryCase> {
    Some(LibraryCase {
        id: value["id"].as_u64()?,
        key: super::case_key(value["key"].as_str()?).ok()?.to_owned(),
        name: text(&value["name"])?,
        folder: value["folder"]["id"].as_u64(),
        state: value["status"]["id"].as_u64(),
        priority: value["priority"]["id"].as_u64(),
        labels: value["labels"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(text)
            .collect(),
        owner: text(&value["owner"]["accountId"]),
    })
}

pub(super) fn folder(value: &Value) -> Option<RawFolder> {
    Some(RawFolder {
        id: value["id"].as_u64()?,
        parent: value["parentId"].as_u64(),
        name: text(&value["name"])?,
        index: value["index"].as_i64().unwrap_or_default(),
    })
}

pub(super) fn case_step(value: &Value) -> EntryStep {
    let field = |name: &str| plain(value["inline"][name].as_str().unwrap_or_default()).text;
    EntryStep {
        action: field("description"),
        data: field("testData"),
        expected: field("expectedResult"),
        calls: value["testCase"]["testCaseKey"]
            .as_str()
            .and_then(|key| super::case_key(key).ok())
            .map(str::to_owned),
        pictures: pictures(
            [
                ("action", "description"),
                ("data", "testData"),
                ("expected", "expectedResult"),
            ]
            .map(|(name, field)| (name, value["inline"][field].as_str().unwrap_or_default())),
        ),
        locked: Vec::new(),
    }
}

pub(super) fn case(value: &Value) -> Option<Case> {
    let field = |name: &str| plain(value[name].as_str().unwrap_or_default()).text;
    Some(Case {
        name: text(&value["name"])?,
        objective: field("objective"),
        precondition: field("precondition"),
        pictures: pictures(
            ["objective", "precondition"]
                .map(|name| (name, value[name].as_str().unwrap_or_default())),
        ),
        issues: issues(value),
    })
}
