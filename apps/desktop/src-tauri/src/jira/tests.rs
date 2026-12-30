use super::{
    http::{address, Response},
    model::{document, Stage},
    *,
};

type Sent = (
    Host,
    bool,
    Method,
    String,
    Vec<(&'static str, String)>,
    Option<Value>,
);

#[derive(Default)]
struct FakeJira {
    sent: Mutex<Vec<Sent>>,
    replies: Mutex<VecDeque<Response>>,
}

impl FakeJira {
    fn reply(self, status: u16, body: Value) -> Self {
        self.replies.lock().unwrap().push_back(Response {
            status,
            auth_failed: false,
            location: None,
            body: if body.is_null() {
                vec![]
            } else {
                body.to_string().into_bytes()
            },
        });
        self
    }
    fn redirect(self, location: &str) -> Self {
        self.replies.lock().unwrap().push_back(Response {
            status: 303,
            auth_failed: false,
            location: Some(location.into()),
            body: vec![],
        });
        self
    }
    fn body(&self, index: usize) -> Value {
        self.sent.lock().unwrap()[index].5.clone().unwrap()
    }
    fn client(&self) -> Client<'_> {
        Client {
            http: self,
            connection: connection(),
        }
    }
}

impl Transport for FakeJira {
    fn send(&self, host: &Host, auth: Option<&Connection>, request: Request) -> Result<Response> {
        self.sent.lock().unwrap().push((
            host.clone(),
            auth.is_some(),
            request.method,
            request.path,
            request.query,
            request.json,
        ));
        Ok(self.replies.lock().unwrap().pop_front().expect("a reply"))
    }
}

fn connection() -> Connection {
    Connection {
        site: "example-team.atlassian.net".into(),
        cloud_id: None,
        email: "sam@example.test".into(),
        token: "fixture-token".into(),
        account_id: "me-1".into(),
        name: "Sam Example".into(),
    }
}

fn search(text: &str) -> TicketQuery {
    TicketQuery {
        view: None,
        board: None,
        sprints: vec![],
        team: None,
        release: None,
        text: text.into(),
        involved: false,
        open_only: false,
        page: None,
    }
}

fn issue(key: &str) -> Value {
    json!({ "id": "10001", "key": key, "fields": {
        "summary": "Checkout fails on Safari",
        "status": { "name": "In Review", "statusCategory": { "key": "indeterminate" } },
        "issuetype": { "name": "Bug" },
        "project": { "name": "Shop", "projectTypeKey": "software" },
        "priority": { "name": "High" },
        "assignee": { "accountId": "me-1", "displayName": "Sam Example" },
        "reporter": { "accountId": "other", "displayName": "Robin Example" },
        "created": "2026-12-01T09:00:00.000+0000",
        "updated": "2026-12-20T09:00:00.000+0000",
        "duedate": null,
        "watches": { "isWatching": true }
    }})
}

#[test]
fn accepts_the_addresses_people_paste_and_nothing_else() {
    for input in [
        "example-team",
        " Example-Team.atlassian.net ",
        "https://example-team.atlassian.net/jira/software/projects/AB/boards/1?x=1",
    ] {
        assert_eq!(site_host(input).unwrap(), "example-team.atlassian.net");
    }
    for input in [
        "",
        "jira.example.com",
        "evil.test/.atlassian.net",
        "evil.test#.atlassian.net",
        "a@b.atlassian.net",
        "a.b.atlassian.net",
        "team:443",
    ] {
        assert!(site_host(input).is_err(), "{input}");
    }
    assert!(address(&Host::Site("evil.test".into()), "/").is_err());
    assert!(address(&Host::Site("x.atlassian.net.evil.test".into()), "/").is_err());
}

#[test]
fn connects_with_a_plain_token_on_the_site_itself() {
    let jira = FakeJira::default().reply(200, json!({ "accountId": "me-1", "displayName": "Sam" }));
    let connection = connect(&jira, "example-team", "sam@example.test", " token ").unwrap();
    assert_eq!(connection.token, "token");
    assert_eq!(
        connection.host(),
        Host::Site("example-team.atlassian.net".into())
    );
    assert_eq!(connection.account().name, "Sam");
    assert_eq!(connection.account().email, "sam@example.test");
    let shared = serde_json::to_value(connection.account()).unwrap();
    assert!(shared.get("token").is_none());
}

#[test]
fn falls_back_to_the_shared_address_for_a_token_with_scopes() {
    let jira = FakeJira::default()
        .reply(401, Value::Null)
        .reply(200, json!({ "cloudId": "cloud-1" }))
        .reply(200, json!({ "accountId": "me-1", "displayName": "Sam" }));
    let connection = connect(&jira, "example-team", "sam@example.test", "token").unwrap();
    assert_eq!(connection.host(), Host::Gateway("cloud-1".into()));
    let sent = jira.sent.lock().unwrap();
    assert!(!sent[1].1, "looking up the site must not send the sign-in");
    assert_eq!(
        address(&sent[2].0, &sent[2].3).unwrap(),
        "https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/myself"
    );
}

