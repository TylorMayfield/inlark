use super::http::Region;
use crate::jira::{Error, ErrorKind, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;

/// The person's Zephyr key. Never sent to the UI and never written to a file.
#[derive(Clone, Serialize, Deserialize)]
pub struct Connection {
    /// The Jira site it was added for. A key only works for one site.
    pub(super) site: String,
    pub(super) region: Region,
    pub(super) token: String,
}

pub struct CredentialStore {
    account: String,
}

impl CredentialStore {
    pub fn new(profile: &Path) -> Self {
        let digest = Sha256::digest(profile.to_string_lossy().as_bytes());
        let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
        Self {
            account: format!("profile-{hex}"),
        }
    }

    fn entry(&self) -> Result<keyring::Entry> {
        keyring::Entry::new("com.inlark.zephyr", &self.account)
            .map_err(|_| Error::other("Could not open your system credential store for Zephyr."))
    }

    pub fn load(&self) -> Result<Option<Connection>> {
        match self.entry()?.get_password() {
            Ok(saved) => serde_json::from_str(&saved).map(Some).map_err(|_| {
                Error::new(
                    ErrorKind::SignIn,
                    "Your saved Zephyr key can’t be read. Add it again.",
                )
            }),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(Error::other(
                "Could not read your Zephyr key. Unlock your system credential store and try again.",
            )),
        }
    }

    pub fn save(&self, connection: &Connection) -> Result<()> {
        let failed = || {
            Error::other(
                "Could not save your Zephyr key. Unlock your system credential store and try again.",
            )
        };
        let value = serde_json::to_string(connection).map_err(|_| failed())?;
        self.entry()?.set_password(&value).map_err(|_| failed())
    }

    pub fn delete(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(Error::other(
                "Could not remove your Zephyr key. Unlock your system credential store and try again.",
            )),
        }
    }
}
