use super::credentials::{CredentialStore, SavedLogin, SystemStore};
use super::{because, Account, Connected, Imap, Result, IMAP_HOST, TIMEOUT};
use native_tls::TlsConnector;
use std::{
    collections::BTreeMap,
    net::{TcpStream, ToSocketAddrs},
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};

pub(super) struct CredentialsOnly {
    pub(super) account_id: String,
    pub(super) username: String,
    pub(super) password: String,
    pub(super) google: Option<Arc<crate::google::Session>>,
}
#[derive(Default)]
pub(super) struct SessionSlot {
    pub(super) generation: u64,
    pub(super) google_connecting: bool,
    pub(super) credentials: BTreeMap<String, Arc<CredentialsOnly>>,
    pub(super) remembered: BTreeMap<String, SavedLogin>,
    pub(super) pool: super::pool::Pool,
}
#[derive(Clone, Default)]
pub struct GmailState(
    pub(super) Arc<Mutex<SessionSlot>>,
    pub(super) Option<Arc<dyn CredentialStore>>,
);

impl GmailState {
    pub fn persistent(profile: &Path) -> Self {
        Self(Arc::default(), Some(Arc::new(SystemStore::new(profile))))
    }
}

pub(super) fn connected(slot: &SessionSlot, primary: &str) -> Connected {
    Connected {
        accounts: slot
            .credentials
            .values()
            .map(|credential| Account {
                id: credential.account_id.clone(),
                name: credential.username.clone(),
                is_read_only: false,
            })
            .collect(),
        primary_account_id: primary.to_owned(),
    }
}

/// Save all remembered accounts together so refreshing or removing one never erases another.
pub(super) fn persist_login(
    state: &GmailState,
    slot: &mut SessionSlot,
    account: &str,
    login: Option<SavedLogin>,
) -> Result<()> {
    let mut remembered = slot.remembered.clone();
    if let Some(login) = login {
        let store = state.1.as_ref().ok_or(
            "Secure credential storage is unavailable. Turn off Stay signed in and try again.",
        )?;
        // A previous restore may have failed (for example while the keychain was locked).
        // Read before writing so adding an account cannot overwrite unseen saved logins.
        for saved in store.load()? {
            remembered
                .entry(account_key(&saved.username))
                .or_insert(saved);
        }
        remembered.insert(account.to_owned(), login);
        if remembered.len() > 32 {
            return Err("You can connect up to 32 Gmail accounts.");
        }
        store.save(&remembered.values().cloned().collect::<Vec<_>>())?;
    } else {
        // A per-account durable opt-out works even with a locked keychain and never
        // disables restoration of unrelated accounts.
        if let Some(store) = &state.1 {
            store.forget(account)?;
        }
        remembered.remove(account);
    }
    slot.remembered = remembered;
    Ok(())
}

pub fn restore(state: &GmailState) -> Result<Option<Connected>> {
    let mut slot = state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?;
    if let Some(primary) = slot.credentials.keys().next() {
        return Ok(Some(connected(&slot, primary)));
    }
    let Some(store) = &state.1 else {
        return Ok(None);
    };
    let saved = store.load()?;
    let mut credentials = BTreeMap::new();
    let mut remembered = BTreeMap::new();
    for login in saved {
        if !valid_username(&login.username) {
            return Err("Your saved Gmail sign-in is invalid. Connect your account again.");
        }
        let credential = if let Some(grant) = &login.google {
            if !login.password.is_empty() {
                return Err("Your saved Google sign-in is invalid. Connect your account again.");
            }
            let google = crate::google::Session::restore(
                grant.clone(),
                crate::google::Config::load().map_err(|e| e.message())?,
            )
            .map_err(|e| e.message())?;
            super::google_auth::credential(state, login.username.clone(), google, true)
                .map_err(|e| e.message())?
        } else {
            Arc::new(CredentialsOnly {
                account_id: account_key(&login.username),
                username: login.username.clone(),
                password: app_password(&login.password).map_err(|_| {
                    "Your saved Gmail sign-in is invalid. Connect your account again."
                })?,
                google: None,
            })
        };
        remembered.insert(credential.account_id.clone(), login);
        credentials.insert(credential.account_id.clone(), credential);
    }
    // Restore locally so a temporary network failure never discards saved accounts.
    slot.generation = slot.generation.wrapping_add(1);
    slot.google_connecting = false;
    slot.credentials = credentials;
    slot.remembered = remembered;
    Ok(slot
        .credentials
        .keys()
        .next()
        .map(|primary| connected(&slot, primary)))
}

pub(super) fn valid_username(value: &str) -> bool {
    value.len() <= 254
        && !value.chars().any(|c| c.is_whitespace() || c.is_control())
        && value.parse::<lettre::Address>().is_ok()
}
pub(super) fn app_password(password: &str) -> Result<String> {
    if password.len() > 64 {
        return Err("Enter a Google App Password, not your normal Google password.");
    }
    let value: String = password.chars().filter(|&c| c != ' ').collect();
    if value.len() != 16 || !value.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err("Enter the 16-character Google App Password, not your normal Google password.");
    }
    Ok(value)
}

