//! Fixed GitHub API origin. Reads and explicit PR creation share bounded, sanitized HTTP handling.
use super::{Connection, RepositoryPage, Result};
use crate::repositories::{Provider, Repository, RepositoryReference};
use reqwest::{header, Client, StatusCode};
use serde::{de::DeserializeOwned, Deserialize};
use std::time::Duration;

const PAGE_SIZE: u32 = 30;
const MAX_RESPONSE: usize = 2 * 1024 * 1024;

pub(super) enum RequestError {
    Http(StatusCode, &'static str),
    Message(&'static str),
    RepositoryRedirect(String),
}

impl RequestError {
    pub fn message(self) -> &'static str {
        match self {
            Self::Http(_, message) | Self::Message(message) => message,
            Self::RepositoryRedirect(_) => {
                "This repository has moved. Use its current GitHub owner/name."
            }
        }
    }

    pub fn may_require_authentication(&self) -> bool {
        matches!(
            self,
            Self::Http(
                StatusCode::NOT_FOUND | StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS,
                _
            )
        )
    }
}

pub(super) struct Api {
    client: Client,
    origin: String,
}

impl Api {
    pub fn new() -> Result<Self> {
        let client = Client::builder()
            .user_agent("inlark-desktop")
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|_| "Could not start the GitHub connection.")?;
        Ok(Self {
            client,
            origin: "https://api.github.com".into(),
        })
    }

    #[cfg(test)]
    pub(super) fn fixture(origin: String) -> Self {
        let mut api = Self::new().unwrap();
        api.origin = origin;
        api
    }

    pub(super) async fn get<T: DeserializeOwned>(
        &self,
        path: &str,
        token: Option<&str>,
    ) -> std::result::Result<(T, bool), RequestError> {
        self.request(reqwest::Method::GET, path, token, None).await
    }

    pub(super) async fn post<T: DeserializeOwned>(
        &self,
        path: &str,
        token: &str,
        body: serde_json::Value,
    ) -> std::result::Result<T, RequestError> {
        self.request(reqwest::Method::POST, path, Some(token), Some(body))
            .await
            .map(|(value, _)| value)
    }

    async fn request<T: DeserializeOwned>(
        &self,
        method: reqwest::Method,
        path: &str,
        token: Option<&str>,
        body: Option<serde_json::Value>,
    ) -> std::result::Result<(T, bool), RequestError> {
        let expected = if method == reqwest::Method::POST {
            StatusCode::CREATED
        } else {
            StatusCode::OK
        };
        let mut request = self
            .client
            .request(method.clone(), format!("{}{path}", self.origin))
            .header(header::ACCEPT, "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2026-03-10");
        if let Some(token) = token {
            let mut auth = header::HeaderValue::from_str(&format!("Bearer {token}"))
                .map_err(|_| RequestError::Message("Enter a valid GitHub access token."))?;
            auth.set_sensitive(true);
            request = request.header(header::AUTHORIZATION, auth);
        }
        if let Some(body) = body {
            request = request.json(&body);
        }
        let mut response = request.send().await.map_err(|_| {
            RequestError::Message("Could not reach GitHub. Check your connection and try again.")
        })?;
        if response.status() != expected {
            // Only repository lookups consume these redirects. Keep credentials on
            // the fixed API origin and accept only GitHub's stable-ID endpoint.
            if method == reqwest::Method::GET && response.status().is_redirection() {
                if let Some(path) = response
                    .headers()
                    .get(header::LOCATION)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|location| repository_redirect(&self.origin, location))
                {
                    return Err(RequestError::RepositoryRedirect(path));
                }
            }
            return Err(RequestError::Http(
                response.status(),
                response_error(response.status(), response.headers()),
            ));
        }
        let next = response
            .headers()
            .get(header::LINK)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|links| {
                links
                    .split(',')
                    .any(|link| link.trim().ends_with("rel=\"next\""))
            });
        let mut body = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| RequestError::Message("The GitHub response was interrupted. Try again."))?
        {
            if body.len() + chunk.len() > MAX_RESPONSE {
                return Err(RequestError::Message("GitHub returned too much repository data. Try a smaller selection of repositories."));
            }
            body.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&body)
            .map(|value| (value, next))
            .map_err(|_| {
                RequestError::Message("GitHub returned an unexpected response. Try again.")
            })
    }

    pub async fn connection(&self, token: &str) -> Result<Connection> {
        #[derive(Deserialize)]
        struct User {
            id: u64,
            login: String,
            name: Option<String>,
        }
        let (user, _) = self
            .get::<User>("/user", Some(token))
            .await
            .map_err(RequestError::message)?;
        let connection = Connection {
            id: user.id.to_string(),
            login: user.login,
            name: user.name,
        };
        if !connection.valid() {
            return Err("GitHub returned an invalid account.");
        }
        Ok(connection)
    }

    pub async fn repositories(&self, token: &str, page: u32) -> Result<RepositoryPage> {
        if !(1..=10_000).contains(&page) {
            return Err("This repository page is invalid.");
        }
        let path =
            format!("/user/repos?sort=updated&direction=desc&per_page={PAGE_SIZE}&page={page}");
        let (repos, next) = self
            .get::<Vec<ApiRepository>>(&path, Some(token))
            .await
            .map_err(RequestError::message)?;
        if repos.len() > PAGE_SIZE as usize {
            return Err("GitHub returned an invalid repository page.");
        }
        Ok(RepositoryPage {
            repositories: repos
                .into_iter()
                .map(ApiRepository::repository)
                .collect::<Result<_>>()?,
            next_page: if next { Some(page + 1) } else { None },
        })
    }

    pub async fn repository(
        &self,
        token: Option<&str>,
        reference: &RepositoryReference,
    ) -> std::result::Result<Repository, RequestError> {
        reference.validate().map_err(RequestError::Message)?;
        let mut path = format!("/repos/{}/{}", reference.owner, reference.name);
        for _ in 0..3 {
            match self.get::<ApiRepository>(&path, token).await {
                Ok((repo, _)) => return repo.repository().map_err(RequestError::Message),
                Err(RequestError::RepositoryRedirect(next)) => path = next,
                Err(error) => return Err(error),
            }
        }
        Err(RequestError::Message(
            "GitHub redirected this repository too many times. Try its current owner/name.",
        ))
    }
}

