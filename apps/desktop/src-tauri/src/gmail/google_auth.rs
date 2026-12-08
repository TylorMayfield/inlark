//! Bridge the shared Google account into the existing Gmail protocol adapters and OS store.
use super::{
    account_key, connected, credentials::SavedLogin, imap_session, persist_login, session,
    valid_username, Connected, CredentialsOnly, GmailState,
};
use crate::google::{Capabilities, Error, Result, Session};
use serde::Serialize;
use std::sync::Arc;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleAccount {
    pub id: String,
    pub email: String,
    pub capabilities: Capabilities,
}

pub struct Xoauth2<'a> {
    pub username: &'a str,
    pub access: &'a str,
}
impl imap::Authenticator for Xoauth2<'_> {
    type Response = String;
    fn process(&self, challenge: &[u8]) -> String {
        if challenge.is_empty() {
            format!(
                "user={}\x01auth=Bearer {}\x01\x01",
                self.username, self.access
            )
        } else {
            String::new()
        }
    }
}

pub fn google_status(state: &GmailState) -> Result<Option<GoogleAccount>> {
    google_account(state, None)
}

pub fn google_account(
    state: &GmailState,
    account_id: Option<&str>,
) -> Result<Option<GoogleAccount>> {
    let credentials = state
        .0
        .lock()
        .map_err(|_| Error::Provider)?
        .credentials
        .values()
        .find(|credential| {
            credential.google.is_some() && account_id.is_none_or(|id| id == credential.account_id)
        })
        .cloned();
    let Some(credentials) = credentials else {
        return Ok(None);
    };
    let Some(google) = &credentials.google else {
        return Ok(None);
    };
    Ok(Some(GoogleAccount {
        id: credentials.account_id.clone(),
        email: credentials.username.clone(),
        capabilities: google.capabilities()?,
    }))
}
pub fn google_session(state: &GmailState, account: &str) -> Result<Arc<Session>> {
    session(state, account)
        .map_err(|_| Error::NotConnected)?
        .google
        .clone()
        .ok_or(Error::NotConnected)
}
pub fn begin_google_connect(state: &GmailState) -> Result<u64> {
    let mut slot = state.0.lock().map_err(|_| Error::Provider)?;
    if slot.google_connecting {
        return Err(Error::SignInBusy);
    }
    slot.generation = slot.generation.wrapping_add(1);
    slot.google_connecting = true;
    Ok(slot.generation)
}
pub fn google_connect_current(state: &GmailState, generation: u64) -> bool {
    state
        .0
        .lock()
        .is_ok_and(|slot| slot.generation == generation && slot.google_connecting)
}
pub fn finish_google_connect(state: &GmailState, generation: u64) {
    if let Ok(mut slot) = state.0.lock() {
        if slot.generation == generation {
            slot.google_connecting = false;
        }
    }
}
pub fn cancel_google_connect(state: &GmailState) -> Result<()> {
    let mut slot = state.0.lock().map_err(|_| Error::Provider)?;
    if slot.google_connecting {
        slot.generation = slot.generation.wrapping_add(1);
        slot.google_connecting = false;
    }
    Ok(())
}

