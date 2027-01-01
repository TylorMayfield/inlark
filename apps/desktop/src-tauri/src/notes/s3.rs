//! The few S3 requests that syncing needs, signed here so that keys never leave this process.
use super::{store::hex, Error, ErrorKind, Result};
use crate::event_log;
use reqwest::{
    blocking::{Body, Client, Response},
    Method, StatusCode,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{Read, Write},
    path::Path,
    time::{Duration, SystemTime},
};
use url::{Host, Url};

/// Where the notes go, and the keys that open it. Only ever kept in the credential store.
#[derive(Clone, Serialize, Deserialize)]
pub struct Bucket {
    /// Empty for Amazon's own S3.
    pub(super) endpoint: String,
    pub(super) region: String,
    pub(super) bucket: String,
    pub(super) folder: String,
    pub(super) key_id: String,
    pub(super) secret: String,
}

/// What the person fills in.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BucketForm {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub folder: String,
    pub key_id: String,
    pub secret: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Object {
    pub key: String,
    pub etag: String,
}

/// What must be true of the object for it to be written.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Expect<'a> {
    Nothing,
    Version(&'a str),
    Anything,
}

pub enum Source<'a> {
    Bytes(&'a [u8]),
    File(&'a Path),
}

#[derive(Debug, PartialEq)]
pub enum Put {
    Done(String),
    /// Someone else wrote it first.
    Changed,
}

pub trait Remote {
    fn list(&self) -> Result<Vec<Object>>;
    /// Writes the object to `into` and returns its version.
    fn get(&self, key: &str, limit: u64, into: &mut dyn Write) -> Result<String>;
    fn put(&self, key: &str, kind: &str, source: Source, expect: Expect) -> Result<Put>;
    fn delete(&self, key: &str) -> Result<()>;
}

fn form(message: &str) -> Error {
    Error::new(ErrorKind::Form, message)
}

/// Notes travel unencrypted over http, so that is only for machines close by.
fn is_nearby(url: &Url) -> bool {
    match url.host() {
        Some(Host::Ipv4(ip)) => ip.is_loopback() || ip.is_private() || ip.is_link_local(),
        Some(Host::Ipv6(ip)) => ip.is_loopback() || (ip.segments()[0] & 0xfe00) == 0xfc00,
        Some(Host::Domain(name)) => {
            name == "localhost" || name.ends_with(".localhost") || name.ends_with(".local")
        }
        None => false,
    }
}

impl BucketForm {
    pub fn check(self) -> Result<Bucket> {
        let trimmed = |text: &str| text.trim().to_owned();
        let bucket = Bucket {
            endpoint: trimmed(&self.endpoint).trim_end_matches('/').to_owned(),
            region: trimmed(&self.region).to_ascii_lowercase(),
            bucket: trimmed(&self.bucket),
            folder: trimmed(&self.folder).trim_matches('/').to_owned(),
            key_id: trimmed(&self.key_id),
            secret: trimmed(&self.secret),
        };
        let plain = |text: &str, also: &str| {
            text.bytes()
                .all(|b| b.is_ascii_alphanumeric() || also.as_bytes().contains(&b))
        };
        if !(3..=63).contains(&bucket.bucket.len())
            || !plain(&bucket.bucket, "-._")
            || bucket.bucket.contains("..")
            || !bucket
                .bucket
                .starts_with(|c: char| c.is_ascii_alphanumeric())
        {
            return Err(form(
                "Enter the name of the bucket on its own, without an address around it.",
            ));
        }
        if bucket.folder.len() > 300
            || !plain(&bucket.folder, "-._ /")
            || bucket.folder.split('/').any(|part| {
                matches!(part, "." | "..") || (part.is_empty() && !bucket.folder.is_empty())
            })
        {
            return Err(form(
                "The folder can have letters, numbers, spaces, dashes and slashes.",
            ));
        }
        if !plain(&bucket.region, "-") || bucket.region.len() > 40 {
            return Err(form("Enter a region such as eu-central-1."));
        }
        if bucket.key_id.is_empty()
            || bucket.secret.is_empty()
            || !bucket.key_id.bytes().all(|b| b.is_ascii_graphic())
            || !bucket.secret.bytes().all(|b| b.is_ascii_graphic())
        {
            return Err(form("Enter both parts of the access key."));
        }
        if !bucket.endpoint.is_empty() {
            let url = Url::parse(&bucket.endpoint)
                .ok()
                .filter(|url| {
                    url.has_host()
                        && url.path() == "/"
                        && url.query().is_none()
                        && url.fragment().is_none()
                        && url.username().is_empty()
                        && url.password().is_none()
                })
                .ok_or_else(|| {
                    form("Enter the service’s address, such as https://s3.example.com.")
                })?;
            if url.scheme() != "https" && !(url.scheme() == "http" && is_nearby(&url)) {
                return Err(form(
                    "The address has to start with https://, because notes are sent to it.",
                ));
            }
        }
        Ok(bucket)
    }
}

impl Bucket {
    pub fn is_amazon(&self) -> bool {
        self.endpoint.is_empty()
    }

    fn region(&self) -> &str {
        if self.region.is_empty() {
            "us-east-1"
        } else {
            &self.region
        }
    }

    /// Tells one place from another, without the keys.
    pub fn target(&self) -> String {
        super::store::hash(
            format!("{}\n{}\n{}", self.endpoint, self.bucket, self.folder).as_bytes(),
        )
    }

    fn url(&self, key: &str, query: &[(&str, &str)]) -> Result<Url> {
        let suffix = if self.region().starts_with("cn-") {
            "amazonaws.com.cn"
        } else {
            "amazonaws.com"
        };
        let (base, in_path) = if !self.is_amazon() {
            (self.endpoint.clone(), true)
        } else if self.bucket.contains(['.', '_'])
            || self.bucket.bytes().any(|b| b.is_ascii_uppercase())
        {
            // Amazon's certificate doesn't cover such a name in front of the address.
            (format!("https://s3.{}.{suffix}", self.region()), true)
        } else {
            (
                format!("https://{}.s3.{}.{suffix}", self.bucket, self.region()),
                false,
            )
        };
        let mut address = base + "/";
        if in_path {
            address += &encode(&self.bucket, false);
            if !key.is_empty() {
                address.push('/');
            }
        }
        address += &encode(key, true);
        let mut pairs: Vec<_> = query
            .iter()
            .map(|(name, value)| format!("{}={}", encode(name, false), encode(value, false)))
            .collect();
        pairs.sort();
        let mut url = Url::parse(&address).map_err(|_| form("This is not a valid address."))?;
        url.set_query((!pairs.is_empty()).then(|| pairs.join("&")).as_deref());
        Ok(url)
    }

    fn key(&self, name: &str) -> String {
        if self.folder.is_empty() {
            name.into()
        } else {
            format!("{}/{name}", self.folder)
        }
    }
}

fn encode(text: &str, path: bool) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric()
            || matches!(byte, b'-' | b'.' | b'_' | b'~')
            || (path && byte == b'/')
        {
            out.push(byte as char);
        } else {
            out += &format!("%{byte:02X}");
        }
    }
    out
}

