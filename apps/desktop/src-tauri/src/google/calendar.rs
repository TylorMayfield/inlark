//! Calendar API boundary. Page/sync cursors, tombstones and etags stay distinct from local events.
use super::{http::Request, Error, Result, Session};
use chrono::{DateTime, NaiveDate};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use url::Url;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Calendar {
    pub id: String,
    pub summary: String,
    pub access_role: String,
    pub time_zone: Option<String>,
    #[serde(default)]
    pub primary: bool,
    #[serde(default)]
    pub selected: bool,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarPage {
    #[serde(default)]
    pub items: Vec<Calendar>,
    pub next_page_token: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EventTime {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date_time: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time_zone: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: String,
    pub etag: Option<String>,
    pub status: Option<String>,
    pub summary: Option<String>,
    pub description: Option<String>,
    pub location: Option<String>,
    pub start: Option<EventTime>,
    pub end: Option<EventTime>,
    pub recurring_event_id: Option<String>,
    pub original_start_time: Option<EventTime>,
    #[serde(default)]
    pub recurrence: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventPage {
    #[serde(default)]
    pub items: Vec<Event>,
    pub next_page_token: Option<String>,
    pub next_sync_token: Option<String>,
}

/// Basic event fields only; invitation management and recurring-series edits need separate UI.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EventDraft {
    pub summary: String,
    pub description: String,
    pub location: String,
    pub start: EventTime,
    pub end: EventTime,
}

impl EventDraft {
    fn validate(&self) -> Result<()> {
        if self.summary.trim().is_empty()
            || self.summary.len() > 1024
            || self.summary.chars().any(char::is_control)
            || self.description.len() > 20_000
            || self.location.len() > 4096
        {
            return Err(Error::InvalidInput);
        }
        for time in [&self.start, &self.end] {
            if time
                .time_zone
                .as_ref()
                .is_some_and(|zone| !bounded(zone, 128))
            {
                return Err(Error::InvalidInput);
            }
        }
        let valid = match (
            &self.start.date,
            &self.start.date_time,
            &self.end.date,
            &self.end.date_time,
        ) {
            (Some(start), None, Some(end), None) => {
                let parse = |value: &str| {
                    NaiveDate::parse_from_str(value, "%Y-%m-%d")
                        .ok()
                        .filter(|date| date.format("%Y-%m-%d").to_string() == value)
                };
                matches!((parse(start), parse(end)), (Some(a), Some(b)) if b > a)
            }
            (None, Some(start), None, Some(end)) => {
                matches!((DateTime::parse_from_rfc3339(start), DateTime::parse_from_rfc3339(end)), (Ok(a), Ok(b)) if b > a)
            }
            _ => false,
        };
        if valid {
            Ok(())
        } else {
            Err(Error::InvalidInput)
        }
    }
}

fn bounded(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && !value.chars().any(char::is_control)
}
fn endpoint(calendar: Option<&str>, event: Option<&str>) -> Result<Url> {
    let mut url = Url::parse("https://www.googleapis.com/calendar/v3/").unwrap();
    {
        let mut path = url.path_segments_mut().map_err(|_| Error::InvalidInput)?;
        path.pop_if_empty();
        if let Some(calendar) = calendar {
            if !bounded(calendar, 2048) || matches!(calendar, "." | "..") {
                return Err(Error::InvalidInput);
            }
            path.push("calendars").push(calendar).push("events");
            if let Some(event) = event {
                if !bounded(event, 1024) || matches!(event, "." | "..") {
                    return Err(Error::InvalidInput);
                }
                path.push(event);
            }
        } else {
            path.push("users").push("me").push("calendarList");
        }
    }
    Ok(url)
}
fn etag(value: &str) -> Result<String> {
    let inner = value
        .strip_prefix('"')
        .and_then(|v| v.strip_suffix('"'))
        .ok_or(Error::InvalidInput)?;
    if inner.is_empty()
        || value.len() > 1024
        || !inner
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.:/".contains(&b))
    {
        return Err(Error::InvalidInput);
    }
    Ok(value.to_owned())
}
fn cursor(url: &mut Url, name: &str, value: Option<&str>) -> Result<()> {
    if let Some(value) = value {
        if !bounded(value, 4096) {
            return Err(Error::InvalidInput);
        }
        url.query_pairs_mut().append_pair(name, value);
    }
    Ok(())
}

pub struct Client(Arc<Session>);
impl Client {
    pub fn new(session: Arc<Session>) -> Self {
        Self(session)
    }
    fn authorized(&self, method: Method, url: Url, write: bool, list: bool) -> Result<Request> {
        let check = || {
            let c = self.0.capabilities()?;
            if (list && !c.calendar_list)
                || (!list && !c.calendar_read)
                || (write && !c.calendar_write)
            {
                Err(Error::MissingPermission)
            } else {
                Ok(())
            }
        };
        check()?;
        let token = self.0.access_token()?;
        check()?; // A refresh can report reduced scopes.
        let mut request = Request::new(method, url);
        request.bearer = Some(token);
        Ok(request)
    }
    pub fn calendars(&self, page_token: Option<&str>) -> Result<CalendarPage> {
        let mut url = endpoint(None, None)?;
        url.query_pairs_mut().append_pair("maxResults", "250");
        cursor(&mut url, "pageToken", page_token)?;
        let request = self.authorized(Method::GET, url, false, true)?;
        self.0.http.send(request)?.decode()
    }
    /// Use the same options on every page. Commit nextSyncToken only after all pages are stored.
    pub fn events(
        &self,
        calendar: &str,
        sync_token: Option<&str>,
        page_token: Option<&str>,
    ) -> Result<EventPage> {
        let mut url = endpoint(Some(calendar), None)?;
        url.query_pairs_mut().extend_pairs([
            ("maxResults", "250"),
            ("showDeleted", "true"),
            ("singleEvents", "false"),
        ]);
        cursor(&mut url, "syncToken", sync_token)?;
        cursor(&mut url, "pageToken", page_token)?;
        let request = self.authorized(Method::GET, url, false, false)?;
        self.0.http.send(request)?.decode()
    }
    pub fn event(&self, calendar: &str, event: &str) -> Result<Event> {
        let request = self.authorized(
            Method::GET,
            endpoint(Some(calendar), Some(event))?,
            false,
            false,
        )?;
        self.0.http.send(request)?.decode()
    }
    /// The caller generates and retains a UUID without hyphens before the first attempt.
    pub fn create(&self, calendar: &str, event_id: &str, draft: EventDraft) -> Result<Event> {
        draft.validate()?;
        if !(5..=1024).contains(&event_id.len())
            || !event_id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'v').contains(&b))
        {
            return Err(Error::InvalidInput);
        }
        let mut url = endpoint(Some(calendar), None)?;
        url.query_pairs_mut().append_pair("sendUpdates", "none");
        let mut request = self.authorized(Method::POST, url, true, false)?;
        let mut body = serde_json::to_value(draft).map_err(|_| Error::InvalidInput)?;
        body["id"] = event_id.into();
        request.json = Some(body);
        self.0.http.send(request)?.decode()
    }
    pub fn update(
        &self,
        calendar: &str,
        event: &str,
        version: &str,
        draft: EventDraft,
    ) -> Result<Event> {
        draft.validate()?;
        let version = etag(version)?;
        let mut url = endpoint(Some(calendar), Some(event))?;
        url.query_pairs_mut().append_pair("sendUpdates", "none");
        let mut request = self.authorized(Method::PATCH, url, true, false)?;
        request.etag = Some(version);
        let mut body = serde_json::to_value(draft).map_err(|_| Error::InvalidInput)?;
        // PATCH preserves omitted members; clear the mutually exclusive time representation.
        for key in ["start", "end"] {
            for field in ["date", "dateTime", "timeZone"] {
                if body[key].get(field).is_none() {
                    body[key][field] = serde_json::Value::Null;
                }
            }
        }
        request.json = Some(body);
        self.0.http.send(request)?.decode()
    }
    pub fn delete(&self, calendar: &str, event: &str, version: &str) -> Result<()> {
        let version = etag(version)?;
        let mut url = endpoint(Some(calendar), Some(event))?;
        url.query_pairs_mut().append_pair("sendUpdates", "none");
        let mut request = self.authorized(Method::DELETE, url, true, false)?;
        request.etag = Some(version);
        self.0.http.send(request)?.check()
    }
}

