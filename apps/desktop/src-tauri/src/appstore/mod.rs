//! Read-only App Store Connect access. Private keys never leave the native credential store.
mod api;
mod credentials;
pub mod model;

use credentials::{CredentialStore, SavedKey, SystemStore};
use model::*;
use std::{path::Path, sync::Arc};
use tauri::async_runtime::{spawn_blocking, Mutex};

pub type Result<T> = std::result::Result<T, &'static str>;

pub struct AppStore {
    api: api::Api,
    credentials: Arc<dyn CredentialStore>,
    // Connection changes are exclusive; reads only hold this long enough to load the key.
    operation: Mutex<()>,
}

impl AppStore {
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
            .map_err(|_| "The App Store Connect credential operation could not finish.")?
    }

    async fn token(&self) -> Result<String> {
        let _guard = self.operation.lock().await;
        self.with_store(|store| store.load())
            .await?
            .ok_or("Connect App Store Connect in Settings → Integrations to continue.")?
            .token()
    }

    pub async fn connected(&self) -> Result<bool> {
        let _guard = self.operation.lock().await;
        self.with_store(|store| store.load().map(|key| key.is_some()))
            .await
    }

    pub async fn connect(
        &self,
        issuer_id: String,
        key_id: String,
        private_key: String,
    ) -> Result<()> {
        let key = SavedKey::new(&issuer_id, &key_id, &private_key)?;
        let _guard = self.operation.lock().await;
        // Validate the replacement before touching an existing working key.
        self.api.apps(&key.token()?, None).await?;
        self.with_store(move |store| store.save(&key)).await
    }

    pub async fn disconnect(&self) -> Result<()> {
        let _guard = self.operation.lock().await;
        self.with_store(|store| store.delete()).await
    }

    pub async fn apps(&self, cursor: Option<&str>) -> Result<Page<App>> {
        self.api.apps(&self.token().await?, cursor).await
    }

    pub async fn versions(&self, app: &str) -> Result<Vec<Version>> {
        self.api.versions(&self.token().await?, app).await
    }

    pub async fn reviews(&self, app: &str) -> Result<Vec<Review>> {
        self.api.reviews(&self.token().await?, app).await
    }

    pub async fn builds(&self, app: &str) -> Result<Vec<Build>> {
        self.api.builds(&self.token().await?, app).await
    }
}

#[cfg(test)]
mod tests;