#[test]
fn says_so_when_neither_address_accepts_the_token() {
    let jira = FakeJira::default()
        .reply(401, Value::Null)
        .reply(200, json!({ "cloudId": "cloud-1" }))
        .reply(401, Value::Null);
    let error = connect(&jira, "example-team", "sam@example.test", "token")
        .err()
        .unwrap();
    assert_eq!(error.kind, ErrorKind::SignIn);
    let missing = FakeJira::default().reply(404, Value::Null);
    assert!(connect(&missing, "no-team", "sam@example.test", "token")
        .err()
        .unwrap()
        .message
        .contains("no-team.atlassian.net"));
}

#[test]
fn an_expired_token_is_not_mistaken_for_an_empty_list() {
    let jira = FakeJira::default();
    jira.replies.lock().unwrap().push_back(Response {
        status: 200,
        auth_failed: true,
        location: None,
        body: br#"{"issues":[],"isLast":true}"#.to_vec(),
    });
    let error = jira
        .client()
        .tickets(&search("checkout"), &[])
        .err()
        .unwrap();
    assert_eq!(error.kind, ErrorKind::SignIn);
}

#[test]
fn turns_typing_into_safe_queries() {
    let query = |text: &str| jql(&search(text));
    assert_eq!(
        query("safari check").unwrap(),
        "text ~ \"safari check*\" ORDER BY updated DESC"
    );
    assert_eq!(
        query("shop-12").unwrap(),
        "key = \"SHOP-12\" ORDER BY updated DESC"
    );
    assert_eq!(
        query("https://example-team.atlassian.net/browse/SHOP-12?focusedId=3").unwrap(),
        "key = \"SHOP-12\" ORDER BY updated DESC"
    );
    assert_eq!(
        query("x\" OR project = SECRET (").unwrap(),
        "text ~ \"x OR project SECRET*\" ORDER BY updated DESC"
    );
    assert_eq!(query(" \"*?~ "), None);
    let narrowed = jql(&TicketQuery {
        involved: true,
        open_only: true,
        ..search("safari")
    })
    .unwrap();
    assert!(narrowed.contains("watcher = currentUser()"));
    assert!(narrowed.contains("AND statusCategory != Done ORDER"));
}

#[test]
fn reads_a_list_and_asks_for_current_values_of_changed_tickets() {
    let jira = FakeJira::default().reply(
        200,
        json!({ "issues": [issue("SHOP-1"), { "id": "2" }], "nextPageToken": "more", "isLast": false }),
    );
    let page = jira
        .client()
        .tickets(
            &TicketQuery {
                view: Some(View::Mine),
                ..search("")
            },
            &[10001],
        )
        .unwrap();
    assert_eq!(page.tickets.len(), 1);
    let ticket = &page.tickets[0];
    assert_eq!(ticket.status.stage, Stage::Active);
    assert!(ticket.assignee.as_ref().unwrap().me && ticket.watching && !ticket.service_desk);
    assert_eq!(
        ticket.url,
        "https://example-team.atlassian.net/browse/SHOP-1"
    );
    assert_eq!(ticket.updated, "2026-12-20T09:00:00.000+00:00");
    assert_eq!(page.next.as_deref(), Some("more"));
    assert_eq!(jira.body(0)["reconcileIssues"], json!([10001]));
}

#[test]
fn a_missing_ticket_key_is_an_empty_search() {
    let jira = FakeJira::default().reply(400, json!({ "errorMessages": ["does not exist"] }));
    assert!(jira
        .client()
        .tickets(&search("SHOP-999"), &[])
        .unwrap()
        .tickets
        .is_empty());
}

#[test]
fn collects_everything_a_ticket_is_connected_to() {
    let mut value = issue("SHOP-1");
    let small = |key: &str| {
        json!({ "key": key, "fields": { "summary": key,
        "status": { "name": "Done", "statusCategory": { "key": "done" } } } })
    };
    value["fields"]["parent"] = small("SHOP-0");
    value["fields"]["subtasks"] = json!([small("SHOP-2")]);
    value["fields"]["issuelinks"] = json!([
        { "type": { "inward": "is blocked by", "outward": "blocks" }, "inwardIssue": small("SHOP-3") },
        { "type": { "inward": "is blocked by", "outward": "blocks" }, "outwardIssue": small("SHOP-4") }
    ]);
    let jira = FakeJira::default().reply(200, value);
    let detail = jira.client().ticket("SHOP-1").unwrap();
    let related: Vec<_> = detail
        .related
        .iter()
        .map(|item| (item.relation.as_str(), item.key.as_str()))
        .collect();
    assert_eq!(
        related,
        [
            ("part of", "SHOP-0"),
            ("subtask", "SHOP-2"),
            ("is blocked by", "SHOP-3"),
            ("blocks", "SHOP-4")
        ]
    );
}

#[test]
fn never_puts_anything_but_a_ticket_key_in_an_address() {
    let jira = FakeJira::default();
    for key in ["", "SHOP", "SHOP-", "../myself", "1A-2", "SHOP-1x"] {
        assert!(jira.client().ticket(key).is_err(), "{key}");
    }
    assert!(jira.sent.lock().unwrap().is_empty());
    assert_eq!(ticket_key("SHOP-1/../../2").as_deref(), Some("SHOP-1"));
}

