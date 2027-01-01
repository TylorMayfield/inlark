use crate::event_log;
use crate::jira::{Error, ErrorKind, Result};
use reqwest::{blocking::Client, Method};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    io::Read,
    sync::Mutex,
    time::{Duration, Instant},
};
use url::Url;

const LIMIT: u64 = 32 * 1024 * 1024;

/// Where a company's Zephyr data is kept. These are the only places a key is ever sent.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Region {
    Us,
    Eu,
    Au,
    De,
}

impl Region {
    pub const ALL: [Self; 4] = [Self::Us, Self::Eu, Self::Au, Self::De];

    pub fn base(self) -> &'static str {
        match self {
            Self::Us => "https://api.zephyrscale.smartbear.com/v2",
            Self::Eu => "https://eu.api.zephyrscale.smartbear.com/v2",
            Self::Au => "https://au.api.zephyrscale.smartbear.com/v2",
            Self::De => "https://de.api.zephyrscale.smartbear.com/v2",
        }
    }
}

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

pub(super) fn unreadable() -> Error {
    Error::other("Zephyr sent an answer inlark could not read. Try again.")
}

pub(super) fn unconfirmed() -> Error {
    Error::new(
        ErrorKind::Unconfirmed,
        "Zephyr did not confirm this. Check the test before trying again.",
    )
}

fn limited(wait: Duration) -> Error {
    let seconds = wait.as_secs().max(1);
    let wait = if seconds > 90 {
        format!("{} minutes", seconds.div_ceil(60))
    } else {
        format!("{seconds} seconds")
    };
    Error::other(format!("Zephyr is limiting requests. Try again in {wait}."))
}

impl Response {
    pub fn json(&self) -> Result<Value> {
        serde_json::from_slice(&self.body).map_err(|_| unreadable())
    }

    /// Zephyr's own words, which usually name what got in the way.
    fn reason(&self) -> Option<String> {
        let text: String = self.json().ok()?["message"]
            .as_str()?
            .trim()
            .chars()
            .take(300)
            .collect();
        (!text.is_empty()).then_some(text)
    }

    pub fn check(&self) -> Result<()> {
        self.verdict().inspect_err(|error| {
            event_log::note_cause(&error.message, format!("HTTP {}", self.status));
        })
    }

    fn verdict(&self) -> Result<()> {
        let or = |text: &str| Error::other(self.reason().unwrap_or_else(|| text.into()));
        match self.status {
            200..=299 => Ok(()),
            401 => Err(Error::new(
                ErrorKind::SignIn,
                "Zephyr no longer accepts your key. It may have been revoked.",
            )),
            403 => Err(or("Your Zephyr account isn’t allowed to do this.")),
            404 => Err(Error::other(
                "This doesn’t exist in Zephyr any more, or you don’t have access to it.",
            )),
            409 => Err(Error::other(
                "This test has been run again since, so this result can’t be changed. Refresh to see the newest one.",
            )),
            500..=599 => Err(Error::other(
                "Zephyr is having trouble right now. Try again shortly.",
            )),
            _ => Err(or("Zephyr didn’t accept this request.")),
        }
    }

    /// A server error can arrive after the change was made.
    pub fn check_write(&self) -> Result<()> {
        if self.status >= 500 {
            let error = unconfirmed();
            event_log::note_cause(&error.message, format!("HTTP {}", self.status));
            return Err(error);
        }
        self.check()
    }
}

pub(super) trait Transport: Send + Sync {
    fn send(&self, region: Region, token: &str, request: Request) -> Result<Response>;
    /// Reads a file anyone may read. No key goes along.
    fn open(&self, url: &Url) -> Result<Response>;
}

pub(super) struct ZephyrHttp {
    client: Client,
    /// Set when Zephyr asks for a pause. Asking again before then only makes it longer.
    paused: Mutex<Option<Instant>>,
}

impl ZephyrHttp {
    pub fn new() -> Result<Self> {
        let client = Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(60))
            .build()
            .map_err(|_| Error::other("Could not start the Zephyr connection."))?;
        Ok(Self {
            client,
            paused: Mutex::default(),
        })
    }
}

fn unreachable() -> Error {
    Error::new(
        ErrorKind::Network,
        "Could not reach Zephyr. Check your connection and try again.",
    )
}

fn read(response: reqwest::blocking::Response, lost: impl Fn() -> Error) -> Result<Vec<u8>> {
    let mut body = Vec::new();
    response
        .take(LIMIT + 1)
        .read_to_end(&mut body)
        .map_err(|_| lost())?;
    if body.len() as u64 > LIMIT {
        return Err(Error::other("Zephyr sent more than inlark can read."));
    }
    Ok(body)
}

impl Transport for ZephyrHttp {
    fn send(&self, region: Region, token: &str, request: Request) -> Result<Response> {
        let paused = *self.paused.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(wait) = paused.and_then(|until| until.checked_duration_since(Instant::now())) {
            return Err(limited(wait));
        }
        let mut url = Url::parse(&format!("{}{}", region.base(), request.path))
            .map_err(|_| Error::other("That is not a Zephyr address."))?;
        if !request.query.is_empty() {
            url.query_pairs_mut().extend_pairs(&request.query);
        }
        let reading = request.method == Method::GET;
        let mut builder = self
            .client
            .request(request.method, url)
            .header(
                "Accept",
                if reading {
                    "application/json, */*;q=0.5"
                } else {
                    "application/json"
                },
            )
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
            let wait = response
                .headers()
                .get("retry-after")
                .and_then(|value| value.to_str().ok()?.trim().parse().ok())
                .unwrap_or(60u64)
                .clamp(1, 3600);
            let wait = Duration::from_secs(wait);
            *self.paused.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now() + wait);
            return Err(limited(wait));
        }
        let body = read(response, || lost(true))?;
        Ok(Response { status, body })
    }

    fn open(&self, url: &Url) -> Result<Response> {
        let response = self
            .client
            .get(url.clone())
            .send()
            .map_err(|_| unreachable())?;
        Ok(Response {
            status: response.status().as_u16(),
            body: read(response, unreachable)?,
        })
    }
}