pub(super) fn credential(
    state: &GmailState,
    username: String,
    google: Arc<Session>,
    remember: bool,
) -> Result<Arc<CredentialsOnly>> {
    if !valid_username(&username) {
        return Err(Error::InvalidInput);
    }
    let account_id = account_key(&username);
    let current_account_id = account_id.clone();
    let account = Arc::downgrade(&state.0);
    let expected_google = Arc::downgrade(&google);
    google.set_current(Arc::new(move || {
        let (Some(account), Some(expected)) = (account.upgrade(), expected_google.upgrade()) else {
            return false;
        };
        account.lock().is_ok_and(|slot| {
            slot.credentials
                .get(&current_account_id)
                .and_then(|c| c.google.as_ref())
                .is_some_and(|current| Arc::ptr_eq(current, &expected))
        })
    }))?;
    if remember {
        let store = state.1.clone().ok_or(Error::Storage)?;
        let slot = Arc::downgrade(&state.0);
        let expected = Arc::downgrade(&google);
        let saved_username = username.clone();
        let saved_account_id = account_id.clone();
        google.set_persistence(Arc::new(move |grant| {
            let slot = slot.upgrade().ok_or(Error::AccountChanged)?;
            let expected = expected.upgrade().ok_or(Error::AccountChanged)?;
            let mut locked = slot.lock().map_err(|_| Error::Provider)?;
            if !locked.remembered.contains_key(&saved_account_id) {
                return Err(Error::AccountChanged);
            }
            let current = locked
                .credentials
                .get(&saved_account_id)
                .and_then(|c| c.google.as_ref())
                .ok_or(Error::AccountChanged)?;
            if !Arc::ptr_eq(current, &expected) {
                return Err(Error::AccountChanged);
            }
            // Serialize token rotation with other account saves and sign-outs.
            let mut remembered = locked.remembered.clone();
            remembered.insert(
                saved_account_id.clone(),
                SavedLogin {
                    username: saved_username.clone(),
                    password: String::new(),
                    google: Some(grant.clone()),
                },
            );
            store
                .save(&remembered.values().cloned().collect::<Vec<_>>())
                .map_err(|_| Error::Storage)?;
            locked.remembered = remembered;
            Ok(())
        }))?;
    }
    Ok(Arc::new(CredentialsOnly {
        account_id: account_key(&username),
        username,
        password: String::new(),
        google: Some(google),
    }))
}