fn hmac(key: &[u8], text: &str) -> [u8; 32] {
    let mut block = [0u8; 64];
    if key.len() > block.len() {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let inner = Sha256::new()
        .chain_update(block.map(|byte| byte ^ 0x36))
        .chain_update(text.as_bytes())
        .finalize();
    Sha256::new()
        .chain_update(block.map(|byte| byte ^ 0x5c))
        .chain_update(inner)
        .finalize()
        .into()
}

/// Signature Version 4. `headers` are sorted by name, in lower case.
fn authorization(
    bucket: &Bucket,
    method: &str,
    url: &Url,
    headers: &[(&str, &str)],
    payload: &str,
    time: &str,
) -> String {
    let day = &time[..8];
    let names = headers
        .iter()
        .map(|(name, _)| *name)
        .collect::<Vec<_>>()
        .join(";");
    let mut canonical = format!(
        "{method}\n{}\n{}\n",
        url.path(),
        url.query().unwrap_or_default()
    );
    for (name, value) in headers {
        canonical += &format!("{name}:{}\n", value.trim());
    }
    canonical += &format!("\n{names}\n{payload}");
    let scope = format!("{day}/{}/s3/aws4_request", bucket.region());
    let text = format!(
        "AWS4-HMAC-SHA256\n{time}\n{scope}\n{}",
        hex(&Sha256::digest(canonical.as_bytes()))
    );
    let mut key = hmac(format!("AWS4{}", bucket.secret).as_bytes(), day);
    for part in [bucket.region(), "s3", "aws4_request"] {
        key = hmac(&key, part);
    }
    format!(
        "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={names}, Signature={}",
        bucket.key_id,
        hex(&hmac(&key, &text))
    )
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "PascalCase", default)]
struct Listing {
    contents: Vec<Listed>,
    is_truncated: bool,
    next_continuation_token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Listed {
    key: String,
    #[serde(rename = "ETag", default)]
    etag: String,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "PascalCase", default)]
