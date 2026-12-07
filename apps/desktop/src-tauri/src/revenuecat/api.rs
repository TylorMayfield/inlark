use super::{model::*, Result};
use reqwest::{header, Client, StatusCode};
use serde::{de::DeserializeOwned, Deserialize};
use std::time::{Duration, Instant};

#[derive(Clone)]
pub(super) struct Api {
    client: Client,
    origin: String,
    deadline: Option<Instant>,
}

pub(super) fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 2048
        && id != "."
        && id != ".."
        && !id.chars().any(char::is_control)
}

impl Api {
    #[cfg(test)]
    pub(super) fn set_fixture_origin(&mut self, origin: String) {
        self.origin = origin;
    }

    pub fn new() -> Result<Self> {
        Ok(Self {
            client: Client::builder()
                .user_agent("inlark-desktop")
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(20))
                .build()
                .map_err(|_| "Could not start the RevenueCat connection.")?,
            origin: "https://api.revenuecat.com/v2/".into(),
            deadline: None,
        })
    }

    pub(super) fn with_deadline(&self, deadline: Instant) -> Self {
        Self {
            deadline: Some(deadline),
            ..self.clone()
        }
    }

    async fn get<T: DeserializeOwned>(
        &self,
        token: &str,
        path: &[&str],
        query: &[(&str, &str)],
    ) -> Result<T> {
        let mut url =
            url::Url::parse(&self.origin).map_err(|_| "Invalid RevenueCat API origin.")?;
        for part in path {
            if !valid_id(part) {
                return Err("This RevenueCat identifier is invalid.");
            }
        }
        url.path_segments_mut()
            .map_err(|_| "Invalid RevenueCat API origin.")?
            .pop_if_empty()
            .extend(path);
        let mut authorization = header::HeaderValue::from_str(&format!("Bearer {token}"))
            .map_err(|_| "Enter a valid RevenueCat v2 API key.")?;
        authorization.set_sensitive(true);
        let mut request = self
            .client
            .get(url)
            .query(query)
            .header(header::AUTHORIZATION, authorization)
            .header(header::ACCEPT, "application/json");
        if let Some(deadline) = self.deadline {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err("The RevenueCat metrics check reached its time limit.");
            }
            request = request.timeout(remaining.min(Duration::from_secs(20)));
        }
        let mut response = request.send().await.map_err(|error| {
            if error.is_timeout() && self.deadline.is_some() {
                "The RevenueCat metrics check reached its time limit."
            } else {
                "Could not reach RevenueCat. Check your connection and try again."
            }
        })?;
        if response.status() != StatusCode::OK {
            return Err(response_error(response.status()));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|error| {
            if error.is_timeout() && self.deadline.is_some() {
                "The RevenueCat metrics check reached its time limit."
            } else {
                "The RevenueCat response was interrupted. Try again."
            }
        })? {
            if bytes.len() + chunk.len() > 2 * 1024 * 1024 {
                return Err("RevenueCat returned too much data. Try a smaller selection.");
            }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&bytes)
            .map_err(|_| "RevenueCat returned an unexpected response. Try again.")
    }

    pub async fn page<T: DeserializeOwned + serde::Serialize>(
        &self,
        token: &str,
        path: &[&str],
        cursor: Option<&str>,
        search: Option<&str>,
    ) -> Result<Page<T>> {
        #[derive(Deserialize)]
        struct List<T> {
            items: Vec<T>,
            next_page: Option<String>,
        }
        let mut query = vec![("limit", "100")];
        if let Some(cursor) = cursor {
            if !valid_id(cursor) {
                return Err("This RevenueCat page is invalid.");
            }
            query.push(("starting_after", cursor));
        }
        if let Some(search) = search {
            query.push(("search", search));
        }
        let result: List<T> = self.get(token, path, &query).await?;
        if result.items.len() > 100 {
            return Err("RevenueCat returned an invalid page.");
        }
        // Ignore provider URLs entirely. Pagination is rebuilt on our fixed origin.
        let next_cursor = if result.next_page.is_some() {
            let id = result
                .items
                .last()
                .and_then(|item| serde_json::to_value(item).ok())
                .and_then(|item| item.get("id").and_then(|id| id.as_str()).map(str::to_owned))
                .filter(|id| valid_id(id) && Some(id.as_str()) != cursor)
                .ok_or("RevenueCat returned an invalid page cursor.")?;
            Some(id)
        } else {
            None
        };
        Ok(Page {
            items: result.items,
            next_cursor,
            key_kind: None,
        })
    }

    pub async fn overview(&self, token: &str, project: &str) -> Result<Overview> {
        self.get(
            token,
            &["projects", project, "metrics", "overview"],
            &[("currency", "USD")],
        )
        .await
    }
}

fn response_error(status: StatusCode) -> &'static str {
    match status {
        StatusCode::UNAUTHORIZED => "Your RevenueCat key has expired or was revoked. Update it in Settings → Integrations.",
        StatusCode::FORBIDDEN => "RevenueCat denied access. Check this key’s project selection and read permissions for this view.",
        StatusCode::NOT_FOUND => "This RevenueCat project or customer could not be found.",
        StatusCode::TOO_MANY_REQUESTS => "RevenueCat is limiting requests. Wait a minute, then refresh.",
        _ => "RevenueCat could not complete the request. Try again shortly.",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal_and_control_characters() {
        for id in ["", ".", "..", "bad\nheader", "bad\0id"] {
            assert!(!valid_id(id));
        }
        assert!(valid_id("$RCAnonymousID:abc/with?characters"));
    }

    #[test]
    fn safe_errors_distinguish_access_rate_limits_and_authentication() {
        assert!(response_error(StatusCode::UNAUTHORIZED).contains("Update it"));
        assert!(response_error(StatusCode::FORBIDDEN).contains("read permissions"));
        assert!(response_error(StatusCode::TOO_MANY_REQUESTS).contains("Wait a minute"));
    }
}
