//! Gmail secrets live only in the OS credential store, isolated by app profile.
use super::Result;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct SavedLogin {
    pub username: String,
    pub password: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub google: Option<crate::google::StoredGrant>,
}

pub(super) trait CredentialStore: Send + Sync {
    fn load(&self) -> Result<Vec<SavedLogin>>;
    fn save(&self, logins: &[SavedLogin]) -> Result<()>;
    fn forget(&self, account: &str) -> Result<()>;
    fn disable_restore(&self) -> Result<()>;
    fn delete(&self) -> Result<()>;
}

pub(super) struct SystemStore {
    profile_key: String,
    session_only: PathBuf,
    account_opt_outs: PathBuf,
}

impl SystemStore {
    pub fn new(profile: &Path) -> Self {
        let digest = Sha256::digest(profile.to_string_lossy().as_bytes());
        Self {
            session_only: profile.join("gmail-session-only-v1"),
            account_opt_outs: profile.join("gmail-session-only-accounts-v1"),
            profile_key: format!(
                "profile-{}",
                digest
                    .iter()
                    .map(|b| format!("{b:02x}"))
                    .collect::<String>()
            ),
        }
    }

    fn entry(&self) -> keyring::Result<keyring::Entry> {
        keyring::Entry::new("com.inlark.gmail", &self.profile_key)
    }
}

impl CredentialStore for SystemStore {
    fn load(&self) -> Result<Vec<SavedLogin>> {
        // Windows reports a child of a regular file as NotFound. Validate the profile
        // itself first so that an invalid profile cannot fall through to the keychain.
        if let Some(profile) = self.session_only.parent() {
            match fs::metadata(profile) {
                Ok(metadata) if metadata.is_dir() => (),
                Ok(_) => {
                    return Err(
                        "Could not read your Gmail sign-in preference. Connect your account again.",
                    )
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
                Err(_) => {
                    return Err(
                        "Could not read your Gmail sign-in preference. Connect your account again.",
                    )
                }
            }
        }
        // This nonsecret preference also prevents an older login from resurfacing
        // if the OS store couldn't be reached during a session-only sign-in.
        match fs::metadata(&self.session_only) {
            Ok(_) => return Ok(vec![]),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => {
                return Err(
                    "Could not read your Gmail sign-in preference. Connect your account again.",
                )
            }
        }
        const ERROR: &str = "Could not read your saved Gmail sign-in. Unlock your system credential store and try again.";
        match self.entry().map_err(|_| ERROR)?.get_password() {
            Ok(secret) => {
                if secret.len() > 1024 * 1024 {
                    return Err("Your saved Gmail sign-in is invalid. Connect your account again.");
                }
                decode_logins(&secret)?.into_iter().filter_map(|login| {
                    match fs::metadata(self.account_opt_outs.join(super::account_key(&login.username))) {
                        Ok(_) => None,
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Some(Ok(login)),
                        Err(_) => Some(Err("Could not read your Gmail sign-in preference. Connect your account again.")),
                    }
                }).collect()
            }
            Err(keyring::Error::NoEntry) => Ok(vec![]),
            Err(_) => Err(ERROR),
        }
    }

    fn save(&self, logins: &[SavedLogin]) -> Result<()> {
        const ERROR: &str = "Could not save your Gmail sign-in. Unlock your system credential store or turn off Stay signed in and try again.";
        let secret = serde_json::to_string(logins).map_err(|_| ERROR)?;
        self.entry()
            .map_err(|_| ERROR)?
            .set_password(&secret)
            .map_err(|_| ERROR)?;
        for login in logins {
            match fs::remove_file(
                self.account_opt_outs
                    .join(super::account_key(&login.username)),
            ) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => {
                    return Err(
                        "Could not save your Gmail sign-in preference. Try connecting again.",
                    )
                }
            }
        }
        match fs::remove_file(&self.session_only) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("Could not save your Gmail sign-in preference. Try connecting again."),
        }
    }

    fn forget(&self, account: &str) -> Result<()> {
        fs::create_dir_all(&self.account_opt_outs)
            .and_then(|_| fs::File::create(self.account_opt_outs.join(account)))
            .and_then(|file| file.sync_all())
            .map_err(|_| "Could not save your Gmail sign-in preference. Try again.")
    }

    fn disable_restore(&self) -> Result<()> {
        // An empty file contains no account identifiers or credentials.
        fs::create_dir_all(self.session_only.parent().unwrap())
            .and_then(|_| fs::File::create(&self.session_only))
            .and_then(|file| file.sync_all())
            .map_err(|_| "Could not save your Gmail sign-in preference. Try again.")
    }

    fn delete(&self) -> Result<()> {
        self.disable_restore()?;
        const ERROR: &str = "Could not remove your saved Gmail sign-in. Unlock your system credential store and try Disconnect again.";
        match self.entry().map_err(|_| ERROR)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(ERROR),
        }
    }
}

