use super::super::{http::Response, Connection, Host, Transport};
use super::*;
use std::collections::VecDeque;

const NOW: i64 = 1_798_639_200_000; // 2026-12-30T14:00:00Z

struct Replies(Mutex<VecDeque<(u16, Value)>>, Mutex<Vec<(String, Value)>>);
impl Transport for Replies {
    fn send(&self, _: &Host, _: Option<&Connection>, request: Request) -> Result<Response> {
        let sent = (request.path, request.json.unwrap_or_default());
        self.1.lock().unwrap().push(sent);
        let (status, body) = self.0.lock().unwrap().pop_front().expect("a reply");
        Ok(Response {
            status,
            auth_failed: false,
            location: None,
            body: body.to_string().into_bytes(),
        })
    }
}
fn replies(all: Vec<(u16, Value)>) -> Replies {
    Replies(Mutex::new(all.into()), Mutex::default())
}
fn client(http: &Replies) -> Client<'_> {
    Client {
        http,
        connection: Connection {
            site: "example-team.atlassian.net".into(),
            cloud_id: None,
            email: "sam@example.test".into(),
            token: "fixture-token".into(),
            account_id: "me-1".into(),
            name: "Sam Example".into(),
        },
    }
}
fn at(minute: u32) -> String {
    format!("2026-12-30T08:{minute:02}:00.000-0500")
}
fn who(id: &str) -> Value {
    json!({ "accountId": id, "displayName": if id == "me-1" { "Sam Example" } else { "Priya Nair" } })
}
fn moved(id: &str, minute: u32, field: &str, to: &str) -> Value {
    json!({ "author": who(id), "created": at(minute),
        "items": [{ "field": "Rank", "toString": "Ranked higher" },
            { "field": field, "fieldId": field, "to": to, "toString": to }] })
}
fn said(id: &str, minute: u32, body: Value) -> Value {
    json!({ "author": who(id), "created": at(minute),
        "body": { "type": "doc", "content": [{ "type": "paragraph", "content": body }] } })
}
fn issue(key: &str, minute: u32, histories: Value) -> Value {
    json!({ "key": key, "fields": { "summary": "Checkout fails", "updated": at(minute) },
        "changelog": { "histories": histories } })
}
fn hello() -> Value {
    json!([{ "type": "text", "text": "Can you look, " },
        { "type": "mention", "attrs": { "id": "me-1", "text": "@Sam Example" } },
        { "type": "hardBreak" }, { "type": "text", "text": "today?" }])
}

#[test]
fn tells_what_others_did_and_not_the_person_themselves() {
    let jira = replies(vec![
        (
            200,
            json!({ "issues": [
                issue("SHOP-1", 55, json!([moved("p", 55, "status", "In Review"), moved("p", 20, "status", "To Do")])),
                issue("SHOP-2", 54, json!([moved("me-1", 54, "status", "Done")])),
                issue("SHOP-3", 53, json!([moved("p", 53, "timespent", "60")])),
                issue("SHOP-4", 52, json!([moved("p", 52, "assignee", "me-1")])),
            ]}),
        ),
        (
            200,
            json!({ "comments": [said("p", 50, hello()), said("me-1", 51, hello())] }),
        ),
        (200, json!({ "comments": [] })),
        (200, json!({ "comments": [] })),
        (404, json!({})),
    ]);
    let since = NOW - 20 * 60_000;
    let (news, told) = client(&jira).news(since, NOW, &HashMap::new()).unwrap();
    let texts: Vec<_> = news
        .iter()
        .map(|n| (n.key.as_str(), n.text.as_str()))
        .collect();
    assert_eq!(
        texts,
        [
            (
                "SHOP-1",
                "Priya Nair mentioned you: Can you look, @Sam Example today? (and 1 more)"
            ),
            ("SHOP-4", "Priya Nair assigned this to you"),
        ]
    );
    assert_eq!(told.len(), 4);
    let sent = jira.1.lock().unwrap();
    assert!(sent[0].1["jql"]
        .as_str()
        .unwrap()
        .contains("updated >= \"-21m\""));
}

#[test]
fn tells_the_same_news_only_once() {
    let page = || {
        (
            200,
            json!({ "issues": [issue("SHOP-1", 55, json!([moved("p", 55, "priority", "High")]))] }),
        )
    };
    let none = || (200, json!({ "comments": [] }));
    // The second check needs no comments, as the ticket is as it was.
    let jira = replies(vec![page(), none(), page()]);
    let since = NOW - 20 * 60_000;
    let (news, told) = client(&jira).news(since, NOW, &HashMap::new()).unwrap();
    assert_eq!(news[0].text, "Priya Nair changed the priority to High");
    let (news, told) = client(&jira).news(since, NOW, &told).unwrap();
    assert!(news.is_empty());
    let jira = replies(vec![
        (
            200,
            json!({ "issues": [issue("SHOP-1", 58, json!([moved("p", 55, "priority", "High")]))] }),
        ),
        (
            200,
            json!({ "comments": [said("p", 58, json!([{ "type": "text", "text": "Done" }]))] }),
        ),
    ]);
    let (news, _) = client(&jira).news(since, NOW, &told).unwrap();
    assert_eq!(news[0].text, "Priya Nair: Done");
}

