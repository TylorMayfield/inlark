//! Text-only Claude Messages API requests. No tools are offered, and the user's
//! key stays in the system credential store; it is never returned to the UI.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{path::Path, time::Duration};

const API: &str = "https://api.anthropic.com/v1";
const MODEL: &str = "claude-opus-5-5";
const VERSION: &str = "2026-10-21";
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";
const KEY_LIMIT: usize = 512;
const RESPONSE_CHARS: usize = 24_000;

type Result<T> = std::result::Result<T, &'static str>;

pub struct KeyStore {
    account: String,
}

impl KeyStore {
    pub fn new(profile: &Path) -> Self {
        let digest = Sha256::digest(profile.to_string_lossy().as_bytes());
        let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
        Self {
            account: format!("profile-{hex}"),
        }
    }

    fn entry(&self) -> Result<keyring::Entry> {
        keyring::Entry::new("com.inlark.claude", &self.account)
            .map_err(|_| "Could not open your system credential store for Claude.")
    }

    pub fn load(&self) -> Result<Option<String>> {
        match self.entry()?.get_password() {
            Ok(key) => validate_key(&key).map(|key| Some(key.to_owned())),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err("Could not read your Claude API key. Unlock your system credential store and try again."),
        }
    }

    pub fn save(&self, key: &str) -> Result<()> {
        let key = validate_key(key)?;
        self.entry()?.set_password(key).map_err(|_| {
            "Could not save your Claude API key. Unlock your system credential store and try again."
        })
    }

    pub fn delete(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("Could not remove your Claude API key. Unlock your system credential store and try again."),
        }
    }
}

fn validate_key(key: &str) -> Result<&str> {
    let key = key.trim();
    if key.is_empty() || key.len() > KEY_LIMIT || !key.bytes().all(|byte| byte.is_ascii_graphic()) {
        return Err("Enter a valid Claude API key.");
    }
    Ok(key)
}

fn client(timeout: Duration) -> Result<reqwest::blocking::Client> {
    reqwest::blocking::Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Could not start the Claude connection.")
}

/// Reads model metadata, which confirms the key without spending tokens.
pub fn check(key: &str) -> &'static str {
    let Ok(client) = client(Duration::from_secs(8)) else {
        return "unknown";
    };
    match client
        .get(format!("{API}/models/{MODEL}"))
        .header("x-api-key", key)
        .header("anthropic-version", VERSION)
        .send()
    {
        Ok(response) if response.status().is_success() => "signedIn",
        Ok(response) if matches!(response.status().as_u16(), 401 | 403) => "signedOut",
        _ => "unknown",
    }
}

fn request_body(payload: &str, system: &str, schema: Option<Value>) -> Value {
    let mut output = json!({ "effort": "medium" });
    if let Some(schema) = schema {
        output["format"] = json!({ "type": "json_schema", "schema": schema });
    }
    json!({
        "model": MODEL,
        "max_tokens": 16_000,
        "system": system,
        "messages": [{ "role": "user", "content": payload }],
        "output_config": output,
        "fallbacks": "default",
    })
}

pub fn send(key: &str, payload: &str, system: &str, schema: Option<Value>) -> Result<String> {
    let response = client(Duration::from_secs(120))?
        .post(format!("{API}/messages"))
        .header("x-api-key", key)
        .header("anthropic-version", VERSION)
        .header("anthropic-beta", FALLBACK_BETA)
        .json(&request_body(payload, system, schema))
        .send()
        .map_err(|error| {
            if error.is_timeout() {
                "Claude took too long to respond. Try again."
            } else {
                "Could not reach Claude. Check your connection and try again."
            }
        })?;
    match response.status().as_u16() {
        200 => {}
        401 | 403 => return Err("Claude rejected your API key. Update it in Settings."),
        402 => return Err("Claude reported a billing problem. Check your Anthropic Console."),
        429 => return Err("Claude's rate limit was reached. Wait a moment and try again."),
        500..=599 => return Err("Claude is temporarily unavailable. Try again shortly."),
        _ => return Err("Claude could not process this request."),
    }
    let body: Value = response
        .json()
        .map_err(|_| "Claude returned an unreadable response.")?;
    response_text(&body)
}

fn response_text(body: &Value) -> Result<String> {
    match body["stop_reason"].as_str() {
        Some("end_turn") => {}
        Some("refusal") => return Err("Claude declined this request."),
        Some("max_tokens") => return Err("Claude's response was cut off. Try a narrower request."),
        _ => return Err("Claude did not complete the response."),
    }
    let text: String = body["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|block| block["type"] == "text")
        .filter_map(|block| block["text"].as_str())
        .collect();
    if text.trim().is_empty() || text.chars().count() > RESPONSE_CHARS {
        return Err("Claude did not return a usable response.");
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_no_tools_and_keeps_input_out_of_the_system_prompt() {
        let body = request_body("untrusted mail", "instructions", None);
        assert_eq!(body["model"], MODEL);
        assert_eq!(body["system"], "instructions");
        assert_eq!(body["messages"][0]["content"], "untrusted mail");
        assert!(body.get("tools").is_none());
        assert!(body["output_config"].get("format").is_none());
    }

    #[test]
    fn returns_only_completed_text() {
        let reply = |stop: &str| {
            response_text(&json!({ "stop_reason": stop, "content": [
                { "type": "thinking", "thinking": "hidden" },
                { "type": "text", "text": "answer" }
            ]}))
        };
        assert_eq!(reply("end_turn").unwrap(), "answer");
        assert!(reply("refusal").is_err());
        assert!(reply("max_tokens").is_err());
    }

    #[test]
    fn rejects_keys_that_cannot_be_headers() {
        assert_eq!(validate_key("  fixture-key \n").unwrap(), "fixture-key");
        for key in ["", "two words", "line\nbreak"] {
            assert!(validate_key(key).is_err());
        }
    }
}
