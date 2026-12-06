use super::{
    http::{GoogleHttp, Request, Transport},
    Error, Result,
};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use url::Url;

pub(super) const MAIL: &str = "https://mail.google.com/";
pub(super) const LIST: &str = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
pub(super) const EVENTS: &str = "https://www.googleapis.com/auth/calendar.events";
pub(super) const EMAIL: &str = "https://www.googleapis.com/auth/userinfo.email";

#[derive(Clone)]
pub struct Config {
    pub(super) client_id: String,
    pub(super) client_secret: Option<String>,
}
impl Config {
    pub fn load() -> Result<Self> {
        let id = std::env::var("INLARK_GOOGLE_CLIENT_ID")
            .ok()
            .or_else(|| option_env!("INLARK_GOOGLE_CLIENT_ID").map(str::to_owned));
        let secret = std::env::var("INLARK_GOOGLE_CLIENT_SECRET")
            .ok()
            .or_else(|| option_env!("INLARK_GOOGLE_CLIENT_SECRET").map(str::to_owned));
        Self::new(id.as_deref().unwrap_or(""), secret)
    }
    pub fn new(client_id: &str, client_secret: Option<String>) -> Result<Self> {
        let client_id = client_id.trim();
        if !client_id.ends_with(".apps.googleusercontent.com")
            || client_id.len() > 256
            || !client_id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
            || client_secret
                .as_ref()
                .is_some_and(|s| !valid_secret(s, 1024))
        {
            return Err(Error::NotConfigured);
        }
        Ok(Self {
            client_id: client_id.to_owned(),
            client_secret,
        })
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub mail: bool,
    pub calendar_list: bool,
    pub calendar_read: bool,
    pub calendar_write: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct StoredGrant {
    pub(super) client_id: String,
    pub(super) refresh_token: String,
    pub(super) scopes: Vec<String>,
}
impl StoredGrant {
    pub(super) fn validate(&self, config: &Config) -> Result<()> {
        if self.client_id != config.client_id {
            return Err(Error::Reauthorize);
        }
        if !valid_secret(&self.refresh_token, 4096)
            || self.scopes.len() > 32
            || self
                .scopes
                .iter()
                .any(|s| s.len() > 256 || s.chars().any(char::is_whitespace))
            || !self.capabilities().mail
        {
            return Err(Error::Reauthorize);
        }
        Ok(())
    }
    fn capabilities(&self) -> Capabilities {
        let has = |scope: &str| self.scopes.iter().any(|s| s == scope);
        let all = has("https://www.googleapis.com/auth/calendar");
        Capabilities {
            mail: has(MAIL),
            calendar_list: all
                || has(LIST)
                || has("https://www.googleapis.com/auth/calendar.readonly"),
            calendar_read: all
                || has(EVENTS)
                || has("https://www.googleapis.com/auth/calendar.readonly")
                || has("https://www.googleapis.com/auth/calendar.events.readonly"),
            calendar_write: all || has(EVENTS),
        }
    }
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    expires_in: u64,
    token_type: String,
    refresh_token: Option<String>,
    scope: Option<String>,
}
pub(super) type Persist = Arc<dyn Fn(&StoredGrant) -> Result<()> + Send + Sync>;
struct TokenState {
    grant: StoredGrant,
    access: Option<(String, Instant)>,
    persist: Option<Persist>,
    current: Option<Arc<dyn Fn() -> bool + Send + Sync>>,
    pending_save: bool,
}
pub struct Session {
    config: Config,
    tokens: Mutex<TokenState>,
    pub(super) http: Arc<dyn Transport>,
}

pub(super) fn valid_secret(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && value.bytes().all(|c| c.is_ascii_graphic())
}

impl Session {
    pub fn restore(grant: StoredGrant, config: Config) -> Result<Arc<Self>> {
        Self::restore_with(grant, config, Arc::new(GoogleHttp::new()?))
    }
    fn restore_with(
        grant: StoredGrant,
        config: Config,
        http: Arc<dyn Transport>,
    ) -> Result<Arc<Self>> {
        grant.validate(&config)?;
        Ok(Arc::new(Self {
            config,
            http,
            tokens: Mutex::new(TokenState {
                grant,
                access: None,
                persist: None,
                current: None,
                pending_save: false,
            }),
        }))
    }
    pub fn stored_grant(&self) -> Result<StoredGrant> {
        Ok(self
            .tokens
            .lock()
            .map_err(|_| Error::Provider)?
            .grant
            .clone())
    }
    pub fn capabilities(&self) -> Result<Capabilities> {
        Ok(self.stored_grant()?.capabilities())
    }
    pub(crate) fn set_persistence(&self, persist: Persist) -> Result<()> {
        self.tokens.lock().map_err(|_| Error::Provider)?.persist = Some(persist);
        Ok(())
    }
    pub(crate) fn set_current(&self, current: Arc<dyn Fn() -> bool + Send + Sync>) -> Result<()> {
        self.tokens.lock().map_err(|_| Error::Provider)?.current = Some(current);
        Ok(())
    }
    pub fn access_token(&self) -> Result<String> {
        // One refresh serves IMAP, SMTP and Calendar callers, including concurrent requests.
        let mut state = self.tokens.lock().map_err(|_| Error::Provider)?;
        if state.current.as_ref().is_some_and(|current| !current()) {
            return Err(Error::AccountChanged);
        }
        if state.pending_save {
            if let Some(persist) = &state.persist {
                persist(&state.grant)?;
            }
            state.pending_save = false;
        }
        if let Some((token, until)) = &state.access {
            if *until > Instant::now() {
                return Ok(token.clone());
            }
        }
        let mut form = vec![
            ("grant_type".into(), "refresh_token".into()),
            ("refresh_token".into(), state.grant.refresh_token.clone()),
        ];
        self.client_fields(&mut form);
        let tokens = Self::tokens(self.http.as_ref(), form)?;
        if state.current.as_ref().is_some_and(|current| !current()) {
            return Err(Error::AccountChanged);
        }
        let mut grant = state.grant.clone();
        if let Some(refresh) = tokens.refresh_token {
            grant.refresh_token = refresh;
        }
        if let Some(scope) = tokens.scope {
            grant.scopes = scope.split_whitespace().map(str::to_owned).collect();
        }
        grant.validate(&self.config)?;
        state.grant = grant;
        state.access = Some((
            tokens.access_token.clone(),
            Instant::now() + Duration::from_secs(tokens.expires_in.saturating_sub(60)),
        ));
        // Preserve rotated credentials while retrying a temporarily blocked OS-store save.
        state.pending_save = state.persist.is_some();
        if let Some(persist) = &state.persist {
            persist(&state.grant)?;
        }
        state.pending_save = false;
        Ok(tokens.access_token)
    }
    fn client_fields(&self, form: &mut Vec<(String, String)>) {
        form.push(("client_id".into(), self.config.client_id.clone()));
        if let Some(secret) = &self.config.client_secret {
            form.push(("client_secret".into(), secret.clone()));
        }
    }
    fn tokens(http: &dyn Transport, form: Vec<(String, String)>) -> Result<Tokens> {
        let mut request = Request::new(
            Method::POST,
            Url::parse("https://oauth2.googleapis.com/token").unwrap(),
        );
        request.form = Some(form);
        let response = http.send(request)?;
        if response.status == 400 {
            return Err(Error::Reauthorize);
        }
        let tokens: Tokens = response.decode()?;
        if !tokens.token_type.eq_ignore_ascii_case("bearer")
            || !valid_secret(&tokens.access_token, 16384)
            || tokens.expires_in == 0
            || tokens.expires_in > 86400
            || tokens
                .refresh_token
                .as_ref()
                .is_some_and(|s| !valid_secret(s, 4096))
        {
            return Err(Error::Provider);
        }
        Ok(tokens)
    }
    pub(super) fn exchange(
        config: Config,
        code: String,
        redirect: String,
        verifier: String,
    ) -> Result<(String, Arc<Self>)> {
        let http = Arc::new(GoogleHttp::new()?);
        let mut form = vec![
            ("grant_type".into(), "authorization_code".into()),
            ("code".into(), code),
            ("redirect_uri".into(), redirect),
            ("code_verifier".into(), verifier),
            ("client_id".into(), config.client_id.clone()),
        ];
        if let Some(secret) = &config.client_secret {
            form.push(("client_secret".into(), secret.clone()));
        }
        let tokens = Self::tokens(http.as_ref(), form)?;
        let grant = StoredGrant {
            client_id: config.client_id.clone(),
            refresh_token: tokens.refresh_token.ok_or(Error::Reauthorize)?,
            scopes: tokens
                .scope
                .ok_or(Error::MissingPermission)?
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
        };
        grant.validate(&config)?;
        #[derive(Deserialize)]
        struct Identity {
            email: String,
            verified_email: bool,
        }
        let mut request = Request::new(
            Method::GET,
            Url::parse("https://www.googleapis.com/oauth2/v2/userinfo").unwrap(),
        );
        request.bearer = Some(tokens.access_token.clone());
        let identity: Identity = http.send(request)?.decode()?;
        if !identity.verified_email
            || identity.email.len() > 254
            || identity.email.parse::<lettre::Address>().is_err()
            || identity.email.chars().any(char::is_control)
        {
            return Err(Error::Provider);
        }
        let session = Arc::new(Self {
            config,
            http,
            tokens: Mutex::new(TokenState {
                grant,
                access: Some((
                    tokens.access_token,
                    Instant::now() + Duration::from_secs(tokens.expires_in.saturating_sub(60)),
                )),
                persist: None,
                current: None,
                pending_save: false,
            }),
        });
        Ok((identity.email, session))
    }
}

#[cfg(test)]
pub(super) fn fixture(http: Arc<dyn Transport>, scopes: &[&str]) -> Arc<Session> {
    Session::restore_with(
        StoredGrant {
            client_id: "fixture.apps.googleusercontent.com".into(),
            refresh_token: "fixture-refresh".into(),
            scopes: scopes.iter().map(|s| s.to_string()).collect(),
        },
        Config::new("fixture.apps.googleusercontent.com", None).unwrap(),
        http,
    )
    .unwrap()
}

#[cfg(test)]
mod tests {
    use super::super::http::testing::FakeHttp;
    use super::*;
    use serde_json::json;
    #[test]
    fn refresh_is_shared_and_retains_the_granted_scopes_when_google_omits_them() {
        let http = Arc::new(FakeHttp::default());
        http.reply(
            200,
            json!({"access_token":"fixture-access","expires_in":3600,"token_type":"Bearer"}),
        );
        let session = fixture(http.clone(), &[MAIL, LIST, EVENTS]);
        let threads: Vec<_> = (0..6)
            .map(|_| {
                let session = session.clone();
                std::thread::spawn(move || session.access_token().unwrap())
            })
            .collect();
        for thread in threads {
            assert_eq!(thread.join().unwrap(), "fixture-access");
        }
        assert_eq!(http.requests.lock().unwrap().len(), 1);
        assert!(session.capabilities().unwrap().calendar_write);
    }
    #[test]
    fn refuses_scope_escalation_assumptions_and_persists_rotated_refresh_tokens() {
        let http = Arc::new(FakeHttp::default());
        http.reply(200, json!({"access_token":"fixture-access","refresh_token":"rotated","expires_in":3600,"token_type":"Bearer","scope":MAIL}));
        let session = fixture(http, &[MAIL, LIST, EVENTS]);
        let stored = Arc::new(Mutex::new(None));
        let saved = stored.clone();
        session
            .set_persistence(Arc::new(move |grant| {
                *saved.lock().unwrap() = Some(grant.refresh_token.clone());
                Ok(())
            }))
            .unwrap();
        session.access_token().unwrap();
        assert_eq!(*stored.lock().unwrap(), Some("rotated".into()));
        assert!(!session.capabilities().unwrap().calendar_write);
    }
    #[test]
    fn invalid_grants_and_storage_failures_never_report_a_usable_refreshed_token() {
        let http = Arc::new(FakeHttp::default());
        http.reply(
            400,
            json!({"error":"invalid_grant","error_description":"sensitive details"}),
        );
        assert_eq!(
            fixture(http, &[MAIL]).access_token(),
            Err(Error::Reauthorize)
        );
        let http = Arc::new(FakeHttp::default());
        http.reply(
            200,
            json!({"access_token":"fixture-access","expires_in":3600,"token_type":"Bearer"}),
        );
        let session = fixture(http, &[MAIL]);
        session
            .set_persistence(Arc::new(|_| Err(Error::Storage)))
            .unwrap();
        assert_eq!(session.access_token(), Err(Error::Storage));
    }
    #[test]
    fn retains_a_rotated_refresh_token_until_credential_storage_recovers() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let http = Arc::new(FakeHttp::default());
        http.reply(200, json!({"access_token":"fixture-access","refresh_token":"rotated","expires_in":3600,"token_type":"Bearer"}));
        let session = fixture(http.clone(), &[MAIL]);
        let locked = Arc::new(AtomicBool::new(true));
        let lock_state = locked.clone();
        session
            .set_persistence(Arc::new(move |grant| {
                assert_eq!(grant.refresh_token, "rotated");
                if lock_state.load(Ordering::SeqCst) {
                    Err(Error::Storage)
                } else {
                    Ok(())
                }
            }))
            .unwrap();
        assert_eq!(session.access_token(), Err(Error::Storage));
        assert_eq!(session.access_token(), Err(Error::Storage));
        locked.store(false, Ordering::SeqCst);
        assert_eq!(session.access_token(), Ok("fixture-access".into()));
        assert_eq!(http.requests.lock().unwrap().len(), 1);
    }
}
