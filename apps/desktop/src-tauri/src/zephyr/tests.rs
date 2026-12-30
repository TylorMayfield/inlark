use super::{http::Response, *};
use std::collections::VecDeque;

type Sent = (Region, String, Vec<(&'static str, String)>, Option<Value>);

/// Answers by address, so tests don't depend on the order of unrelated requests.
#[derive(Default)]
struct FakeZephyr {
    sent: Mutex<Vec<Sent>>,
    replies: Mutex<HashMap<String, VecDeque<(u16, Value)>>>,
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
