use super::{Connection, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;

// Deliberately not Debug or exposed through an IPC command.
#[derive(Deserialize, Serialize)]
pub(super) struct SavedConnection {
    pub connection: Connection,
    pub token: String,
}

pub(super) trait CredentialStore: Send + Sync {
    fn load(&self) -> Result<Option<SavedConnection>>;
    fn save(&self, connection: &SavedConnection) -> Result<()>;
    fn delete(&self) -> Result<()>;
}

pub(super) struct SystemStore {
    profile_key: String,
}

impl SystemStore {
    pub fn new(profile: &Path) -> Self {
        let digest = Sha256::digest(profile.to_string_lossy().as_bytes());
        Self {
            profile_key: format!(
                "profile-{}",
                digest
                    .iter()
                    .map(|byte| format!("{byte:02x}"))
                    .collect::<String>()
            ),
        }
    }

    fn entry(&self) -> Result<keyring::Entry> {
        keyring::Entry::new("com.inlark.github", &self.profile_key)
            .map_err(|_| "Could not open your system credential store for GitHub.")
    }
}

impl CredentialStore for SystemStore {
    fn load(&self) -> Result<Option<SavedConnection>> {
        match self.entry()?.get_password() {
            Ok(secret) if secret.len() <= 4096 => {
                let saved: SavedConnection = serde_json::from_str(&secret)
                    .map_err(|_| "Your saved GitHub connection is invalid. Connect GitHub again.")?;
                if !saved.connection.valid() || super::validate_token(&saved.token).is_err() {
                    return Err("Your saved GitHub connection is invalid. Connect GitHub again.");
                }
                Ok(Some(saved))
            }
            Ok(_) => Err("Your saved GitHub connection is invalid. Connect GitHub again."),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err("Could not read your GitHub connection. Unlock your system credential store and try again."),
        }
    }

    fn save(&self, connection: &SavedConnection) -> Result<()> {
        let secret = serde_json::to_string(connection)
            .map_err(|_| "Could not save your GitHub connection.")?;
        self.entry()?.set_password(&secret)
            .map_err(|_| "Could not save your GitHub connection. Unlock your system credential store and try again.")
    }

    fn delete(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(
                "Could not disconnect GitHub. Unlock your system credential store and try again.",
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scopes_credentials_to_the_profile_and_github_service() {
        let one = SystemStore::new(Path::new("/profiles/one"));
        assert_eq!(
            one.profile_key,
            SystemStore::new(Path::new("/profiles/one")).profile_key
        );
        assert_ne!(
            one.profile_key,
            SystemStore::new(Path::new("/profiles/two")).profile_key
        );
    }
}
