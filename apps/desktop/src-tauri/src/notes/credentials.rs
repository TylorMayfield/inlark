use super::{s3::Bucket, Error, ErrorKind, Result};
use sha2::{Digest, Sha256};
use std::path::Path;

/// Keeps the bucket and its keys in the system's credential store. Never in a file.
pub struct CredentialStore {
    account: String,
}

impl CredentialStore {
    pub fn new(profile: &Path) -> Self {
        let digest = Sha256::digest(profile.to_string_lossy().as_bytes());
        Self {
            account: format!("profile-{}", super::store::hex(&digest)),
        }
    }

    fn entry(&self) -> Result<keyring::Entry> {
        keyring::Entry::new("com.inlark.notes", &self.account)
            .map_err(|_| Error::other("Could not open your system credential store for notes."))
    }

    pub fn load(&self) -> Result<Option<Bucket>> {
        match self.entry()?.get_password() {
            Ok(saved) => serde_json::from_str(&saved).map(Some).map_err(|_| {
                Error::new(
                    ErrorKind::SignIn,
                    "Your saved bucket can’t be read. Connect it again.",
                )
            }),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(Error::other(
                "Could not read your bucket’s key. Unlock your system credential store and try again.",
            )),
        }
    }

    pub fn save(&self, bucket: &Bucket) -> Result<()> {
        let failed = || {
            Error::other(
                "Could not save your bucket’s key. Unlock your system credential store and try again.",
            )
        };
        let value = serde_json::to_string(bucket).map_err(|_| failed())?;
        self.entry()?.set_password(&value).map_err(|_| failed())
    }

    pub fn delete(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(Error::other(
                "Could not remove your bucket’s key. Unlock your system credential store and try again.",
            )),
        }
    }
}