#[cfg(test)]
mod tests {
    use super::super::{
        auth::{fixture, EVENTS, LIST, MAIL},
        http::testing::FakeHttp,
    };
    use super::*;
    use serde_json::json;
    fn http(scopes: &[&str]) -> (Arc<FakeHttp>, Client) {
        let http = Arc::new(FakeHttp::default());
        http.reply(
            200,
            json!({"access_token":"fixture-access","expires_in":3600,"token_type":"Bearer"}),
        );
        let client = Client::new(fixture(http.clone(), scopes));
        (http, client)
    }
    fn draft() -> EventDraft {
        EventDraft {
            summary: "Design review".into(),
            description: "".into(),
            location: "".into(),
            start: EventTime {
                date: Some("2026-12-06".into()),
                date_time: None,
                time_zone: None,
            },
            end: EventTime {
                date: Some("2026-12-07".into()),
                date_time: None,
                time_zone: None,
            },
        }
    }
    #[test]
    fn preserves_tombstones_and_pagination_without_turning_a_partial_sync_into_success() {
        let (http, client) = http(&[MAIL, LIST, EVENTS]);
        http.reply(
            200,
            json!({"items":[{"id":"deleted","status":"cancelled"}],"nextPageToken":"next"}),
        );
        let page = client
            .events(
                "private+calendar@example.test",
                Some("checkpoint"),
                Some("page"),
            )
            .unwrap();
        assert_eq!(page.items[0].status.as_deref(), Some("cancelled"));
        assert!(page.items[0].start.is_none());
        assert!(page.next_sync_token.is_none());
        let requests = http.requests.lock().unwrap();
        let url = &requests[1].url;
        assert!(url.path().contains("private+calendar@example.test"));
        let query: std::collections::HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(query["syncToken"], "checkpoint");
        assert_eq!(query["pageToken"], "page");
        assert_eq!(query["showDeleted"], "true");
        assert!(!query.contains_key("timeMin"));
    }
    #[test]
    fn does_not_use_read_only_grants_to_write_events() {
        let (http, client) = http(&[
            MAIL,
            LIST,
            "https://www.googleapis.com/auth/calendar.events.readonly",
        ]);
        assert!(matches!(
            client.create("primary", "abcde123", draft()),
            Err(Error::MissingPermission)
        ));
        assert!(http.requests.lock().unwrap().is_empty());
    }
    #[test]
    fn guards_updates_and_deletes_with_the_last_seen_etag() {
        let (http, client) = http(&[MAIL, EVENTS]);
        http.reply(412, json!({"error":{"message":"private provider details"}}));
        assert!(matches!(
            client.update("primary", "event", "\"old-version\"", draft()),
            Err(Error::Conflict)
        ));
        http.reply(204, json!({}));
        client
            .delete("primary", "event", "\"latest-version\"")
            .unwrap();
        let requests = http.requests.lock().unwrap();
        assert_eq!(requests[1].method, Method::PATCH);
        assert_eq!(requests[1].etag.as_deref(), Some("\"old-version\""));
        assert_eq!(requests[2].etag.as_deref(), Some("\"latest-version\""));
        assert!(etag("*").is_err());
        assert!(etag("\"old\", *, \"other\"").is_err());
    }
    #[test]
    fn patch_clears_the_previous_time_representation_when_switching_event_types() {
        let (http, client) = http(&[MAIL, EVENTS]);
        http.reply(200, json!({"id":"event"}));
        client
            .update("primary", "event", "\"version\"", draft())
            .unwrap();
        let mut timed = draft();
        timed.start = EventTime {
            date: None,
            date_time: Some("2026-12-06T09:00:00Z".into()),
            time_zone: None,
        };
        timed.end = EventTime {
            date: None,
            date_time: Some("2026-12-06T10:00:00Z".into()),
            time_zone: None,
        };
        http.reply(200, json!({"id":"event"}));
        client
            .update("primary", "event", "\"version\"", timed)
            .unwrap();
        let requests = http.requests.lock().unwrap();
        for key in ["start", "end"] {
            let all_day = &requests[1].json.as_ref().unwrap()[key];
            assert!(all_day.get("dateTime").unwrap().is_null());
            assert!(all_day.get("timeZone").unwrap().is_null());
            let timed = &requests[2].json.as_ref().unwrap()[key];
            assert!(timed.get("date").unwrap().is_null());
            assert!(timed.get("timeZone").unwrap().is_null());
        }
    }
    #[test]
    fn retained_id_makes_create_retries_detectable_and_expired_sync_tokens_are_explicit() {
        let (http, client) = http(&[MAIL, EVENTS]);
        http.reply(409, json!({"error":{}}));
        assert!(matches!(
            client.create("primary", "abcde123", draft()),
            Err(Error::AlreadyExists)
        ));
        assert_eq!(
            http.requests.lock().unwrap()[1].json.as_ref().unwrap()["id"],
            "abcde123"
        );
        http.reply(410, json!({"error":{}}));
        assert!(matches!(
            client.events("primary", Some("expired"), None),
            Err(Error::SyncExpired)
        ));
    }
    #[test]
    fn validates_exclusive_all_day_end_dates_and_absolute_timed_events() {
        let mut event = draft();
        event.end.date = event.start.date.clone();
        assert_eq!(event.validate(), Err(Error::InvalidInput));
        event.start.date = None;
        event.end.date = None;
        event.start.date_time = Some("2026-12-06T09:00:00-05:00".into());
        event.end.date_time = Some("2026-12-06T15:00:00Z".into());
        event.validate().unwrap();
        event.end.date_time = Some("2026-12-06T10:00:00".into());
        assert_eq!(event.validate(), Err(Error::InvalidInput));
        assert!(endpoint(Some(".."), None).is_err());
        assert_eq!(
            endpoint(Some("a/b?next=x"), None).unwrap().path(),
            "/calendar/v3/calendars/a%2Fb%3Fnext=x/events"
        );
    }
}