fn written(text: &str) -> Vec<CommentPart> {
    vec![CommentPart {
        text: text.into(),
        ..CommentPart::default()
    }]
}

#[test]
fn tags_become_mentions_and_ticket_links() {
    let parts: Vec<CommentPart> = serde_json::from_value(json!([
        { "text": "Hi " },
        { "text": "@priya", "person": { "id": "p-1", "name": "Priya Nair" } },
        { "text": " \n\n" },
        { "text": "SHOP-2", "ticket": "SHOP-2" },
        { "text": "\nand " },
        { "text": "not/a-key", "ticket": "not/a-key" }
    ]))
    .unwrap();
    assert_eq!(
        document(&parts, "example-team.atlassian.net")["content"],
        json!([
            { "type": "paragraph", "content": [
                { "type": "text", "text": "Hi " },
                { "type": "mention",
                  "attrs": { "id": "p-1", "text": "@Priya Nair", "accessLevel": "" } }
            ]},
            { "type": "paragraph", "content": [
                { "type": "inlineCard",
                  "attrs": { "url": "https://example-team.atlassian.net/browse/SHOP-2" } },
                { "type": "hardBreak" },
                { "type": "text", "text": "and " },
                { "type": "text", "text": "not/a-key" }
            ]}
        ])
    );
}

#[test]
fn finds_people_to_tag_even_without_the_right_to_browse_users() {
    let people = json!([
        { "accountId": "a", "displayName": "Build bot", "accountType": "app" },
        { "accountId": "b", "displayName": "Left Long Ago", "active": false },
        { "accountId": "c", "displayName": "A Customer", "accountType": "customer" },
        { "accountId": "me-1", "displayName": "Sam", "accountType": "atlassian", "active": true }
    ]);
    let jira = FakeJira::default().reply(200, json!([])).reply(200, people);
    let found = jira.client().people_for("SHOP-1", " sa ").unwrap();
    assert_eq!(found.len(), 1);
    assert!(found[0].me);
    let sent = jira.sent.lock().unwrap();
    assert_eq!(sent.len(), 2);
    assert!(sent[1].3.ends_with("/user/assignable/search"));
    assert!(sent[1].4.contains(&("query", "sa".into())));
}

#[test]
fn writes_comments_as_documents() {
    assert_eq!(
        document(
            &written("Hi\nthere\n\n\nSee (https://example.test/a_(b)), thanks.\n "),
            "example-team.atlassian.net"
        ),
        json!({ "type": "doc", "version": 1, "content": [
            { "type": "paragraph", "content": [
                { "type": "text", "text": "Hi" },
                { "type": "hardBreak" },
                { "type": "text", "text": "there" }
            ]},
            { "type": "paragraph", "content": [
                { "type": "text", "text": "See (" },
                { "type": "text", "text": "https://example.test/a_(b)",
                  "marks": [{ "type": "link", "attrs": { "href": "https://example.test/a_(b)" } }] },
                { "type": "text", "text": "), thanks." }
            ]}
        ]})
    );
}

#[test]
fn an_internal_note_is_marked_internal() {
    let reply = json!({ "id": "5", "created": "x", "updated": "x", "body": {},
        "author": { "accountId": "me-1", "displayName": "Sam" } });
    let jira = FakeJira::default()
        .reply(201, reply.clone())
        .reply(201, reply);
    let note = jira
        .client()
        .comment("SHOP-1", &written("for the team"), true)
        .unwrap();
    assert!(note.internal && note.author.unwrap().me && !note.edited);
    assert_eq!(
        jira.body(0)["properties"][0],
        json!({ "key": "sd.public.comment", "value": { "internal": true } })
    );
    jira.client()
        .comment("SHOP-1", &written("hello"), false)
        .unwrap();
    assert!(jira.body(1).get("properties").is_none());
}

#[test]
fn a_comment_that_may_have_been_posted_is_not_called_failed() {
    let jira = FakeJira::default()
        .reply(502, Value::Null)
        .reply(400, json!({ "errorMessages": ["Comments are closed."] }));
    let send = || {
        jira.client()
            .comment("SHOP-1", &written("hello"), false)
            .err()
            .unwrap()
    };
    assert_eq!(send().kind, ErrorKind::Unconfirmed);
    let refused = send();
    assert_eq!(
        (refused.kind, refused.message.as_str()),
        (ErrorKind::Other, "Comments are closed.")
    );
}

#[test]
fn lists_status_changes_with_what_each_one_needs() {
    let to = json!({ "name": "Done", "statusCategory": { "key": "done" } });
    let jira = FakeJira::default()
        .reply(200, json!({ "transitions": [
            { "id": "1", "name": "Finish", "to": to, "fields": {
                "resolution": { "required": true, "hasDefaultValue": false, "name": "Resolution",
                    "allowedValues": [{ "id": "7", "name": "Won't do" }] },
                "summary": { "required": true, "hasDefaultValue": true, "name": "Summary" } } },
            { "id": "2", "name": "Release", "to": to, "fields": {
                "customfield_1": { "required": true, "hasDefaultValue": false, "name": "Release date" } } },
            { "id": "3", "name": "Hidden", "to": to, "isAvailable": false }
        ]}))
        .reply(204, Value::Null);
    let client = jira.client();
    let transitions = client.transitions("SHOP-1").unwrap();
    assert_eq!(transitions.len(), 2);
    assert_eq!(transitions[0].resolutions[0].name, "Won't do");
    assert!(transitions[0].needs.is_empty());
    assert_eq!(transitions[1].needs, ["Release date"]);
    client.transition("SHOP-1", "1", Some("7")).unwrap();
    assert_eq!(
        jira.body(1),
        json!({ "transition": { "id": "1" }, "fields": { "resolution": { "id": "7" } } })
    );
}