fn decode_logins(secret: &str) -> Result<Vec<SavedLogin>> {
    // Keep existing installations signed in when upgrading from the single-login format.
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Saved {
        Accounts(Vec<SavedLogin>),
        Legacy(SavedLogin),
    }
    let logins = match serde_json::from_str(secret) {
        Ok(Saved::Accounts(logins)) => logins,
        Ok(Saved::Legacy(login)) => vec![login],
        Err(_) => return Err("Your saved Gmail sign-in is invalid. Connect your account again."),
    };
    if logins.len() > 32 {
        return Err("Your saved Gmail sign-in is invalid. Connect your account again.");
    }
    Ok(logins)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gmail::{self, GmailState};

    #[test]
    fn legacy_single_login_migrates_to_the_multi_account_collection() {
        let login = r#"{"username":"fixture@example.test","password":"abcdefghijklmnop"}"#;
        let legacy = decode_logins(login).unwrap();
        assert_eq!(legacy.len(), 1);
        assert_eq!(legacy[0].username, "fixture@example.test");
        let collection = format!("[{login},{login}]");
        assert_eq!(decode_logins(&collection).unwrap().len(), 2);
        assert!(decode_logins("{not json").is_err());
    }

    #[test]
    fn profile_keys_are_stable_and_isolated() {
        let first = SystemStore::new(Path::new("/profiles/one"));
        assert_eq!(
            first.profile_key,
            SystemStore::new(Path::new("/profiles/one")).profile_key
        );
        assert_ne!(
            first.profile_key,
            SystemStore::new(Path::new("/profiles/two")).profile_key
        );
    }

    #[test]
    fn session_only_preference_skips_the_system_store_across_profile_restarts() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let profile = std::env::temp_dir().join(format!("inlark-sign-in-preference-{nonce}"));
        let store = SystemStore::new(&profile);
        store.disable_restore().unwrap();
        assert_eq!(fs::read(&store.session_only).unwrap(), Vec::<u8>::new());
        assert!(SystemStore::new(&profile).load().unwrap().is_empty());
        fs::remove_dir_all(&profile).unwrap();
    }

    #[test]
    fn unreadable_preference_paths_fail_before_accessing_the_system_store() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let profile = std::env::temp_dir().join(format!("inlark-sign-in-invalid-profile-{nonce}"));
        fs::File::create_new(&profile).unwrap();
        let store = SystemStore::new(&profile);
        assert!(store.load().is_err());
        assert!(store.disable_restore().is_err());
        fs::remove_file(&profile).unwrap();
    }

    #[test]
    #[ignore = "requires an unlocked OS credential store"]
    fn system_store_survives_state_restart() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let profile = std::env::temp_dir().join(format!("inlark-keyring-test-{nonce}"));
        let store = SystemStore::new(&profile);
        assert!(store.load().unwrap().is_empty());
        store
            .save(&[SavedLogin {
                username: "fixture@example.test".into(),
                password: "abcdefghijklmnop".into(),
                google: None,
            }])
            .unwrap();
        let first = GmailState::persistent(&profile);
        let result = gmail::restore(&first);
        // Remove this test's isolated entry even if restoration failed.
        let removal = gmail::disconnect(&first);
        let connected = result.unwrap().unwrap();
        removal.unwrap();
        assert_eq!(connected.accounts[0].name, "fixture@example.test");
        assert!(gmail::restore(&GmailState::persistent(&profile))
            .unwrap()
            .is_none());
        let _ = fs::remove_dir_all(&profile);
    }
}