fn repository_redirect(origin: &str, location: &str) -> Option<String> {
    let base = url::Url::parse(origin).ok()?;
    let target = base.join(location).ok()?;
    if target.origin() != base.origin()
        || !target.username().is_empty()
        || target.password().is_some()
        || target.query().is_some()
        || target.fragment().is_some()
    {
        return None;
    }
    let id = target.path().strip_prefix("/repositories/")?;
    let number = id.parse::<u64>().ok()?;
    (number > 0 && number.to_string() == id).then(|| target.path().to_owned())
}

fn response_error(status: StatusCode, headers: &header::HeaderMap) -> &'static str {
    match status {
        StatusCode::UNAUTHORIZED => "Your GitHub token has expired or was revoked. Connect GitHub again.",
        StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS
            if headers.get("x-ratelimit-remaining").is_some_and(|v| v == "0")
                || headers.contains_key(header::RETRY_AFTER) || status == StatusCode::TOO_MANY_REQUESTS =>
            "GitHub is limiting requests. Wait a little, then try again.",
        StatusCode::FORBIDDEN => "GitHub denied access. Check the token’s repository selection, Metadata read permission, and organization approval.",
        StatusCode::NOT_FOUND => "Repository not found. Check its name and your GitHub token’s repository access.",
        _ if status.is_redirection() => "This repository has moved. Use its current GitHub owner/name.",
        _ => "GitHub could not complete the request. Try again shortly.",
    }
}

#[derive(Deserialize)]
struct ApiRepository {
    id: u64,
    name: String,
    owner: Owner,
    description: Option<String>,
    private: bool,
    archived: bool,
    default_branch: Option<String>,
}

#[derive(Deserialize)]
struct Owner {
    login: String,
}

impl ApiRepository {
    fn repository(self) -> Result<Repository> {
        let repository = Repository {
            provider: Provider::Github,
            id: self.id.to_string(),
            owner: self.owner.login,
            name: self.name,
            description: self.description,
            private: self.private,
            archived: self.archived,
            default_branch: self.default_branch,
        };
        if !repository.valid() {
            return Err("GitHub returned invalid repository details.");
        }
        Ok(repository)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repository_redirects_cannot_send_credentials_to_other_endpoints() {
        let origin = "https://api.github.com";
        assert_eq!(
            repository_redirect(origin, "https://api.github.com/repositories/1234"),
            Some("/repositories/1234".into())
        );
        assert_eq!(
            repository_redirect(origin, "/repositories/1234"),
            Some("/repositories/1234".into())
        );
        for location in [
            "https://other.invalid/repositories/1234",
            "//other.invalid/repositories/1234",
            "http://api.github.com/repositories/1234",
            "https://token@api.github.com/repositories/1234",
            "/repositories/1234?token=secret",
            "/repositories/1234#fragment",
            "/repositories/1234/contents",
            "/repositories/0",
            "/repositories/001",
            "/user",
        ] {
            assert!(
                repository_redirect(origin, location).is_none(),
                "{location}"
            );
        }
    }

    #[test]
    fn distinguishes_rate_limits_from_access_and_authentication_failures() {
        let mut headers = header::HeaderMap::new();
        let denied = response_error(StatusCode::FORBIDDEN, &headers);
        headers.insert(
            "x-ratelimit-remaining",
            header::HeaderValue::from_static("0"),
        );
        assert_ne!(denied, response_error(StatusCode::FORBIDDEN, &headers));
        assert!(response_error(StatusCode::UNAUTHORIZED, &headers).contains("Connect GitHub again"));
        assert!(response_error(StatusCode::MOVED_PERMANENTLY, &headers).contains("has moved"));
    }
}
