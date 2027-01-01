use crate::event_log;
use crate::jira::{Error, ErrorKind, Result};
use reqwest::{blocking::Client, Method};
use serde_json::Value;
use std::{
    io::Read,
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use url::Url;

/// The only place a token is ever sent.
const BASE: &str = "https://api.raindrop.io/rest/v1";
const LIMIT: u64 = 16 * 1024 * 1024;

pub(super) struct Request {
    pub method: Method,
    pub path: String,
    pub query: Vec<(&'static str, String)>,
    pub json: Option<Value>,
}

impl Request {
    pub fn get(path: impl Into<String>) -> Self {
        Self {
            method: Method::GET,
            path: path.into(),
            query: Vec::new(),
            json: None,
        }
    }
    pub fn delete(path: impl Into<String>) -> Self {
        Self {
            method: Method::DELETE,
            ..Self::get(path)
        }
    }
    pub fn put(path: impl Into<String>, json: Value) -> Self {
        Self {
            method: Method::PUT,
            json: Some(json),
            ..Self::get(path)
        }
    }
    pub fn post(path: impl Into<String>, json: Value) -> Self {
        Self {
            method: Method::POST,
            ..Self::put(path, json)
        }
    }
    pub fn query(mut self, name: &'static str, value: impl ToString) -> Self {
        self.query.push((name, value.to_string()));
        self
    }
}

pub(super) struct Response {
    pub status: u16,
    pub body: Vec<u8>,
}

fn unreadable() -> Error {
    Error::other("Raindrop sent an answer inlark could not read. Try again.")
}

fn unconfirmed() -> Error {
    Error::new(
        ErrorKind::Unconfirmed,
        "Raindrop did not confirm this. Check the bookmark before trying again.",
    )
}

fn unreachable() -> Error {
    Error::new(
        ErrorKind::Network,
        "Could not reach Raindrop. Check your connection and try again.",
    )
}

fn limited(wait: Duration) -> Error {
    Error::other(format!(
        "Raindrop is limiting requests. Try again in {} seconds.",
        wait.as_secs().max(1)
    ))
}

impl Response {
    /// The answer, or what went wrong in words a person can use.
    pub fn read(&self, writing: bool) -> Result<Value> {
        let failed = match self.status {
            200..=299 => {
                if self.body.is_empty() {
                    return Ok(Value::Null);
                }
                return serde_json::from_slice(&self.body).map_err(|_| {
                    if writing {
                        unconfirmed()
                    } else {
                        unreadable()
                    }
                });
            }
            401 => Error::new(
                ErrorKind::SignIn,
                "Raindrop no longer accepts your token. Add a new one.",
            ),
            403 => Error::other("Your Raindrop account isn’t allowed to do this."),
            404 => Error::other("This isn’t in Raindrop any more."),
            // A server error can arrive after the change was made.
            500..=599 if writing => unconfirmed(),
            500..=599 => Error::other("Raindrop is having trouble right now. Try again shortly."),
            _ => Error::other("Raindrop didn’t accept this request."),
        };
        event_log::note_cause(&failed.message, format!("HTTP {}", self.status));
        Err(failed)
    }
}

pub(super) trait Transport: Send + Sync {
    fn send(&self, token: &str, request: Request) -> Result<Response>;
}

pub(super) struct RaindropHttp {
    client: Client,
    /// Set when Raindrop asks for a pause.
    paused: Mutex<Option<Instant>>,
}

impl RaindropHttp {
    pub fn new() -> Result<Self> {
        let client = Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|_| Error::other("Could not start the Raindrop connection."))?;
        Ok(Self {
            client,
            paused: Mutex::default(),
        })
    }
}

/// How long to wait, from the moment the limit is lifted in seconds since 1970.
pub(super) fn pause(reset: Option<u64>, now: u64) -> Duration {
    Duration::from_secs(reset.map_or(60, |at| at.saturating_sub(now)).clamp(1, 120))
}

impl Transport for RaindropHttp {
    fn send(&self, token: &str, request: Request) -> Result<Response> {
        let paused = *self.paused.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(wait) = paused.and_then(|until| until.checked_duration_since(Instant::now())) {
            return Err(limited(wait));
        }
        let mut url = Url::parse(&format!("{BASE}{}", request.path))
            .map_err(|_| Error::other("That is not a Raindrop address."))?;
        if !request.query.is_empty() {
            url.query_pairs_mut().extend_pairs(&request.query);
        }
        let reading = request.method == Method::GET;
        let mut builder = self
            .client
            .request(request.method, url)
            .header("Accept", "application/json")
            .bearer_auth(token);
        if let Some(json) = request.json {
            builder = builder.json(&json);
        }
        let lost = |sent: bool| {
            if sent && !reading {
                unconfirmed()
            } else {
                unreachable()
            }
        };
        let response = builder.send().map_err(|error| {
            let shown = lost(!error.is_connect());
            event_log::note_cause(&shown.message, event_log::describe_http(&error));
            shown
        })?;
        let status = response.status().as_u16();
        if status == 429 {
            let reset = response
                .headers()
                .get("x-ratelimit-reset")
                .and_then(|value| value.to_str().ok()?.trim().parse().ok());
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |since| since.as_secs());
            let wait = pause(reset, now);
            *self.paused.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now() + wait);
            return Err(limited(wait));
        }
        let mut body = Vec::new();
        response
            .take(LIMIT + 1)
            .read_to_end(&mut body)
            .map_err(|_| lost(true))?;
        if body.len() as u64 > LIMIT {
            return Err(Error::other("Raindrop sent more than inlark can read."));
        }
        Ok(Response { status, body })
    }
}