struct Problem {
    code: String,
    message: String,
    region: Option<String>,
}

pub struct S3 {
    http: Client,
    pub bucket: Bucket,
}

struct Call<'a> {
    method: Method,
    key: &'a str,
    query: &'a [(&'a str, &'a str)],
    kind: Option<&'a str>,
    source: Option<&'a Source<'a>>,
    expect: Expect<'a>,
    /// How much is sent or received, which decides how long it may take.
    size: u64,
}

fn unreachable() -> Error {
    Error::new(
        ErrorKind::Network,
        "Could not reach your bucket. Check your connection and try again.",
    )
}

fn lost(error: reqwest::Error) -> Error {
    let shown = unreachable();
    event_log::note_cause(&shown.message, event_log::describe_http(&error));
    shown
}

fn tag(response: &Response) -> String {
    response
        .headers()
        .get("etag")
        .and_then(|value| value.to_str().ok())
        .map(|value| value.trim_matches('"').to_owned())
        .unwrap_or_default()
}

impl S3 {
    pub fn new(bucket: Bucket) -> Result<Self> {
        let http = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|_| Error::other("Could not start syncing."))?;
        Ok(Self { http, bucket })
    }

    fn send(&self, call: &Call) -> Result<Response> {
        let url = self.bucket.url(call.key, call.query)?;
        let failed = |_| Error::other("A file could not be read, so it was not uploaded.");
        let (payload, body) = match call.source {
            None => (hex(&Sha256::digest(b"")), None),
            Some(Source::Bytes(bytes)) => (
                hex(&Sha256::digest(bytes)),
                Some(Body::from(bytes.to_vec())),
            ),
            Some(Source::File(path)) => {
                let hash = super::store::file_hash(path).map_err(failed)?;
                let file = File::open(path).map_err(failed)?;
                let length = file.metadata().map_err(failed)?.len();
                (hash, Some(Body::sized(file, length)))
            }
        };
        let time = chrono::DateTime::<chrono::Utc>::from(SystemTime::now())
            .format("%Y%m%dT%H%M%SZ")
            .to_string();
        let mut host = url.host_str().unwrap_or_default().to_owned();
        if let Some(port) = url.port() {
            host += &format!(":{port}");
        }
        let authorization = authorization(
            &self.bucket,
            call.method.as_str(),
            &url,
            &[
                ("host", &host),
                ("x-amz-content-sha256", &payload),
                ("x-amz-date", &time),
            ],
            &payload,
            &time,
        );
        let mut request = self
            .http
            .request(call.method.clone(), url)
            // A slow connection is fine. One that stopped is not.
            .timeout(Duration::from_secs(45 + call.size / 40_000))
            .header("x-amz-content-sha256", payload)
            .header("x-amz-date", time)
            .header("authorization", authorization);
        if let Some(kind) = call.kind {
            request = request.header("content-type", kind);
        }
        match call.expect {
            Expect::Nothing => request = request.header("if-none-match", "*"),
            Expect::Version(etag) => request = request.header("if-match", format!("\"{etag}\"")),
            Expect::Anything => {}
        }
        if let Some(body) = body {
            request = request.body(body);
        }
        request.send().map_err(lost)
    }

    /// Sends it again when the service is busy or the connection dropped. Every request here can be
    /// repeated without doing anything twice.
    fn persist(&self, call: &Call) -> Result<Response> {
        let mut wait = Duration::from_millis(400);
        for _ in 0..3 {
            match self.send(call) {
                Ok(response)
                    if response.status().is_server_error()
                        && response.status() != StatusCode::NOT_IMPLEMENTED => {}
                Err(error) if error.kind == ErrorKind::Network => {}
                result => return result,
            }
            std::thread::sleep(wait);
            wait *= 3;
        }
        self.send(call)
    }

    fn problem(&self, response: Response) -> Error {
        let status = response.status();
        let mut text = String::new();
        let _ = response.take(64 * 1024).read_to_string(&mut text);
        let problem: Problem = quick_xml::de::from_str(&text).unwrap_or_default();
        let error = self.explain(status, problem);
        event_log::note_cause(&error.message, format!("HTTP {}", status.as_u16()));
        error
    }

    fn explain(&self, status: StatusCode, problem: Problem) -> Error {
        let bucket = &self.bucket.bucket;
        match problem.code.as_str() {
            "InvalidAccessKeyId" => Error::new(
                ErrorKind::SignIn,
                "The access key ID isn’t known there. Check that it is complete and still active.",
            ),
            "SignatureDoesNotMatch" => Error::new(
                ErrorKind::SignIn,
                "The secret access key doesn’t belong to this access key ID.",
            ),
            "RequestTimeTooSkewed" => {
                Error::other("The clock on this computer is wrong, so the bucket refuses it.")
            }
            "NoSuchBucket" => Error::new(
                ErrorKind::SignIn,
                format!("There is no bucket named “{bucket}”."),
            ),
            "AuthorizationHeaderMalformed" | "PermanentRedirect" => Error::new(
                ErrorKind::Form,
                match problem.region {
                    Some(region) => format!("This bucket is in the region {region}."),
                    None => "The region is not the one this bucket is in.".into(),
                },
            ),
            _ if status == StatusCode::FORBIDDEN || status == StatusCode::UNAUTHORIZED => {
                Error::new(
                    ErrorKind::SignIn,
                    format!("This access key isn’t allowed to use the bucket “{bucket}”."),
                )
            }
            _ if status.is_server_error() => Error::new(
                ErrorKind::Network,
                "Your bucket is not available right now.",
            ),
            _ => {
                let words: String = problem.message.trim().chars().take(200).collect();
                Error::other(if words.is_empty() {
                    format!("Your bucket didn’t accept this ({}).", status.as_u16())
                } else {
                    format!("Your bucket didn’t accept this: {words}")
                })
            }
        }
    }

    /// Asks Amazon where a bucket is. It says so to anyone, also when it refuses the request.
    pub fn find_region(&mut self) -> Result<()> {
        let mut asked = self.bucket.clone();
        asked.region = "us-east-1".into();
        let response = self
            .http
            .head(asked.url("", &[])?)
            .timeout(Duration::from_secs(20))
            .send()
            .map_err(lost)?;
        if response.status() == StatusCode::NOT_FOUND {
            return Err(Error::new(
                ErrorKind::SignIn,
                format!("There is no bucket named “{}”.", asked.bucket),
            ));
        }
        if let Some(region) = response
            .headers()
            .get("x-amz-bucket-region")
            .and_then(|value| value.to_str().ok())
            .filter(|region| {
                region
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            })
        {
            self.bucket.region = region.into();
        }
        Ok(())
    }

    /// Does once everything that syncing does, so that a missing permission shows now.
    pub fn try_out(&self) -> Result<()> {
        let allowed = |action: &str| {
            let bucket = self.bucket.bucket.clone();
            let action = action.to_owned();
            move |error: Error| {
                if error.message.contains("isn’t allowed") {
                    Error::new(
                        ErrorKind::SignIn,
                        format!("This access key isn’t allowed to {action} in “{bucket}”."),
                    )
                } else {
                    error
                }
            }
        };
        const CHECK: &str = "inlark-check.txt";
        self.list().map_err(allowed("list files"))?;
        self.put(
            CHECK,
            "text/plain",
            Source::Bytes(b"inlark"),
            Expect::Anything,
        )
        .map_err(allowed("save files"))?;
        let mut read = Vec::new();
        self.get(CHECK, 1024, &mut read)
            .map_err(allowed("read files"))?;
        self.delete(CHECK).map_err(allowed("delete files"))?;
        if read != b"inlark" {
            return Err(Error::other(
                "The bucket gave back something else than was saved in it.",
            ));
        }
        Ok(())
    }
}