pub(super) fn imap_session(credentials: &CredentialsOnly) -> Result<Imap> {
    let (stream, _) = tls_stream()?;
    sign_in(stream, credentials)
}

/// A signed-in session for the pool, with a handle on its socket for quick probes.
pub(super) fn pooled_session(credentials: &CredentialsOnly) -> Result<super::pool::Conn> {
    let (stream, socket) = tls_stream()?;
    let stream: Box<dyn super::pool::ReadWrite> = Box::new(stream);
    Ok(super::pool::Conn::new(
        sign_in(stream, credentials)?,
        socket,
    ))
}

fn tls_stream() -> Result<(native_tls::TlsStream<TcpStream>, Option<TcpStream>)> {
    let tls = TlsConnector::new().map_err(|_| "Could not initialize trusted TLS certificates.")?;
    let addresses = (IMAP_HOST, 993)
        .to_socket_addrs()
        .map_err(because("Could not locate Gmail IMAP."))?;
    let tcp = addresses
        .take(3)
        .find_map(|addr| TcpStream::connect_timeout(&addr, Duration::from_secs(5)).ok())
        .ok_or("Could not reach Gmail IMAP.")?;
    tcp.set_read_timeout(Some(TIMEOUT))
        .map_err(because("Could not initialize Gmail IMAP."))?;
    tcp.set_write_timeout(Some(TIMEOUT))
        .map_err(because("Could not initialize Gmail IMAP."))?;
    let socket = tcp.try_clone().ok();
    let stream = tls
        .connect(IMAP_HOST, tcp)
        .map_err(|_| "Gmail's secure IMAP connection could not be verified.")?;
    Ok((stream, socket))
}

fn sign_in<T: std::io::Read + std::io::Write>(
    stream: T,
    credentials: &CredentialsOnly,
) -> Result<imap::Session<T>> {
    let mut client = imap::Client::new(stream);
    client
        .read_greeting()
        .map_err(because("Gmail did not return an IMAP greeting."))?;
    finish_imap_login(client, credentials)
}

pub(super) fn transient_imap_error(error: &imap::error::Error) -> bool {
    match error {
        imap::error::Error::No(response) => {
            return retryable_rejection(&response.information, response.code.as_ref());
        }
        imap::error::Error::Bye(response) => {
            return retryable_rejection(&response.information, response.code.as_ref());
        }
        _ => {}
    }
    matches!(
        error,
        imap::error::Error::Io(_)
            | imap::error::Error::ConnectionLost
            | imap::error::Error::TagMismatch(_)
            | imap::error::Error::Parse(_)
            | imap::error::Error::Unexpected(_)
    )
}

fn retryable_rejection(
    information: &str,
    parsed_code: Option<&imap_proto::types::ResponseCode<'_>>,
) -> bool {
    // The parser recognizes ALERT but leaves newer response codes in the text.
    // A generic NO (including connection throttling during LOGIN) does not prove
    // bad credentials, missing permissions, or a full mailbox. Recover quietly.
    let code = information
        .strip_prefix('[')
        .and_then(|text| text.split_once(']'))
        .map(|(code, _)| code.split_ascii_whitespace().next().unwrap_or(""));
    if let Some(code) = code {
        if ["UNAVAILABLE", "INUSE", "SERVERBUG", "EXPUNGEISSUED"]
            .iter()
            .any(|temporary| code.eq_ignore_ascii_case(temporary))
        {
            return true;
        }
        if [
            "AUTHENTICATIONFAILED",
            "AUTHORIZATIONFAILED",
            "EXPIRED",
            "PRIVACYREQUIRED",
            "CONTACTADMIN",
            "NOPERM",
            "OVERQUOTA",
            "NONEXISTENT",
            "CANNOT",
            "LIMIT",
        ]
        .iter()
        .any(|permanent| code.eq_ignore_ascii_case(permanent))
        {
            return false;
        }
    }
    if parsed_code.is_some_and(|code| !matches!(code, imap_proto::types::ResponseCode::Alert)) {
        return false;
    }
    // Some Gmail/Workspace policy errors have no machine-readable code.
    let information = information.to_ascii_lowercase();
    ![
        "invalid credentials",
        "authentication failed",
        "application-specific password required",
        "web login required",
        "please log in via your web browser",
        "please log in using your web browser",
        "imap is disabled",
        "imap access is disabled",
        "not enabled for imap",
        "account is disabled",
        "permission denied",
        "access denied",
        "policy rejected",
        "policy denied",
        "blocked by policy",
        "disabled by policy",
        "policy restriction",
        "policy violation",
        "storage full",
        "quota exceeded",
        "over quota",
    ]
    .iter()
    .any(|permanent| information.contains(permanent))
}

