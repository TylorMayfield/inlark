use super::{model::*, Result};
use reqwest::{header, Client, StatusCode};
use serde::{de::DeserializeOwned, Deserialize};
use std::time::Duration;

pub(super) struct Api {
    client: Client,
    pub(super) origin: String,
}

#[derive(Deserialize)]
struct Document<T> {
    data: Vec<Data<T>>,
    #[serde(default)]
    links: Links,
}

#[derive(Deserialize)]
struct Data<T> {
    id: String,
    attributes: T,
}

#[derive(Deserialize, Default)]
struct Links {
    next: Option<String>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn valid_cursor(cursor: &str) -> bool {
    !cursor.is_empty() && cursor.len() <= 2048 && !cursor.chars().any(char::is_control)
}

impl Api {
    pub fn new() -> Result<Self> {
        Ok(Self {
            client: Client::builder()
                .user_agent("inlark-desktop")
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(20))
                .build()
                .map_err(|_| "Could not start the App Store Connect connection.")?,
            origin: "https://api.appstoreconnect.apple.com/".into(),
        })
    }

    async fn get<T: DeserializeOwned>(
        &self,
        token: &str,
        path: &[&str],
        query: &[(&str, &str)],
    ) -> Result<Document<T>> {
        let mut url =
            url::Url::parse(&self.origin).map_err(|_| "Invalid App Store Connect origin.")?;
        url.path_segments_mut()
            .map_err(|_| "Invalid App Store Connect origin.")?
            .pop_if_empty()
            .extend(path);
        let mut authorization = header::HeaderValue::from_str(&format!("Bearer {token}"))
            .map_err(|_| "Could not sign the App Store Connect request.")?;
        authorization.set_sensitive(true);
        let mut response = self
            .client
            .get(url)
            .query(query)
            .header(header::AUTHORIZATION, authorization)
            .header(header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|_| {
                "Could not reach App Store Connect. Check your connection and try again."
            })?;
        if response.status() != StatusCode::OK {
            return Err(response_error(response.status()));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "The App Store Connect response was interrupted. Try again.")?
        {
            if bytes.len() + chunk.len() > 2 * 1024 * 1024 {
                return Err("App Store Connect returned too much data.");
            }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&bytes)
            .map_err(|_| "App Store Connect returned an unexpected response. Try again.")
    }

    pub async fn apps(&self, token: &str, cursor: Option<&str>) -> Result<Page<App>> {
        let mut query = vec![("limit", "200"), ("fields[apps]", "name,bundleId")];
        if let Some(cursor) = cursor {
            if !valid_cursor(cursor) {
                return Err("This App Store Connect page is invalid.");
            }
            query.push(("cursor", cursor));
        }
        let document = self.get(token, &["v1", "apps"], &query).await?;
        // Keep only the cursor. The next request is rebuilt on our fixed origin.
        let next_cursor = match document.links.next.as_deref() {
            None => None,
            Some(next) => Some(
                url::Url::parse(next)
                    .ok()
                    .and_then(|url| {
                        url.query_pairs()
                            .find(|(name, _)| name == "cursor")
                            .map(|(_, value)| value.into_owned())
                    })
                    .filter(|value| valid_cursor(value) && Some(value.as_str()) != cursor)
                    .ok_or("App Store Connect returned an invalid page cursor.")?,
            ),
        };
        Ok(Page {
            items: resources(document),
            next_cursor,
        })
    }

    pub async fn versions(&self, token: &str, app: &str) -> Result<Vec<Version>> {
        self.related(
            token,
            app,
            &["v1", "apps", app, "appStoreVersions"],
            &[("limit", "200")],
        )
        .await
    }

    pub async fn reviews(&self, token: &str, app: &str) -> Result<Vec<Review>> {
        self.related(
            token,
            app,
            &["v1", "apps", app, "customerReviews"],
            &[("limit", "50"), ("sort", "-createdDate")],
        )
        .await
    }

    pub async fn builds(&self, token: &str, app: &str) -> Result<Vec<Build>> {
        self.related(
            token,
            app,
            &["v1", "builds"],
            &[
                ("filter[app]", app),
                ("limit", "20"),
                ("sort", "-uploadedDate"),
            ],
        )
        .await
    }

    async fn related<T: DeserializeOwned>(
        &self,
        token: &str,
        app: &str,
        path: &[&str],
        query: &[(&str, &str)],
    ) -> Result<Vec<Resource<T>>> {
        if !valid_id(app) {
            return Err("This App Store app identifier is invalid.");
        }
        Ok(resources(self.get(token, path, query).await?))
    }
}

fn resources<T>(document: Document<T>) -> Vec<Resource<T>> {
    document
        .data
        .into_iter()
        .map(|data| Resource {
            id: data.id,
            attributes: data.attributes,
        })
        .collect()
}

pub(super) fn response_error(status: StatusCode) -> &'static str {
    match status {
        StatusCode::UNAUTHORIZED => "Apple rejected this key. Check the Issuer ID, Key ID, and private key, or update a revoked key in Settings → Integrations.",
        StatusCode::FORBIDDEN => "Apple denied access. Check this key’s role, and accept any pending agreements in App Store Connect.",
        StatusCode::NOT_FOUND => "This app could not be found in App Store Connect.",
        StatusCode::TOO_MANY_REQUESTS => "Apple is limiting requests. Wait a few minutes, then refresh.",
        _ => "App Store Connect could not complete the request. Try again shortly.",
    }
}
