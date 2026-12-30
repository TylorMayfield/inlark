//! What the UI gets: small, flat tickets rather than Jira's nested field maps.
use super::Connection;
use serde::Serialize;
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
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct TicketPage {
    pub tickets: Vec<Ticket>,
    pub next: Option<String>,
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
        key,
    })
}

pub(super) fn ticket_page(value: &Value, connection: &Connection) -> TicketPage {
    TicketPage {
        tickets: list(&value["issues"])
            .filter_map(|issue| ticket(issue, connection))
            .collect(),
        next: text(&value["nextPageToken"]).filter(|_| value["isLast"] != true),
    }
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

pub(super) fn labels(value: &Value) -> Vec<String> {
    list(&value["results"])
        .filter_map(|item| text(&item["value"]))
        // Jira quotes values that a query would otherwise misread.
        .map(|label| label.trim_matches('"').to_owned())
        .filter(|label| !label.is_empty())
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

/// Turns typed text into a Jira document: blank lines separate paragraphs and links stay links.
pub(super) fn document(input: &str) -> Value {
    let input = input.replace("\r\n", "\n");
    let mut paragraphs: Vec<Vec<&str>> = vec![Vec::new()];
    for line in input.lines() {
        if line.trim().is_empty() {
            if paragraphs.last().is_some_and(|lines| !lines.is_empty()) {
                paragraphs.push(Vec::new());
            }
        } else if let Some(lines) = paragraphs.last_mut() {
            lines.push(line.trim_end());
        }
    }
    let content: Vec<Value> = paragraphs
        .iter()
        .filter(|lines| !lines.is_empty())
        .map(|lines| {
            let mut content = Vec::new();
            for (index, line) in lines.iter().enumerate() {
                if index > 0 {
                    content.push(json!({ "type": "hardBreak" }));
                }
                inline(line, &mut content);
            }
            json!({ "type": "paragraph", "content": content })
        })
        .collect();
    json!({ "type": "doc", "version": 1, "content": content })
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
