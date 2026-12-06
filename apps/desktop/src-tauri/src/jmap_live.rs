//! Session-only JMAP over TLS. The renderer cannot pass an arbitrary URL or method after connect.
use crate::jmap::{self, CORE, MAIL};
use reqwest::{
    header::{HeaderValue, ACCEPT, AUTHORIZATION},
    Client, RequestBuilder, Url,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

const SUBMISSION: &str = "urn:ietf:params:jmap:submission";
const RESPONSE_LIMIT: usize = 8 * 1024 * 1024;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    id: String,
    name: String,
    is_read_only: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionAccount {
    name: String,
    is_read_only: bool,
    account_capabilities: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Session {
    username: String,
    api_url: String,
    capabilities: Value,
    primary_accounts: std::collections::HashMap<String, String>,
    accounts: std::collections::HashMap<String, SessionAccount>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connected {
    accounts: Vec<Account>,
    primary_account_id: String,
}

#[derive(Default)]
struct Slot {
    generation: u64,
    accounts: std::collections::HashMap<String, (Arc<Connection>, String)>,
}

#[derive(Default)]
pub struct JmapState(Mutex<Slot>);

struct Connection {
    api_url: Url,
    client: Client,
    authorization: HeaderValue,
    accounts: std::collections::HashMap<String, SessionAccount>,
    submission: bool,
}

fn parse_url(value: &str) -> Result<Url> {
    if value.len() > 2048 {
        return Err("The session URL is too long.");
    }
    let url = Url::parse(value).map_err(|_| "Enter a valid HTTPS JMAP session URL.")?;
    if url.scheme() != "https"
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err("Use an HTTPS JMAP URL without embedded credentials or fragments.");
    }
    Ok(url)
}

fn api_url(session: &Url, advertised: &str) -> Result<Url> {
    let url = parse_url(advertised)?;
    if url.origin() != session.origin() {
        return Err("The provider's API is on a different origin. This client will not forward your credentials there.");
    }
    Ok(url)
}

fn authorization(mode: Option<&str>, username: &str, password: &str) -> Result<HeaderValue> {
    if password.is_empty() || password.len() > 8192 {
        return Err("Enter a valid app password or API token.");
    }
    let mut header = match mode.unwrap_or("basic") {
        "basic"
            if !username.trim().is_empty()
                && username.len() <= 320
                && !username.contains(':')
                && !username.chars().any(char::is_control)
                && !password.chars().any(char::is_control) =>
        {
            // Let reqwest handle Basic encoding, then retain only its sensitivity-marked header.
            let url = Url::parse("https://localhost").map_err(|_| "Could not prepare sign-in.")?;
            let request = Client::new()
                .get(url)
                .basic_auth(username, Some(password))
                .build()
                .map_err(|_| "Could not prepare sign-in.")?;
            request
                .headers()
                .get(AUTHORIZATION)
                .cloned()
                .ok_or("Could not prepare sign-in.")?
        }
        "bearer" if password.bytes().all(|c| c.is_ascii_graphic()) => {
            HeaderValue::from_str(&format!("Bearer {password}"))
                .map_err(|_| "Enter a valid API token.")?
        }
        _ => return Err("Unsupported authentication or invalid credentials."),
    };
    header.set_sensitive(true);
    Ok(header)
}

async fn bounded(request: RequestBuilder) -> Result<Vec<u8>> {
    let mut res = request
        .header(ACCEPT, "application/json")
        .send()
        .await
        .map_err(|_| "Could not reach the JMAP server securely.")?;
    match res.status().as_u16() {
        200..=299 => {}
        300..=399 => {
            return Err(
                "The JMAP server redirected the request. Use the provider's exact HTTPS URL.",
            )
        }
        401 | 403 => {
            return Err("The JMAP server rejected the supplied credentials or permissions.")
        }
        _ => return Err("The JMAP server returned an unsuccessful response."),
    }
    if res
        .content_length()
        .is_some_and(|n| n > RESPONSE_LIMIT as u64)
    {
        return Err("The JMAP response exceeded the size limit.");
    }
    let mut body = Vec::new();
    while let Some(chunk) = res
        .chunk()
        .await
        .map_err(|_| "The JMAP response did not finish.")?
    {
        if chunk.len() > RESPONSE_LIMIT.saturating_sub(body.len()) {
            return Err("The JMAP response exceeded the size limit.");
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn slot(state: &JmapState) -> Result<std::sync::MutexGuard<'_, Slot>> {
    state
        .0
        .lock()
        .map_err(|_| "The JMAP session is unavailable.")
}

fn connection(state: &JmapState, account_id: &str) -> Result<(Arc<Connection>, String)> {
    if !jmap::valid_id(account_id) {
        return Err("Invalid account identifier.");
    }
    slot(state)?
        .accounts
        .get(account_id)
        .cloned()
        .ok_or("The JMAP account is not connected.")
}

fn account_key(server: &Url, username: &str, remote: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(format!("{}\0{}\0{}", server, username, remote).as_bytes());
    format!(
        "jmap-{}",
        digest
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    )
}

impl Connection {
    async fn call(&self, request: &Value) -> Result<Vec<u8>> {
        bounded(
            self.client
                .post(self.api_url.clone())
                .header(AUTHORIZATION, self.authorization.clone())
                .json(request),
        )
        .await
    }
}

pub async fn jmap_connect(
    state: &JmapState,
    server_url: String,
    username: Option<String>,
    password: String,
    auth_mode: Option<String>,
) -> Result<Connected> {
    let url = parse_url(&server_url)?;
    let auth = authorization(
        auth_mode.as_deref(),
        username.as_deref().unwrap_or_default(),
        &password,
    )?;
    drop(password);
    let generation = {
        let mut slot = slot(state)?;
        slot.generation = slot.generation.wrapping_add(1);
        slot.generation
    };
    let client = Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| "Could not start the secure JMAP connection.")?;
    let bytes = bounded(client.get(url.clone()).header(AUTHORIZATION, auth.clone())).await?;
    let session: Session = serde_json::from_slice(&bytes)
        .map_err(|_| "The provider did not return a valid JMAP session.")?;
    if session.username.trim().is_empty() || session.username.len() > 1024 {
        return Err("The provider did not return a valid JMAP account identity.");
    }
    if session.capabilities.get(CORE).is_none() || session.capabilities.get(MAIL).is_none() {
        return Err("This endpoint does not advertise JMAP Mail support.");
    }
    let endpoint = api_url(&url, &session.api_url)?;
    let accounts: std::collections::HashMap<_, _> = session
        .accounts
        .into_iter()
        .filter(|(id, a)| jmap::valid_id(id) && a.account_capabilities.get(MAIL).is_some())
        .collect();
    let mut listed: Vec<_> = accounts
        .iter()
        .map(|(id, a)| Account {
            id: id.clone(),
            name: a.name.chars().take(256).collect(),
            is_read_only: a.is_read_only,
        })
        .collect();
    listed.sort_by(|a, b| a.id.cmp(&b.id));
    if listed.len() > 128 {
        return Err("The provider returned too many accounts.");
    }
    let primary_account_id = session
        .primary_accounts
        .get(MAIL)
        .filter(|id| accounts.contains_key(*id))
        .cloned()
        .or_else(|| listed.first().map(|a| a.id.clone()))
        .ok_or("No readable JMAP mail account was found.")?;
    let mut slot = slot(state)?;
    if slot.generation != generation {
        return Err("The sign-in was replaced or canceled.");
    }
    let active = Arc::new(Connection {
        api_url: endpoint,
        client,
        authorization: auth,
        accounts,
        submission: session.capabilities.get(SUBMISSION).is_some(),
    });
    let scoped_primary = account_key(&url, &session.username, &primary_account_id);
    for account in &mut listed {
        let remote = account.id.clone();
        account.id = account_key(&url, &session.username, &remote);
        slot.accounts
            .insert(account.id.clone(), (active.clone(), remote));
    }
    Ok(Connected {
        accounts: listed,
        primary_account_id: scoped_primary,
    })
}

pub async fn jmap_disconnect(state: &JmapState) -> Result<()> {
    let mut slot = slot(state)?;
    slot.generation = slot.generation.wrapping_add(1);
    slot.accounts.clear();
    Ok(())
}

pub async fn jmap_disconnect_account(state: &JmapState, account_id: &str) -> Result<()> {
    let mut slot = slot(state)?;
    if slot.accounts.remove(account_id).is_none() {
        return Err("The JMAP account is not connected.");
    }
    slot.generation = slot.generation.wrapping_add(1);
    Ok(())
}

#[derive(Serialize)]
pub struct Mailboxes {
    state: String,
    mailboxes: Vec<jmap::Mailbox>,
}

pub async fn jmap_mailboxes(state: &JmapState, account_id: String) -> Result<Mailboxes> {
    let (active, account_id) = connection(state, &account_id)?;
    let request = jmap::mailbox_request(&account_id).map_err(|_| "Invalid account identifier.")?;
    let bytes = active
        .call(&serde_json::to_value(request).map_err(|_| "Could not form the mailbox request.")?)
        .await?;
    let (state, mut mailboxes) = jmap::mailbox_response(&bytes, &account_id)
        .map_err(|_| "The JMAP server did not return a valid mailbox list.")?;
    if mailboxes.len() > 10_000 {
        return Err("The JMAP server returned too many mailboxes.");
    }
    mailboxes
        .iter_mut()
        .for_each(|m| m.name = m.name.chars().take(256).collect());
    Ok(Mailboxes { state, mailboxes })
}

fn reply<'a>(
    value: &'a Value,
    expected_method: &str,
    tag: &str,
    account: &str,
) -> Result<&'a Value> {
    let mut matches = value
        .get("methodResponses")
        .and_then(Value::as_array)
        .ok_or("The JMAP response did not contain method results.")?
        .iter()
        .filter_map(Value::as_array)
        .filter(|row| row.get(2).and_then(Value::as_str) == Some(tag));
    let entry = matches
        .next()
        .ok_or("The JMAP response omitted the requested result.")?;
    if matches.next().is_some() || entry.len() != 3 {
        return Err("The JMAP response contained ambiguous results.");
    }
    if entry[0].as_str() == Some("error") {
        return Err("The server rejected the JMAP operation.");
    }
    if entry[0].as_str() != Some(expected_method) || entry[1]["accountId"].as_str() != Some(account)
    {
        return Err("The JMAP response referred to an unexpected operation or account.");
    }
    Ok(&entry[1])
}

#[derive(Deserialize, Serialize)]
pub struct Address {
    email: String,
    name: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Email {
    id: String,
    thread_id: String,
    subject: String,
    from: Vec<Address>,
    to: Vec<Address>,
    received_at: Option<String>,
    preview: String,
    has_attachment: bool,
    keywords: Value,
    mailbox_ids: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    text_body: Option<String>,
}

fn field(value: &Value, k: &str, max: usize) -> String {
    value
        .get(k)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .chars()
        .take(max)
        .collect()
}

fn addresses(raw: &Value) -> Vec<Address> {
    raw.as_array()
        .into_iter()
        .flatten()
        .take(100)
        .filter_map(|a| {
            let email = field(a, "email", 384);
            if email.is_empty() {
                return None;
            }
            let name = field(a, "name", 256);
            Some(Address {
                email,
                name: (!name.is_empty()).then_some(name),
            })
        })
        .collect()
}

fn bools(value: &Value) -> Value {
    Value::Object(
        value
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(k, v)| k.len() <= 255 && v.as_bool().is_some())
            .take(400)
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect(),
    )
}

fn email(object: &Value, body: bool) -> Result<Email> {
    let id = field(object, "id", 256);
    let thread_id = field(object, "threadId", 256);
    if !jmap::valid_id(&id) || !jmap::valid_id(&thread_id) {
        return Err("The server returned an invalid message identifier.");
    }
    let text_body = if body {
        let parts = object["textBody"]
            .as_array()
            .into_iter()
            .flatten()
            .take(16)
            .filter_map(|part| part["partId"].as_str())
            .filter_map(|part| object["bodyValues"][part]["value"].as_str())
            .map(|s| s.chars().take(128_000).collect::<String>())
            .collect::<Vec<_>>();
        let text = if parts.is_empty() {
            field(object, "preview", 512)
        } else {
            parts.join("\n\n")
        };
        Some(text.chars().take(128_000).collect())
    } else {
        None
    };
    Ok(Email {
        id,
        thread_id,
        subject: field(object, "subject", 1024),
        from: addresses(&object["from"]),
        to: addresses(&object["to"]),
        received_at: object["receivedAt"]
            .as_str()
            .map(|_| field(object, "receivedAt", 64)),
        preview: field(object, "preview", 512),
        has_attachment: object["hasAttachment"].as_bool().unwrap_or(false),
        keywords: bools(&object["keywords"]),
        mailbox_ids: bools(&object["mailboxIds"]),
        text_body,
    })
}

const SUMMARY: &[&str] = &[
    "id",
    "threadId",
    "subject",
    "from",
    "to",
    "receivedAt",
    "preview",
    "hasAttachment",
    "keywords",
    "mailboxIds",
];

#[derive(Serialize)]
pub struct Page {
    position: u64,
    total: Option<u64>,
    emails: Vec<Email>,
}

pub async fn jmap_email_query(
    state: &JmapState,
    account_id: String,
    mailbox_id: String,
    position: u64,
    limit: u32,
    search_text: Option<String>,
) -> Result<Page> {
    if !jmap::valid_id(&mailbox_id) || !(1..=100).contains(&limit) || position > 100_000_000 {
        return Err("Invalid mailbox or page request.");
    }
    let mut filter = json!({"inMailbox":mailbox_id});
    if let Some(search) = search_text.filter(|s| !s.trim().is_empty()) {
        if search.chars().count() > 400 {
            return Err("Search is limited to 400 characters.");
        }
        filter["text"] = json!(search);
    }
    let (active, account_id) = connection(state, &account_id)?;
    let bytes = active.call(&json!({"using":[CORE,MAIL],"methodCalls":[
        ["Email/query", {"accountId":account_id,"filter":filter,"position":position,"limit":limit,
            "calculateTotal":true,"sort":[{"property":"receivedAt","isAscending":false}]},"query"],
        ["Email/get", {"accountId":account_id,"#ids":{"resultOf":"query","name":"Email/query","path":"/ids"},
            "properties":SUMMARY},"get"]
    ]})).await?;
    let value = serde_json::from_slice(&bytes).map_err(|_| "Invalid JMAP response.")?;
    let result = reply(&value, "Email/query", "query", &account_id)?;
    let pos = result["position"]
        .as_u64()
        .ok_or("The server did not return a page position.")?;
    let ids = result["ids"]
        .as_array()
        .ok_or("The server did not return message IDs.")?;
    if ids.len() > limit as usize {
        return Err("The JMAP server returned more messages than requested.");
    }
    let got = reply(&value, "Email/get", "get", &account_id)?;
    let messages = got["list"]
        .as_array()
        .ok_or("The server did not return messages.")?;
    if messages.len() > limit as usize {
        return Err("The JMAP server returned more messages than requested.");
    }
    let mut map = std::collections::HashMap::new();
    for message in messages {
        let m = email(message, false)?;
        if map.insert(m.id.clone(), m).is_some() {
            return Err("The JMAP response contained duplicate messages.");
        }
    }
    let mut emails = vec![];
    for id in ids {
        if let Some(m) = map.remove(
            id.as_str()
                .ok_or("The server returned an invalid message ID.")?,
        ) {
            emails.push(m);
        }
    }
    Ok(Page {
        position: pos,
        total: result["total"].as_u64(),
        emails,
    })
}

pub async fn jmap_email_get(
    state: &JmapState,
    account_id: String,
    email_id: String,
) -> Result<Email> {
    if !jmap::valid_id(&email_id) {
        return Err("Invalid message identifier.");
    }
    let (active, account_id) = connection(state, &account_id)?;
    let properties: Vec<_> = SUMMARY
        .iter()
        .copied()
        .chain(["textBody", "bodyValues"])
        .collect();
    let bytes = active.call(&json!({"using":[CORE,MAIL],"methodCalls":[
        ["Email/get",{"accountId":account_id,"ids":[email_id],"properties":properties,
            "fetchTextBodyValues":true,"maxBodyValueBytes":256000,"bodyProperties":["partId","type"]},"get"]
    ]})).await?;
    let value = serde_json::from_slice(&bytes).map_err(|_| "Invalid JMAP response.")?;
    let result = reply(&value, "Email/get", "get", &account_id)?;
    let matched = result["list"]
        .as_array()
        .filter(|x| x.len() == 1)
        .and_then(|x| x.first())
        .filter(|m| m["id"].as_str() == Some(&email_id))
        .ok_or("This message is no longer available.")?;
    email(matched, true)
}

#[derive(Serialize)]
pub struct Identity {
    id: String,
    name: String,
    email: String,
}

impl Connection {
    fn can_submit(&self, account_id: &str) -> bool {
        self.submission
            && self.accounts.get(account_id).is_some_and(|a| {
                !a.is_read_only && a.account_capabilities.get(SUBMISSION).is_some()
            })
    }
    async fn identities(&self, account_id: &str) -> Result<Vec<Identity>> {
        if !self.can_submit(account_id) {
            return Ok(vec![]);
        }
        let bytes = self.call(&json!({"using":[CORE,MAIL,SUBMISSION],"methodCalls":[
            ["Identity/get", {"accountId":account_id,"properties":["id","name","email"]},"identities"]
        ]})).await?;
        let data = serde_json::from_slice(&bytes).map_err(|_| "Invalid JMAP response.")?;
        let list = reply(&data, "Identity/get", "identities", account_id)?["list"]
            .as_array()
            .ok_or("The server did not return sender identities.")?;
        if list.len() > 128 {
            return Err("The server returned too many sender identities.");
        }
        Ok(list
            .iter()
            .filter_map(|raw| {
                let id = field(raw, "id", 256);
                let email = field(raw, "email", 384);
                (jmap::valid_id(&id) && valid_address(&email)).then(|| Identity {
                    id,
                    email,
                    name: field(raw, "name", 256),
                })
            })
            .collect())
    }
}

pub async fn jmap_identities(state: &JmapState, account_id: String) -> Result<Vec<Identity>> {
    let (active, account_id) = connection(state, &account_id)?;
    active.identities(&account_id).await
}

fn valid_address(value: &str) -> bool {
    value.len() <= 320
        && !value.chars().any(|c| c.is_whitespace() || c.is_control())
        && value.split_once('@').is_some_and(|(local, domain)| {
            !local.is_empty()
                && !domain.is_empty()
                && !domain.contains('@')
                && !value.contains([',', '<', '>', ':', ';', '"'])
        })
}

#[derive(Serialize)]
#[serde(tag = "status")]
#[serde(rename_all = "snake_case", rename_all_fields = "camelCase")]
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

fn send_request(
    account: &str,
    identity: &Identity,
    draft_id: &str,
    sent_id: &str,
    to: &[Address],
    subject: &str,
    text_body: &str,
) -> Value {
    // JMAP builds MIME from structured fields. The bound, server-owned Identity controls From.
    json!({"using":[CORE,MAIL,SUBMISSION],"methodCalls":[
        ["Email/set",{"accountId":account,"create":{"draft":{
            "mailboxIds": {(draft_id):true}, "keywords":{"$draft":true},
            "from":[{"name":identity.name,"email":identity.email}],"to":to,"subject":subject,
            "bodyStructure":{"partId":"text","type":"text/plain","charset":"utf-8"},
            "bodyValues":{"text":{"value":text_body}}
        }}}, "draft"],
        ["EmailSubmission/set",{"accountId":account,"create":{"send":{"identityId":identity.id,"emailId":"#draft"}},
            "onSuccessUpdateEmail":{"#send":{
                (format!("mailboxIds/{draft_id}")):null,
                (format!("mailboxIds/{sent_id}")):true,
                "keywords/$draft":null
            }}
        }, "submit"]
    ]})
}

fn submission_outcome(response: &[u8], account_id: &str) -> SendOutcome {
    let unknown = || {
        SendOutcome::Uncertain {
        reason:"The server did not conclusively acknowledge submission. Check Sent and Drafts before trying again."
    }
    };
    let data = match serde_json::from_slice::<Value>(response) {
        Ok(data) => data,
        Err(_) => return unknown(),
    };
    let submitted = match reply_submission(&data, account_id) {
        Some(result) => result,
        // Do not assume protocol-level errors or invalid result references guarantee no effects.
        None => return unknown(),
    };
    let success = submitted["created"]["send"]["id"]
        .as_str()
        .filter(|id| jmap::valid_id(id));
    let rejection = submitted["notCreated"]["send"]["type"].as_str();
    match (success, rejection) {
        (Some(_), None) => {
            let email_id = reply(&data, "Email/set", "draft", account_id)
                .ok()
                .and_then(|row| row["created"]["draft"]["id"].as_str())
                .filter(|id| jmap::valid_id(id))
                .map(String::from);
            // The optional Email/set filing response has the same call ID as submission.
            let filed = email_id.as_deref().is_some_and(|id| {
                data["methodResponses"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|row| {
                        row[0].as_str() == Some("Email/set")
                            && row[1]["accountId"].as_str() == Some(account_id)
                            && row[2].as_str() == Some("submit")
                            && row[1]["updated"]
                                .as_object()
                                .is_some_and(|updated| updated.contains_key(id))
                    })
            });
            SendOutcome::Submitted {
                email_id,
                sent_copy: if filed { "filed" } else { "unknown" },
            }
        }
        (None, Some(_)) => SendOutcome::Rejected {
            reason:
                "The provider explicitly rejected the submission. It may have kept a server draft.",
        },
        _ => unknown(),
    }
}

// EmailSubmission/set may append a second Email/set response tagged with the same id.
fn reply_submission<'a>(data: &'a Value, account: &str) -> Option<&'a Value> {
    let mut entries = data["methodResponses"]
        .as_array()?
        .iter()
        .filter(|row| row[2].as_str() == Some("submit") && row[0].as_str() != Some("Email/set"));
    let row = entries.next()?;
    if entries.next().is_some()
        || row[0].as_str() != Some("EmailSubmission/set")
        || row[1]["accountId"].as_str() != Some(account)
    {
        return None;
    }
    Some(&row[1])
}