pub fn connect_google(
    state: &GmailState,
    username: String,
    google: Arc<Session>,
    remember: bool,
    generation: u64,
) -> Result<Connected> {
    connect_checked(
        state,
        username,
        google,
        remember,
        generation,
        |credentials| {
            let mut provider = imap_session(credentials).map_err(|_| Error::Provider)?;
            let result = provider
                .examine("INBOX")
                .map_err(|_| Error::MissingPermission);
            let _ = provider.logout();
            result.map(|_| ())
        },
    )
}
fn connect_checked(
    state: &GmailState,
    username: String,
    google: Arc<Session>,
    remember: bool,
    generation: u64,
    authenticate: impl FnOnce(&CredentialsOnly) -> Result<()>,
) -> Result<Connected> {
    if !valid_username(&username) {
        return Err(Error::InvalidInput);
    }
    let credentials = CredentialsOnly {
        account_id: account_key(&username),
        username: username.clone(),
        password: String::new(),
        google: Some(google.clone()),
    };
    authenticate(&credentials)?;
    // Fetch after IMAP validation, which can itself refresh a short-lived token.
    let grant = google.stored_grant()?;
    // Install persistence only after IMAP validation so an initial token refresh cannot save prematurely.
    let credentials = credential(state, username.clone(), google, remember)?;
    let mut slot = state.0.lock().map_err(|_| Error::Provider)?;
    if slot.generation != generation || !slot.google_connecting {
        return Err(Error::Cancelled);
    }
    let account_id = credentials.account_id.clone();
    if !slot.credentials.contains_key(&account_id) && slot.credentials.len() >= 32 {
        return Err(Error::InvalidInput);
    }
    persist_login(
        state,
        &mut slot,
        &account_id,
        remember.then(|| SavedLogin {
            username,
            password: String::new(),
            google: Some(grant),
        }),
    )
    .map_err(|_| Error::Storage)?;
    super::pool::forget(&mut slot, Some(&account_id));
    slot.credentials.insert(account_id.clone(), credentials);
    slot.google_connecting = false;
    let result = connected(&slot, &account_id);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use imap::Authenticator;
    #[test]
    fn xoauth2_sends_a_single_sasl_payload_and_empty_response_on_error() {
        let auth = Xoauth2 {
            username: "fixture@example.test",
            access: "fixture-token",
        };
        assert_eq!(
            auth.process(b""),
            "user=fixture@example.test\x01auth=Bearer fixture-token\x01\x01"
        );
        assert_eq!(auth.process(b"{\"status\":\"401\"}"), "");
    }
    #[test]
    fn cancellation_and_password_sessions_do_not_become_google_authorizations() {
        let state = GmailState::default();
        let generation = begin_google_connect(&state).unwrap();
        assert!(matches!(
            begin_google_connect(&state),
            Err(Error::SignInBusy)
        ));
        cancel_google_connect(&state).unwrap();
        assert!(!google_connect_current(&state, generation));
        assert!(google_status(&state).unwrap().is_none());
        assert!(matches!(
            google_session(&state, "missing"),
            Err(Error::NotConnected)
        ));
        let next = begin_google_connect(&state).unwrap();
        finish_google_connect(&state, generation);
        assert!(google_connect_current(&state, next));
    }

    #[derive(Default)]
    struct Store(std::sync::Mutex<Vec<SavedLogin>>);
    impl super::super::credentials::CredentialStore for Store {
        fn load(&self) -> super::super::Result<Vec<SavedLogin>> {
            Ok(self.0.lock().unwrap().clone())
        }
        fn save(&self, login: &[SavedLogin]) -> super::super::Result<()> {
            *self.0.lock().unwrap() = login.to_vec();
            Ok(())
        }
        fn forget(&self, account: &str) -> super::super::Result<()> {
            self.0
                .lock()
                .unwrap()
                .retain(|login| account_key(&login.username) != account);
            Ok(())
        }
        fn disable_restore(&self) -> super::super::Result<()> {
            self.0.lock().unwrap().clear();
            Ok(())
        }
        fn delete(&self) -> super::super::Result<()> {
            self.disable_restore()
        }
    }
    fn state() -> (
        GmailState,
        Arc<Store>,
        Arc<crate::google::testing::FakeHttp>,
        Arc<Session>,
    ) {
        let store = Arc::new(Store::default());
        let state = GmailState(Arc::default(), Some(store.clone()));
        let http = Arc::new(crate::google::testing::FakeHttp::default());
        let session = crate::google::testing::session(
            http.clone(),
            &[
                "https://mail.google.com/",
                "https://www.googleapis.com/auth/calendar.events",
            ],
        );
        (state, store, http, session)
    }
    #[test]
    fn oauth_uses_the_existing_mail_identity_and_store_without_serializing_tokens_to_ipc() {
        let (state, store, _, google) = state();
        let generation = begin_google_connect(&state).unwrap();
        let mail = connect_checked(
            &state,
            "fixture@example.test".into(),
            google,
            true,
            generation,
            |_| Ok(()),
        )
        .unwrap();
        let status = google_status(&state).unwrap().unwrap();
        assert_eq!(status.id, account_key("fixture@example.test"));
        assert_eq!(mail.primary_account_id, status.id);
        assert!(status.capabilities.calendar_write);
        let serialized = serde_json::to_string(&status).unwrap();
        assert!(!serialized.contains("fixture-refresh") && !serialized.contains("refresh_token"));
        let saved = store.0.lock().unwrap();
        let saved = &saved[0];
        assert!(saved.password.is_empty() && saved.google.is_some());
    }
    #[test]
    fn a_refresh_finishing_after_sign_out_cannot_recreate_credentials_or_return_session_only_tokens(
    ) {
        for remember in [true, false] {
            let (state, store, http, google) = state();
            let generation = begin_google_connect(&state).unwrap();
            connect_checked(
                &state,
                "fixture@example.test".into(),
                google.clone(),
                remember,
                generation,
                |_| Ok(()),
            )
            .unwrap();
            let disconnect = state.clone();
            *http.before_send.lock().unwrap() = Some(Arc::new(move || {
                super::super::disconnect(&disconnect).unwrap();
            }));
            http.reply(200, serde_json::json!({"access_token":"fixture-access","refresh_token":"rotated","expires_in":3600,"token_type":"Bearer"}));
            assert_eq!(google.access_token(), Err(Error::AccountChanged));
            assert!(store.0.lock().unwrap().is_empty());
            assert!(google_status(&state).unwrap().is_none());
        }
    }
    #[test]
    fn password_replacement_and_cancelled_sign_in_cannot_reuse_the_old_calendar_grant() {
        let (state, store, _, google) = state();
        let generation = begin_google_connect(&state).unwrap();
        connect_checked(
            &state,
            "fixture@example.test".into(),
            google.clone(),
            true,
            generation,
            |_| Ok(()),
        )
        .unwrap();
        super::super::connection::connect_checked(
            &state,
            "fixture@example.test".into(),
            "abcdefghijklmnop".into(),
            true,
            |_| Ok(()),
        )
        .unwrap();
        assert!(matches!(
            google_session(&state, &account_key("fixture@example.test")),
            Err(Error::NotConnected)
        ));
        assert_eq!(google.access_token(), Err(Error::AccountChanged));
        assert!(store.0.lock().unwrap()[0].google.is_none());
        let pending = begin_google_connect(&state).unwrap();
        cancel_google_connect(&state).unwrap();
        let other = crate::google::testing::session(Arc::default(), &["https://mail.google.com/"]);
        assert!(matches!(
            connect_checked(
                &state,
                "other@example.test".into(),
                other,
                true,
                pending,
                |_| Ok(())
            ),
            Err(Error::Cancelled)
        ));
        assert_eq!(store.0.lock().unwrap()[0].username, "fixture@example.test");
    }
    #[test]
    fn separate_google_accounts_rotate_and_disconnect_without_replacing_each_other() {
        let (state, store, http, personal) = state();
        let generation = begin_google_connect(&state).unwrap();
        connect_checked(
            &state,
            "personal@example.test".into(),
            personal.clone(),
            true,
            generation,
            |_| Ok(()),
        )
        .unwrap();
        let other_http = Arc::new(crate::google::testing::FakeHttp::default());
        let work =
            crate::google::testing::session(other_http.clone(), &["https://mail.google.com/"]);
        let generation = begin_google_connect(&state).unwrap();
        let mail = connect_checked(
            &state,
            "work@example.test".into(),
            work.clone(),
            true,
            generation,
            |_| Ok(()),
        )
        .unwrap();
        assert_eq!(mail.accounts.len(), 2);
        assert_eq!(
            google_account(&state, Some(&mail.primary_account_id))
                .unwrap()
                .unwrap()
                .email,
            "work@example.test"
        );
        for provider in [&http, &other_http] {
            provider.reply(200, serde_json::json!({"access_token":"fixture-access","refresh_token":"rotated","expires_in":3600,"token_type":"Bearer"}));
        }
        assert!(personal.access_token().is_ok());
        assert!(work.access_token().is_ok());
        assert_eq!(store.0.lock().unwrap().len(), 2);
        super::super::disconnect_account(&state, &account_key("personal@example.test")).unwrap();
        assert_eq!(personal.access_token(), Err(Error::AccountChanged));
        assert!(work.access_token().is_ok());
        assert_eq!(store.0.lock().unwrap()[0].username, "work@example.test");
    }

    #[test]
    fn restore_during_pending_consent_cancels_that_flow_without_leaving_sign_in_busy() {
        use super::super::credentials::CredentialStore;
        let (state, store, _, _) = state();
        store
            .save(&[SavedLogin {
                username: "fixture@example.test".into(),
                password: "abcdefghijklmnop".into(),
                google: None,
            }])
            .unwrap();
        let generation = begin_google_connect(&state).unwrap();
        assert!(super::super::restore(&state).unwrap().is_some());
        finish_google_connect(&state, generation);
        assert!(begin_google_connect(&state).is_ok());
    }
}
