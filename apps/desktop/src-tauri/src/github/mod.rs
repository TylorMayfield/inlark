//! GitHub integration, separate from mail authentication and local Git worktrees.
mod api;
mod credentials;
mod pull_requests;
pub use pull_requests::{PullRequest, PullRequestDraft, PullRequestOutcome};

use crate::repositories::{valid_owner, Repository, RepositoryReference};
use credentials::{CredentialStore, SavedConnection, SystemStore};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::Arc};
use tauri::async_runtime::{spawn_blocking, Mutex};

pub type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Deserialize, Serialize)]
pub struct Connection {
    pub id: String,
    pub login: String,
    pub name: Option<String>,
}

impl Connection {
    fn valid(&self) -> bool {
        self.id
            .parse::<u64>()
            .is_ok_and(|id| id > 0 && id.to_string() == self.id)
            && valid_owner(&self.login)
            && self.name.as_ref().is_none_or(|name| name.len() <= 1024)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryPage {
    pub repositories: Vec<Repository>,
    pub next_page: Option<u32>,
}

fn validate_token(token: &str) -> Result<()> {
    if (20..=255).contains(&token.len())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        Ok(())
    } else {
        Err("Enter a valid GitHub personal access token.")
    }
}

pub struct GitHub {
    api: api::Api,
    credentials: Arc<dyn CredentialStore>,
    // Serializes connects/disconnects with reads, preventing credential replacement mid-request.
    operation: Mutex<()>,
}

impl GitHub {
    pub fn new(profile: &Path) -> Result<Self> {
        Ok(Self {
            api: api::Api::new()?,
            credentials: Arc::new(SystemStore::new(profile)),
            operation: Mutex::new(()),
        })
    }

    async fn with_store<T: Send + 'static>(
        &self,
        action: impl FnOnce(&dyn CredentialStore) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let credentials = self.credentials.clone();
        spawn_blocking(move || action(credentials.as_ref()))
            .await
            .map_err(|_| "The GitHub credential operation could not finish.")?
    }

    pub async fn connection(&self) -> Result<Option<Connection>> {
        let _guard = self.operation.lock().await;
        self.with_store(|store| {
            store
                .load()
                .map(|saved| saved.map(|saved| saved.connection))
        })
        .await
    }

    pub async fn connect(&self, token: String) -> Result<Connection> {
        let token = token.trim().to_owned();
        validate_token(&token)?;
        let _guard = self.operation.lock().await;
        let connection = self.api.connection(&token).await?;
        // Validate repository access before replacing an existing, working connection.
        self.api.repositories(&token, 1).await?;
        let result = connection.clone();
        self.with_store(move |store| store.save(&SavedConnection { connection, token }))
            .await?;
        Ok(result)
    }

    pub async fn disconnect(&self) -> Result<()> {
        let _guard = self.operation.lock().await;
        self.with_store(|store| store.delete()).await
    }

    pub async fn repositories(&self, page: u32) -> Result<RepositoryPage> {
        let _guard = self.operation.lock().await;
        let saved = self
            .with_store(|store| store.load())
            .await?
            .ok_or("Connect GitHub to browse your repositories.")?;
        self.api.repositories(&saved.token, page).await
    }

    pub async fn repository(&self, reference: &RepositoryReference) -> Result<Repository> {
        reference.validate()?;
        let _guard = self.operation.lock().await;
        // Public repositories work even when a saved token has expired or the keyring
        // is locked. Private lookup and anonymous rate limits can retry with a token.
        let anonymous_error = match self.api.repository(None, reference).await {
            Ok(repository) => return Ok(repository),
            Err(error) if error.may_require_authentication() => error,
            Err(error) => return Err(error.message()),
        };
        let saved = self.with_store(|store| store.load()).await?;
        match saved {
            Some(saved) => self
                .api
                .repository(Some(&saved.token), reference)
                .await
                .map_err(api::RequestError::message),
            None => Err(anonymous_error.message()),
        }
    }

    /// Run native Git work without returning a token through IPC or saving it in Git config.
    pub async fn git_operation<T: Send + 'static>(
        &self,
        requires_token: bool,
        operation: impl FnOnce(Option<&str>) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let token = if requires_token {
            let _guard = self.operation.lock().await;
            Some(
                self.with_store(|store| store.load())
                    .await?
                    .ok_or("Connect GitHub with repository Contents permission to continue.")?
                    .token,
            )
        } else {
            None
        };
        // Credential replacement/disconnect is not held up by a long clone. This
        // snapshot is used only by the already-requested operation, then dropped.
        spawn_blocking(move || operation(token.as_deref()))
            .await
            .map_err(|_| "The local Git operation could not finish.")?
    }
}

#[cfg(test)]
mod tests;
