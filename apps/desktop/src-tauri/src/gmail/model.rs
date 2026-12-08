use super::{files, unsubscribe};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connected {
    pub(super) accounts: Vec<Account>,
    pub primary_account_id: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Account {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) is_read_only: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folders {
    pub(super) state: String,
    pub(super) mailboxes: Vec<Folder>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Folder {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) parent_id: Option<String>,
    pub(super) role: Option<&'static str>,
    pub(super) sort_order: u32,
    pub(super) total_emails: u32,
    pub(super) unread_emails: u32,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Address {
    pub email: String,
    pub(super) name: Option<String>,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum SmartCategory {
    People,
    Notifications,
    Newsletters,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Email {
    pub(super) id: String,
    pub(super) thread_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) thread_size: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) sent: Option<bool>,
    pub(super) subject: String,
    pub(super) from: Vec<Address>,
    pub(super) to: Vec<Address>,
    pub(super) cc: Vec<Address>,
    pub(super) received_at: Option<String>,
    pub(super) preview: String,
    pub(super) has_attachment: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) attachments: Option<Vec<files::AttachmentInfo>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) unsubscribe: Option<unsubscribe::UnsubscribeInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) message_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) reply_to: Option<Vec<Address>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) references: Option<Vec<String>>,
    pub(super) keywords: Value,
    pub(super) mailbox_ids: Value,
    pub(super) smart_category: SmartCategory,
    pub(super) is_important: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) text_body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) html_body: Option<String>,
}
#[derive(Serialize)]
pub struct Page {
    pub(super) position: u64,
    pub(super) total: Option<u64>,
    pub(super) emails: Vec<Email>,
}
#[derive(Serialize)]
pub struct Identity {
    pub(super) id: &'static str,
    pub(super) name: String,
    pub(super) email: String,
}
#[derive(Serialize)]
#[serde(
    tag = "status",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum SendOutcome {
    Submitted {
        email_id: Option<String>,
        sent_copy: &'static str,
    },
    Rejected {
        reason: &'static str,
    },
    Uncertain {
        reason: &'static str,
    },
}
