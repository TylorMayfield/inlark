use super::Result;
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use ring::{
    rand::SystemRandom,
    signature::{EcdsaKeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const INVALID_KEY: &str = "Paste the whole .p8 private key, including its BEGIN and END lines.";
const INVALID_SAVED: &str =
    "Your saved App Store Connect key is invalid. Connect App Store Connect again.";

// Deliberately not Debug or exposed through an IPC command.
#[derive(Deserialize, Serialize)]
pub(super) struct SavedKey {
    issuer_id: String,
    key_id: String,
    // Base64 PKCS#8, without PEM armour.
    private_key: String,
}

impl SavedKey {
    pub fn new(issuer_id: &str, key_id: &str, pem: &str) -> Result<Self> {
        let issuer_id = issuer_id.trim();
        if issuer_id.len() != 36
            || !issuer_id
                .bytes()
                .all(|b| b.is_ascii_hexdigit() || b == b'-')
        {
            return Err("Enter the Issuer ID shown above your team keys.");
        }
        let key_id = key_id.trim();
        if !(8..=20).contains(&key_id.len()) || !key_id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err("Enter the Key ID shown next to your API key.");
        }
        if pem.len() > 2048 {
            return Err(INVALID_KEY);
        }
        let private_key: String = pem
            .trim()
            .strip_prefix("-----BEGIN PRIVATE KEY-----")
            .and_then(|rest| rest.strip_suffix("-----END PRIVATE KEY-----"))
            .ok_or(INVALID_KEY)?
            .split_whitespace()
            .collect();
        let key = Self {
            issuer_id: issuer_id.into(),
            key_id: key_id.into(),
            private_key,
        };
        key.pair()?;
        Ok(key)
    }

    fn pair(&self) -> Result<EcdsaKeyPair> {
        let der = STANDARD
            .decode(&self.private_key)
            .map_err(|_| INVALID_KEY)?;
        EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &der, &SystemRandom::new())
            .map_err(|_| INVALID_KEY)
    }

    /// A short-lived ES256 token, minted for one operation and never stored.
    pub fn token(&self) -> Result<String> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "Check your computer’s clock and try again.")?
            .as_secs();
        let encode = |value: serde_json::Value| URL_SAFE_NO_PAD.encode(value.to_string());
        let message = format!(
            "{}.{}",
            encode(serde_json::json!({ "alg": "ES256", "kid": self.key_id, "typ": "JWT" })),
            encode(serde_json::json!({
                "iss": self.issuer_id,
                "iat": now,
                "exp": now + 600,
                "aud": "appstoreconnect-v1",
            })),
        );
        let signature = self
            .pair()?
            .sign(&SystemRandom::new(), message.as_bytes())
            .map_err(|_| "Could not sign the App Store Connect request.")?;
        Ok(format!(
            "{message}.{}",
            URL_SAFE_NO_PAD.encode(signature.as_ref())
        ))
    }
}

pub(super) trait CredentialStore: Send + Sync {
    fn load(&self) -> Result<Option<SavedKey>>;
    fn save(&self, key: &SavedKey) -> Result<()>;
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
        keyring::Entry::new("com.inlark.appstoreconnect", &self.profile_key)
            .map_err(|_| "Could not open your system credential store for App Store Connect.")
    }
}

impl CredentialStore for SystemStore {
    fn load(&self) -> Result<Option<SavedKey>> {
        match self.entry()?.get_password() {
            Ok(secret) if secret.len() <= 2500 => serde_json::from_str(&secret)
                .map(Some)
                .map_err(|_| INVALID_SAVED),
            Ok(_) => Err(INVALID_SAVED),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err("Could not read your App Store Connect key. Unlock your system credential store and try again."),
        }
    }

    fn save(&self, key: &SavedKey) -> Result<()> {
        let secret =
            serde_json::to_string(key).map_err(|_| "Could not save your App Store Connect key.")?;
        self.entry()?.set_password(&secret)
            .map_err(|_| "Could not save your App Store Connect key. Unlock your system credential store and try again.")
    }

    fn delete(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("Could not disconnect App Store Connect. Unlock your system credential store and try again."),
        }
    }
}