pub async fn jmap_send(
    state: &JmapState,
    account_id: String,
    identity_id: String,
    to: Vec<Address>,
    subject: String,
    text_body: String,
) -> Result<SendOutcome> {
    if !jmap::valid_id(&identity_id)
        || to.is_empty()
        || to.len() > 50
        || subject.len() > 998
        || subject.chars().any(char::is_control)
        || text_body.len() > 256_000
        || to.iter().any(|a| {
            !valid_address(&a.email)
                || a.name
                    .as_deref()
                    .is_some_and(|n| n.len() > 256 || n.chars().any(char::is_control))
        })
    {
        return Err("Check the message recipients, subject and length.");
    }
    let connected_account_id = account_id.clone();
    let (active, account_id) = connection(state, &account_id)?;
    let identity = active
        .identities(&account_id)
        .await?
        .into_iter()
        .find(|i| i.id == identity_id)
        .ok_or("This account does not support sending with that identity.")?;
    let req = jmap::mailbox_request(&account_id).map_err(|_| "Invalid account identifier.")?;
    let data = active
        .call(&serde_json::to_value(req).map_err(|_| "Could not form the mailbox request.")?)
        .await?;
    let (_, boxes) = jmap::mailbox_response(&data, &account_id)
        .map_err(|_| "Could not read the server mailbox roles.")?;
    let draft_id = boxes
        .iter()
        .find(|m| m.role.as_deref() == Some("drafts"))
        .map(|m| m.id.as_str())
        .ok_or("This account has no Drafts mailbox.")?;
    let sent_id = boxes
        .iter()
        .find(|m| m.role.as_deref() == Some("sent"))
        .map(|m| m.id.as_str())
        .ok_or("This account has no Sent mailbox.")?;
    // Ensure switching/disconnecting accounts during validation is not treated as send authorization.
    if !Arc::ptr_eq(&connection(state, &connected_account_id)?.0, &active) {
        return Err("The account changed before sending.");
    }
    match active.call(&send_request(&account_id,&identity,draft_id,sent_id,&to,&subject,&text_body)).await {
        Ok(data)=>Ok(submission_outcome(&data,&account_id)),
        Err(_)=>Ok(SendOutcome::Uncertain {
            reason:"The submission request did not return a definitive result. Check Sent and Drafts before trying again."
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn connection_identity_separates_canonical_users_and_servers_with_the_same_remote_id() {
        let server = parse_url("https://mail.example.test/session").unwrap();
        let other = parse_url("https://other.example.test/session").unwrap();
        let personal = account_key(&server, "Alice", "1");
        let work = account_key(&server, "alice", "1");
        assert_ne!(personal, work);
        assert_ne!(personal, account_key(&other, "Alice", "1"));
        assert_eq!(personal, account_key(&server, "Alice", "1"));
        assert!(jmap::valid_id(&personal));
        let state = JmapState::default();
        let make_connection = || {
            Arc::new(Connection {
                api_url: server.clone(),
                client: Client::new(),
                authorization: HeaderValue::from_static("Bearer fixture"),
                accounts: Default::default(),
                submission: false,
            })
        };
        let one = make_connection();
        let two = make_connection();
        slot(&state)
            .unwrap()
            .accounts
            .insert(personal.clone(), (one.clone(), "1".into()));
        slot(&state)
            .unwrap()
            .accounts
            .insert(work.clone(), (two.clone(), "1".into()));
        let (resolved, remote) = connection(&state, &personal).unwrap();
        assert!(Arc::ptr_eq(&resolved, &one));
        assert_eq!(remote, "1");
        assert!(Arc::ptr_eq(&connection(&state, &work).unwrap().0, &two));
        slot(&state).unwrap().accounts.remove(&personal);
        assert!(connection(&state, &personal).is_err());
        assert!(connection(&state, &work).is_ok());
    }

    #[test]
    fn binds_api_and_credentials_to_exact_secure_origin() {
        let session = parse_url("https://mail.example.test/session").unwrap();
        assert!(api_url(&session, "https://mail.example.test/jmap").is_ok());
        for url in [
            "http://mail.example.test/jmap",
            "https://other.example.test/jmap",
            "https://mail.example.test:9443/jmap",
            "https://alice:pass@mail.example.test/jmap",
            "https://mail.example.test/jmap#fragment",
        ] {
            assert!(api_url(&session, url).is_err());
        }
        assert!(authorization(Some("bearer"), "", "sample-token")
            .unwrap()
            .is_sensitive());
        assert!(authorization(Some("bearer"), "", "token\r\nX-Header: value").is_err());
    }
    #[test]
    fn sends_only_structured_plain_text_and_preserves_submission_ambiguity() {
        let identity = Identity {
            id: "identity".into(),
            name: "Me".into(),
            email: "me@example.test".into(),
        };
        let request = send_request(
            "acc",
            &identity,
            "draft",
            "sent",
            &[Address {
                email: "test@example.test".into(),
                name: None,
            }],
            "Hello",
            "Body",
        );
        assert_eq!(
            request["methodCalls"][0][1]["create"]["draft"]["bodyStructure"]["type"],
            "text/plain"
        );
        assert_eq!(
            request["methodCalls"][1][1]["create"]["send"]["emailId"],
            "#draft"
        );
        let good=br#"{"methodResponses":[["Email/set",{"accountId":"acc","created":{"draft":{"id":"msg"}}},"draft"],["EmailSubmission/set",{"accountId":"acc","created":{"send":{"id":"submission"}}},"submit"],["Email/set",{"accountId":"acc","updated":{"msg":null}},"submit"]]}"#;
        assert!(matches!(
            submission_outcome(good, "acc"),
            SendOutcome::Submitted {
                sent_copy: "filed",
                ..
            }
        ));
        let rejected=br#"{"methodResponses":[["EmailSubmission/set",{"accountId":"acc","notCreated":{"send":{"type":"forbiddenFrom"}}},"submit"]]}"#;
        assert!(matches!(
            submission_outcome(rejected, "acc"),
            SendOutcome::Rejected { .. }
        ));
        assert!(matches!(
            submission_outcome(good, "wrong"),
            SendOutcome::Uncertain { .. }
        ));
        assert!(matches!(
            submission_outcome(b"{", "acc"),
            SendOutcome::Uncertain { .. }
        ));
    }
    #[test]
    fn never_returns_provider_html_as_message_body() {
        let raw = json!({"id":"msg","threadId":"t","textBody":[{"partId":"p"}],
            "bodyValues":{"p":{"value":"<script>returned as plain text</script>"}},
            "htmlBody":[{"partId":"h"}]});
        let m = serde_json::to_value(email(&raw, true).unwrap()).unwrap();
        assert_eq!(m["textBody"], "<script>returned as plain text</script>");
        assert!(m.get("htmlBody").is_none());
    }
}