pub(super) fn finish_imap_login<T: std::io::Read + std::io::Write>(
    client: imap::Client<T>,
    credentials: &CredentialsOnly,
) -> Result<imap::Session<T>> {
    if let Some(google) = &credentials.google {
        let access = google.access_token().map_err(|e| e.message())?;
        return client
            .authenticate(
                "XOAUTH2",
                &super::google_auth::Xoauth2 {
                    username: &credentials.username,
                    access: &access,
                },
            )
            .map_err(|(error, _)| {
                let message = if transient_imap_error(&error) {
                    "Gmail's connection was interrupted during sign-in."
                } else {
                    "Google rejected Gmail authorization. Sign in with Google again."
                };
                because(message)(error)
            });
    }
    client.login(&credentials.username, &credentials.password)
        .map_err(|(error, _)| {
            let message = if transient_imap_error(&error) {
                "Gmail's connection was interrupted during sign-in."
            } else {
                "Gmail rejected IMAP sign-in. Check the email, App Password and your account's IMAP policy."
            };
            because(message)(error)
        })
}

pub(super) fn account_key(username: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(username.to_lowercase().as_bytes());
    let suffix: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    format!("gmail-{suffix}")
}

pub(super) fn session(state: &GmailState, account: &str) -> Result<Arc<CredentialsOnly>> {
    state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?
        .credentials
        .get(account)
        .cloned()
        .ok_or("This Gmail account is not connected.")
}

/// Signed-in accounts that stay signed in after the app closes.
pub(super) fn remembered(state: &GmailState) -> Vec<String> {
    state.0.lock().map_or_else(
        |_| vec![],
        |slot| {
            slot.credentials
                .keys()
                .filter(|account| slot.remembered.contains_key(*account))
                .cloned()
                .collect()
        },
    )
}

pub fn require_account(state: &GmailState, account: &str) -> Result<()> {
    session(state, account).map(|_| ())
}

pub fn connect(
    state: &GmailState,
    username: String,
    password: String,
    remember: bool,
) -> Result<Connected> {
    connect_checked(state, username, password, remember, |credential| {
        let mut provider = imap_session(credential)?;
        provider.examine("INBOX").map_err(because(
            "Gmail authenticated, but the Inbox is unavailable.",
        ))?;
        let _ = provider.logout();
        Ok(())
    })
}

pub(super) fn connect_checked(
    state: &GmailState,
    username: String,
    password: String,
    remember: bool,
    authenticate: impl FnOnce(&CredentialsOnly) -> Result<()>,
) -> Result<Connected> {
    let username = username.trim().to_owned();
    if !valid_username(&username) {
        return Err("Enter a valid Gmail or Google Workspace email address.");
    }
    let password = app_password(&password)?;
    let account_id = account_key(&username);
    let credential = Arc::new(CredentialsOnly {
        account_id: account_id.clone(),
        username: username.clone(),
        password,
        google: None,
    });
    let generation = {
        let mut slot = state
            .0
            .lock()
            .map_err(|_| "The Gmail session is unavailable.")?;
        slot.generation = slot.generation.wrapping_add(1);
        slot.google_connecting = false;
        slot.generation
    };
    authenticate(&credential)?;
    let mut slot = state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?;
    if generation != slot.generation {
        return Err("The Gmail sign-in was replaced or canceled.");
    }
    if !slot.credentials.contains_key(&account_id) && slot.credentials.len() >= 32 {
        return Err("You can connect up to 32 Gmail accounts.");
    }
    persist_login(
        state,
        &mut slot,
        &account_id,
        remember.then(|| SavedLogin {
            username,
            password: credential.password.clone(),
            google: None,
        }),
    )?;
    super::pool::forget(&mut slot, Some(&account_id));
    slot.credentials.insert(account_id.clone(), credential);
    Ok(connected(&slot, &account_id))
}

pub fn disconnect_account(state: &GmailState, account: &str) -> Result<()> {
    let mut slot = state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?;
    if !slot.credentials.contains_key(account) {
        return Err("This Gmail account is not connected.");
    }
    if slot.remembered.contains_key(account) {
        let mut remembered = match &state.1 {
            Some(store) => store
                .load()?
                .into_iter()
                .map(|login| (account_key(&login.username), login))
                .collect::<BTreeMap<_, _>>(),
            None => slot.remembered.clone(),
        };
        remembered.remove(account);
        if let Some(store) = &state.1 {
            if remembered.is_empty() {
                store.delete()?;
            } else {
                store.save(&remembered.values().cloned().collect::<Vec<_>>())?;
            }
        }
        slot.remembered = remembered;
    }
    slot.generation = slot.generation.wrapping_add(1);
    slot.google_connecting = false;
    slot.credentials.remove(account);
    super::threads::forget_scans(Some(account));
    super::pool::forget(&mut slot, Some(account));
    Ok(())
}

pub fn disconnect(state: &GmailState) -> Result<()> {
    let mut slot = state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?;
    slot.generation = slot.generation.wrapping_add(1);
    slot.google_connecting = false;
    if let Some(store) = &state.1 {
        store.delete()?;
    }
    slot.credentials.clear();
    slot.remembered.clear();
    super::threads::forget_scans(None);
    super::pool::forget(&mut slot, None);
    Ok(())
}