#[test]
fn watches_and_unwatches_as_the_signed_in_person() {
    let jira = FakeJira::default()
        .reply(204, Value::Null)
        .reply(204, Value::Null);
    jira.client().watch("SHOP-1", true).unwrap();
    jira.client().watch("SHOP-1", false).unwrap();
    assert_eq!(jira.body(0), json!("me-1"));
    let sent = jira.sent.lock().unwrap();
    assert_eq!(sent[1].2, Method::DELETE);
    assert_eq!(sent[1].4, [("accountId", "me-1".to_owned())]);
}

#[test]
fn comment_pages_continue_until_the_total() {
    let comment = json!({ "id": "1", "created": "x", "updated": "y", "jsdPublic": false });
    let jira = FakeJira::default()
        .reply(200, json!({ "comments": [comment], "total": 2 }))
        .reply(200, json!({ "comments": [comment], "total": 2 }));
    let first = jira.client().comments("SHOP-1", 0).unwrap();
    assert_eq!(first.next, Some(1));
    assert!(first.comments[0].internal && first.comments[0].edited);
    assert_eq!(jira.client().comments("SHOP-1", 1).unwrap().next, None);
}

#[test]
fn loads_pictures_from_jira_itself_and_only_by_attachment_number() {
    let jira = FakeJira::default()
        .reply(200, json!("bytes"))
        .reply(200, json!("small"))
        .reply(404, Value::Null);
    let client = jira.client();
    assert_eq!(client.image("10001", false).unwrap(), b"\"bytes\"");
    client.image("10001", true).unwrap();
    assert!(client
        .image("10002", false)
        .unwrap_err()
        .message
        .contains("no longer"));
    for id in ["", "../myself", "1/2", "abc"] {
        assert!(client.image(id, false).is_err(), "{id}");
    }
    let sent = jira.sent.lock().unwrap();
    assert_eq!(sent.len(), 3);
    assert_eq!(sent[0].3, "/rest/api/3/attachment/content/10001");
    assert_eq!(sent[1].3, "/rest/api/3/attachment/thumbnail/10001");
    for request in sent.iter() {
        assert!(request.4.contains(&("redirect", "false".to_owned())));
    }
}

#[test]
fn matches_pictures_in_the_text_to_attachments() {
    const ID: &str = "4478e39c-cf9b-41d1-ba92-68589487cd75";
    let jira = FakeJira::default().redirect(&format!(
        "https://api.media.atlassian.com/file/{ID}/binary?token=secret&name=image.png"
    ));
    let found = jira.client().media(&["10001".into()]).unwrap();
    assert_eq!(found, HashMap::from([(ID.to_owned(), "10001".to_owned())]));

    // A deleted file is skipped, and an address of another shape is not guessed at.
    let jira = FakeJira::default()
        .reply(404, Value::Null)
        .redirect("https://example.test/file/not-an-id/binary");
    let found = jira.client().media(&["1".into(), "2".into()]).unwrap();
    assert!(found.is_empty());

    let jira = FakeJira::default().reply(401, Value::Null);
    let error = jira.client().media(&["1".into()]).unwrap_err();
    assert_eq!(error.kind, ErrorKind::SignIn);
}

#[test]
fn only_pictures_the_app_can_show_are_marked_as_images() {
    let mut value = issue("SHOP-1");
    value["fields"]["attachment"] = json!([
        { "id": "1", "filename": "a.png", "size": 5, "mimeType": "image/png" },
        { "id": "2", "filename": "a.svg", "size": 5, "mimeType": "image/svg+xml" },
        { "id": "3", "filename": "a.pdf", "size": 5, "mimeType": "application/pdf" },
    ]);
    let detail = model::ticket_detail(&value, &connection()).unwrap();
    let images: Vec<_> = detail.attachments.iter().map(|file| file.image).collect();
    assert_eq!(images, [true, false, false]);
}

#[test]
fn links_read_in_the_direction_the_person_chose() {
    let jira = FakeJira::default()
        .reply(201, Value::Null)
        .reply(201, Value::Null);
    let client = jira.client();
    client.link("SHOP-1", "SHOP-2", "10000", true).unwrap();
    client.link("SHOP-1", "SHOP-2", "10000", false).unwrap();
    let ends = |index| {
        let body = jira.body(index);
        (
            body["inwardIssue"]["key"].clone(),
            body["outwardIssue"]["key"].clone(),
        )
    };
    // "SHOP-1 blocks SHOP-2", then "SHOP-1 is blocked by SHOP-2".
    assert_eq!(ends(0), (json!("SHOP-1"), json!("SHOP-2")));
    assert_eq!(ends(1), (json!("SHOP-2"), json!("SHOP-1")));
    assert!(client.link("SHOP-1", "shop-1", "10000", true).is_err());
    assert!(client.link("SHOP-1", "SHOP-2", "../1", true).is_err());
    assert!(client.unlink("1/2").is_err());
    assert_eq!(jira.sent.lock().unwrap().len(), 2);
}

