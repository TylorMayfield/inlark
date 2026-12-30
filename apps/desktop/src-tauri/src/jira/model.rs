//! What the UI gets: small, flat tickets rather than Jira's nested field maps.
use super::sprints::{BoardSprint, SprintState};
use super::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Account {
    pub site: String,
    pub id: String,
    pub name: String,
    /// Shown in Settings, and filled in when the key is replaced.
    pub email: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Todo,
    Active,
    Done,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Status {
    /// Boards place tickets by this; names can repeat between projects.
    pub id: String,
    pub name: String,
    pub stage: Stage,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Person {
    pub id: String,
    pub name: String,
    pub me: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ticket {
    pub id: String,
    pub key: String,
    pub url: String,
    pub summary: String,
    pub status: Status,
    pub kind: String,
    pub project: String,
    pub priority: Option<String>,
    pub assignee: Option<Person>,
    pub reporter: Option<Person>,
    pub created: String,
    pub updated: String,
    pub due: Option<String>,
    pub watching: bool,
    /// Customers can see public comments on these tickets.
    pub service_desk: bool,
    /// Jira's fix versions.
    pub releases: Vec<Release>,
}

/// A release as one project plans it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Release {
    pub name: String,
    /// A calendar day, planned or past.
    pub date: Option<String>,
    pub released: bool,
}

/// Every project's release of the same name, taken together.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ReleaseName {
    pub name: String,
    pub projects: Vec<String>,
    /// The next planned day, or the last one once it is out everywhere.
    pub date: Option<String>,
    /// Out in every project.
    pub released: bool,
    /// It has tickets assigned to or reported by the person.
    pub mine: bool,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct TicketPage {
    pub tickets: Vec<Ticket>,
    pub next: Option<String>,
    /// Release names that were asked for but that Jira doesn't have any more.
    pub missing: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct BoardName {
    pub id: String,
    pub name: String,
    /// The project it belongs to. Personal boards have none.
    pub project: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct BoardNames {
    pub boards: Vec<BoardName>,
    pub next: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Column {
    pub name: String,
    pub statuses: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Sprint {
    pub id: String,
    pub name: String,
    pub end: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Board {
    /// Empty when Jira doesn't share the board's setup with this person.
    pub columns: Vec<Column>,
    /// The sprints running now.
    pub sprints: Vec<Sprint>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Team {
    pub id: String,
    pub name: String,
    /// It has recent tickets assigned to or reported by the person.
    pub mine: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PullState {
    Open,
    Draft,
    Merged,
    Closed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Pull {
    /// As the code host writes it, such as `#12`.
    pub id: String,
    pub title: String,
    pub url: String,
    pub state: PullState,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Branch {
    pub name: String,
    pub repository: String,
    /// Missing when the branch is only known from a finished pull request, as it is usually deleted.
    pub url: Option<String>,
    pub pull: Option<Pull>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Branches {
    /// What is being worked on comes first.
    pub branches: Vec<Branch>,
    /// Some of them could not be read.
    pub incomplete: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct Related {
    pub relation: String,
    pub key: String,
    pub summary: String,
    pub status: Status,
    /// Set for links people can remove, unlike a parent or subtask.
    pub link: Option<Link>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Link {
    pub id: String,
    pub kind: String,
    /// Which end of the link the open ticket is: `blocks` rather than `is blocked by`.
    pub outward: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Relation {
    pub kind: String,
    pub outward: bool,
    pub name: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Attachment {
    pub id: String,
    pub name: String,
    pub size: u64,
    /// A picture the app can show by itself.
    pub image: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct TicketDetail {
    #[serde(flatten)]
    pub ticket: Ticket,
    /// Atlassian Document Format, or null.
    pub description: Value,
    pub labels: Vec<String>,
    pub related: Vec<Related>,
    pub attachments: Vec<Attachment>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Comment {
    pub id: String,
    pub author: Option<Person>,
    pub created: String,
    pub edited: bool,
    pub internal: bool,
    pub body: Value,
}

#[derive(Clone, Debug, Serialize)]
pub struct CommentPage {
    /// Newest first.
    pub comments: Vec<Comment>,
    pub total: u64,
    pub next: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Choice {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Transition {
    pub id: String,
    pub name: String,
    pub to: Status,
    /// Filled when Jira insists on a resolution, such as Done or Won't do.
    pub resolutions: Vec<Choice>,
    /// Other fields Jira insists on. These can only be filled in on the website.
    pub needs: Vec<String>,
}

fn text(value: &Value) -> Option<String> {
    value.as_str().filter(|s| !s.is_empty()).map(str::to_owned)
}

/// Jira writes offsets as `+0000`, which Safari's date parser refuses.
fn time(value: &Value) -> String {
    let mut time = text(value).unwrap_or_default();
    let split = time.len().saturating_sub(5);
    let offset = time.as_bytes().get(split..).unwrap_or_default();
    if offset.len() == 5
        && matches!(offset[0], b'+' | b'-')
        && offset[1..].iter().all(u8::is_ascii_digit)
        && time.contains('T')
    {
        time.insert(split + 3, ':');
    }
    time
}

fn list(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn status(value: &Value) -> Status {
    Status {
        id: text(&value["id"]).unwrap_or_default(),
        name: text(&value["name"]).unwrap_or_else(|| "Unknown".into()),
        stage: match value["statusCategory"]["key"].as_str() {
            Some("done") => Stage::Done,
            Some("indeterminate") => Stage::Active,
            _ => Stage::Todo,
        },
    }
}

fn person(value: &Value, connection: &Connection) -> Option<Person> {
    let id = text(&value["accountId"])?;
    Some(Person {
        me: id == connection.account_id,
        name: text(&value["displayName"]).unwrap_or_else(|| "Former user".into()),
        id,
    })
}

pub(super) fn people(value: &Value, connection: &Connection) -> Vec<Person> {
    list(&value["values"])
        .filter_map(|value| person(value, connection))
        .collect()
}

/// Apps and portal customers can't be tagged.
pub(super) fn taggable(value: &Value, connection: &Connection) -> Vec<Person> {
    list(value)
        .filter(|value| value["active"] != false)
        .filter(|value| !matches!(value["accountType"].as_str(), Some("app" | "customer")))
        .filter_map(|value| person(value, connection))
        .take(20)
        .collect()
}

pub(super) fn ticket(value: &Value, connection: &Connection) -> Option<Ticket> {
    let fields = &value["fields"];
    let key = text(&value["key"])?;
    Some(Ticket {
        id: text(&value["id"])?,
        url: format!("https://{}/browse/{key}", connection.site),
        summary: text(&fields["summary"]).unwrap_or_else(|| key.clone()),
        status: status(&fields["status"]),
        kind: text(&fields["issuetype"]["name"]).unwrap_or_else(|| "Ticket".into()),
        project: text(&fields["project"]["name"]).unwrap_or_default(),
        priority: text(&fields["priority"]["name"]),
        assignee: person(&fields["assignee"], connection),
        reporter: person(&fields["reporter"], connection),
        created: time(&fields["created"]),
        updated: time(&fields["updated"]),
        due: text(&fields["duedate"]),
        watching: fields["watches"]["isWatching"] == true,
        service_desk: fields["project"]["projectTypeKey"] == "service_desk",
        releases: list(&fields["fixVersions"]).filter_map(release).collect(),
        key,
    })
}

fn release(value: &Value) -> Option<Release> {
    Some(Release {
        name: text(&value["name"])?,
        date: text(&value["releaseDate"]),
        released: value["released"] == true,
    })
}

/// Adds the releases named by a page of tickets. Archived ones are left out.
pub(super) fn add_releases(found: &mut Vec<ReleaseName>, page: &Value, mine: bool) {
    for fields in list(&page["issues"]).map(|issue| &issue["fields"]) {
        let project = text(&fields["project"]["name"]);
        for release in list(&fields["fixVersions"])
            .filter(|version| version["archived"] != true)
            .filter_map(release)
        {
            let Some(known) = found.iter_mut().find(|known| known.name == release.name) else {
                found.push(ReleaseName {
                    name: release.name,
                    projects: project.clone().into_iter().collect(),
                    date: release.date,
                    released: release.released,
                    mine,
                });
                continue;
            };
            known.mine |= mine;
            known.date = match (known.released, release.released) {
                // What is still to come matters more than what is already out.
                (true, false) => release.date,
                (false, true) => known.date.take(),
                (true, true) => known.date.take().max(release.date),
                (false, false) => match (known.date.take(), release.date) {
                    (Some(a), Some(b)) => Some(a.min(b)),
                    (a, b) => a.or(b),
                },
            };
            known.released &= release.released;
            if let Some(project) = &project {
                if !known.projects.contains(project) {
                    known.projects.push(project.clone());
                }
            }
        }
    }
}

pub(super) fn ticket_page(value: &Value, connection: &Connection) -> TicketPage {
    TicketPage {
        tickets: list(&value["issues"])
            .filter_map(|issue| ticket(issue, connection))
            .collect(),
        next: next_page(value),
        missing: Vec::new(),
    }
}

pub(super) fn next_page(value: &Value) -> Option<String> {
    text(&value["nextPageToken"]).filter(|_| value["isLast"] != true)
}

pub(super) fn ticket_detail(value: &Value, connection: &Connection) -> Option<TicketDetail> {
    let fields = &value["fields"];
    let related = |relation: String, issue: &Value, link: Option<Link>| {
        Some(Related {
            relation,
            key: text(&issue["key"])?,
            summary: text(&issue["fields"]["summary"]).unwrap_or_default(),
            status: status(&issue["fields"]["status"]),
            link,
        })
    };
    let link = |link: &Value| {
        let (issue, direction) = if link["inwardIssue"].is_object() {
            (&link["inwardIssue"], "inward")
        } else {
            (&link["outwardIssue"], "outward")
        };
        related(
            text(&link["type"][direction]).unwrap_or_else(|| "linked to".into()),
            issue,
            text(&link["id"])
                .zip(text(&link["type"]["id"]))
                .map(|(id, kind)| Link {
                    id,
                    kind,
                    outward: direction == "outward",
                }),
        )
    };
    Some(TicketDetail {
        ticket: ticket(value, connection)?,
        description: fields["description"].clone(),
        labels: list(&fields["labels"]).filter_map(text).collect(),
        related: related("part of".into(), &fields["parent"], None)
            .into_iter()
            .chain(
                list(&fields["subtasks"])
                    .filter_map(|issue| related("subtask".into(), issue, None)),
            )
            .chain(list(&fields["issuelinks"]).filter_map(link))
            .collect(),
        attachments: list(&fields["attachment"])
            .filter_map(|file| {
                Some(Attachment {
                    id: text(&file["id"])?,
                    name: text(&file["filename"])?,
                    size: file["size"].as_u64().unwrap_or_default(),
                    image: file["mimeType"].as_str().is_some_and(|kind| {
                        matches!(
                            kind.to_ascii_lowercase().as_str(),
                            "image/png"
                                | "image/jpeg"
                                | "image/jpg"
                                | "image/gif"
                                | "image/webp"
                                | "image/bmp"
                                | "image/avif"
                                | "image/heic"
                        )
                    }),
                })
            })
            .collect(),
    })
}

/// Which code hosts have something for a ticket, by the name Jira wants back.
pub(super) fn code_hosts(value: &Value, kind: &str) -> Vec<String> {
    value["summary"][kind]["byInstanceType"]
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(_, found)| found["count"].as_u64() != Some(0))
        .map(|(host, _)| match host.as_str() {
            // Named in lower case here, but only answered in this spelling.
            "github" => "GitHub".into(),
            "gitlab" => "GitLab".into(),
            _ => host.clone(),
        })
        .collect()
}

fn web_url(value: &Value) -> Option<String> {
    let url = url::Url::parse(value.as_str()?).ok()?;
    (url.scheme() == "https" && url.username().is_empty() && url.password().is_none())
        .then(|| url.into())
}

fn repository(value: &Value, name: &Value) -> String {
    text(&value["name"])
        .or_else(|| text(name))
        .unwrap_or_default()
}

/// Joins what Jira knows about branches with the pull requests made from them. A pull request can
/// name the ticket when its branch doesn't, so its branch counts too.
pub(super) fn branches(answers: &[Value]) -> Vec<Branch> {
    let details = || answers.iter().flat_map(|answer| list(&answer["detail"]));
    let mut found: Vec<Branch> = Vec::new();
    for branch in details().flat_map(|detail| list(&detail["branches"])) {
        let Some(name) = text(&branch["name"]) else {
            continue;
        };
        let repository = repository(&branch["repository"], &Value::Null);
        if !found
            .iter()
            .any(|b| b.name == name && b.repository == repository)
        {
            found.push(Branch {
                name,
                repository,
                url: web_url(&branch["url"]),
                pull: None,
            });
        }
    }
    for value in details().flat_map(|detail| list(&detail["pullRequests"])) {
        let source = &value["source"];
        let (Some(name), Some(url)) = (text(&source["branch"]), web_url(&value["url"])) else {
            continue;
        };
        let state = match value["status"].as_str() {
            Some("MERGED") => PullState::Merged,
            Some("DECLINED" | "CLOSED") => PullState::Closed,
            Some("DRAFT") => PullState::Draft,
            _ => PullState::Open,
        };
        let pull = Pull {
            id: id(&value["id"]).unwrap_or_default(),
            title: text(&value["name"]).unwrap_or_default(),
            url,
            state,
        };
        let repository = repository(&source["repository"], &value["repositoryName"]);
        if let Some(branch) = found
            .iter_mut()
            .find(|b| b.name == name && (b.repository == repository || repository.is_empty()))
        {
            // A branch can have been proposed before. The one still open matters most.
            if branch
                .pull
                .as_ref()
                .is_none_or(|known| pull.state < known.state)
            {
                branch.pull = Some(pull);
            }
            continue;
        }
        let live = matches!(state, PullState::Open | PullState::Draft);
        found.push(Branch {
            name,
            repository,
            url: web_url(&source["url"]).filter(|_| live),
            pull: Some(pull),
        });
    }
    found.sort_by_key(|branch| match branch.pull.as_ref().map(|pull| pull.state) {
        Some(PullState::Open) => 0,
        Some(PullState::Draft) => 1,
        None => 2,
        Some(PullState::Merged) => 3,
        Some(PullState::Closed) => 4,
    });
    found
}

/// Jira sends ids as numbers in some answers and as text in others.
fn id(value: &Value) -> Option<String> {
    text(value).or_else(|| value.as_u64().map(|id| id.to_string()))
}

pub(super) fn board_names(value: &Value) -> BoardNames {
    let received = list(&value["values"]).count() as u64;
    BoardNames {
        boards: list(&value["values"])
            .filter_map(|board| {
                Some(BoardName {
                    id: id(&board["id"])?,
                    name: text(&board["name"])?,
                    project: text(&board["location"]["projectName"]),
                })
            })
            .collect(),
        next: (value["isLast"] == false && received > 0)
            .then(|| value["startAt"].as_u64().unwrap_or_default() + received),
    }
}

pub(super) fn columns(value: &Value) -> Vec<Column> {
    list(&value["columnConfig"]["columns"])
        .filter_map(|column| {
            Some(Column {
                name: text(&column["name"])?,
                statuses: list(&column["statuses"])
                    .filter_map(|status| id(&status["id"]))
                    .collect(),
            })
        })
        .filter(|column| !column.statuses.is_empty())
        .collect()
}

/// Sprints of any kind, unlike `sprints`, which are the running ones.
pub(super) fn board_sprints(value: &Value) -> Vec<BoardSprint> {
    let date = |value: &Value| Some(time(value)).filter(|date| !date.is_empty());
    list(&value["values"])
        .filter_map(|sprint| {
            Some(BoardSprint {
                id: id(&sprint["id"])?,
                name: text(&sprint["name"])?,
                state: match sprint["state"].as_str()? {
                    "closed" => SprintState::Closed,
                    "active" => SprintState::Active,
                    "future" => SprintState::Future,
                    _ => return None,
                },
                start: date(&sprint["startDate"]),
                end: date(&sprint["completeDate"]).or_else(|| date(&sprint["endDate"])),
            })
        })
        .collect()
}

pub(super) fn sprints(value: &Value) -> Vec<Sprint> {
    list(&value["values"])
        .filter(|sprint| sprint["state"] == "active")
        .filter_map(|sprint| {
            Some(Sprint {
                id: id(&sprint["id"])?,
                name: text(&sprint["name"])?,
                end: Some(time(&sprint["endDate"])).filter(|end| !end.is_empty()),
            })
        })
        .collect()
}

/// The field that says which team a ticket belongs to. Its number differs per site.
pub(super) fn team_field(fields: &Value) -> Option<String> {
    list(fields)
        .find(|field| {
            field["schema"]["custom"].as_str().is_some_and(|kind| {
                kind == "com.atlassian.teams:rm-teams-custom-field-team"
                    || kind.ends_with(":atlassian-team")
            })
        })
        .and_then(|field| text(&field["id"]))
}

/// The teams named by a page of tickets, in the order they first appear.
pub(super) fn teams(page: &Value, field: &str, mine: bool) -> Vec<Team> {
    list(&page["issues"])
        .filter_map(|issue| {
            let team = &issue["fields"][field];
            Some(Team {
                id: id(&team["id"])?,
                name: text(&team["name"]).or_else(|| text(&team["title"]))?,
                mine,
            })
        })
        .collect()
}

/// Both ends of every kind of link, once when they read the same, such as `relates to`.
pub(super) fn relations(value: &Value) -> Vec<Relation> {
    list(&value["issueLinkTypes"])
        .filter_map(|kind| Some((text(&kind["id"])?, kind)))
        .flat_map(|(id, kind)| {
            let end = |outward: bool| {
                Some(Relation {
                    kind: id.clone(),
                    outward,
                    name: text(&kind[if outward { "outward" } else { "inward" }])?,
                })
            };
            let outward = end(true);
            let inward = end(false).filter(|end| {
                outward
                    .as_ref()
                    .is_none_or(|other| !other.name.eq_ignore_ascii_case(&end.name))
            });
            outward.into_iter().chain(inward).collect::<Vec<_>>()
        })
        .collect()
}

pub(super) fn suggestions(value: &Value) -> Vec<String> {
    list(&value["results"])
        .filter_map(|item| text(&item["value"]))
        // Jira quotes values that a query would otherwise misread.
        .map(|value| {
            value
                .strip_prefix('"')
                .and_then(|value| value.strip_suffix('"'))
                .map_or_else(
                    || value.clone(),
                    |value| value.replace("\\\"", "\"").replace("\\\\", "\\"),
                )
        })
        .filter(|value| !value.is_empty())
        .collect()
}

pub(super) fn comment(value: &Value, connection: &Connection) -> Option<Comment> {
    Some(Comment {
        id: text(&value["id"])?,
        author: person(&value["author"], connection),
        created: time(&value["created"]),
        edited: value["updated"].is_string() && value["updated"] != value["created"],
        internal: value["jsdPublic"] == false,
        body: value["body"].clone(),
    })
}

pub(super) fn comment_page(value: &Value, start: u32, connection: &Connection) -> CommentPage {
    let received = list(&value["comments"]).count() as u64;
    let total = value["total"].as_u64().unwrap_or(received);
    let next = u64::from(start) + received;
    CommentPage {
        comments: list(&value["comments"])
            .filter_map(|item| comment(item, connection))
            .collect(),
        total,
        next: (received > 0 && next < total).then_some(next),
    }
}

pub(super) fn transitions(value: &Value) -> Vec<Transition> {
    list(&value["transitions"])
        .filter(|item| item["isAvailable"] != false)
        .filter_map(|item| {
            let mut resolutions = Vec::new();
            let mut needs = Vec::new();
            for (id, field) in item["fields"].as_object().into_iter().flatten() {
                if field["required"] != true || field["hasDefaultValue"] == true {
                    continue;
                }
                if id == "resolution" {
                    resolutions = list(&field["allowedValues"])
                        .filter_map(|value| {
                            Some(Choice {
                                id: text(&value["id"])?,
                                name: text(&value["name"])?,
                            })
                        })
                        .collect();
                    if !resolutions.is_empty() {
                        continue;
                    }
                }
                needs.push(text(&field["name"]).unwrap_or_else(|| id.clone()));
            }
            Some(Transition {
                id: text(&item["id"])?,
                name: text(&item["name"])?,
                to: status(&item["to"]),
                resolutions,
                needs,
            })
        })
        .collect()
}

/// A stretch of a written comment, and whom or what it tags.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct CommentPart {
    pub text: String,
    #[serde(default)]
    pub person: Option<Tagged>,
    /// The key of a ticket.
    #[serde(default)]
    pub ticket: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Tagged {
    pub id: String,
    pub name: String,
}

/// Turns a written comment into a Jira document: blank lines separate paragraphs, links stay
/// links, and tags become mentions and ticket links.
pub(super) fn document(parts: &[CommentPart], site: &str) -> Value {
    let mut paragraphs: Vec<Vec<Value>> = vec![Vec::new()];
    let mut line: Vec<Value> = Vec::new();
    let mut end_line = |line: &mut Vec<Value>| {
        if let Some(text) = line.last().and_then(plain_text) {
            let text = text.trim_end().to_owned();
            line.pop();
            if !text.is_empty() {
                line.push(json!({ "type": "text", "text": text }));
            }
        }
        let paragraph = paragraphs.last_mut().expect("there is always one");
        if line.is_empty() {
            if !paragraph.is_empty() {
                paragraphs.push(Vec::new());
            }
            return;
        }
        if !paragraph.is_empty() {
            paragraph.push(json!({ "type": "hardBreak" }));
        }
        paragraph.append(line);
    };
    for part in parts {
        if let Some(person) = &part.person {
            line.push(json!({ "type": "mention", "attrs": {
                "id": person.id,
                "text": format!("@{}", person.name),
                "accessLevel": "",
            }}));
        } else if let Some(key) = part.ticket.as_deref().and_then(super::ticket_key) {
            let url = format!("https://{site}/browse/{key}");
            line.push(json!({ "type": "inlineCard", "attrs": { "url": url } }));
        } else {
            for (index, text) in part.text.replace("\r\n", "\n").split('\n').enumerate() {
                if index > 0 {
                    end_line(&mut line);
                }
                inline(text, &mut line);
            }
        }
    }
    end_line(&mut line);
    let content: Vec<Value> = paragraphs
        .into_iter()
        .filter(|content| !content.is_empty())
        .map(|content| json!({ "type": "paragraph", "content": content }))
        .collect();
    json!({ "type": "doc", "version": 1, "content": content })
}

/// The text of a node without a link.
fn plain_text(node: &Value) -> Option<&str> {
    node["marks"].is_null().then(|| node["text"].as_str())?
}

fn inline(line: &str, content: &mut Vec<Value>) {
    let mut plain = String::new();
    let flush = |plain: &mut String, content: &mut Vec<Value>| {
        if !plain.is_empty() {
            content.push(json!({ "type": "text", "text": std::mem::take(plain) }));
        }
    };
    for word in line.split_inclusive(char::is_whitespace) {
        let bare = word.trim_end();
        let start = ["https://", "http://"]
            .iter()
            .filter_map(|scheme| bare.find(scheme))
            .min();
        let Some(start) = start else {
            plain.push_str(word);
            continue;
        };
        let mut link =
            bare[start..].trim_end_matches(['.', ',', ';', ':', '!', '?', '"', '\'', '>']);
        // A closing bracket belongs to the link only if it was opened inside it.
        while link.ends_with(')') && link.matches(')').count() > link.matches('(').count() {
            link = &link[..link.len() - 1];
        }
        if url::Url::parse(link).is_err() {
            plain.push_str(word);
            continue;
        }
        plain.push_str(&word[..start]);
        flush(&mut plain, content);
        content.push(json!({
            "type": "text",
            "text": link,
            "marks": [{ "type": "link", "attrs": { "href": link } }],
        }));
        plain.push_str(&word[start + link.len()..]);
    }
    flush(&mut plain, content);
}
