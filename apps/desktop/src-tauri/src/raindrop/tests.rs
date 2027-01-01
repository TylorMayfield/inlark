use super::{
    http::{pause, Response},
    *,
};
use std::{
    collections::{HashMap, VecDeque},
    time::Duration,
};

type Sent = (String, Vec<(&'static str, String)>, Option<Value>);

/// Answers by method and path. The last answer stays.
#[derive(Default)]
struct FakeRaindrop {
    sent: Mutex<Vec<Sent>>,
    replies: Mutex<HashMap<String, VecDeque<(u16, Value)>>>,
}

impl FakeRaindrop {
    fn reply(self, what: &str, status: u16, body: Value) -> Self {
        lock(&self.replies)
            .entry(what.into())
            .or_default()
            .push_back((status, body));
        self
    }
    fn client(&self) -> Client<'_> {
        Client {
            http: self,
            token: "fixture-token".into(),
        }
    }
    fn sent(&self, what: &str) -> Vec<Sent> {
        lock(&self.sent)
            .iter()
            .filter(|sent| sent.0 == what)
            .cloned()
            .collect()
    }
}

impl Transport for FakeRaindrop {
    fn send(&self, token: &str, request: Request) -> Result<Response> {
        assert!(!request.path.contains(token));
        let what = format!("{} {}", request.method, request.path);
        lock(&self.sent).push((what.clone(), request.query, request.json));
        let mut replies = lock(&self.replies);
        let queue = replies
            .get_mut(&what)
            .unwrap_or_else(|| panic!("no reply for {what}"));
        let (status, body) = if queue.len() > 1 {
            queue.pop_front().unwrap()
        } else {
            queue[0].clone()
        };
        Ok(Response {
            status,
            body: body.to_string().into_bytes(),
        })
    }
}

fn item(id: i64, collection: i64) -> Value {
    json!({
        "_id": id, "link": "https://example.test/grid", "title": "CSS grid", "excerpt": "",
        "note": "", "domain": "example.test", "cover": "https://img.example.test/1.png",
        "tags": ["css"], "important": true, "collection": { "$id": collection },
        "created": "2026-12-30T10:00:00Z"
    })
}

#[test]
fn a_shelf_has_nested_collections_tags_and_counts() {
    let fake = FakeRaindrop::default()
        .reply(
            "GET /collections",
            200,
            json!({ "items": [{ "_id": 7, "title": "Design", "count": 3 }] }),
        )
        .reply(
            "GET /collections/childrens",
            200,
            json!({ "items": [{ "_id": 8, "title": "Type", "count": 1, "parent": { "$id": 7 } }] }),
        )
        .reply(
            "GET /user/stats",
            200,
            json!({ "items": [{ "_id": 0, "count": 9 }, { "_id": -1, "count": 2 }, { "_id": -99, "count": 4 }] }),
        )
        .reply(
            "GET /filters/0",
            200,
            json!({ "important": { "count": 5 }, "tags": [{ "_id": "css", "count": 2 }] }),
        );
    let shelf = fake.client().shelf().unwrap();
    assert_eq!(shelf.collections[1].parent, Some(7));
    assert_eq!(
        (shelf.all, shelf.unsorted, shelf.favorites, shelf.trash),
        (9, 2, 5, 4)
    );
    assert_eq!(shelf.tags[0].name, "css");
}

#[test]
fn a_search_combines_the_tag_favorites_and_words() {
    let mut plain = item(2, 7);
    plain["important"] = json!(false);
    plain["cover"] = json!("http://img.example.test/1.png");
    let fake = FakeRaindrop::default().reply(
        "GET /raindrops/7",
        200,
        json!({ "items": [item(1, 7), plain] }),
    );
    let mut query = BookmarkQuery {
        collection: 7,
        text: " grid ".into(),
        tag: Some("front end".into()),
        ..Default::default()
    };
    let list = fake.client().list(&query).unwrap();
    assert_eq!(list.bookmarks.len(), 2);
    assert!(!list.more);
    assert_eq!(list.bookmarks[1].cover, None);
    let sent = fake.sent("GET /raindrops/7").remove(0).1;
    assert!(sent.contains(&("search", "#\"front end\" grid".into())));
    assert!(sent.contains(&("sort", "score".into())));
    query.favorites = true;
    assert_eq!(fake.client().list(&query).unwrap().bookmarks.len(), 1);
}

#[test]
fn a_link_is_saved_once() {
    let known = FakeRaindrop::default()
        .reply(
            "POST /import/url/exists",
            200,
            json!({ "result": true, "ids": [1] }),
        )
        .reply("GET /raindrop/1", 200, json!({ "item": item(1, 7) }));
    let added = known
        .client()
        .add("https://example.test/grid", None, &[])
        .unwrap();
    assert!(added.known);

    // One in the trash is saved again.
    let trashed = FakeRaindrop::default()
        .reply("POST /import/url/exists", 200, json!({ "ids": [1] }))
        .reply("GET /raindrop/1", 200, json!({ "item": item(1, TRASH) }))
        .reply(
            "POST /raindrop",
            200,
            json!({ "result": true, "item": item(2, UNSORTED) }),
        );
    let added = trashed
        .client()
        .add(
            "https://example.test/grid",
            None,
            &["#css".into(), "css".into()],
        )
        .unwrap();
    assert!(!added.known);
    let body = trashed.sent("POST /raindrop").remove(0).2.unwrap();
    assert_eq!(body["tags"], json!(["css"]));
    assert_eq!(body["collection"]["$id"], UNSORTED);
}

#[test]
fn only_web_links_are_saved() {
    let fake = FakeRaindrop::default();
    for link in ["", "javascript:alert(1)", "file:///etc/hosts", "grid"] {
        assert!(fake.client().add(link, None, &[]).is_err());
    }
    assert!(lock(&fake.sent).is_empty());
}

#[test]
fn a_change_sends_only_what_changed() {
    let fake = FakeRaindrop::default().reply(
        "PUT /raindrop/1",
        200,
        json!({ "result": true, "item": item(1, 7) }),
    );
    let client = fake.client();
    client
        .change(
            1,
            &BookmarkChange {
                tags: Some(vec![]),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(
        fake.sent("PUT /raindrop/1").remove(0).2.unwrap(),
        json!({ "tags": [] })
    );
    for collection in [0, TRASH] {
        let change = BookmarkChange {
            collection: Some(collection),
            ..Default::default()
        };
        assert!(client.change(1, &change).is_err());
    }
}

#[test]
fn deleting_never_removes_for_good_by_accident() {
    // Already in the trash: a second delete would be final, so none is sent.
    let trashed =
        FakeRaindrop::default().reply("GET /raindrop/1", 200, json!({ "item": item(1, TRASH) }));
    trashed.client().trash(1).unwrap();
    assert!(trashed.sent("DELETE /raindrop/1").is_empty());

    // Restored elsewhere meanwhile: deleting for good is refused.
    let restored =
        FakeRaindrop::default().reply("GET /raindrop/1", 200, json!({ "item": item(1, 7) }));
    assert!(restored.client().remove(1).is_err());
    assert!(restored.sent("DELETE /raindrop/1").is_empty());
}

#[test]
fn failures_say_what_to_do() {
    let kind = |status, writing| {
        Response {
            status,
            body: b"{}".to_vec(),
        }
        .read(writing)
        .unwrap_err()
        .kind
    };
    assert_eq!(kind(401, false), ErrorKind::SignIn);
    assert_eq!(kind(503, false), ErrorKind::Other);
    assert_eq!(kind(503, true), ErrorKind::Unconfirmed);
    assert_eq!(pause(Some(130), 100), Duration::from_secs(30));
    assert_eq!(pause(None, 100), Duration::from_secs(60));
}