#[test]
fn a_failed_check_loses_nothing() {
    let jira = replies(vec![
        (200, json!({ "issues": [issue("SHOP-1", 55, json!([]))] })),
        (500, json!({})),
    ]);
    assert!(client(&jira).news(0, NOW, &HashMap::new()).is_err());
}

#[test]
fn says_when_a_date_or_release_changed() {
    let say = |field: &str, to: Option<&str>| {
        change(&json!({ "field": field, "to": to, "toString": to }), "me-1").map(|c| c.1)
    };
    assert_eq!(
        say("duedate", Some("2027-01-04")).unwrap(),
        "set the due date to Jan 4"
    );
    assert_eq!(say("duedate", None).unwrap(), "removed the due date");
    assert_eq!(
        say("Sprint", Some("Sprint 4, Sprint 5")).unwrap(),
        "moved this to Sprint 5"
    );
    assert_eq!(say("RemoteIssueLink", Some("x")), None);
}

#[test]
fn remembers_the_choice_and_forgets_news_from_before_it() {
    let folder = std::env::temp_dir().join(format!("inlark-alerts-{}", std::process::id()));
    let alerts = Alerts::new(&folder);
    alerts.set(true, 5, "site me-1".into(), NOW).unwrap();
    let asked = alerts.lock().clone();
    assert_eq!(since(&asked, NOW + 60_000), NOW);
    let told = HashMap::from([("SHOP-1".to_owned(), NOW)]);
    assert!(alerts.finish(&asked, NOW + 600_000, told.clone()));

    let again = Alerts::new(&folder);
    let saved = again.lock().clone();
    assert!(saved.on && saved.every == 5 && saved.told == told);
    assert_eq!(since(&saved, NOW + 600_000), NOW + 300_000);
    // A week away.
    assert_eq!(since(&saved, NOW + 7 * LOOK_BACK), NOW + 6 * LOOK_BACK);

    // Someone else signs in while a check for the first account still runs.
    again
        .set(true, 5, "site other".into(), NOW + 900_000)
        .unwrap();
    assert!(!again.finish(&saved, NOW + 900_000, HashMap::new()));
    assert_eq!(again.lock().start, NOW + 900_000);
    assert!(again.lock().told.is_empty());
    fs::remove_dir_all(folder).unwrap();
}

#[test]
fn a_comment_becomes_one_plain_line() {
    let body = json!({ "type": "doc", "content": [
        { "type": "paragraph", "content": [{ "type": "text", "text": "See " },
            { "type": "inlineCard", "attrs": { "url": "https://example-team.atlassian.net/browse/SHOP-9" } }] },
        { "type": "mediaSingle", "content": [{ "type": "media", "attrs": {} }] },
        { "type": "bulletList", "content": [{ "type": "listItem", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "one" }] }] }] },
    ]});
    assert_eq!(plain(&body), "See SHOP-9 one");
    assert_eq!(
        plain(&json!({ "type": "doc", "content": [{ "type": "mediaSingle" }] })),
        ""
    );
    assert_eq!(shorten(&"é".repeat(400)).chars().count(), BODY_LIMIT + 1);
}

#[test]
fn a_failing_connection_is_asked_less_often_until_there_is_a_new_sign_in() {
    let folder = std::env::temp_dir().join(format!("inlark-alerts-due-{}", std::process::id()));
    let alerts = std::sync::Arc::new(Alerts::new(&folder));
    alerts.set(true, 1, "site me-1".into(), NOW).unwrap();
    let last = Instant::now().checked_sub(Duration::from_secs(70)).unwrap();
    // One minute is over, so a check is due at once.
    alerts.due(last, Some(last));
    alerts.failures.store(3, Ordering::Relaxed);
    let (send, due) = std::sync::mpsc::channel();
    let waiting = alerts.clone();
    std::thread::spawn(move || {
        waiting.due(last, Some(last));
        send.send(()).unwrap();
    });
    assert!(due.recv_timeout(Duration::from_millis(300)).is_err());
    alerts.signed_in();
    due.recv_timeout(Duration::from_secs(20)).unwrap();
    fs::remove_dir_all(folder).unwrap();
}