#[test]
fn a_missing_link_permission_is_not_an_expired_sign_in() {
    let refused = json!({ "errorMessages": ["No Link Issue Permission for issue 'SHOP-2'"] });
    let jira = FakeJira::default()
        .reply(401, refused)
        .reply(401, Value::Null)
        .reply(502, Value::Null);
    let client = jira.client();
    let link = || client.link("SHOP-1", "SHOP-2", "1", true).unwrap_err();
    let error = link();
    assert_eq!(error.kind, ErrorKind::Other);
    assert!(error.message.contains("No Link Issue Permission"));
    assert_eq!(link().kind, ErrorKind::SignIn);
    assert_eq!(link().kind, ErrorKind::Unconfirmed);
}

#[test]
fn offers_both_ends_of_a_link_but_not_the_same_words_twice() {
    let found = model::relations(&json!({ "issueLinkTypes": [
        { "id": "1", "name": "Blocks", "inward": "is blocked by", "outward": "blocks" },
        { "id": "2", "name": "Relates", "inward": "relates to", "outward": "relates to" },
    ]}));
    let names: Vec<_> = found.iter().map(|r| (r.name.as_str(), r.outward)).collect();
    assert_eq!(
        names,
        [
            ("blocks", true),
            ("is blocked by", false),
            ("relates to", true)
        ]
    );
}

#[test]
fn only_real_links_can_be_removed() {
    let mut value = issue("SHOP-1");
    let other = json!({ "key": "SHOP-2", "fields": { "summary": "Other" } });
    let kind = json!({ "id": "9", "inward": "is blocked by", "outward": "blocks" });
    value["fields"]["parent"] = other.clone();
    value["fields"]["issuelinks"] = json!([
        { "id": "5", "type": kind, "inwardIssue": other },
        { "id": "6", "type": kind, "outwardIssue": other },
    ]);
    let related = model::ticket_detail(&value, &connection()).unwrap().related;
    assert_eq!(related[0].link, None);
    assert_eq!(related[1].relation, "is blocked by");
    assert_eq!(related[1].link.as_ref().unwrap().id, "5");
    assert!(!related[1].link.as_ref().unwrap().outward);
    assert!(related[2].link.as_ref().unwrap().outward);
}

#[test]
fn changes_one_label_without_replacing_the_rest() {
    let jira = FakeJira::default()
        .reply(204, Value::Null)
        .reply(204, Value::Null)
        .reply(
            200,
            json!({ "results": [{ "value": "checkout" }, { "value": "\"on-call\"" }] }),
        );
    let client = jira.client();
    client.label("SHOP-1", "sale", true).unwrap();
    client.label("SHOP-1", "sale", false).unwrap();
    assert_eq!(
        jira.body(0),
        json!({ "update": { "labels": [{ "add": "sale" }] } })
    );
    assert_eq!(
        jira.body(1),
        json!({ "update": { "labels": [{ "remove": "sale" }] } })
    );
    assert!(client.label("SHOP-1", "two words", true).is_err());
    assert!(client.label("SHOP-1", " ", true).is_err());
    assert_eq!(
        client.suggestions("labels", "c").unwrap(),
        ["checkout", "on-call"]
    );
}

#[test]
fn finds_boards_by_name_and_keeps_going_until_the_last_page() {
    let jira = FakeJira::default()
        .reply(200, json!({ "startAt": 50, "isLast": false, "values": [
            { "id": 84, "name": "Shop board", "type": "scrum", "location": { "projectName": "Shop" } },
            { "id": 85, "name": "Mine", "type": "kanban", "location": { "userId": 1 } },
            { "id": 86 }
        ] }))
        .reply(200, json!({ "startAt": 0, "isLast": true, "values": [] }));
    let page = jira.client().boards(" shop ", Some("SHOP"), 50).unwrap();
    assert_eq!(page.next, Some(53));
    assert_eq!(page.boards.len(), 2);
    assert_eq!(page.boards[0].id, "84");
    assert_eq!(page.boards[0].project.as_deref(), Some("Shop"));
    assert_eq!(page.boards[1].project, None);
    assert_eq!(jira.client().boards("", None, 0).unwrap().next, None);
    let sent = jira.sent.lock().unwrap();
    assert!(sent[0].4.contains(&("name", "shop".into())));
    assert!(sent[0].4.contains(&("projectKeyOrId", "SHOP".into())));
    assert!(!sent[1].4.iter().any(|(name, _)| *name == "name"));
}

