use super::{http::Response, *};
use std::collections::VecDeque;

type Sent = (Region, String, Vec<(&'static str, String)>, Option<Value>);

/// Answers by address, so tests don't depend on the order of unrelated requests.
#[derive(Default)]
struct FakeZephyr {
    sent: Mutex<Vec<Sent>>,
    replies: Mutex<HashMap<String, VecDeque<(u16, Value)>>>,
    opened: Mutex<Vec<String>>,
    cache: Mutex<Cache>,
}

impl FakeZephyr {
    fn reply(self, path: &str, status: u16, body: Value) -> Self {
        lock(&self.replies)
            .entry(path.into())
            .or_default()
            .push_back((status, body));
        self
    }
    fn client(&self) -> Client<'_> {
        Client {
            http: self,
            jira: &FakeJira,
            cache: &self.cache,
            connection: Connection {
                site: "example-team.atlassian.net".into(),
                region: Region::Us,
                token: "fixture-key".into(),
            },
            me: FakeJira.account().unwrap().unwrap(),
        }
    }
    fn sent(&self, path: &str) -> Vec<Sent> {
        lock(&self.sent)
            .iter()
            .filter(|sent| sent.1 == path)
            .cloned()
            .collect()
    }
    /// The last body written to this address.
    fn written(&self, path: &str) -> Value {
        self.sent(path)
            .into_iter()
            .rev()
            .find_map(|sent| sent.3)
            .expect("a write")
    }
}

impl Transport for FakeZephyr {
    fn send(&self, region: Region, token: &str, request: Request) -> Result<Response> {
        assert!(!request.path.contains(token));
        let key = if request.method == reqwest::Method::GET {
            request.path.clone()
        } else {
            format!("{} {}", request.method, request.path)
        };
        lock(&self.sent).push((region, request.path, request.query, request.json));
        let mut replies = lock(&self.replies);
        let queue = replies
            .get_mut(&key)
            .unwrap_or_else(|| panic!("no reply for {key}"));
        // The last answer stays, as it would when asking again.
        let (status, body) = if queue.len() > 1 {
            queue.pop_front().unwrap()
        } else {
            queue[0].clone()
        };
        Ok(Response {
            status,
            body: if body.is_null() {
                vec![]
            } else {
                body.to_string().into_bytes()
            },
        })
    }
    fn open(&self, url: &url::Url) -> Result<Response> {
        lock(&self.opened).push(url.to_string());
        Ok(Response {
            status: if url.path().contains("private") {
                403
            } else {
                200
            },
            body: b"open".to_vec(),
        })
    }
}

struct FakeJira;

fn ticket(id: u64, key: &str) -> Ticket {
    Ticket {
        id: id.to_string(),
        key: key.into(),
        url: format!("https://example-team.atlassian.net/browse/{key}"),
        summary: "Checkout fails on Safari".into(),
        status: crate::jira::Status {
            id: "1".into(),
            name: "To Do".into(),
            stage: crate::jira::Stage::Todo,
        },
        kind: "Bug".into(),
        project: "Shop".into(),
        priority: None,
        assignee: None,
        reporter: None,
        created: String::new(),
        updated: String::new(),
        due: None,
        watching: false,
        service_desk: false,
        releases: vec![],
    }
}

impl Jira for FakeJira {
    fn picture(&self, id: &str) -> Result<Vec<u8>> {
        Ok(format!("jira {id}").into_bytes())
    }
    fn account(&self) -> Result<Option<Account>> {
        Ok(Some(Account {
            site: "example-team.atlassian.net".into(),
            id: "me-1".into(),
            name: "Sam Example".into(),
            email: "sam@example.test".into(),
        }))
    }
    fn tickets(&self) -> Result<Vec<Ticket>> {
        Ok(vec![ticket(1, "SHOP-1")])
    }
    fn tickets_by_id(&self, ids: &[u64]) -> Result<Vec<Ticket>> {
        Ok(ids
            .iter()
            .filter(|id| **id != 404)
            .map(|id| ticket(*id, &format!("SHOP-{id}")))
            .collect())
    }
    fn people(&self, ids: &[String]) -> Result<Vec<Person>> {
        Ok(ids
            .iter()
            .filter(|id| *id == "robin")
            .map(|id| Person {
                id: id.clone(),
                name: "Robin Example".into(),
                me: false,
            })
            .collect())
    }
}

fn run(id: u64, case: u32, status: u64, person: &str) -> Value {
    json!({
        "id": id,
        "key": format!("SHOP-E{id}"),
        "testCase": { "id": case, "self": format!("https://api.example.test/v2/testcases/SHOP-T{case}/versions/2") },
        "testExecutionStatus": { "id": status },
        "testCycle": { "id": 7 },
        "assignedToId": person,
        "executedById": null,
        "actualEndDate": time(-3600),
        "comment": null,
        "automated": false,
        "links": { "issues": [{ "issueId": 11 }] }
    })
}

fn page_of(values: Vec<Value>) -> Value {
    json!({ "values": values, "isLast": true, "nextStartAtId": null })
}

const RUNS: &str = "/testexecutions/nextgen";

/// A project with one cycle, the usual results and four named tests.
fn shop() -> FakeZephyr {
    let mut zephyr = FakeZephyr::default()
        .reply(
            "/statuses",
            200,
            page_of(vec![
                json!({ "id": 1, "name": "Not Executed", "default": true }),
                json!({ "id": 2, "name": "Pass" }),
                json!({ "id": 3, "name": "Fail" }),
                json!({ "id": 4, "name": "Waiting for data" }),
                json!({ "id": 5, "name": "Old", "archived": true }),
            ]),
        )
        .reply(
            "/testcycles/nextgen",
            200,
            page_of(vec![json!({
                "id": 7, "key": "SHOP-R7", "name": "Release 12", "status": { "id": 1 },
                "owner": { "accountId": "me-1" }, "plannedEndDate": "2026-12-31T00:00:00Z"
            })]),
        );
    for case in 1..=4 {
        zephyr = zephyr.reply(
            &format!("/testcases/SHOP-T{case}"),
            200,
            json!({ "name": format!("Test {case}") }),
        );
    }
    zephyr
}

fn shop_test() -> FakeZephyr {
    shop()
        .reply("/testexecutions/21", 200, run(21, 1, 1, "me-1"))
        .reply(
            "/testcases/SHOP-T1/versions/2",
            200,
            json!({
                "name": "Pay by card", "objective": "Cards <b>work</b>", "precondition": "A &amp; B",
                "links": { "issues": [{ "issueId": 11 }, { "issueId": 404 }] }
            }),
        )
        .reply(
            "/testexecutions/21/teststeps",
            200,
            page_of(vec![
                json!({ "id": 101, "inline": {
                    "description": "Sign in as <username>", "testData": "a<br>b",
                    "expectedResult": "Home", "actualResult": "It <b>worked</b>", "status": { "id": 2 } } }),
                json!({ "id": 102, "inline": { "description": "Pay", "actualResult": null, "status": { "id": 1 } } }),
                json!({ "id": 103, "inline": { "description": "Leave", "status": null } }),
            ]),
        )
        .reply("PUT /testexecutions/21", 200, Value::Null)
        .reply("PUT /testexecutions/21/teststeps", 200, Value::Null)
}

fn change(index: usize, step: &str, status: Option<u64>, actual: Option<&str>) -> StepChange {
    StepChange {
        index,
        step: Some(step.into()),
        status,
        actual: actual.map(str::to_owned),
    }
}

fn shop_list(client: &Client) -> TestList {
    let mut list = client.mine(&["SHOP".into()]).unwrap();
    list.tests.sort_by(|a, b| a.id.cmp(&b.id));
    list
}

#[test]
fn a_key_only_goes_to_zephyr_and_settles_where_the_projects_are() {
    let zephyr = FakeZephyr::default()
        .reply("/projects", 401, Value::Null)
        .reply("/projects", 200, page_of(vec![]))
        .reply("/projects", 200, page_of(vec![json!({ "key": "SHOP" })]));
    let connection = connect(&zephyr, "example-team.atlassian.net", " Bearer key ").unwrap();
    assert_eq!(connection.region, Region::Au);
    assert_eq!(connection.token, "key");

    let refused = FakeZephyr::default().reply("/projects", 401, Value::Null);
    let error = connect(&refused, "example-team.atlassian.net", "key")
        .err()
        .unwrap();
    assert_eq!(error.kind, ErrorKind::SignIn);
    assert_eq!(refused.sent("/projects").len(), 4);

    let down = FakeZephyr::default()
        .reply("/projects", 503, Value::Null)
        .reply("/projects", 401, Value::Null);
    let error = connect(&down, "example-team.atlassian.net", "key")
        .err()
        .unwrap();
    assert_eq!(error.kind, ErrorKind::Other);
    for bad in ["", "two words", "kéy"] {
        assert!(connect(&down, "example-team.atlassian.net", bad).is_err());
    }
}

#[test]
fn a_key_for_another_jira_is_refused_before_it_is_sent() {
    let claims = URL_SAFE_NO_PAD
        .encode(json!({ "context": { "baseUrl": "https://other.atlassian.net" } }).to_string());
    let zephyr = FakeZephyr::default();
    let error = connect(
        &zephyr,
        "example-team.atlassian.net",
        &format!("h.{claims}.s"),
    )
    .err()
    .unwrap();
    assert!(error.message.contains("other.atlassian.net"));
    assert!(lock(&zephyr.sent).is_empty());
}

#[test]
fn only_real_keys_reach_an_address() {
    assert!(case_key("SHOP-T12").is_ok());
    assert_eq!(entity_key("A_B2-R3", "R"), Some(("A_B2", "A_B2-R3")));
    for bad in ["", "SHOP-R1", "shop-T1", "SHOP-T1/../x", "SHOP-T", "-T1"] {
        assert!(case_key(bad).is_err(), "{bad}");
    }
    let zephyr = FakeZephyr::default();
    assert!(zephyr.client().test("21/../9").is_err());
    assert!(zephyr.client().mine(&["SHOP?x".into()]).is_err());
    assert!(lock(&zephyr.sent).is_empty());
}

#[test]
fn my_tests_have_names_and_leave_out_other_people_and_old_passes() {
    let mut old = run(23, 3, 2, "me-1");
    old["actualEndDate"] = json!(time(-30 * 86_400));
    let mut unassigned = run(24, 4, 3, "me-1");
    unassigned["assignedToId"] = Value::Null;
    unassigned["executedById"] = json!("me-1");
    let zephyr = shop().reply(
        RUNS,
        200,
        page_of(vec![
            run(21, 1, 1, "me-1"),
            run(22, 2, 1, "robin"),
            old,
            unassigned,
        ]),
    );
    let list = shop_list(&zephyr.client());
    let shown: Vec<_> = list
        .tests
        .iter()
        .map(|test| (test.name.as_str(), test.status.outcome))
        .collect();
    assert_eq!(
        shown,
        [("Test 1", Outcome::Todo), ("Test 4", Outcome::Fail)]
    );
    assert_eq!(list.tests[0].cycle.as_ref().unwrap().name, "Release 12");
    assert!(list.tests[0].assignee.as_ref().unwrap().me);
    assert_eq!(list.days, None);
}

#[test]
fn refreshing_asks_for_changes_only_and_follows_reruns() {
    let zephyr = shop()
        .reply(
            RUNS,
            200,
            page_of(vec![run(21, 1, 1, "me-1"), run(22, 2, 1, "me-1")]),
        )
        // Robin ran the first test again, and the second one passed.
        .reply(
            RUNS,
            200,
            page_of(vec![run(31, 1, 3, "robin"), run(22, 2, 2, "me-1")]),
        );
    let client = zephyr.client();
    assert_eq!(shop_list(&client).tests.len(), 2);
    let list = shop_list(&client);
    assert_eq!(list.tests.len(), 1);
    assert_eq!(list.tests[0].case, "SHOP-T2");
    assert_eq!(list.tests[0].status.outcome, Outcome::Pass);

    let since = |sent: &Sent| {
        sent.2
            .iter()
            .find(|(name, _)| *name == "updatedAfter")
            .unwrap()
            .1
            .clone()
    };
    let asked = zephyr.sent(RUNS);
    assert!(since(&asked[0]) < time(-170 * 86_400));
    assert!(since(&asked[1]) > time(-600));
    assert_eq!(zephyr.sent("/statuses").len(), 2);
    assert_eq!(zephyr.sent("/testcases/SHOP-T1").len(), 1);
}

#[test]
fn a_huge_project_is_read_for_a_shorter_time_and_says_so() {
    let zephyr = shop();
    {
        let mut replies = lock(&zephyr.replies);
        let queue = replies.entry(RUNS.into()).or_default();
        for next in 1..=PAGES_MAX {
            queue.push_back((200, json!({ "values": [], "nextStartAtId": next })));
        }
        queue.push_back((200, page_of(vec![run(21, 1, 1, "me-1")])));
    }
    let list = shop_list(&zephyr.client());
    assert_eq!(list.days, Some(30));
    assert_eq!(list.tests.len(), 1);
}

#[test]
fn many_unknown_names_are_read_as_one_list() {
    let runs = (1..=30).map(|n| run(n.into(), n, 1, "robin")).collect();
    let names = (1..=30)
        .map(|n| json!({ "id": n, "key": format!("SHOP-T{n}"), "name": format!("Name {n}") }))
        .collect();
    let zephyr =
        shop()
            .reply(RUNS, 200, page_of(runs))
            .reply("/testcases/nextgen", 200, page_of(names));
    let cycle = zephyr.client().cycle("SHOP-R7").unwrap();
    assert_eq!(cycle.tests.len(), 30);
    assert_eq!(cycle.tests[29].name, "Name 30");
    assert_eq!(
        cycle.tests[0].assignee.as_ref().unwrap().name,
        "Robin Example"
    );
    assert!(!cycle.more);
    assert!(zephyr.sent("/testcases/SHOP-T1").is_empty());
}

#[test]
fn a_test_opens_as_readable_text_with_its_tickets() {
    let zephyr = shop_test();
    let test = zephyr.client().test("21").unwrap();
    assert_eq!(test.test.name, "Pay by card");
    assert_eq!(test.objective, "Cards work");
    assert_eq!(test.precondition, "A & B");
    assert_eq!(test.steps[0].action, "Sign in as <username>");
    assert_eq!(test.steps[0].data, "a\nb");
    assert!(test.steps[0].actual_locked);
    assert_eq!(test.steps[2].status, None);
    assert_eq!(test.tickets.len(), 1);
    assert_eq!(test.hidden_tickets, 1);
    let choices: Vec<_> = test.choices.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(
        choices,
        ["Not Executed", "Pass", "Fail", "Waiting for data"]
    );
}

#[test]
fn a_test_without_steps_shows_its_script() {
    let zephyr = shop_test();
    lock(&zephyr.replies).insert(
        "/testexecutions/21/teststeps".into(),
        [(200, page_of(vec![]))].into(),
    );
    let zephyr = zephyr.reply(
        "/testcases/SHOP-T1/testscript",
        200,
        json!({ "type": "bdd", "text": "Given <a> card" }),
    );
    let test = zephyr.client().test("21").unwrap();
    assert_eq!(test.script.as_deref(), Some("Given <a> card"));
}

#[test]
fn a_result_is_recorded_as_mine_and_by_hand() {
    let zephyr = shop_test();
    zephyr.client().set_result("21", 3).unwrap();
    let sent = zephyr.written("/testexecutions/21");
    assert_eq!(sent["statusName"], "Fail");
    assert_eq!(sent["executedById"], "me-1");
    assert_eq!(sent["automated"], false);
    assert!(sent["actualEndDate"].as_str().unwrap().ends_with('Z'));

    // Taking a result back is not a run.
    zephyr.client().set_result("21", 1).unwrap();
    let sent = zephyr.written("/testexecutions/21");
    assert!(sent.get("executedById").is_none() && sent.get("actualEndDate").is_none());
    assert!(zephyr.client().set_result("21", 5).is_err());
    assert!(zephyr.client().set_result("21", 99).is_err());
}

#[test]
fn changing_a_step_sends_the_others_back_untouched() {
    let zephyr = shop_test();
    let client = zephyr.client();
    client
        .set_steps("21", &[change(1, "102", Some(2), Some("Paid\n<ok>"))])
        .unwrap();
    assert_eq!(
        zephyr.written("/testexecutions/21/teststeps"),
        json!({ "steps": [
            { "actualResult": "It <b>worked</b>", "statusName": "Pass" },
            { "actualResult": "Paid<br>&lt;ok&gt;", "statusName": "Pass" },
            { "actualResult": "" },
        ]})
    );
    // The steps moved, or the text has formatting: nothing is sent.
    let before = lock(&zephyr.sent).iter().filter(|s| s.3.is_some()).count();
    assert!(client
        .set_steps("21", &[change(1, "101", Some(2), None)])
        .is_err());
    assert!(client
        .set_steps("21", &[change(0, "101", None, Some("x"))])
        .is_err());
    let after = lock(&zephyr.sent).iter().filter(|s| s.3.is_some()).count();
    assert_eq!(before, after);
}

#[test]
fn a_comment_keeps_its_lines_and_never_drops_formatting() {
    let zephyr = shop_test();
    zephyr.client().set_comment("21", "One\nTwo & 3").unwrap();
    assert_eq!(
        zephyr.written("/testexecutions/21"),
        json!({ "comment": "One<br>Two &amp; 3", "automated": false })
    );
    let zephyr = shop_test();
    let mut formatted = run(21, 1, 1, "me-1");
    formatted["comment"] = json!("See <img src=\"x\">");
    lock(&zephyr.replies).insert("/testexecutions/21".into(), [(200, formatted)].into());
    assert!(zephyr.client().set_comment("21", "x").is_err());
    assert!(zephyr.client().test("21").unwrap().comment_locked);
}

#[test]
fn an_unclear_answer_to_a_change_is_not_called_a_failure() {
    let zephyr = shop_test();
    lock(&zephyr.replies).insert("PUT /testexecutions/21".into(), [(502, Value::Null)].into());
    let error = zephyr.client().set_result("21", 2).err().unwrap();
    assert_eq!(error.kind, ErrorKind::Unconfirmed);

    let zephyr = shop_test();
    lock(&zephyr.replies).insert("PUT /testexecutions/21".into(), [(409, Value::Null)].into());
    let error = zephyr.client().set_result("21", 2).err().unwrap();
    assert!(error.message.contains("run again since"));
}

#[test]
fn one_closed_project_does_not_hide_the_others() {
    let zephyr = shop().reply(RUNS, 200, page_of(vec![run(21, 1, 1, "me-1")]));
    lock(&zephyr.replies)
        .get_mut("/statuses")
        .unwrap()
        .push_front((403, json!({ "message": "No access" })));
    let list = zephyr
        .client()
        .mine(&["SHOP".into(), "CLOSED".into()])
        .unwrap();
    assert_eq!(list.failed[0].project, "CLOSED");
    assert_eq!(list.failed[0].reason, "No access");
    assert_eq!(list.tests.len(), 1);
}

#[test]
fn projects_with_my_tickets_come_first() {
    let zephyr = FakeZephyr::default().reply(
        "/projects",
        200,
        page_of(vec![
            json!({ "key": "APP", "enabled": true }),
            json!({ "key": "OFF", "enabled": false }),
            json!({ "key": "SHOP", "enabled": true }),
        ]),
    );
    let projects = zephyr.client().projects().unwrap();
    assert_eq!(projects.len(), 2);
    assert_eq!(projects[0].name.as_deref(), Some("Shop"));
    assert!(projects[0].mine && !projects[1].mine);
}

#[test]
fn results_are_recognised_by_name() {
    for (name, expected) in [
        ("Not Executed", Outcome::Todo),
        ("Unexecuted", Outcome::Todo),
        ("In Progress", Outcome::Active),
        ("PASSED", Outcome::Pass),
        ("Pass with remarks", Outcome::Pass),
        ("Not passed", Outcome::Fail),
        ("Failed", Outcome::Fail),
        ("Blocked", Outcome::Blocked),
        ("Done", Outcome::Pass),
        ("Descoped", Outcome::Other),
    ] {
        assert_eq!(model::outcome(name, false), expected, "{name}");
    }
}

#[test]
fn text_keeps_what_people_wrote() {
    let plain = |html: &str| text::plain(html).text;
    assert_eq!(plain("<p>One</p><p>Two</p>"), "One\nTwo");
    assert_eq!(plain("<ul><li>A</li><li>B</li></ul>"), "• A\n• B");
    assert_eq!(
        plain("if a < b && c > d, use <token>"),
        "if a < b && c > d, use <token>"
    );
    assert_eq!(plain("x<script>alert(1)</script>y"), "xy");
    assert_eq!(plain("&#233;&nbsp;&lt;b&gt; &bogus; &"), "é <b> &bogus; &");
    assert_eq!(plain("<a href='x>y'>link</a>"), "link");
    assert!(!text::plain("<p>One<br>Two</p>").formatted);
    assert!(text::plain("<b>One</b>").formatted);
    let typed = "One <b>\n\"Two\" & more";
    assert_eq!(plain(&text::html(typed)), typed);
}

fn case(id: u64, folder: Option<u64>) -> Value {
    json!({
        "id": id, "key": format!("SHOP-T{id}"), "name": format!("Case {id}"),
        "folder": folder.map(|id| json!({ "id": id })), "status": { "id": 40 },
        "priority": { "id": 50 }, "labels": ["smoke"], "owner": { "accountId": "robin" }
    })
}

/// Test cases in two folders, of which the first one was run.
fn shelf() -> FakeZephyr {
    let zephyr = FakeZephyr::default()
        .reply(
            "/testcases/nextgen",
            200,
            page_of(vec![case(1, Some(8)), case(2, None)]),
        )
        .reply(
            "/folders",
            200,
            page_of(vec![
                json!({ "id": 7, "parentId": null, "name": "Checkout", "index": 0 }),
                json!({ "id": 8, "parentId": 7, "name": "Cards", "index": 1 }),
            ]),
        )
        .reply(
            "/priorities",
            200,
            page_of(vec![json!({ "id": 50, "name": "High" })]),
        );
    // Asked for results first, then cycles, then the test cases' own states.
    let named = |id: u64, name: &str| page_of(vec![json!({ "id": id, "name": name })]);
    zephyr
        .reply(
            "/statuses",
            200,
            page_of(vec![
                json!({ "id": 1, "name": "Not Executed" }),
                json!({ "id": 3, "name": "Fail" }),
            ]),
        )
        .reply("/statuses", 200, named(30, "Done"))
        .reply("/statuses", 200, named(40, "Approved"))
}

#[test]
fn all_test_cases_have_their_folder_and_last_result() {
    let zephyr = shelf().reply(
        RUNS,
        200,
        // Failed, and then planned again for someone else.
        page_of(vec![run(21, 1, 3, "robin"), {
            let mut planned = run(22, 1, 1, "robin");
            planned["testCycle"] = json!({ "id": 9 });
            planned
        }]),
    );
    let mut library = zephyr.client().library(&["SHOP".into()]).unwrap();
    library.cases.sort_by(|a, b| a.key.cmp(&b.key));
    let first = &library.cases[0];
    assert_eq!(first.folder, Some(8));
    assert_eq!(first.state.as_deref(), Some("Approved"));
    assert_eq!(first.priority.as_deref(), Some("High"));
    assert_eq!(first.owner.as_ref().unwrap().name, "Robin Example");
    assert_eq!(first.last.as_ref().unwrap().outcome, Outcome::Fail);
    assert_eq!(library.cases[1].last, None);
    assert_eq!(library.folders.len(), 2);
    assert!(library.more.is_empty());
    assert_eq!(library.days, Some(180));
}

#[test]
fn refreshing_all_test_cases_only_asks_for_changes() {
    let zephyr = shelf()
        .reply("/testcases/nextgen", 200, page_of(vec![case(3, Some(7))]))
        .reply(RUNS, 200, page_of(vec![]));
    let client = zephyr.client();
    assert_eq!(client.library(&["SHOP".into()]).unwrap().cases.len(), 2);
    assert_eq!(client.library(&["SHOP".into()]).unwrap().cases.len(), 3);
    let asked = zephyr.sent("/testcases/nextgen");
    let since = |sent: &Sent| sent.2.iter().any(|(name, _)| *name == "updatedAfter");
    assert!(!since(&asked[0]) && since(&asked[1]));
    for once in ["/folders", "/priorities"] {
        assert_eq!(zephyr.sent(once).len(), 1);
    }
    assert_eq!(zephyr.sent("/statuses").len(), 3);
}

#[test]
fn a_test_case_opens_with_its_steps_and_newest_runs_first() {
    let zephyr = shelf()
        .reply("/testcases/SHOP-T1", 200, case(1, Some(8)))
        .reply(
            "/testcases/SHOP-T1/teststeps",
            200,
            page_of(vec![
                json!({ "inline": { "description": "Pay<br>now", "expectedResult": "Paid" } }),
                json!({ "inline": null, "testCase": { "testCaseKey": "SHOP-T5" } }),
            ]),
        )
        .reply(
            RUNS,
            200,
            page_of(vec![run(21, 1, 1, "me-1"), {
                let mut other = run(25, 1, 3, "robin");
                other["testCycle"] = json!({ "id": 9 });
                other
            }]),
        )
        .reply("/testcycles/nextgen", 200, page_of(vec![]));
    let client = zephyr.client();
    let test = client.entry("SHOP-T1").unwrap();
    assert_eq!(test.steps[0].action, "Pay\nnow");
    assert_eq!(test.steps[1].calls.as_deref(), Some("SHOP-T5"));
    let runs: Vec<_> = test.runs.iter().map(|run| run.id.as_str()).collect();
    assert_eq!(runs, ["25", "21"]);
    assert_eq!(test.entry.folder, Some(8));
    assert!(client.entry("SHOP-T1/../x").is_err());
}

fn draft(from: Option<usize>, action: &str, expected: &str) -> StepDraft {
    StepDraft {
        from,
        action: action.into(),
        expected: expected.into(),
        ..StepDraft::default()
    }
}

fn bodies(zephyr: &FakeZephyr) -> usize {
    lock(&zephyr.sent).iter().filter(|s| s.3.is_some()).count()
}

/// A test case with details inlark doesn't show, three steps, and formatting in some of them.
fn written_case() -> FakeZephyr {
    let mut value = case(1, Some(8));
    for (name, field) in [
        ("createdOn", json!("2026-01-01T00:00:00Z")),
        ("project", json!({ "id": 5 })),
        ("objective", json!("Cards <b>work</b>")),
        ("precondition", json!("One<br>Two")),
        ("estimatedTime", json!(60_000)),
        ("customFields", json!({ "Team": "Web" })),
        ("links", json!({ "issues": [] })),
    ] {
        value[name] = field;
    }
    shelf()
        .reply("/testcases/SHOP-T1", 200, value)
        .reply(
            "/testcases/SHOP-T1/teststeps",
            200,
            page_of(vec![
                json!({ "inline": { "description": "See <img src=\"x\">", "testData": null, "customFields": { "a": 1 } } }),
                json!({ "inline": null, "testCase": { "self": "x", "testCaseKey": "SHOP-T5" } }),
                json!({ "inline": { "description": "Pay", "expectedResult": "Paid" } }),
            ]),
        )
        .reply(RUNS, 200, page_of(vec![]))
        .reply("PUT /testcases/SHOP-T1", 200, Value::Null)
        .reply("POST /testcases/SHOP-T1/teststeps", 201, json!({ "id": 1 }))
}

#[test]
fn saving_a_test_case_sends_back_everything_that_was_not_changed() {
    let zephyr = written_case();
    let client = zephyr.client();
    let before = client.entry("SHOP-T1").unwrap();
    assert_eq!(before.locked, ["objective"]);
    assert_eq!(before.steps[0].locked, ["action"]);
    let change = CaseChange {
        name: Some(" Pay by card ".into()),
        objective: Some("Cards work".into()),
        precondition: Some("One\nTwo".into()),
        priority: Some(51),
        folder: Some(0),
        ..CaseChange::default()
    };
    let saved = client
        .save_case("SHOP-T1", &before.revision, &change)
        .unwrap();
    assert!(saved.problem.is_none() && saved.detail.is_some());
    let sent = zephyr.written("/testcases/SHOP-T1");
    assert_eq!(sent["name"], "Pay by card");
    assert_eq!(sent["objective"], "Cards <b>work</b>");
    assert_eq!(sent["precondition"], "One<br>Two");
    assert_eq!(sent["priority"], json!({ "id": 51 }));
    assert_eq!(sent["folder"], Value::Null);
    assert_eq!(sent["customFields"], json!({ "Team": "Web" }));
    assert_eq!(sent["estimatedTime"], 60_000);
    assert_eq!(sent["owner"], json!({ "accountId": "robin" }));
    assert!(sent.get("createdOn").is_none() && sent.get("links").is_none());
    assert_eq!(bodies(&zephyr), 1);
}

#[test]
fn nothing_is_sent_when_nothing_changed_or_someone_else_was_first() {
    let zephyr = written_case();
    let client = zephyr.client();
    let revision = client.entry("SHOP-T1").unwrap().revision;
    let same = CaseChange {
        name: Some("Case 1".into()),
        folder: Some(8),
        steps: Some(vec![
            draft(Some(0), "See [picture]", ""),
            draft(Some(1), "", ""),
            draft(Some(2), "Pay", "Paid"),
        ]),
        ..CaseChange::default()
    };
    client.save_case("SHOP-T1", &revision, &same).unwrap();
    let error = client
        .save_case("SHOP-T1", "older", &CaseChange::default())
        .err()
        .unwrap();
    assert!(error.message.contains("while you were editing"));
    // Text with formatting can't be written over, whatever the form allowed.
    for lost in [
        CaseChange {
            name: Some("New".into()),
            objective: Some("Other".into()),
            ..CaseChange::default()
        },
        CaseChange {
            name: Some("New".into()),
            steps: Some(vec![draft(Some(0), "Other", "")]),
            ..CaseChange::default()
        },
    ] {
        assert!(client.save_case("SHOP-T1", &revision, &lost).is_err());
    }
    assert_eq!(bodies(&zephyr), 0);
}

#[test]
fn steps_are_added_to_the_end_or_replaced_with_the_rest_intact() {
    let path = "/testcases/SHOP-T1/teststeps";
    let zephyr = written_case();
    let client = zephyr.client();
    let revision = client.entry("SHOP-T1").unwrap().revision;
    let mut steps = vec![
        draft(Some(0), "See [picture]", ""),
        draft(Some(1), "", ""),
        draft(Some(2), "Pay", "Paid"),
        draft(None, "Leave <now>", ""),
    ];
    let save = |steps: &[StepDraft]| {
        client.save_case(
            "SHOP-T1",
            &revision,
            &CaseChange {
                steps: Some(steps.to_vec()),
                ..CaseChange::default()
            },
        )
    };
    save(&steps).unwrap();
    assert_eq!(
        zephyr.written(path),
        json!({ "mode": "APPEND", "items": [{ "inline": {
            "description": "Leave &lt;now&gt;", "testData": "", "expectedResult": "" } }] })
    );
    steps.swap(0, 2);
    save(&steps[..3]).unwrap();
    assert_eq!(
        zephyr.written(path),
        json!({ "mode": "OVERWRITE", "items": [
            { "inline": { "description": "Pay", "expectedResult": "Paid" } },
            { "testCase": { "testCaseKey": "SHOP-T5" } },
            { "inline": { "description": "See <img src=\"x\">", "customFields": { "a": 1 } } },
        ]})
    );
    let sent = bodies(&zephyr);
    assert!(save(&[]).is_err());
    assert!(save(&[draft(Some(2), "Pay", "Paid"), draft(Some(2), "Pay", "Paid")]).is_err());
    assert!(save(&vec![draft(None, "x", ""); 101]).is_err());
    assert_eq!(bodies(&zephyr), sent);
}

#[test]
fn a_half_saved_test_case_says_which_half() {
    let zephyr = written_case();
    lock(&zephyr.replies).insert(
        "POST /testcases/SHOP-T1/teststeps".into(),
        [(400, json!({ "message": "Step field is required" }))].into(),
    );
    let client = zephyr.client();
    let revision = client.entry("SHOP-T1").unwrap().revision;
    let mut change = CaseChange {
        name: Some("New".into()),
        steps: Some(vec![draft(Some(2), "Pay", "Paid")]),
        ..CaseChange::default()
    };
    let saved = client.save_case("SHOP-T1", &revision, &change).unwrap();
    let problem = saved.problem.unwrap();
    assert!(problem.contains("details were saved") && problem.contains("Step field is required"));
    change.name = None;
    assert!(client.save_case("SHOP-T1", &revision, &change).is_err());
}

#[test]
fn a_script_opens_and_is_saved_in_its_own_format() {
    let zephyr = shelf()
        .reply("/testcases/SHOP-T1", 200, case(1, None))
        .reply("/testcases/SHOP-T1/teststeps", 422, Value::Null)
        .reply(
            "/testcases/SHOP-T1/testscript",
            200,
            json!({ "type": "bdd", "text": "Given <a> card" }),
        )
        .reply(RUNS, 200, page_of(vec![]))
        .reply(
            "POST /testcases/SHOP-T1/testscript",
            201,
            json!({ "id": 1 }),
        );
    let client = zephyr.client();
    let test = client.entry("SHOP-T1").unwrap();
    assert_eq!(test.script.as_deref(), Some("Given <a> card"));
    assert!(test.locked.is_empty());
    let change = CaseChange {
        script: Some("Given <b> cards\nThen pay".into()),
        ..CaseChange::default()
    };
    client
        .save_case("SHOP-T1", &test.revision, &change)
        .unwrap();
    assert_eq!(
        zephyr.written("/testcases/SHOP-T1/testscript"),
        json!({ "type": "bdd", "text": "Given <b> cards\nThen pay" })
    );
    // Steps would silently remove the script.
    let steps = CaseChange {
        steps: Some(vec![draft(None, "x", "")]),
        ..CaseChange::default()
    };
    assert!(client.save_case("SHOP-T1", &test.revision, &steps).is_err());
}

/// `shelf`, with the state names in the order this form asks for them.
fn new_case() -> FakeZephyr {
    let zephyr = written_case();
    lock(&zephyr.replies).insert(
        "/statuses".into(),
        [(200, page_of(vec![json!({ "id": 40, "name": "Approved" })]))].into(),
    );
    zephyr.reply("POST /testcases", 201, json!({ "id": 1, "key": "SHOP-T1" }))
}

#[test]
fn a_new_test_case_is_mine_and_gets_its_steps() {
    let zephyr = new_case();
    let change = CaseChange {
        name: Some("Pay later".into()),
        objective: Some("A & B".into()),
        state: Some(40),
        priority: Some(50),
        folder: Some(8),
        steps: Some(vec![draft(None, "Pay", "Paid")]),
        ..CaseChange::default()
    };
    let saved = zephyr.client().create_case("SHOP", &change).unwrap();
    assert_eq!((saved.key.as_str(), saved.problem), ("SHOP-T1", None));
    assert_eq!(
        zephyr.written("/testcases"),
        json!({
            "projectKey": "SHOP", "name": "Pay later", "ownerId": "me-1", "objective": "A &amp; B",
            "statusName": "Approved", "priorityName": "High", "folderId": 8
        })
    );
    assert_eq!(
        zephyr.written("/testcases/SHOP-T1/teststeps")["mode"],
        "OVERWRITE"
    );

    let count = bodies(&zephyr);
    let unknown = CaseChange {
        state: Some(99),
        ..change.clone()
    };
    assert!(zephyr.client().create_case("SHOP", &unknown).is_err());
    let nameless = CaseChange {
        name: Some(" ".into()),
        ..change
    };
    assert!(zephyr.client().create_case("SHOP", &nameless).is_err());
    assert_eq!(bodies(&zephyr), count);
}

#[test]
fn a_new_test_case_is_never_made_twice() {
    let change = CaseChange {
        name: Some("Pay later".into()),
        steps: Some(vec![draft(None, "Pay", "")]),
        ..CaseChange::default()
    };
    let zephyr = new_case();
    lock(&zephyr.replies).insert(
        "POST /testcases/SHOP-T1/teststeps".into(),
        [(500, Value::Null)].into(),
    );
    let saved = zephyr.client().create_case("SHOP", &change).unwrap();
    assert!(saved.problem.unwrap().contains("SHOP-T1 was created"));

    for answer in [(503, Value::Null), (201, json!({}))] {
        let zephyr = new_case();
        lock(&zephyr.replies).insert("POST /testcases".into(), [answer].into());
        let error = zephyr.client().create_case("SHOP", &change).err().unwrap();
        assert_eq!(error.kind, ErrorKind::Unconfirmed);
        assert!(error.message.contains("may have been saved"));
        assert_eq!(bodies(&zephyr), 1);
    }
}

#[test]
fn a_new_cycle_is_shown_at_once_and_filled_with_tests() {
    let zephyr = shop()
        .reply(
            "POST /testcycles",
            201,
            json!({ "id": 8, "key": "SHOP-R8" }),
        )
        .reply("POST /testexecutions", 201, json!({ "id": 40 }));
    let client = zephyr.client();
    let cycle = |start: &str, end: &str| CycleDraft {
        project: "SHOP".into(),
        name: "Release 13".into(),
        description: String::new(),
        start: Some(start.into()),
        end: Some(end.into()),
        folder: None,
    };
    let made = client
        .create_cycle(&cycle(
            "2027-01-04T00:00:00.000-05:00",
            "2027-01-08T12:00:00Z",
        ))
        .unwrap();
    assert!(made.owned);
    assert_eq!(made.key, "SHOP-R8");
    assert_eq!(
        zephyr.written("/testcycles"),
        json!({
            "projectKey": "SHOP", "name": "Release 13", "ownerId": "me-1",
            "plannedStartDate": "2027-01-04T05:00:00Z", "plannedEndDate": "2027-01-08T12:00:00Z"
        })
    );
    assert!(client
        .create_cycle(&cycle("2027-01-08T00:00:00Z", "2027-01-04T00:00:00Z"))
        .is_err());

    client.plan("SHOP-R8", "SHOP-T1", true).unwrap();
    assert_eq!(
        zephyr.written("/testexecutions"),
        json!({
            "projectKey": "SHOP", "testCaseKey": "SHOP-T1", "testCycleKey": "SHOP-R8",
            "statusName": "Not Executed", "assignedToId": "me-1", "automated": false
        })
    );
    assert!(client.plan("SHOP-R8", "APP-T1", true).is_err());
}

#[test]
fn a_run_is_logged_for_the_time_it_happened() {
    let zephyr = shop_test().reply("POST /testexecutions", 201, json!({ "id": 21 }));
    let client = zephyr.client();
    let log = |status, ended: Option<String>| RunDraft {
        case: "SHOP-T1".into(),
        cycle: "SHOP-R7".into(),
        status,
        comment: "Slow & steady".into(),
        ended,
    };
    let yesterday = time(-86_400);
    let test = client.log_run(&log(3, Some(yesterday.clone()))).unwrap();
    assert_eq!(test.test.id, "21");
    assert_eq!(
        zephyr.written("/testexecutions"),
        json!({
            "projectKey": "SHOP", "testCaseKey": "SHOP-T1", "testCycleKey": "SHOP-R7",
            "statusName": "Fail", "executedById": "me-1", "assignedToId": "me-1",
            "automated": false, "actualEndDate": yesterday, "comment": "Slow &amp; steady"
        })
    );
    let count = bodies(&zephyr);
    assert!(client.log_run(&log(1, None)).is_err());
    assert!(client.log_run(&log(5, None)).is_err());
    assert!(client.log_run(&log(2, Some(time(86_400)))).is_err());
    assert_eq!(bodies(&zephyr), count);
}

#[test]
fn recent_runs_are_everyones_and_newest_first() {
    let mut old = run(23, 3, 2, "me-1");
    old["actualEndDate"] = json!(time(-30 * 86_400));
    let mut newest = run(24, 4, 3, "robin");
    newest["actualEndDate"] = json!(time(-60));
    let zephyr = shop().reply(
        RUNS,
        200,
        page_of(vec![
            run(21, 1, 1, "me-1"),
            run(22, 2, 2, "robin"),
            old,
            newest,
        ]),
    );
    let client = zephyr.client();
    let list = client.recent(&["SHOP".into()]).unwrap();
    let shown: Vec<_> = list.tests.iter().map(|test| test.id.as_str()).collect();
    assert_eq!(shown, ["24", "22"]);
    assert_eq!(list.days, Some(14));
}

#[test]
fn pictures_are_found_and_named() {
    let html = r#"Typed [picture] <img src="https://d1.cloudfront.net/a/0a1b2c3d-11aa-22bb-33cc-0a1b2c3d4e5f-1735550000000-Log+in%20page.png?a=1&amp;b=2" width="320" height=180px><br/>
        <IMG alt='The "basket"' src=../rest/7 /><img>"#;
    let found = text::plain(html);
    assert!(found.formatted);
    assert_eq!(found.text.matches("[picture]").count(), 4);
    let [first, second, third] = &found.pictures[..] else {
        panic!("three pictures")
    };
    assert_eq!((first.at, second.at, third.at), (1, 2, 3));
    assert_eq!(first.name, "Log in page.png");
    assert!(first.src.ends_with(".png?a=1&b=2"));
    assert_eq!((first.width, first.height), (Some(320), Some(180)));
    assert_eq!(
        (&*second.src, &*second.name),
        ("../rest/7", "The \"basket\"")
    );
    assert_eq!((&*third.src, &*third.name), ("", "Picture"));
    // The same picture with another signature is no change.
    let signed = |by: &str| format!("<img src='https://x.cloudfront.net/a.png?Signature={by}'>");
    assert_eq!(text::steady(&signed("1")), text::steady(&signed("2")));
    assert!(text::expires(&signed("1")) && !text::expires(html));
}

#[test]
fn the_key_only_goes_to_zephyr() {
    let zephyr = FakeZephyr::default()
        .reply("/testcases/SHOP-T1/attachments/12", 200, json!(1))
        .reply("/testcases/SHOP-T1/attachments/13", 403, Value::Null);
    let client = zephyr.client();
    let api = "https://api.zephyrscale.smartbear.com/v2/testcases/SHOP-T1/attachments";
    let site = "https://example-team.atlassian.net";
    assert_eq!(client.picture("data:image/png;base64,aGk=").unwrap(), b"hi");
    assert_eq!(client.picture(&format!("{api}/12")).unwrap(), b"1");
    for own in [
        format!("{site}/secure/attachment/55/login.png"),
        "/rest/api/3/attachment/content/55".into(),
    ] {
        assert_eq!(client.picture(&own).unwrap(), b"jira 55");
    }
    let stored = "https://d1.cloudfront.net/a.png";
    assert_eq!(client.picture(stored).unwrap(), b"open");
    let asked = lock(&zephyr.sent).len();
    for refused in [
        "https://d1.cloudfront.net/private.png",
        "https://example.com/a.png",
        "https://notcloudfront.net/a.png",
        "http://d1.cloudfront.net/a.png",
        "https://d1.cloudfront.net:8443/a.png",
        "https://127.0.0.1/a.png",
        "file:///etc/passwd",
        "data:text/html;base64,aGk=",
        "../rest/tests/1.0/attachment/image/7",
        "",
    ] {
        let error = client.picture(refused).unwrap_err();
        assert!(error.message.contains("in Jira"), "{refused}");
    }
    assert_eq!(lock(&zephyr.sent).len(), asked);
    assert_eq!(lock(&zephyr.opened).len(), 2);
    assert!(client.picture(&format!("{api}/13")).is_err());
    // Anything else on that server is not a file, and is asked for without the key.
    client.picture(&format!("{api}/../../../projects")).unwrap();
    assert_eq!(lock(&zephyr.sent).len(), asked + 1);
}

fn case_with_picture(src: &str) -> FakeZephyr {
    let steps = json!([
        { "inline": { "description": "Open", "expectedResult": format!("Shown: <img src=\"{src}\">") } },
        { "inline": { "description": "Pay" } },
    ]);
    let zephyr = written_case();
    lock(&zephyr.replies).insert(
        "/testcases/SHOP-T1/teststeps".into(),
        VecDeque::from([(200, json!({ "values": steps, "isLast": true }))]),
    );
    zephyr
}

#[test]
fn editing_a_step_keeps_the_pictures_of_the_others() {
    let edit = |zephyr: &FakeZephyr| {
        let client = zephyr.client();
        let before = client.entry("SHOP-T1").unwrap();
        assert_eq!(before.steps[0].pictures["expected"][0].name, "login.png");
        client.save_case(
            "SHOP-T1",
            &before.revision,
            &CaseChange {
                steps: Some(vec![
                    draft(Some(0), "Open", "Shown: [picture]"),
                    draft(Some(1), "Pay now", ""),
                ]),
                ..CaseChange::default()
            },
        )
    };
    let src = "https://d1.cloudfront.net/login.png";
    let zephyr = case_with_picture(src);
    edit(&zephyr).unwrap();
    let sent = zephyr.written("/testcases/SHOP-T1/teststeps");
    assert_eq!(
        sent["items"][0]["inline"]["expectedResult"],
        format!("Shown: <img src=\"{src}\">")
    );
    // An address that stops working must not become the only one Zephyr has.
    let zephyr = case_with_picture(&format!("{src}?Expires=1&amp;Signature=a"));
    let error = edit(&zephyr).err().unwrap();
    assert!(error.message.contains("could be lost"));
    assert_eq!(bodies(&zephyr), 0);
}
