//! One native Google authorization shared by mail and Calendar. No tokens cross IPC.
mod auth;
pub mod calendar;
mod http;
pub(crate) mod oauth;

pub use auth::{Capabilities, Config, Session, StoredGrant};
pub use oauth::sign_in;
use serde::Serialize;

#[cfg(test)]
pub(crate) mod testing {
    pub(crate) use super::http::testing::FakeHttp;
    pub(crate) fn session(
        http: std::sync::Arc<FakeHttp>,
        scopes: &[&str],
    ) -> std::sync::Arc<super::Session> {
        super::auth::fixture(http, scopes)
    }
}

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Error {
    NotConfigured,
    NotConnected,
    MissingPermission,
    SignInBusy,
    Cancelled,
    TimedOut,
    Reauthorize,
    Network,
    Provider,
    InvalidInput,
    Conflict,
    AlreadyExists,
    NotFound,
    SyncExpired,
    RateLimited,
    Storage,
    AccountChanged,
}

impl Error {
    pub fn message(self) -> &'static str {
        match self {
            Self::NotConfigured => "Google sign-in is not configured for this build.",
            Self::NotConnected => "Connect this account with Google sign-in first.",
            Self::MissingPermission => {
                "This Google account has not granted the required permission."
            }
            Self::SignInBusy => "A Google sign-in is already in progress.",
            Self::Cancelled => "Google sign-in was canceled.",
            Self::TimedOut => "Google sign-in timed out. Try again.",
            Self::Reauthorize => "Sign in with Google again to reconnect this account.",
            Self::Network => "Could not reach Google. Try again when your connection is available.",
            Self::Provider => "Google could not complete this request.",
            Self::InvalidInput => "Check the calendar request and try again.",
            Self::Conflict => {
                "This event changed in Google Calendar. Load its latest version before editing."
            }
            Self::AlreadyExists => {
                "An event with this identifier already exists. Check it before retrying."
            }
            Self::NotFound => "This Google calendar or event is no longer available.",
            Self::SyncExpired => "Google requires a fresh calendar sync.",
            Self::RateLimited => "Google is temporarily limiting requests. Try again later.",
            Self::Storage => {
                "Could not update your saved Google sign-in. Unlock your system credential store."
            }
            Self::AccountChanged => "The Google account changed while this request was running.",
        }
    }
}