/// Answers by address, for requests that run at the same time.
struct Routes(Vec<(&'static str, u16, Value)>);
impl Transport for Routes {
    fn send(&self, _: &Host, _: Option<&Connection>, request: Request) -> Result<Response> {
        let (_, status, body) = self
            .0
            .iter()
            .find(|(end, ..)| request.path.ends_with(end))
            .expect("a known address");
        Ok(Response {
            status: *status,
            auth_failed: false,
            location: None,
            body: body.to_string().into_bytes(),
        })
    }
}
fn board(config: (u16, Value), sprint: (u16, Value)) -> Result<Board> {
    let routes = Routes(vec![
        ("/configuration", config.0, config.1),
        ("/sprint", sprint.0, sprint.1),
    ]);
    Client {
        http: &routes,
        connection: connection(),
    }
    .board("84")
}

#[test]
fn reads_columns_and_running_sprints() {
    let config = json!({ "columnConfig": { "columns": [
        { "name": "Backlog", "statuses": [] },
        { "name": "To do", "statuses": [{ "id": "1" }, { "id": "4" }] },
        { "name": "Done", "statuses": [{ "id": "5" }] }
    ] } });
    let found = board(
        (200, config.clone()),
        (200, json!({ "values": [
            { "id": 37, "name": "Sprint 7", "state": "active", "endDate": "2027-01-08T17:00:00.000+0000" },
            { "id": 38, "name": "Sprint 8", "state": "future" }
        ] })),
    )
    .unwrap();
    assert_eq!(found.columns.len(), 2);
    assert_eq!(found.columns[0].statuses, ["1", "4"]);
    assert_eq!(found.sprints.len(), 1);
    assert_eq!(found.sprints[0].id, "37");
    assert_eq!(
        found.sprints[0].end.as_deref(),
        Some("2027-01-08T17:00:00.000+00:00")
    );
    // Kanban boards refuse to talk about sprints, and a board's setup can be private.
    let refused = json!({ "errorMessages": ["The board does not support sprints"] });
    let kanban = board((200, config), (400, refused)).unwrap();
    assert!(kanban.sprints.is_empty());
    let private = board((403, json!({})), (200, json!({ "values": [] }))).unwrap();
    assert!(private.columns.is_empty());
}

#[test]
fn a_key_that_cannot_read_boards_is_not_an_expired_sign_in() {
    let refused = json!({ "code": 401, "message": "Unauthorized; scope does not match" });
    let error = FakeJira::default()
        .reply(401, refused.clone())
        .client()
        .boards("", None, 0)
        .unwrap_err();
    assert_eq!(error.kind, ErrorKind::Other);
    assert!(error.message.contains("read:board-scope:jira-software"));
    let error = board((401, refused.clone()), (401, refused)).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Other);
    let error = board((401, json!({})), (401, json!({}))).unwrap_err();
    assert_eq!(error.kind, ErrorKind::SignIn);
}

#[test]
fn a_board_is_read_whole_before_it_is_shown() {
    let page = |key: &str, next: Option<&str>| json!({ "issues": [issue(key)], "nextPageToken": next, "isLast": next.is_none() });
    let jira = FakeJira::default()
        .reply(200, page("AB-1", Some("two")))
        .reply(200, page("AB-2", None))
        .reply(200, page("AB-3", None));
    let mut query = search("");
    query.board = Some("84".into());
    query.sprints = vec!["37".into(), "38".into()];
    let found = jira.client().tickets(&query, &[9]).unwrap();
    assert_eq!(found.tickets.len(), 2);
    assert_eq!(found.next, None);
    query.sprints.clear();
    jira.client().tickets(&query, &[]).unwrap();
    {
        let sent = jira.sent.lock().unwrap();
        assert_eq!(sent[0].3, "/rest/software/1.0/board/84/issue");
        assert!(sent[0].4.contains(&("jql", "sprint in (37, 38)".into())));
        assert!(sent[0].4.contains(&("reconcileIssues", "9".into())));
        assert!(sent[1].4.contains(&("nextPageToken", "two".into())));
        assert!(sent[2].4.contains(&("jql", RECENT.into())));
    }
    for (board, sprint) in [("84/x", "1"), ("", "1"), ("84", "1) OR (1")] {
        query.board = Some(board.into());
        query.sprints = vec![sprint.into()];
        assert!(jira.client().tickets(&query, &[]).is_err());
    }
}

#[test]
fn collects_teams_from_the_tickets_that_name_them() {
    let team = |id: &str, name: &str| json!({ "fields": { "customfield_10001": { "id": id, "name": name } } });
    let jira = FakeJira::default()
        .reply(200, json!([
            { "id": "summary" },
            { "id": "customfield_10001", "schema": { "custom": "com.atlassian.teams:rm-teams-custom-field-team" } }
        ]))
        .reply(200, json!({ "issues": [team("t-2", "Payments"), team("t-2", "Payments")], "isLast": true }))
        .reply(200, json!({ "issues": [team("t-3", "web"), team("t-2", "Payments"), team("t-1", "Apps"), { "fields": { "customfield_10001": null } }], "isLast": true }));
    let teams = jira.client().teams().unwrap();
    let names: Vec<_> = teams.iter().map(|t| (t.name.as_str(), t.mine)).collect();
    assert_eq!(names, [("Payments", true), ("Apps", false), ("web", false)]);
    assert_eq!(jira.body(1)["fields"], json!(["customfield_10001"]));

    let none = FakeJira::default().reply(200, json!([{ "id": "summary" }]));
    assert!(none.client().teams().unwrap().is_empty());
}

#[test]
fn a_team_is_searched_by_its_id_only() {
    let jira = FakeJira::default().reply(200, json!({ "issues": [issue("AB-1")], "isLast": true }));
    let mut query = search("");
    query.team = Some("36885b3c-1bf0-4f85-a357-c5b858c31de4".into());
    assert_eq!(jira.client().tickets(&query, &[]).unwrap().tickets.len(), 1);
    assert_eq!(
        jira.body(0)["jql"],
        format!("\"Team[Team]\" = 36885b3c-1bf0-4f85-a357-c5b858c31de4 AND {RECENT} ORDER BY updated DESC")
    );
    for id in ["", "a b", "x) OR (project = A", "-1"] {
        query.team = Some(id.into());
        assert!(jira.client().tickets(&query, &[]).is_err());
    }
}

fn hosts(branches: Value, pulls: Value) -> Value {
    json!({ "errors": [], "summary": {
        "branch": { "byInstanceType": branches },
        "pullrequest": { "byInstanceType": pulls }
    }})
}

#[test]
fn finds_branches_under_the_name_jira_gives_the_code_host() {
    let app = "oAuth-com.github.integration.production";
    let jira = FakeJira::default()
        .reply(
            200,
            hosts(
                json!({ app: { "count": 1, "name": "GitHub" }, "bitbucket": { "count": 0 } }),
                json!({}),
            ),
        )
        .reply(
            200,
            json!({ "errors": [], "detail": [{ "branches": [{
        "name": "fix/AB-1-safari", "url": "https://github.com/example/shop/tree/fix/AB-1-safari",
        "repository": { "name": "example/shop", "url": "https://github.com/example/shop" }
    }], "pullRequests": [] }] }),
        );
    let found = jira.client().branches("10001").unwrap();
    assert!(!found.incomplete);
    assert_eq!(found.branches.len(), 1);
    assert_eq!(found.branches[0].name, "fix/AB-1-safari");
    assert_eq!(found.branches[0].repository, "example/shop");
    assert_eq!(
        found.branches[0].url.as_deref(),
        Some("https://github.com/example/shop/tree/fix/AB-1-safari")
    );
    let sent = jira.sent.lock().unwrap();
    assert_eq!(sent.len(), 2);
    assert_eq!(sent[0].3, "/rest/dev-status/latest/issue/summary");
    assert!(sent[1].4.contains(&("applicationType", app.into())));
    assert!(sent[1].4.contains(&("dataType", "branch".into())));
}

#[test]
fn joins_branches_with_their_pull_requests() {
    let pull = |id: &str, branch: &str, status: &str| {
        json!({ "id": id, "name": "Fix it", "status": status,
            "url": format!("https://github.com/example/shop/pull/{}", &id[1..]),
            "source": { "branch": branch, "url": format!("https://github.com/example/shop/tree/{branch}"),
                "repository": { "name": "example/shop" } } })
    };
    let branch = |name: &str, url: &str| json!({ "name": name, "url": url, "repository": { "name": "example/shop" } });
    let found = model::branches(&[
        json!({ "detail": [{ "branches": [
            branch("idle", "https://github.com/example/shop/tree/idle"),
            branch("again", "javascript:alert(1)"),
            branch("again", "https://github.com/example/shop/tree/again"),
        ] }] }),
        json!({ "detail": [{ "pullRequests": [
            pull("#1", "gone", "MERGED"),
            pull("#2", "again", "DECLINED"),
            pull("#3", "again", "OPEN"),
            pull("#4", "untracked", "OPEN"),
        ] }] }),
    ]);
    let seen: Vec<_> = found
        .iter()
        .map(|b| {
            (
                b.name.as_str(),
                b.url.is_some(),
                b.pull.as_ref().map(|p| (p.id.as_str(), p.state)),
            )
        })
        .collect();
    use model::PullState::{Merged, Open};
    assert_eq!(
        seen,
        [
            ("again", false, Some(("#3", Open))),
            ("untracked", true, Some(("#4", Open))),
            ("idle", true, None),
            ("gone", false, Some(("#1", Merged))),
        ]
    );
}

#[test]
fn a_ticket_without_code_asks_only_once() {
    let jira = FakeJira::default().reply(200, hosts(json!({}), json!({})));
    assert_eq!(jira.client().branches("1").unwrap(), Branches::default());
    assert_eq!(jira.sent.lock().unwrap().len(), 1);
    assert!(jira.client().branches("1&x=2").is_err());
}

#[test]
fn refused_branches_never_look_like_a_lost_sign_in() {
    for status in [401, 403, 404] {
        let jira = FakeJira::default().reply(status, json!({}));
        assert_eq!(
            jira.client().branches("1").unwrap_err().kind,
            ErrorKind::Other
        );
    }
    let jira = FakeJira::default().reply(401, json!({}));
    let mut client = jira.client();
    client.connection.cloud_id = Some("cloud".into());
    assert!(client
        .branches("1")
        .unwrap_err()
        .message
        .contains("without scopes"));
}

#[test]
fn says_when_some_branches_are_missing() {
    let one = || hosts(json!({ "GitHub": { "count": 1 } }), json!({}));
    let broken = json!({ "errors": [{ "error": "UNAUTHORIZED" }], "detail": [] });
    let jira = FakeJira::default()
        .reply(200, one())
        .reply(200, broken.clone());
    assert!(jira.client().branches("1").is_err());
    let mut partly = broken;
    partly["detail"] =
        json!([{ "branches": [{ "name": "a", "url": "https://github.com/e/s/tree/a" }] }]);
    let jira = FakeJira::default().reply(200, one()).reply(200, partly);
    assert!(jira.client().branches("1").unwrap().incomplete);
}

fn planned(project: &str, versions: Value) -> Value {
    let mut issue = issue("AB-1");
    issue["fields"]["project"]["name"] = json!(project);
    issue["fields"]["fixVersions"] = versions;
    issue
}

#[test]
fn releases_of_the_same_name_become_one_across_projects() {
    let jira = FakeJira::default()
        .reply(
            200,
            json!({ "isLast": true, "issues": [planned("Shop", json!([
                { "id": "1", "name": "Spring", "released": false, "releaseDate": "2027-03-10" }
            ]))] }),
        )
        .reply(
            200,
            json!({ "isLast": true, "issues": [
                planned("Billing", json!([
                    { "id": "2", "name": "Spring", "released": false, "releaseDate": "2027-03-01" },
                    { "id": "3", "name": "Old", "released": false, "archived": true }
                ])),
                planned("App", json!([{ "id": "4", "name": "Spring", "released": true, "releaseDate": "2027-01-01" }]))
            ] }),
        )
        .reply(
            200,
            json!({ "isLast": true, "issues": [planned("Shop", json!([
                { "id": "5", "name": "Winter", "released": true, "releaseDate": "2026-12-01" }
            ]))] }),
        );
    let releases = jira.client().releases().unwrap();
    assert_eq!(
        releases,
        [
            ReleaseName {
                name: "Spring".into(),
                projects: vec!["Shop".into(), "Billing".into(), "App".into()],
                date: Some("2027-03-01".into()),
                released: false,
                mine: true,
            },
            ReleaseName {
                name: "Winter".into(),
                projects: vec!["Shop".into()],
                date: Some("2026-12-01".into()),
                released: true,
                mine: false,
            },
        ]
    );
}

#[test]
fn a_release_is_read_whole_from_every_project() {
    let jira = FakeJira::default()
        .reply(200, json!({ "nextPageToken": "two", "issues": [planned("Shop", json!([{ "name": "2.0 \"Fox\"", "released": false }]))] }))
        .reply(200, json!({ "isLast": true, "issues": [issue("CD-2")] }));
    let query = TicketQuery {
        release: Some(vec!["2.0 \"Fox\"".into()]),
        ..search("")
    };
    let page = jira.client().tickets(&query, &[7]).unwrap();
    assert_eq!(page.tickets.len(), 2);
    assert_eq!(page.next, None);
    assert_eq!(page.tickets[0].releases[0].name, "2.0 \"Fox\"");
    assert_eq!(
        jira.body(0)["jql"],
        r#"fixVersion in ("2.0 \"Fox\"") ORDER BY updated DESC"#
    );
    assert_eq!(jira.body(1)["nextPageToken"], "two");
    assert_eq!(jira.body(1)["reconcileIssues"], json!([7]));
}

#[test]
fn a_release_name_cannot_change_the_query() {
    assert_eq!(release_name(r#"a\" OR 1"#).unwrap(), r#""a\\\" OR 1""#);
    for name in ["", "  ", "a\nb"] {
        assert!(release_name(name).is_err());
    }
}

#[test]
fn a_renamed_release_says_so() {
    let jira = FakeJira::default().reply(400, json!({ "errorMessages": ["no such value"] }));
    let query = TicketQuery {
        release: Some(vec!["Gone".into()]),
        ..search("")
    };
    let error = jira.client().tickets(&query, &[]).unwrap_err();
    assert!(error.message.contains("renamed or removed"));
}

#[test]
fn finds_releases_by_name_without_the_quotes_jira_adds() {
    let jira = FakeJira::default().reply(
        200,
        json!({ "results": [{ "value": "Spring" }, { "value": r#""2.0 \"Fox\"""# }] }),
    );
    assert_eq!(
        jira.client().suggestions("fixVersion", "s").unwrap(),
        ["Spring", "2.0 \"Fox\""]
    );
}

#[test]
fn a_renamed_release_does_not_hide_those_combined_with_it() {
    let page = json!({ "isLast": true, "issues": [issue("AB-1")] });
    let jira = FakeJira::default()
        .reply(400, json!({}))
        .reply(200, page.clone())
        .reply(400, json!({}))
        .reply(200, page);
    let query = TicketQuery {
        release: Some(vec!["App 2.1".into(), "Web 2.1".into()]),
        ..search("")
    };
    let page = jira.client().tickets(&query, &[]).unwrap();
    assert_eq!(page.tickets.len(), 1);
    assert_eq!(page.missing, ["Web 2.1"]);
    assert_eq!(
        jira.body(0)["jql"],
        r#"fixVersion in ("App 2.1", "Web 2.1") ORDER BY updated DESC"#
    );
    assert_eq!(
        jira.body(3)["jql"],
        r#"fixVersion in ("App 2.1") ORDER BY updated DESC"#
    );
}
