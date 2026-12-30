//! Every sprint of a board, so earlier and upcoming ones can be looked at too.
use super::{board_allowed, http, model, number, Client, JiraState, Request, Result, PAGE};
use serde::Serialize;

/// Jira lists the oldest sprints first and can't be asked for the newest, so all pages are read.
const AT_ONCE: usize = 4;
const PAGES: usize = 41;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SprintState {
    Closed,
    Active,
    Future,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct BoardSprint {
    pub id: String,
    pub name: String,
    pub state: SprintState,
    /// Missing until an upcoming sprint is planned.
    pub start: Option<String>,
    /// When it really ended, or is meant to.
    pub end: Option<String>,
}

impl JiraState {
    /// In the order they were or will be worked on. Empty for a board without sprints.
    pub fn sprints(&self, board: &str) -> Result<Vec<BoardSprint>> {
        self.client()?.sprints(board)
    }
}

struct Page {
    sprints: Vec<BoardSprint>,
    last: bool,
}

impl Client<'_> {
    fn sprint_page(&self, board: &str, page: usize) -> Result<Page> {
        let response = self.send(
            Request::get(format!("/rest/agile/1.0/board/{board}/sprint"))
                .query("startAt", (page * PAGE as usize).to_string())
                .query("maxResults", PAGE.to_string()),
        )?;
        // Boards that don't work in sprints refuse the question.
        if response.status == 400 {
            return Ok(Page {
                sprints: Vec::new(),
                last: true,
            });
        }
        board_allowed(&response)?;
        let value = response.json()?;
        let values = value["values"].as_array().map_or(0, Vec::len);
        Ok(Page {
            sprints: model::board_sprints(&value),
            last: value["isLast"] == true || values == 0,
        })
    }

    fn sprints(&self, board: &str) -> Result<Vec<BoardSprint>> {
        let board = number(board)?;
        let first = self.sprint_page(board, 0)?;
        let mut found = first.sprints;
        let mut last = first.last;
        let mut next = 1;
        while !last && next < PAGES {
            let pages: Vec<_> = std::thread::scope(|scope| {
                let running: Vec<_> = (next..next + AT_ONCE)
                    .map(|page| scope.spawn(move || self.sprint_page(board, page)))
                    .collect();
                running.into_iter().map(|page| page.join()).collect()
            });
            for page in pages {
                let page = page.map_err(|_| http::unreadable())??;
                found.extend(page.sprints);
                last |= page.last;
            }
            next += AT_ONCE;
        }
        // Upcoming sprints keep Jira's order, which is the order they are planned in.
        found.sort_by(|a, b| {
            a.state.cmp(&b.state).then_with(|| {
                if a.state == SprintState::Closed {
                    a.end.cmp(&b.end)
                } else {
                    std::cmp::Ordering::Equal
                }
            })
        });
        let mut known = std::collections::HashSet::new();
        found.retain(|sprint| known.insert(sprint.id.clone()));
        Ok(found)
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Connection, Host, Transport};
    use super::*;
    use serde_json::{json, Value};

    struct Pages(u16, Vec<Value>);
    impl Transport for Pages {
        fn send(
            &self,
            _: &Host,
            _: Option<&Connection>,
            request: Request,
        ) -> Result<http::Response> {
            assert_eq!(request.path, "/rest/agile/1.0/board/84/sprint");
            let start: usize = request.query[0].1.parse().unwrap();
            let page = start / PAGE as usize;
            Ok(http::Response {
                status: self.0,
                auth_failed: false,
                location: None,
                body: json!({
                    "values": self.1.get(page).cloned().unwrap_or(json!([])),
                    "isLast": page + 1 >= self.1.len(),
                })
                .to_string()
                .into_bytes(),
            })
        }
    }
    fn read(status: u16, pages: Vec<Value>, board: &str) -> Result<Vec<BoardSprint>> {
        Client {
            http: &Pages(status, pages),
            connection: Connection {
                site: "example-team.atlassian.net".into(),
                cloud_id: None,
                email: "sam@example.test".into(),
                token: "fixture-token".into(),
                account_id: "me-1".into(),
                name: "Sam Example".into(),
            },
        }
        .sprints(board)
    }

    #[test]
    fn puts_all_pages_of_sprints_in_working_order() {
        let closed = |id: u32, end: &str| json!({ "id": id, "name": format!("Sprint {id}"), "state": "closed", "completeDate": end, "endDate": "2020-01-01T00:00:00.000Z" });
        let found = read(
            200,
            vec![
                json!([closed(2, "2026-11-20T09:00:00.000Z"), closed(1, "2026-11-06T09:00:00.000Z")]),
                json!([closed(3, "2026-12-04T09:00:00.000Z")]),
                json!([closed(3, "2026-12-04T09:00:00.000Z"),
                    { "id": 4, "name": "Sprint 4", "state": "active", "startDate": "2026-12-04T10:00:00.000Z", "endDate": "2027-01-08T10:00:00.000Z" }]),
                json!([{ "id": 6, "name": "Next", "state": "future" }, { "id": 5, "name": "Later", "state": "future" }]),
            ],
            "84",
        )
        .unwrap();
        let ids: Vec<_> = found.iter().map(|sprint| sprint.id.as_str()).collect();
        assert_eq!(ids, ["1", "2", "3", "4", "6", "5"]);
        assert_eq!(found[0].end.as_deref(), Some("2026-11-06T09:00:00.000Z"));
        assert_eq!(found[4].start, None);
    }

    #[test]
    fn a_board_without_sprints_has_none() {
        assert!(read(400, vec![], "84").unwrap().is_empty());
        assert!(read(500, vec![], "84").is_err());
        assert!(read(200, vec![], "84/x").is_err());
    }
}
