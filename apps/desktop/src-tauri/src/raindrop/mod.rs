//! Raindrop.io bookmarks, talked to directly from this device with the person's own token.
mod credentials;
mod http;
#[cfg(test)]
mod tests;

pub use credentials::{Connection, CredentialStore};

use crate::jira::{Error, ErrorKind, Result};
use http::{RaindropHttp, Request, Transport};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{
    path::Path,
    sync::{Mutex, MutexGuard, OnceLock},
};

/// Raindrop's own numbers for the places that aren't collections.
const ALL: i64 = 0;
const UNSORTED: i64 = -1;
const TRASH: i64 = -99;
/// The most Raindrop sends at once.
const PAGE: usize = 50;
const TITLE_LIMIT: usize = 1000;
const NOTE_LIMIT: usize = 10_000;
const LINK_LIMIT: usize = 8192;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Account {
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Collection {
    pub id: i64,
    pub title: String,
    pub parent: Option<i64>,
    pub count: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Tag {
    pub name: String,
    pub count: u64,
}

/// Everything bookmarks can be found under, with how many there are.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Shelf {
    pub collections: Vec<Collection>,
    pub tags: Vec<Tag>,
    pub all: u64,
    pub unsorted: u64,
    pub favorites: u64,
    pub trash: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Bookmark {
    pub id: i64,
    pub link: String,
    pub title: String,
    pub excerpt: String,
    pub note: String,
    pub domain: String,
    pub cover: Option<String>,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub collection: i64,
    pub created: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct BookmarkList {
    pub bookmarks: Vec<Bookmark>,
    pub more: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct BookmarkQuery {
    /// A collection's number, or one of Raindrop's own.
    pub collection: i64,
    pub text: String,
    pub tag: Option<String>,
    pub favorites: bool,
    pub page: u32,
}

/// What to change. Whatever is left out stays as it is.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct BookmarkChange {
    pub title: Option<String>,
    pub note: Option<String>,
    pub tags: Option<Vec<String>>,
    pub favorite: Option<bool>,
    pub collection: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Added {
    pub bookmark: Bookmark,
    /// It was in Raindrop before, so nothing was added.
    pub known: bool,
}

enum Session {
    Unread,
    Known(Option<Connection>),
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

pub struct RaindropState {
    store: CredentialStore,
    session: Mutex<Session>,
    http: OnceLock<RaindropHttp>,
}

impl RaindropState {
    pub fn new(profile: &Path) -> Self {
        Self {
            store: CredentialStore::new(profile),
            session: Mutex::new(Session::Unread),
            http: OnceLock::new(),
        }
    }

    fn transport(&self) -> Result<&dyn Transport> {
        if self.http.get().is_none() {
            let _ = self.http.set(RaindropHttp::new()?);
        }
        Ok(self.http.get().expect("just set"))
    }

    fn saved(&self) -> Result<Option<Connection>> {
        let mut session = lock(&self.session);
        if let Session::Unread = *session {
            *session = Session::Known(self.store.load()?);
        }
        match &*session {
            Session::Known(connection) => Ok(connection.clone()),
            Session::Unread => Ok(None),
        }
    }

    pub fn status(&self) -> Result<Option<Account>> {
        Ok(self.saved()?.map(|saved| Account { name: saved.name }))
    }

    pub fn connect(&self, token: &str) -> Result<Account> {
        let token = token.trim();
        if token.is_empty() || token.len() > 500 || !token.bytes().all(|b| b.is_ascii_graphic()) {
            return Err(Error::new(
                ErrorKind::SignIn,
                "That doesn’t look like a Raindrop token. Copy the test token again.",
            ));
        }
        let name = Client {
            http: self.transport()?,
            token: token.into(),
        }
        .name()?;
        let connection = Connection {
            name: name.clone(),
            token: token.into(),
        };
        self.store.save(&connection)?;
        *lock(&self.session) = Session::Known(Some(connection));
        Ok(Account { name })
    }

    pub fn disconnect(&self) -> Result<()> {
        self.store.delete()?;
        *lock(&self.session) = Session::Known(None);
        Ok(())
    }

    fn client(&self) -> Result<Client<'_>> {
        let saved = self.saved()?.ok_or_else(|| {
            Error::new(
                ErrorKind::SignIn,
                "Add your Raindrop token to see your bookmarks.",
            )
        })?;
        Ok(Client {
            http: self.transport()?,
            token: saved.token,
        })
    }

    pub fn shelf(&self) -> Result<Shelf> {
        self.client()?.shelf()
    }
    pub fn list(&self, query: &BookmarkQuery) -> Result<BookmarkList> {
        self.client()?.list(query)
    }
    pub fn add(&self, link: &str, collection: Option<i64>, tags: &[String]) -> Result<Added> {
        self.client()?.add(link, collection, tags)
    }
    pub fn change(&self, id: i64, change: &BookmarkChange) -> Result<Bookmark> {
        self.client()?.change(id, change)
    }
    pub fn trash(&self, id: i64) -> Result<()> {
        self.client()?.trash(id)
    }
    pub fn remove(&self, id: i64) -> Result<()> {
        self.client()?.remove(id)
    }
    pub fn create_collection(&self, title: &str) -> Result<Collection> {
        self.client()?.create_collection(title)
    }
}

struct Client<'a> {
    http: &'a dyn Transport,
    token: String,
}

impl Client<'_> {
    fn read(&self, request: Request) -> Result<Value> {
        self.http.send(&self.token, request)?.read(false)
    }

    fn write(&self, request: Request) -> Result<Value> {
        let answer = self.http.send(&self.token, request)?.read(true)?;
        // Raindrop can refuse with an ordinary answer.
        if answer["result"] == Value::Bool(false) {
            return Err(Error::other("Raindrop didn’t accept this change."));
        }
        Ok(answer)
    }

    fn name(&self) -> Result<String> {
        let answer = self.read(Request::get("/user"))?;
        let user = &answer["user"];
        let name = [&user["fullName"], &user["email"]]
            .into_iter()
            .filter_map(Value::as_str)
            .map(str::trim)
            .find(|name| !name.is_empty())
            .map(str::to_owned);
        name.ok_or_else(|| Error::other("Raindrop didn’t say whose token this is. Try again."))
    }

    fn shelf(&self) -> Result<Shelf> {
        let mut collections = Vec::new();
        for path in ["/collections", "/collections/childrens"] {
            let answer = self.read(Request::get(path))?;
            collections.extend(items(&answer).iter().filter_map(collection));
        }
        let stats = self.read(Request::get("/user/stats"))?;
        let counted = |id: i64| {
            items(&stats)
                .iter()
                .find(|item| item["_id"].as_i64() == Some(id))
                .and_then(|item| item["count"].as_u64())
                .unwrap_or(0)
        };
        let filters = self.read(Request::get(format!("/filters/{ALL}")))?;
        let tags = filters["tags"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|tag| {
                Some(Tag {
                    name: tag["_id"].as_str().filter(|name| !name.is_empty())?.into(),
                    count: tag["count"].as_u64().unwrap_or(0),
                })
            })
            .collect();
        Ok(Shelf {
            collections,
            tags,
            all: counted(ALL),
            unsorted: counted(UNSORTED),
            favorites: filters["important"]["count"].as_u64().unwrap_or(0),
            trash: counted(TRASH),
        })
    }

    fn list(&self, query: &BookmarkQuery) -> Result<BookmarkList> {
        let mut words = Vec::new();
        if query.favorites {
            words.push("❤".to_owned());
        }
        if let Some(tag) = &query.tag {
            words.push(format!("#\"{}\"", tag.replace('"', " ")));
        }
        let text = query.text.trim();
        if !text.is_empty() {
            words.push(text.into());
        }
        let mut request = Request::get(format!("/raindrops/{}", query.collection))
            .query("perpage", PAGE)
            .query("page", query.page)
            // A collection also shows what is in the ones inside it.
            .query("nested", query.collection > 0)
            .query("sort", if text.is_empty() { "-created" } else { "score" });
        if !words.is_empty() {
            request = request.query("search", words.join(" "));
        }
        let answer = self.read(request)?;
        let found = items(&answer);
        Ok(BookmarkList {
            more: found.len() >= PAGE,
            bookmarks: found
                .iter()
                .filter_map(bookmark)
                .filter(|bookmark| !query.favorites || bookmark.favorite)
                .collect(),
        })
    }

    fn get(&self, id: i64) -> Result<Bookmark> {
        one(&self.read(Request::get(format!("/raindrop/{id}")))?)
    }

    fn add(&self, link: &str, collection: Option<i64>, tags: &[String]) -> Result<Added> {
        let link = link.trim();
        let web = url::Url::parse(link)
            .is_ok_and(|url| matches!(url.scheme(), "http" | "https") && url.host().is_some());
        if !web || link.len() > LINK_LIMIT {
            return Err(Error::other("Only web links can be saved to Raindrop."));
        }
        let exists = self
            .read(Request::post(
                "/import/url/exists",
                json!({ "urls": [link] }),
            ))
            .map_err(|error| match error.kind {
                // Nothing was changed by asking.
                ErrorKind::Unconfirmed => {
                    Error::new(ErrorKind::Network, "Could not reach Raindrop. Try again.")
                }
                _ => error,
            })?;
        for id in exists["ids"].as_array().into_iter().flatten().take(3) {
            let Some(id) = id.as_i64() else { continue };
            // One in the trash doesn't count as saved.
            if let Ok(bookmark) = self.get(id) {
                if bookmark.collection != TRASH {
                    return Ok(Added {
                        bookmark,
                        known: true,
                    });
                }
            }
        }
        let mut body = json!({
            "link": link,
            // Raindrop then looks up the title, description and picture by itself.
            "pleaseParse": {},
            "collection": { "$id": collection.unwrap_or(UNSORTED) },
        });
        if !tags.is_empty() {
            body["tags"] = json!(clean_tags(tags));
        }
        let answer = self.write(Request::post("/raindrop", body))?;
        Ok(Added {
            bookmark: one(&answer)?,
            known: false,
        })
    }

    fn change(&self, id: i64, change: &BookmarkChange) -> Result<Bookmark> {
        let mut body = Map::new();
        if let Some(title) = &change.title {
            let title = title.trim();
            if title.is_empty() {
                return Err(Error::other("A bookmark needs a title."));
            }
            limit(title, TITLE_LIMIT, "title")?;
            body.insert("title".into(), json!(title));
        }
        if let Some(note) = &change.note {
            limit(note, NOTE_LIMIT, "note")?;
            body.insert("note".into(), json!(note));
        }
        if let Some(tags) = &change.tags {
            body.insert("tags".into(), json!(clean_tags(tags)));
        }
        if let Some(favorite) = change.favorite {
            body.insert("important".into(), json!(favorite));
        }
        if let Some(collection) = change.collection {
            // Going to the trash is `trash`, which checks first.
            if collection != UNSORTED && collection <= 0 {
                return Err(Error::other("Choose a collection."));
            }
            body.insert("collection".into(), json!({ "$id": collection }));
        }
        one(&self.write(Request::put(format!("/raindrop/{id}"), Value::Object(body)))?)
    }

    /// Raindrop deletes for good what is already in the trash, so this looks where it is first.
    fn trash(&self, id: i64) -> Result<()> {
        if self.get(id)?.collection == TRASH {
            return Ok(());
        }
        self.write(Request::delete(format!("/raindrop/{id}")))?;
        Ok(())
    }

    /// Deletes for good, and only what is in the trash.
    fn remove(&self, id: i64) -> Result<()> {
        if self.get(id)?.collection != TRASH {
            return Err(Error::other(
                "This bookmark isn’t in the trash any more, so it wasn’t deleted.",
            ));
        }
        self.write(Request::delete(format!("/raindrop/{id}")))?;
        Ok(())
    }

    fn create_collection(&self, title: &str) -> Result<Collection> {
        let title = title.trim();
        if title.is_empty() {
            return Err(Error::other("Give the collection a name."));
        }
        limit(title, TITLE_LIMIT, "name")?;
        let answer = self.write(Request::post("/collection", json!({ "title": title })))?;
        collection(&answer["item"]).ok_or_else(unexpected)
    }
}

fn unexpected() -> Error {
    Error::new(
        ErrorKind::Unconfirmed,
        "Raindrop sent an answer inlark could not read. Refresh to see what was saved.",
    )
}

fn limit(text: &str, most: usize, what: &str) -> Result<()> {
    if text.chars().count() > most {
        return Err(Error::other(format!(
            "This {what} is too long for Raindrop. It can have {most} characters."
        )));
    }
    Ok(())
}

fn clean_tags(tags: &[String]) -> Vec<String> {
    let mut clean: Vec<String> = Vec::new();
    for tag in tags {
        let tag = tag.trim().trim_start_matches('#').trim();
        if !tag.is_empty() && !clean.iter().any(|known| known == tag) {
            clean.push(tag.into());
        }
    }
    clean
}

fn items(answer: &Value) -> &[Value] {
    answer["items"].as_array().map_or(&[], Vec::as_slice)
}

fn one(answer: &Value) -> Result<Bookmark> {
    bookmark(&answer["item"]).ok_or_else(unexpected)
}

fn collection(item: &Value) -> Option<Collection> {
    Some(Collection {
        id: item["_id"].as_i64().filter(|id| *id > 0)?,
        title: item["title"].as_str().unwrap_or_default().trim().into(),
        parent: item["parent"]["$id"].as_i64(),
        count: item["count"].as_u64().unwrap_or(0),
    })
}

fn bookmark(item: &Value) -> Option<Bookmark> {
    let text = |name: &str| item[name].as_str().unwrap_or_default().trim().to_owned();
    let link = text("link");
    let title = text("title");
    Some(Bookmark {
        id: item["_id"].as_i64()?,
        title: if title.is_empty() {
            link.clone()
        } else {
            title
        },
        link,
        excerpt: text("excerpt"),
        note: item["note"].as_str().unwrap_or_default().into(),
        domain: text("domain"),
        // Only pictures that can be loaded without giving anything away on the network.
        cover: Some(text("cover")).filter(|cover| cover.starts_with("https://")),
        tags: item["tags"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|tag| tag.as_str().map(str::to_owned))
            .collect(),
        favorite: item["important"].as_bool().unwrap_or(false),
        collection: item["collection"]["$id"]
            .as_i64()
            .or_else(|| item["collectionId"].as_i64())
            .unwrap_or(UNSORTED),
        created: item["created"].as_str().map(str::to_owned),
    })
}
