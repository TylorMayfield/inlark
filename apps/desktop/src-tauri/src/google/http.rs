use super::{Error, Result};
use crate::event_log;
use reqwest::{blocking::Client, Method};
use serde_json::Value;
use std::{io::Read, time::Duration};
use url::Url;

pub(super) struct Request {
    pub method: Method,
    pub url: Url,
    pub bearer: Option<String>,
    pub form: Option<Vec<(String, String)>>,
    pub json: Option<Value>,
    pub etag: Option<String>,
}

impl Request {
    pub fn new(method: Method, url: Url) -> Self {
        Self {
            method,
            url,
            bearer: None,
            form: None,
            json: None,
            etag: None,
        }
    }
}

pub(super) struct Response {
    pub status: u16,
    pub body: Vec<u8>,
}

impl Response {
    pub fn check(&self) -> Result<()> {
        self.verdict().inspect_err(|error| {
            event_log::note_cause(error.message(), format!("HTTP {}", self.status));
        })
    }

    fn verdict(&self) -> Result<()> {
        match self.status {
            200..=299 => Ok(()),
            401 => Err(Error::Reauthorize),
            403 => Err(Error::MissingPermission),
            404 => Err(Error::NotFound),
            409 => Err(Error::AlreadyExists),
            410 => Err(Error::SyncExpired),
            412 => Err(Error::Conflict),
            429 => Err(Error::RateLimited),
            _ => Err(Error::Provider),
        }
    }

    pub fn decode<T: serde::de::DeserializeOwned>(&self) -> Result<T> {
        self.check()?;
        serde_json::from_slice(&self.body).map_err(|_| Error::Provider)
    }
}

pub(super) trait Transport: Send + Sync {
    fn send(&self, request: Request) -> Result<Response>;
}

pub(super) struct GoogleHttp(Client);
impl GoogleHttp {
    pub fn new() -> Result<Self> {
        Client::builder()
            .https_only(true)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(20))
            .build()
            .map(Self)
            .map_err(|_| Error::Network)
    }
}

impl Transport for GoogleHttp {
    fn send(&self, request: Request) -> Result<Response> {
        // Keep endpoints fixed even if a future adapter accidentally passes a different URL.
        if request.url.scheme() != "https"
            || !matches!(
                request.url.host_str(),
                Some("www.googleapis.com" | "oauth2.googleapis.com")
            )
            || !request.url.username().is_empty()
            || request.url.password().is_some()
            || request.url.port().is_some()
            || request.url.fragment().is_some()
        {
            return Err(Error::InvalidInput);
        }
        let mut builder = self.0.request(request.method, request.url);
        if let Some(token) = request.bearer {
            builder = builder.bearer_auth(token);
        }
        if let Some(form) = request.form {
            builder = builder.form(&form);
        }
        if let Some(json) = request.json {
            builder = builder.json(&json);
        }
        if let Some(etag) = request.etag {
            builder = builder.header("If-Match", etag);
        }
        let response = builder.send().map_err(|error| {
            event_log::note_cause(Error::Network.message(), event_log::describe_http(&error));
            Error::Network
        })?;
        let status = response.status().as_u16();
        const LIMIT: u64 = 4 * 1024 * 1024;
        if response.content_length().is_some_and(|size| size > LIMIT) {
            return Err(Error::Provider);
        }
        let mut body = Vec::new();
        response
            .take(LIMIT + 1)
            .read_to_end(&mut body)
            .map_err(|_| Error::Network)?;
        if body.len() as u64 > LIMIT {
            return Err(Error::Provider);
        }
        Ok(Response { status, body })
    }
}

#[cfg(test)]
pub(super) mod testing {
    use super::*;
    use std::{collections::VecDeque, sync::Mutex};

    #[derive(Default)]
    pub struct FakeHttp {
        pub(in crate::google) requests: Mutex<Vec<Request>>,
        replies: Mutex<VecDeque<Response>>,
        pub before_send: Mutex<Option<std::sync::Arc<dyn Fn() + Send + Sync>>>,
    }
    impl FakeHttp {
        pub fn reply(&self, status: u16, json: Value) {
            self.replies.lock().unwrap().push_back(Response {
                status,
                body: serde_json::to_vec(&json).unwrap(),
            });
        }
    }
    impl Transport for FakeHttp {
        fn send(&self, request: Request) -> Result<Response> {
            self.requests.lock().unwrap().push(request);
            let hook = self.before_send.lock().unwrap().clone();
            if let Some(hook) = hook {
                hook();
            }
            self.replies
                .lock()
                .unwrap()
                .pop_front()
                .ok_or(Error::Network)
        }
    }
}