impl Remote for S3 {
    fn list(&self) -> Result<Vec<Object>> {
        let prefix = self.bucket.key("");
        let mut found = Vec::new();
        let mut next: Option<String> = None;
        loop {
            let mut query = vec![("list-type", "2"), ("prefix", prefix.as_str())];
            if let Some(next) = &next {
                query.push(("continuation-token", next));
            }
            let response = self.persist(&Call {
                method: Method::GET,
                key: "",
                query: &query,
                kind: None,
                source: None,
                expect: Expect::Anything,
                size: 0,
            })?;
            if !response.status().is_success() {
                return Err(self.problem(response));
            }
            let mut text = String::new();
            response
                .take(16 * 1024 * 1024)
                .read_to_string(&mut text)
                .map_err(|_| unreachable())?;
            let unreadable =
                || Error::other("This address doesn’t answer the way an S3 bucket does.");
            if !text.contains("ListBucketResult") {
                return Err(unreadable());
            }
            let listing: Listing = quick_xml::de::from_str(&text).map_err(|_| unreadable())?;
            found.extend(listing.contents.into_iter().filter_map(|listed| {
                Some(Object {
                    key: listed.key.strip_prefix(&prefix)?.to_owned(),
                    etag: listed.etag.trim_matches('"').to_owned(),
                })
            }));
            next = match listing.next_continuation_token {
                // The same page again would never end.
                Some(token) if listing.is_truncated && next.as_ref() != Some(&token) => Some(token),
                // Half a list would look like pages were deleted.
                _ if listing.is_truncated => return Err(unreadable()),
                _ => return Ok(found),
            };
        }
    }

