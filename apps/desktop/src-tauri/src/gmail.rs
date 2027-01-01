//! Fixed Gmail endpoints, OS-protected sign-in and bounded message rendering.
#[path = "gmail_credentials.rs"]
mod credentials;
#[path = "gmail_files.rs"]
mod files;
pub use files::{attachment_get, AttachmentBytes, OutboundAttachment};
#[path = "gmail_followup_mail.rs"]
mod followup_mail;
pub use followup_mail::{
    followup_has_reply, followup_metadata, followup_resolve, FollowupAnchor, FollowupMetadata,
};
#[path = "gmail_threads.rs"]
mod threads;
pub use threads::{conversation, project_resolve_thread, project_thread_key, Conversation};
mod gmail_actions;
pub use gmail_actions::{archive, set_read, set_starred, trash, undo_move, Cleared, UndoReceipt};
mod subscriptions;
mod unsubscribe;
pub use subscriptions::{checked_list_target, scan_subscriptions, Subscription};
pub use unsubscribe::{
    checked_target as unsubscribe_target, resolve_public as unsubscribe_resolve,
    submit as unsubscribe_submit,
};

#[path = "gmail_cleanup.rs"]
mod cleanup;
pub use cleanup::{cleanup_sender, run_cleanup, CleanupRule, MAX_CLEANUP_RULES};

#[path = "gmail_senders.rs"]
mod senders;
pub use senders::{archive_kept_out, clear_sender, scan_senders, KeptOut, Sender, MAX_KEPT_OUT};

const USER_IDENTITY: &str = "gmail";
const IMAP_HOST: &str = "imap.gmail.com";
const SMTP_HOST: &str = "smtp.gmail.com";
const TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);
const HEADERS: &str = "(UID FLAGS INTERNALDATE BODY.PEEK[HEADER]<0.32768> RFC822.SIZE)";
const MAX_BODY: u32 = 1024 * 1024;
const MAX_QUERY_RESULTS: usize = 200_000;
type Result<T> = std::result::Result<T, &'static str>;
type Imap = imap::Session<native_tls::TlsStream<std::net::TcpStream>>;

/// Keeps what was behind an error for the activity log, because the message leaves it out.
fn because<E: Cause>(message: &'static str) -> impl FnOnce(E) -> &'static str {
    move |error| {
        crate::event_log::note_cause(message, error.describe());
        message
    }
}

trait Cause {
    fn describe(&self) -> String;
}
impl Cause for std::io::Error {
    fn describe(&self) -> String {
        crate::event_log::describe_io(self)
    }
}
impl Cause for imap::error::Error {
    fn describe(&self) -> String {
        use imap::error::Error::*;
        match self {
            Io(error) => error.describe(),
            ConnectionLost => "The connection dropped.".into(),
            No(answer) => format!("Gmail answered: {}", answer.information),
            Bad(answer) => format!("Gmail answered: {}", answer.information),
            Bye(answer) => format!("Gmail hung up: {}", answer.information),
            // These can quote the answer itself, which may be mail.
            _ => "Gmail’s answer couldn’t be read.".into(),
        }
    }
}

mod model;
use model::{Account, Folder, SmartCategory};
pub use model::{Address, Connected, Email, Folders, Identity, Page, SendOutcome};

mod connection;
mod pool;
use connection::*;
pub use connection::{
    connect, disconnect, disconnect_account, require_account, restore, GmailState,
};

mod google_auth;
pub use google_auth::{
    begin_google_connect, cancel_google_connect, connect_google, finish_google_connect,
    google_account, google_connect_current, google_session, google_status, GoogleAccount,
};

mod mailbox;
use mailbox::*;
pub use mailbox::{email_get, email_query, identities, mailboxes};

mod saved;
pub use saved::{Change, SavedMail, SavedPage, Search, Status as SavedStatus};

mod submission;
use submission::*;
pub use submission::{
    answer_invite, find_in_sent, send, send_with_id, validate_submission, Recipients,
    SubmissionOptions, Threading,
};

#[cfg(test)]
mod tests;
