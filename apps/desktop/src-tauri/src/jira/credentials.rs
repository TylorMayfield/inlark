use super::{http::Host, model::Account, Error, ErrorKind, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;

/// Everything needed to talk to one Jira site. Never sent to the UI and never written to a file.
#[derive(Clone, Serialize, Deserialize)]
pub struct Connection {
    pub(super) site: String,
    pub(super) cloud_id: Option<String>,
    pub(super) email: String,
    pub(super) token: String,
    pub(super) account_id: String,
    pub(super) name: String,
}

impl Connection {
    pub(super) fn host(&self) -> Host {
        match &self.cloud_id {
            Some(id) => Host::Gateway(id.clone()),
            None => Host::Site(self.site.clone()),
        }
    }

    pub fn account(&self) -> Account {
        Account {
            site: self.site.clone(),
            id: self.account_id.clone(),
            name: self.name.clone(),
            email: self.email.clone(),
        }
    }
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
        keyring::Entry::new("com.inlark.jira", &self.account)
            .map_err(|_| Error::other("Could not open your system credential store for Jira."))
    }

    pub fn load(&self) -> Result<Option<Connection>> {
        match self.entry()?.get_password() {
            Ok(saved) => serde_json::from_str(&saved).map(Some).map_err(|_| {
                Error::new(
                    ErrorKind::SignIn,
                    "Your saved Jira sign-in can’t be read. Connect again.",
                )
            }),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(Error::other(
                "Could not read your Jira sign-in. Unlock your system credential store and try again.",
            )),
        }
    }

    pub fn save(&self, connection: &Connection) -> Result<()> {
        let failed = || {
            Error::other(
                "Could not save your Jira sign-in. Unlock your system credential store and try again.",
            )
        };
        let value = serde_json::to_string(connection).map_err(|_| failed())?;
        self.entry()?.set_password(&value).map_err(|_| failed())
    }

    pub fn delete(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(Error::other(
                "Could not remove your Jira sign-in. Unlock your system credential store and try again.",
            )),
        }
    }
}
