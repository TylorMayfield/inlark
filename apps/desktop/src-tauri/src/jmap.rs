//! Read-only JMAP Mailbox/get codec (RFC 8620 §3.3, §5.1 and RFC 8621 §2.1).
//! No HTTP, authentication or WebView exposure is provided by this module.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const CORE: &str = "urn:ietf:params:jmap:core";
pub const MAIL: &str = "urn:ietf:params:jmap:mail";
const MAILBOX_GET: &str = "Mailbox/get";
const CALL_ID: &str = "mailboxes";
const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Request<'a> {
    using: [&'static str; 2],
    method_calls: [(&'static str, MailboxGet<'a>, &'static str); 1],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MailboxGet<'a> {
    account_id: &'a str,
    properties: [&'static str; 7],
}

#[derive(Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mailbox {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub role: Option<String>,
    pub sort_order: u32,
    pub total_emails: u32,
    pub unread_emails: u32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Response {
    method_responses: Vec<(String, serde_json::Value, String)>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MailboxResult {
    account_id: String,
    state: String,
    list: Vec<Mailbox>,
}

#[derive(Debug, Eq, PartialEq)]
pub enum MailboxError {
    InvalidAccount,
    TooLarge,
    Malformed,
    UnexpectedResponse,
    MethodError,
    DuplicateMailbox,
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 255
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn mailbox_request(account_id: &str) -> Result<Request<'_>, MailboxError> {
    if !valid_id(account_id) {
        return Err(MailboxError::InvalidAccount);
    }
    Ok(Request {
        using: [CORE, MAIL],
        method_calls: [(
            MAILBOX_GET,
            MailboxGet {
                account_id,
                properties: [
                    "id",
                    "name",
                    "parentId",
                    "role",
                    "sortOrder",
                    "totalEmails",
                    "unreadEmails",
                ],
            },
            CALL_ID,
        )],
    })
}

/// Only parse replies for the expected read-only call and account. Storage/transport are not assumed.
pub fn mailbox_response(
    body: &[u8],
    expected_account_id: &str,
) -> Result<(String, Vec<Mailbox>), MailboxError> {
    if body.len() > MAX_RESPONSE_BYTES {
        return Err(MailboxError::TooLarge);
    }
    if !valid_id(expected_account_id) {
        return Err(MailboxError::InvalidAccount);
    }
    let response: Response = serde_json::from_slice(body).map_err(|_| MailboxError::Malformed)?;
    let mut replies = response.method_responses.into_iter();
    let (method, payload, call_id) = replies.next().ok_or(MailboxError::UnexpectedResponse)?;
    if call_id != CALL_ID || replies.next().is_some() {
        return Err(MailboxError::UnexpectedResponse);
    }
    if method == "error" {
        return Err(MailboxError::MethodError);
    }
    if method != MAILBOX_GET {
        return Err(MailboxError::UnexpectedResponse);
    }
    let result: MailboxResult =
        serde_json::from_value(payload).map_err(|_| MailboxError::Malformed)?;
    if result.account_id != expected_account_id {
        return Err(MailboxError::UnexpectedResponse);
    }
    let mut seen = HashSet::with_capacity(result.list.len());
    for mailbox in &result.list {
        if !valid_id(&mailbox.id) || mailbox.parent_id.as_deref().is_some_and(|id| !valid_id(id)) {
            return Err(MailboxError::Malformed);
        }
        if !seen.insert(&mailbox.id) {
            return Err(MailboxError::DuplicateMailbox);
        }
    }
    Ok((result.state, result.list))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, to_value};

    fn sample(id: &str) -> serde_json::Value {
        json!({
            "id": id, "name": "Recibidos 📮", "parentId": null, "role": "inbox",
            "sortOrder": 0, "totalEmails": 28, "unreadEmails": 3
        })
    }

    fn response(account: &str, call: &str, list: serde_json::Value) -> Vec<u8> {
        serde_json::to_vec(&json!({"methodResponses": [[
            "Mailbox/get", {"accountId": account, "state": "s1", "list": list, "notFound": []}, call
        ]]}))
        .unwrap()
    }

    #[test]
    fn constructs_exact_read_only_mailbox_call() {
        let request = to_value(mailbox_request("acc_1").unwrap()).unwrap();
        assert_eq!(request["using"], json!([CORE, MAIL]));
        assert_eq!(request["methodCalls"][0][0], "Mailbox/get");
        assert_eq!(request["methodCalls"][0][1]["accountId"], "acc_1");
        assert_eq!(request["methodCalls"][0][2], "mailboxes");
        assert!(matches!(
            mailbox_request("bad/id"),
            Err(MailboxError::InvalidAccount)
        ));
    }

    #[test]
    fn decodes_folder_counts_and_identity() {
        let bytes = response("acc_1", "mailboxes", json!([sample("inbox")]));
        let (state, folders) = mailbox_response(&bytes, "acc_1").unwrap();
        assert_eq!(state, "s1");
        assert_eq!(folders[0].name, "Recibidos 📮");
        assert_eq!(folders[0].role.as_deref(), Some("inbox"));
        assert_eq!(folders[0].unread_emails, 3);
    }

    #[test]
    fn rejects_mismatched_replies_and_duplicate_identifiers() {
        let wrong_id = response("acc_1", "wrong", json!([sample("box_1")]));
        let wrong_account = response("acc_2", "mailboxes", json!([sample("box_1")]));
        let duplicates = response(
            "acc_1",
            "mailboxes",
            json!([sample("box_1"), sample("box_1")]),
        );
        assert_eq!(
            mailbox_response(&wrong_id, "acc_1"),
            Err(MailboxError::UnexpectedResponse)
        );
        assert_eq!(
            mailbox_response(&wrong_account, "acc_1"),
            Err(MailboxError::UnexpectedResponse)
        );
        assert_eq!(
            mailbox_response(&duplicates, "acc_1"),
            Err(MailboxError::DuplicateMailbox)
        );
    }

    #[test]
    fn distinguishes_method_failure_from_invalid_and_oversized_replies() {
        let denial = br#"{"methodResponses":[["error",{"type":"accountNotFound"},"mailboxes"]]}"#;
        assert_eq!(
            mailbox_response(denial, "x"),
            Err(MailboxError::MethodError)
        );
        assert_eq!(mailbox_response(b"{", "x"), Err(MailboxError::Malformed));
        assert_eq!(
            mailbox_response(&vec![b' '; MAX_RESPONSE_BYTES + 1], "x"),
            Err(MailboxError::TooLarge)
        );
    }
}