    fn get(&self, key: &str, limit: u64, into: &mut dyn Write) -> Result<String> {
        let response = self.persist(&Call {
            method: Method::GET,
            key: &self.bucket.key(key),
            query: &[],
            kind: None,
            source: None,
            expect: Expect::Anything,
            size: limit,
        })?;
        if !response.status().is_success() {
            return Err(self.problem(response));
        }
        let etag = tag(&response);
        let mut part = vec![0; 128 * 1024];
        let mut total = 0;
        let mut response = response;
        loop {
            let length = response.read(&mut part).map_err(|_| unreachable())?;
            if length == 0 {
                return Ok(etag);
            }
            total += length as u64;
            if total > limit {
                return Err(Error::other(
                    "A file in the bucket is too large for a note.",
                ));
            }
            into.write_all(&part[..length]).map_err(|_| {
                Error::other("Could not save a file. Check that your disk has room.")
            })?;
        }
    }

    fn put(&self, key: &str, kind: &str, source: Source, expect: Expect) -> Result<Put> {
        let size = match &source {
            Source::Bytes(bytes) => bytes.len() as u64,
            Source::File(path) => path.metadata().map_or(0, |about| about.len()),
        };
        let mut call = Call {
            method: Method::PUT,
            key: &self.bucket.key(key),
            query: &[],
            kind: Some(kind),
            source: Some(&source),
            expect,
            size,
        };
        let mut response = self.persist(&call)?;
        if response.status() == StatusCode::NOT_IMPLEMENTED && expect != Expect::Anything {
            // Some services have no conditions. The list was read just now, which has to do.
            call.expect = Expect::Anything;
            response = self.persist(&call)?;
        }
        match response.status() {
            status if status.is_success() => Ok(Put::Done(tag(&response))),
            StatusCode::PRECONDITION_FAILED | StatusCode::CONFLICT => Ok(Put::Changed),
            // What was to be replaced is gone.
            StatusCode::NOT_FOUND if matches!(expect, Expect::Version(_)) => Ok(Put::Changed),
            _ => Err(self.problem(response)),
        }
    }

