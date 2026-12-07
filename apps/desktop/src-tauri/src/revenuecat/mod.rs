//! Read-only RevenueCat workspace. Keys never leave the native credential store.
mod api;
pub mod assistant;
mod credentials;
pub mod model;

use credentials::{CredentialStore, SavedConnection, SystemStore};
use model::*;
use std::{path::Path, sync::Arc};
use tauri::async_runtime::{spawn_blocking, Mutex};

pub type Result<T> = std::result::Result<T, &'static str>;

fn validate_token(token: &str) -> Result<()> {
    if (20..=255).contains(&token.len())
        && (token.starts_with("sk_") || token.starts_with("dk_"))
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        Ok(())
    } else {
        Err("Enter a RevenueCat v2 secret or developer API key (sk_ or dk_).")
    }
}

pub struct RevenueCat {
    api: api::Api,
    credentials: Arc<dyn CredentialStore>,
    operation: Mutex<()>,
}

impl RevenueCat {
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
        let store = self.credentials.clone();
        spawn_blocking(move || action(store.as_ref()))
            .await
            .map_err(|_| "The RevenueCat credential operation could not finish.")?
    }

    pub async fn connected(&self) -> Result<bool> {
        let _guard = self.operation.lock().await;
        self.with_store(|store| store.load().map(|saved| saved.is_some()))
            .await
    }

    pub async fn connect(&self, token: String) -> Result<()> {
        let token = token.trim().to_owned();
        validate_token(&token)?;
        let _guard = self.operation.lock().await;
        // Validate the replacement before touching an existing working key.
        self.api
            .page::<Project>(&token, &["projects"], None, None)
            .await?;
        self.with_store(move |store| store.save(&SavedConnection { token }))
            .await
    }

    pub async fn disconnect(&self) -> Result<()> {
        let _guard = self.operation.lock().await;
        self.with_store(|store| store.delete()).await
    }

    async fn token(&self) -> Result<String> {
        self.with_store(|store| store.load())
            .await?
            .map(|saved| saved.token)
            .ok_or("Connect RevenueCat in Settings → Integrations to continue.")
    }

    pub async fn projects(&self, cursor: Option<&str>) -> Result<Page<Project>> {
        let _guard = self.operation.lock().await;
        let token = self.token().await?;
        let mut page = self.api.page(&token, &["projects"], cursor, None).await?;
        // Report only the credential category used for this exact API request.
        // Never return the key itself, any substring of it, or a fingerprint.
        page.key_kind = Some(if token.starts_with("dk_") {
            KeyKind::Developer
        } else {
            KeyKind::ProjectSecret
        });
        Ok(page)
    }

    pub async fn overview(&self, project: &str) -> Result<Overview> {
        let _guard = self.operation.lock().await;
        self.api.overview(&self.token().await?, project).await
    }

    pub async fn apps(&self, project: &str, cursor: Option<&str>) -> Result<Page<App>> {
        let _guard = self.operation.lock().await;
        self.api
            .page(
                &self.token().await?,
                &["projects", project, "apps"],
                cursor,
                None,
            )
            .await
    }

    pub async fn products(&self, project: &str, cursor: Option<&str>) -> Result<Page<Product>> {
        let _guard = self.operation.lock().await;
        self.api
            .page(
                &self.token().await?,
                &["projects", project, "products"],
                cursor,
                None,
            )
            .await
    }

    pub async fn customers(
        &self,
        project: &str,
        search: &str,
        cursor: Option<&str>,
    ) -> Result<Page<Customer>> {
        let search = search.trim();
        if search.is_empty() || search.len() > 2048 || search.chars().any(char::is_control) {
            return Err("Enter a customer email, app user ID, or transaction ID.");
        }
        let _guard = self.operation.lock().await;
        self.api
            .page(
                &self.token().await?,
                &["projects", project, "customers"],
                cursor,
                Some(search),
            )
            .await
    }

    pub async fn subscriptions(
        &self,
        project: &str,
        customer: &str,
        cursor: Option<&str>,
    ) -> Result<Page<Subscription>> {
        let _guard = self.operation.lock().await;
        self.api
            .page(
                &self.token().await?,
                &["projects", project, "customers", customer, "subscriptions"],
                cursor,
                None,
            )
            .await
    }
}

#[cfg(test)]
mod tests;
