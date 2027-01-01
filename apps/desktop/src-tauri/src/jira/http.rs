use super::{Connection, Error, ErrorKind, Result};
use crate::event_log;
use reqwest::{blocking::Client, Method};
use serde_json::Value;
use std::{io::Read, time::Duration};
use url::Url;

const LIMIT: u64 = 8 * 1024 * 1024;
/// Room for a full-size photo or a long animated recording.
const FILE_LIMIT: u64 = 25 * 1024 * 1024;

/// The only two places a Jira sign-in is ever sent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Host {
    /// `your-team.atlassian.net`
    Site(String),
    /// `api.atlassian.com`, for tokens created with scopes.
    Gateway(String),
}

impl Host {
    fn url(&self, path: &str) -> Result<Url> {
        let base = match self {
            Self::Site(host) => format!("https://{host}{path}"),
            Self::Gateway(cloud_id) => {
                format!("https://api.atlassian.com/ex/jira/{cloud_id}{path}")
            }
        };
        let url = Url::parse(&base).map_err(|_| Error::other("That is not a Jira address."))?;
        let known = url.host_str().is_some_and(|host| {
            host == "api.atlassian.com"
                || host
                    .strip_suffix(".atlassian.net")
                    .is_some_and(|name| !name.is_empty() && !name.contains('.'))
        });
        if url.scheme() != "https"
            || !known
            || url.port().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(Error::other("That is not a Jira address."));
        }
        Ok(url)
    }
}

pub(super) struct Request {
    pub method: Method,
    pub path: String,
    pub query: Vec<(&'static str, String)>,
    pub json: Option<Value>,
    /// The answer is a file rather than Jira's usual JSON.
    pub file: bool,
}

impl Request {
    pub fn new(method: Method, path: impl Into<String>) -> Self {
        Self {
            method,
            path: path.into(),
            query: Vec::new(),
            json: None,
            file: false,
        }
    }
    pub fn get(path: impl Into<String>) -> Self {
        Self::new(Method::GET, path)
    }
    pub fn file(path: impl Into<String>) -> Self {
        Self {
            file: true,
            ..Self::get(path)
        }
    }
    pub fn json(method: Method, path: impl Into<String>, json: Value) -> Self {
        Self {
            json: Some(json),
            ..Self::new(method, path)
        }
    }
    pub fn query(mut self, name: &'static str, value: impl Into<String>) -> Self {
        self.query.push((name, value.into()));
        self
    }
}

pub(super) struct Response {
    pub status: u16,
    /// Jira can answer an expired token as if nobody were signed in, with empty results.
    pub auth_failed: bool,
    /// Where a redirect points. It is never followed, and can hold a temporary access token.
    pub location: Option<String>,
    pub body: Vec<u8>,
}

pub(super) fn unreadable() -> Error {
    Error::other("Jira sent an answer inlark could not read. Try again.")
}

pub(super) fn unconfirmed() -> Error {
    Error::new(
        ErrorKind::Unconfirmed,
        "Jira did not confirm this. Check the ticket before trying again.",
    )
}

impl Response {
    pub fn json(&self) -> Result<Value> {
        serde_json::from_slice(&self.body).map_err(|_| unreadable())
    }

    /// Jira's own words, which usually name the field or rule that got in the way.
    pub fn reason(&self) -> Option<String> {
        let body = self.json().ok()?;
        let texts = body["errorMessages"]
            .as_array()
            .into_iter()
            .flatten()
            .chain(
                body["errors"]
                    .as_object()
                    .into_iter()
                    .flat_map(|e| e.values()),
            )
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(" ");
        let text: String = texts.trim().chars().take(300).collect();
        (!text.is_empty()).then_some(text)
    }

    pub fn check(&self) -> Result<()> {
        self.verdict().inspect_err(|error| {
            event_log::note_cause(&error.message, format!("HTTP {}", self.status));
        })
    }

    fn verdict(&self) -> Result<()> {
        if self.auth_failed || self.status == 401 {
            return Err(Error::new(
                ErrorKind::SignIn,
                "Jira no longer accepts your sign-in. Your API key may have expired.",
            ));
        }
        match self.status {
            200..=299 => Ok(()),
            403 => Err(Error::other(self.reason().unwrap_or_else(|| {
                "Your Jira account isn’t allowed to do this.".into()
            }))),
            404 => Err(Error::other(
                "This ticket doesn’t exist, or you don’t have access to it.",
            )),
            429 => Err(Error::other(
                "Jira is limiting requests. Wait a moment and try again.",
            )),
            500..=599 => Err(Error::other(
                "Jira is having trouble right now. Try again shortly.",
            )),
            _ => {
                Err(Error::other(self.reason().unwrap_or_else(|| {
                    "Jira didn’t accept this request.".into()
                })))
            }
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
    fn send(&self, host: &Host, auth: Option<&Connection>, request: Request) -> Result<Response>;
}

pub(super) struct JiraHttp(Client);

impl JiraHttp {
    pub fn new() -> Result<Self> {
        Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(30))
            .build()
            .map(Self)
            .map_err(|_| Error::other("Could not start the Jira connection."))
    }
}

impl Transport for JiraHttp {
    fn send(&self, host: &Host, auth: Option<&Connection>, request: Request) -> Result<Response> {
        let mut url = host.url(&request.path)?;
        if !request.query.is_empty() {
            url.query_pairs_mut().extend_pairs(&request.query);
        }
        let reading = request.method == Method::GET || request.path.ends_with("/search/jql");
        let mut builder = self.0.request(request.method, url).header(
            "Accept",
            if request.file {
                "*/*"
            } else {
                "application/json"
            },
        );
        if request.file {
            builder = builder.timeout(Duration::from_secs(120));
        }
        if let Some(auth) = auth {
            builder = builder.basic_auth(&auth.email, Some(&auth.token));
        }
        if let Some(json) = request.json {
            builder = builder.json(&json);
        }
        let lost = |sent: bool| {
            if sent && !reading {
                unconfirmed()
            } else {
                Error::new(
                    ErrorKind::Network,
                    "Could not reach Jira. Check your connection and try again.",
                )
            }
        };
        let response = builder.send().map_err(|error| {
            let shown = lost(!error.is_connect());
            event_log::note_cause(&shown.message, event_log::describe_http(&error));
            shown
        })?;
        let status = response.status().as_u16();
        let auth_failed = response
            .headers()
            .get("x-seraph-loginreason")
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| value.contains("AUTHENTICATED_FAILED"));
        let location = response
            .headers()
            .get("location")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let limit = if request.file { FILE_LIMIT } else { LIMIT };
        let mut body = Vec::new();
        response
            .take(limit + 1)
            .read_to_end(&mut body)
            .map_err(|_| lost(true))?;
        if body.len() as u64 > limit {
            return Err(Error::other("This is too large to open in inlark."));
        }
        Ok(Response {
            status,
            auth_failed,
            location,
            body,
        })
    }
}

#[cfg(test)]
pub(super) fn address(host: &Host, path: &str) -> Result<String> {
    host.url(path).map(String::from)
}