    fn delete(&self, key: &str) -> Result<()> {
        let response = self.persist(&Call {
            method: Method::DELETE,
            key: &self.bucket.key(key),
            query: &[],
            kind: None,
            source: None,
            expect: Expect::Anything,
            size: 0,
        })?;
        if response.status().is_success() || response.status() == StatusCode::NOT_FOUND {
            Ok(())
        } else {
            Err(self.problem(response))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bucket(endpoint: &str, name: &str) -> Bucket {
        // The keys of Amazon's own published examples.
        Bucket {
            endpoint: endpoint.into(),
            region: "us-east-1".into(),
            bucket: name.into(),
            folder: String::new(),
            key_id: "AKIAIOSFODNN7EXAMPLE".into(),
            secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".into(),
        }
    }

    #[test]
    fn signs_like_amazons_published_example() {
        // "Example: GET Bucket (List Objects)" in the Signature Version 4 documentation.
        let bucket = bucket("", "examplebucket");
        let url =
            Url::parse("https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J").unwrap();
        let empty = hex(&Sha256::digest(b""));
        let time = "20130524T000000Z";
        let signed = authorization(
            &bucket,
            "GET",
            &url,
            &[
                ("host", "examplebucket.s3.amazonaws.com"),
                ("x-amz-content-sha256", &empty),
                ("x-amz-date", time),
            ],
            &empty,
            time,
        );
        assert_eq!(
            signed,
            "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, \
             SignedHeaders=host;x-amz-content-sha256;x-amz-date, \
             Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7"
        );
    }

    #[test]
    fn builds_addresses_for_amazon_and_for_other_services() {
        let at = |bucket: &Bucket, key: &str| bucket.url(key, &[]).unwrap().to_string();
        assert_eq!(
            at(&bucket("", "notes"), "pages/Größe 1+1.md"),
            "https://notes.s3.us-east-1.amazonaws.com/pages/Gr%C3%B6%C3%9Fe%201%2B1.md"
        );
        assert_eq!(
            at(&bucket("", "my.notes"), "a.md"),
            "https://s3.us-east-1.amazonaws.com/my.notes/a.md"
        );
        let own = bucket("http://127.0.0.1:9000", "notes");
        assert_eq!(at(&own, "a.md"), "http://127.0.0.1:9000/notes/a.md");
        assert_eq!(
            own.url("", &[("prefix", "a b/"), ("list-type", "2")])
                .unwrap()
                .as_str(),
            "http://127.0.0.1:9000/notes?list-type=2&prefix=a%20b%2F"
        );
    }

    #[test]
    fn refuses_what_could_not_work_or_would_send_notes_in_the_open() {
        let check = |change: &dyn Fn(&mut BucketForm)| {
            let mut form = BucketForm {
                endpoint: String::new(),
                region: String::new(),
                bucket: " notes ".into(),
                folder: "/my/notes/".into(),
                key_id: "id".into(),
                secret: "secret".into(),
            };
            change(&mut form);
            form.check()
        };
        let good = check(&|_| {}).ok().unwrap();
        assert_eq!(
            (good.bucket.as_str(), good.folder.as_str()),
            ("notes", "my/notes")
        );
        assert_eq!(good.key("pages/a.md"), "my/notes/pages/a.md");
        for endpoint in [
            "http://192.168.1.4:9000/",
            "http://nas.local",
            "https://s3.example.com",
        ] {
            assert!(
                check(&|form| form.endpoint = endpoint.into()).is_ok(),
                "{endpoint}"
            );
        }
        for endpoint in [
            "http://s3.example.com",
            "s3.example.com",
            "https://u:p@example.com",
            "https://example.com/x",
            "ftp://localhost",
        ] {
            assert!(
                check(&|form| form.endpoint = endpoint.into()).is_err(),
                "{endpoint}"
            );
        }
        assert!(check(&|form| form.bucket = "s3://notes".into()).is_err());
        assert!(check(&|form| form.folder = "a/../b".into()).is_err());
        assert!(check(&|form| form.secret = String::new()).is_err());
    }

    #[test]
    fn reads_lists_and_errors() {
        let listing: Listing = quick_xml::de::from_str(
            r#"<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>notes</Name><Prefix></Prefix><KeyCount>2</KeyCount><IsTruncated>true</IsTruncated><NextContinuationToken>a+b/c=</NextContinuationToken><Contents><Key>pages/a &amp; b.md</Key><LastModified>2026-01-01T00:00:00.000Z</LastModified><ETag>&quot;abc&quot;</ETag><Size>3</Size><Owner><ID>x</ID></Owner></Contents><Contents><Key>x</Key><ETag>"d"</ETag></Contents><CommonPrefixes><Prefix>p/</Prefix></CommonPrefixes></ListBucketResult>"#,
        )
        .unwrap();
        assert_eq!(listing.contents.len(), 2);
        assert_eq!(listing.contents[0].key, "pages/a & b.md");
        assert_eq!(listing.contents[0].etag, "\"abc\"");
        assert!(listing.is_truncated);
        assert_eq!(listing.next_continuation_token.as_deref(), Some("a+b/c="));
        let empty: Listing = quick_xml::de::from_str(
            "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>",
        )
        .unwrap();
        assert!(empty.contents.is_empty());
    }
}
