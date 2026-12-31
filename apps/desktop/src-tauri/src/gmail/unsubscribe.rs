//! Explicit, user-triggered HTTPS unsubscribe requests for advertised one-click endpoints.
use super::{email_location, imap_session, mailbox_epoch, session, GmailState, Result, HEADERS};
use mailparse::MailHeaderMap;
use reqwest::Url;
use serde::Serialize;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};
use std::time::Duration;

const MAX_HEADER_BYTES: usize = 32768;
const MAX_LIST_VALUE_BYTES: usize = 4096;

#[derive(Serialize)]
pub struct UnsubscribeInfo {
    pub(super) host: String,
}

pub(super) fn info(headers: &[u8]) -> Option<UnsubscribeInfo> {
    let url = destination(headers)?;
    Some(UnsubscribeInfo {
        host: url.host_str()?.to_owned(),
    })
}

fn destination(raw_headers: &[u8]) -> Option<Url> {
    list_destination(raw_headers, false)
}

pub(super) fn list_destination(raw_headers: &[u8], require_list_id: bool) -> Option<Url> {
    // A bounded fetch may truncate the endpoint or hide a duplicate header.
    if raw_headers.len() >= MAX_HEADER_BYTES
        || !(raw_headers.ends_with(b"\r\n\r\n") || raw_headers.ends_with(b"\n\n"))
    {
        return None;
    }
    let (headers, _) = mailparse::parse_headers(raw_headers).ok()?;
    let post_fields = headers.get_all_headers("List-Unsubscribe-Post");
    let [post] = post_fields.as_slice() else {
        return None;
    };
    if post.get_value().trim() != "List-Unsubscribe=One-Click"
        || !gmail_reports_dkim_coverage(&headers, require_list_id)
    {
        return None;
    }
    let fields = headers.get_all_headers("List-Unsubscribe");
    let [field] = fields.as_slice() else {
        return None;
    };
    // CFWS folding is allowed between candidates, but whitespace inside a URI
    // (including folded URI text) is not accepted.
    let value = field.get_value();
    if value.len() > MAX_LIST_VALUE_BYTES {
        return None;
    }
    let mut rest = value.trim();
    let mut chosen = None;
    loop {
        let (candidate, after) = rest.strip_prefix('<')?.split_once('>')?;
        if chosen.is_none() {
            chosen = public_https(candidate);
        }
        if after.trim().is_empty() {
            return chosen;
        }
        rest = after.trim_start().strip_prefix(',')?.trim_start();
    }
}

// Rely on Gmail's receiver-side DKIM result (not an independent
// cryptographic check). Fail closed if Gmail's syntax or attribution is absent
// or ambiguous, including forwarded/sent mail without this receiver result.
fn gmail_reports_dkim_coverage(
    headers: &[mailparse::MailHeader<'_>],
    require_list_id: bool,
) -> bool {
    let gmail_results: Vec<String> = headers
        .get_all_headers("Authentication-Results")
        .into_iter()
        .map(|header| header.get_value())
        .filter(|value| {
            value
                .split_once(';')
                .is_some_and(|(service, _)| service.trim() == "mx.google.com")
        })
        .collect();
    let [auth_result] = gmail_results.as_slice() else {
        return false;
    };
    let signatures = headers.get_all_headers("DKIM-Signature");
    let mut verified_covering = 0;
    for result in auth_result.split(';').skip(1) {
        let mut words = result.split_ascii_whitespace();
        if result.contains(['(', ')', '"', '\\']) || words.next() != Some("dkim=pass") {
            continue;
        }
        let words: Vec<_> = words.collect();
        let property = |name| {
            let mut values = words.iter().filter_map(|word| {
                let (key, value) = word.split_once('=')?;
                (key == name).then_some(value)
            });
            let value = values.next()?;
            (values.next().is_none() && !value.is_empty()).then_some(value)
        };
        let (Some(prefix), Some(selector), Some(identity)) = (
            property("header.b"),
            property("header.s"),
            property("header.i"),
        ) else {
            continue;
        };
        let Some((_, signer)) = identity.rsplit_once('@') else {
            continue;
        };
        if prefix.len() < 8
            || !prefix
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/'))
        {
            continue;
        }
        // The short header.b prefix alone is not a unique signature identifier.
        let mut correlated = false;
        for signature in &signatures {
            let value = signature.get_value();
            let mut tags = std::collections::HashMap::new();
            if !value
                .split(';')
                .filter(|tag| !tag.trim().is_empty())
                .all(|tag| {
                    tag.trim().split_once('=').is_some_and(|(name, value)| {
                        tags.insert(name.trim(), value.trim()).is_none()
                    })
                })
            {
                return false;
            }
            let Some((signature, key_selector, domain, fields)) = tags
                .get("b")
                .zip(tags.get("s"))
                .zip(tags.get("d").zip(tags.get("h")))
                .map(|((signature, selector), (domain, fields))| {
                    (signature, selector, domain, fields)
                })
            else {
                continue;
            };
            if *key_selector != selector
                || !domain.eq_ignore_ascii_case(signer)
                || !signature
                    .split_ascii_whitespace()
                    .collect::<String>()
                    .starts_with(prefix)
            {
                continue;
            }
            // Any ambiguous identity match makes this action unavailable,
            // even if only one matching signature lists both headers.
            if correlated {
                return false;
            }
            correlated = true;
            let contains = |key| {
                fields
                    .split(':')
                    .any(|field| field.trim().eq_ignore_ascii_case(key))
            };
            if contains("list-unsubscribe")
                && contains("list-unsubscribe-post")
                && (!require_list_id || contains("list-id"))
            {
                verified_covering += 1;
            }
        }
    }
    verified_covering == 1
}

fn public_https(raw: &str) -> Option<Url> {
    if raw
        .bytes()
        .any(|b| !b.is_ascii_graphic() || matches!(b, b'\\' | b'<' | b'>'))
    {
        return None;
    }
    let (scheme, remaining) = raw.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("https") {
        return None;
    }
    let authority = remaining.split(['/', '?', '#']).next()?;
    // Reject even empty userinfo, and avoid ambiguous percent-encoded authorities.
    if authority.is_empty() || authority.contains(['@', '%']) {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || url.port_or_known_default() != Some(443)
        || url.fragment().is_some()
    {
        return None;
    }
    // DNS is deliberately not resolved here. Reject literal IPs and common
    // private/special-use names; external domains and redirects remain untrusted.
    let host = url.host_str()?;
    if host.parse::<std::net::IpAddr>().is_ok() || host.contains(':') {
        return None;
    }
    let domain = host.strip_suffix('.').unwrap_or(host);
    let (prefix, tld) = domain.rsplit_once('.')?;
    if host.ends_with('.')
        || domain.len() > 253
        || prefix.is_empty()
        || [
            "localhost",
            "local",
            "internal",
            "intranet",
            "lan",
            "corp",
            "home",
            "onion",
            "test",
            "invalid",
            "example",
            "alt",
        ]
        .contains(&tld)
        || domain == "home.arpa"
        || domain.ends_with(".home.arpa")
        || domain.split('.').any(|label| {
            label.is_empty()
                || label.len() > 63
                || label.starts_with('-')
                || label.ends_with('-')
                || !label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    {
        return None;
    }
    Some(url)
}

fn fetch_destination<T: std::io::Read + std::io::Write>(
    imap: &mut imap::Session<T>,
    email: &str,
    expected_host: &str,
) -> Result<Url> {
    fetch_destination_for(imap, email, expected_host, None)
}
fn fetch_destination_for<T: std::io::Read + std::io::Write>(
    imap: &mut imap::Session<T>,
    email: &str,
    expected_host: &str,
    expected_list: Option<&str>,
) -> Result<Url> {
    let (_, name, validity, uid) = email_location(email)?;
    let mailbox = imap
        .examine(name)
        .map_err(|_| "Gmail could not open that folder.")?;
    if mailbox_epoch(&mailbox)? != validity {
        return Err("The Gmail folder changed; reload before opening the unsubscribe page.");
    }
    let headers = imap
        .uid_fetch(
            uid.to_string(),
            if expected_list.is_some() {
                super::subscriptions::LIST_HEADERS
            } else {
                HEADERS
            },
        )
        .map_err(|_| "Gmail could not recheck this unsubscribe link.")?;
    let url = headers
        .iter()
        .find(|row| row.uid == Some(uid))
        .and_then(|row| row.header())
        .filter(|raw| {
            expected_list.is_none_or(|expected| {
                super::subscriptions::list_identity(raw).is_some_and(|(id, _)| id == expected)
            })
        })
        .and_then(|raw| list_destination(raw, expected_list.is_some()))
        .ok_or("This message has no supported HTTPS unsubscribe link.")?;
    if url.host_str() != Some(expected_host) {
        return Err("The unsubscribe destination changed; reload the message before continuing.");
    }
    Ok(url)
}

pub fn checked_target(state: &GmailState, account: &str, email: &str, host: &str) -> Result<Url> {
    checked_target_for(state, account, email, host, None)
}

pub fn checked_target_for(
    state: &GmailState,
    account: &str,
    email: &str,
    host: &str,
    list: Option<&str>,
) -> Result<Url> {
    let creds = session(state, account)?;
    let mut imap = imap_session(&creds)?;
    let target = if list.is_some() {
        fetch_destination_for(&mut imap, email, host, list)?
    } else {
        fetch_destination(&mut imap, email, host)?
    };
    let _ = imap.logout();
    let slot = state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?;
    if !slot
        .credentials
        .get(&creds.account_id)
        .is_some_and(|active| std::sync::Arc::ptr_eq(active, &creds))
    {
        return Err("The Gmail account changed; reload before unsubscribing.");
    }
    Ok(target)
}

fn public_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, d] = ip.octets();
    (a, b, c, d) != (168, 63, 129, 16)
        && !matches!(
            (a, b, c),
            (0 | 10 | 127 | 224..=255, _, _)
                | (100, 64..=127, _)
                | (169, 254, _)
                | (172, 16..=31, _)
                | (192, 0, 0 | 2)
                | (192, 88, 99)
                | (192, 168, _)
                | (198, 18 | 19, _)
                | (198, 51, 100)
                | (203, 0, 113)
        )
}

fn public_ipv6(ip: Ipv6Addr) -> bool {
    let [a, b, ..] = ip.segments();
    // Only allocated global unicast, excluding IPv4 transition, special
    // purpose, and documentation prefixes. This rejects mapped IPv4.
    matches!(a, 0x2000..=0x3fff)
        && !(a == 0x2001 && (b <= 0x01ff || b == 0x0db8))
        && a != 0x2002
        && !(a == 0x3fff && b <= 0x0fff)
}

fn public_addresses(addresses: &[SocketAddr]) -> bool {
    !addresses.is_empty()
        && addresses.len() <= 16
        && addresses.iter().all(|address| {
            address.port() == 443
                && match address.ip() {
                    IpAddr::V4(ip) => public_ipv4(ip),
                    IpAddr::V6(ip) => public_ipv6(ip),
                }
        })
}

pub fn resolve_public(target: &Url) -> Result<Vec<SocketAddr>> {
    let host = target
        .host_str()
        .ok_or("The unsubscribe destination is invalid.")?
        .to_owned();
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    // The system resolver may block beyond our deadline. Bound it to one
    // outstanding lookup so timed-out requests cannot accumulate threads.
    static LOOKUP_BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    use std::sync::atomic::Ordering;
    if LOOKUP_BUSY.swap(true, Ordering::AcqRel) {
        return Err("An unsubscribe address is already being looked up. Try again shortly.");
    }
    if std::thread::Builder::new()
        .spawn(move || {
            let result = (host.as_str(), 443)
                .to_socket_addrs()
                .map(|addrs| addrs.take(17).collect::<Vec<_>>());
            LOOKUP_BUSY.store(false, Ordering::Release);
            let _ = tx.send(result);
        })
        .is_err()
    {
        LOOKUP_BUSY.store(false, Ordering::Release);
        return Err("The unsubscribe destination could not be looked up safely.");
    }
    let addresses = rx
        .recv_timeout(Duration::from_secs(5))
        .ok()
        .and_then(|result| result.ok())
        .ok_or("The unsubscribe destination could not be looked up safely.")?;
    if !public_addresses(&addresses) {
        return Err("The unsubscribe destination did not resolve to a public HTTPS address.");
    }
    Ok(addresses)
}

pub async fn submit(target: Url, addresses: Vec<SocketAddr>) -> Result<()> {
    let host = target
        .host_str()
        .ok_or("The unsubscribe destination is invalid.")?;
    if !public_addresses(&addresses) {
        return Err("The unsubscribe destination did not resolve to a public HTTPS address.");
    }
    let client = isolated_client()
        .resolve_to_addrs(host, &addresses)
        .build()
        .map_err(|_| "Could not initialize a safe unsubscribe request.")?;
    deliver_one_click(&client, target).await
}

fn isolated_client() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
}

async fn deliver_one_click(client: &reqwest::Client, target: Url) -> Result<()> {
    let request = one_click_request(client, target)?;
    let response = client
        .execute(request)
        .await
        .map_err(|_| "The list server did not confirm the unsubscribe request.")?;
    check_status(response.status())
}

fn check_status(status: reqwest::StatusCode) -> Result<()> {
    if status.is_success() {
        Ok(())
    } else {
        Err("The list server did not accept the unsubscribe request.")
    }
}

fn one_click_request(client: &reqwest::Client, target: Url) -> Result<reqwest::Request> {
    client
        .post(target)
        .header(
            reqwest::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        )
        .body("List-Unsubscribe=One-Click")
        .build()
        .map_err(|_| "Could not prepare the unsubscribe request.")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header(value: &str) -> Vec<u8> {
        format!("Subject: newsletter\r\nList-Unsubscribe: {value}\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\nAuthentication-Results: mx.google.com; dkim=pass header.i=@sender.com header.s=key header.b=12345678\r\nDKIM-Signature: v=1; d=sender.com; s=key; h=from:list-unsubscribe:list-unsubscribe-post; b=123456789012\r\n\r\n").into_bytes()
    }

    #[test]
    fn supports_https_in_multivalued_and_folded_list_without_exposing_token() {
        let bytes = header(
            "<mailto:list@sender.com>,\r\n <https://Links.Sender.com/unsub?t=personal,token>",
        );
        let rendered = serde_json::to_value(info(&bytes).unwrap()).unwrap();
        assert_eq!(rendered, serde_json::json!({"host":"links.sender.com"}));
        assert_eq!(
            destination(&bytes).unwrap().query(),
            Some("t=personal,token")
        );
    }

    #[test]
    fn rejects_ambiguous_truncated_or_unsupported_headers() {
        let duplicate = b"List-Unsubscribe: <https://sender.com/one>\r\nList-Unsubscribe: <https://sender.com/two>\r\n\r\n";
        assert!(destination(duplicate).is_none());
        let full = header("<https://sender.com/one>");
        assert!(destination(&full[..full.len() - 2]).is_none());
        for candidate in [
            "<mailto:list@sender.com>",
            "<http://sender.com/>",
            "https://sender.com/",
            "<https://sender.com/>, bad",
        ] {
            assert!(destination(&header(candidate)).is_none(), "{candidate}");
        }
    }

    #[test]
    fn rejects_non_https_credentials_ip_and_private_names() {
        for candidate in [
            "https://user:password@sender.com/",
            "https://@sender.com/",
            "https://sender.com:444/",
            "https://127.0.0.1/",
            "https://2130706433/",
            "https://0x7f000001/",
            "https://[::1]/",
            "https://192.168.1.1/",
            "https://server.local./",
            "https://localhost/",
            "https://device.home.arpa/",
            "https://host.internal/",
            "file:///tmp/test",
            "https://%6cocalhost/",
            "https://sender.com\\other.test/",
            "https://sender.com/\nfoo",
        ] {
            assert!(public_https(candidate).is_none(), "{candidate}");
        }
        assert!(public_https("HTTPS://list.sender.com:443/unsubscribe").is_some());
    }
    #[test]
    fn requires_one_click_and_one_correlated_gmail_dkim_pass() {
        let valid = String::from_utf8(header("<https://sender.com/one>")).unwrap();
        assert!(destination(valid.as_bytes()).is_some());
        for (from, to) in [
            ("dkim=pass", "dkim=fail"),
            ("mx.google.com", "untrusted.sender.com"),
            ("header.b=12345678", "header.b=87654321"),
            ("header.s=key", "header.s=other"),
            ("header.i=@sender.com", "header.i=@other.com"),
            (
                "from:list-unsubscribe:list-unsubscribe-post",
                "from:list-unsubscribe",
            ),
            ("List-Unsubscribe=One-Click", "List-Unsubscribe=Other"),
            ("DKIM-Signature", "X-DKIM-Signature"),
            ("List-Unsubscribe-Post:", "X-List-Unsubscribe-Post:"),
        ] {
            assert!(
                destination(valid.replace(from, to).as_bytes()).is_none(),
                "{from}"
            );
        }
        let auth = valid
            .lines()
            .find(|line| line.starts_with("Authentication-Results"))
            .unwrap();
        assert!(destination(format!("{auth}\r\n{valid}").as_bytes()).is_none());
        let duplicate = format!("List-Unsubscribe: <https://sender.com/extra>\r\n{valid}");
        assert!(destination(duplicate.as_bytes()).is_none());
        let dual = valid.replace(
            "header.b=12345678\r\n",
            "header.b=12345678; dkim=pass header.i=@esp.com header.s=key2 header.b=09876543\r\nDKIM-Signature: v=1; d=esp.com; s=key2; h=from; b=098765432109\r\n",
        );
        assert!(destination(dual.as_bytes()).is_some());
        let duplicated_signature = valid
            .lines()
            .find(|line| line.starts_with("DKIM-Signature"))
            .unwrap();
        assert!(destination(format!("{duplicated_signature}\r\n{valid}").as_bytes()).is_none());
    }

    #[test]
    fn rejects_private_or_mixed_dns_results_before_post() {
        let v4: SocketAddr = "8.8.8.8:443".parse().unwrap();
        let v6: SocketAddr = "[2606:4700:4700::1111]:443".parse().unwrap();
        assert!(public_addresses(&[v4, v6]));
        assert!(!public_addresses(&[]));
        for address in [
            "0.0.0.0:443",
            "127.0.0.1:443",
            "100.100.100.200:443",
            "168.63.129.16:443",
            "169.254.169.254:443",
            "172.16.1.2:443",
            "192.0.2.1:443",
            "[::ffff:8.8.8.8]:443",
            "[::1]:443",
            "[fc00::1]:443",
            "[fe80::1]:443",
            "[2001:db8::1]:443",
            "[2002:7f00:1::]:443",
            "8.8.8.8:80",
        ] {
            assert!(
                !public_addresses(&[v4, address.parse().unwrap()]),
                "{address}"
            );
        }
    }
    #[test]
    fn one_click_wire_format_and_acceptance_status() {
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let target = destination(&header("<https://sender.com/unsub?id=private-token>")).unwrap();
        let request = one_click_request(&client, target).unwrap();
        assert_eq!(request.method(), reqwest::Method::POST);
        assert_eq!(
            request.headers()[reqwest::header::CONTENT_TYPE],
            "application/x-www-form-urlencoded"
        );
        assert_eq!(request.headers().len(), 1);
        assert_eq!(
            request.body().and_then(reqwest::Body::as_bytes),
            Some(&b"List-Unsubscribe=One-Click"[..])
        );
        for code in [200, 202, 204] {
            assert!(check_status(reqwest::StatusCode::from_u16(code).unwrap()).is_ok());
        }
        for code in [301, 307, 400, 429, 500] {
            assert!(check_status(reqwest::StatusCode::from_u16(code).unwrap()).is_err());
        }
    }

    #[test]
    fn refetch_checks_message_uidvalidity_and_confirmed_host_read_only() {
        #[derive(Default)]
        struct Script {
            input: std::io::Cursor<Vec<u8>>,
            output: std::sync::Arc<std::sync::Mutex<Vec<u8>>>,
        }
        impl std::io::Read for Script {
            fn read(&mut self, bytes: &mut [u8]) -> std::io::Result<usize> {
                self.input.read(bytes)
            }
        }
        impl std::io::Write for Script {
            fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
                self.output.lock().unwrap().extend_from_slice(bytes);
                Ok(bytes.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        let mailbox = super::super::folder_id("INBOX");
        let uid = 501;
        for (epoch, expected_host, expected_list, signed_list, expected_success) in [
            (42, "sender.com", None, false, true),
            (42, "other.com", None, false, false),
            (99, "sender.com", None, false, false),
            (42, "sender.com", Some("news.sender.com"), true, true),
            (42, "sender.com", Some("other.sender.com"), true, false),
            (42, "sender.com", Some("news.sender.com"), false, false),
        ] {
            let header =
                String::from_utf8(header("<https://sender.com/unsub?id=private-token>")).unwrap();
            let header = format!("List-ID: <news.sender.com>\r\n{header}");
            let header = if signed_list {
                header.replace("h=from:list-unsubscribe", "h=from:list-id:list-unsubscribe")
            } else {
                header
            };
            let responses = format!(
                "* OK Offline IMAP fixture\r\na1 OK LOGIN\r\n* 1 EXISTS\r\n* OK [UIDVALIDITY {epoch}] UIDs valid\r\na2 OK [READ-ONLY] EXAMINE\r\n* 1 FETCH (UID {uid} BODY[HEADER]<0> {{{}}}\r\n{})\r\na3 OK FETCH\r\n",
                header.len(),header,
            );
            let output = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
            let mut client = imap::Client::new(Script {
                input: std::io::Cursor::new(responses.into_bytes()),
                output: output.clone(),
            });
            client.read_greeting().unwrap();
            let mut imap = client.login("fixture", "fixture").map_err(|e| e.0).unwrap();
            let id = super::super::email_id(&mailbox, 42, uid);
            let url = fetch_destination_for(&mut imap, &id, expected_host, expected_list);
            assert_eq!(url.is_ok(), expected_success);
            let output = output.lock().unwrap();
            let commands = std::str::from_utf8(&output).unwrap();
            assert!(commands.contains("EXAMINE"));
            assert_eq!(commands.contains("UID FETCH 501"), epoch == 42);
            assert!(!commands.contains("STORE"));
        }
    }
    #[test]
    fn fixture_post_sends_only_the_standard_body_and_does_not_follow_redirects() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        for (response, accepted) in [
            ("HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", true),
            ("HTTP/1.1 307 Temporary Redirect\r\nLocation: /do-not-follow\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", false),
        ] {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let address = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                let mut request = vec![];
                let mut buffer = [0; 2048];
                while !request.ends_with(b"List-Unsubscribe=One-Click") && request.len() < 4096 {
                    let count = stream.read(&mut buffer).unwrap();
                    assert_ne!(count, 0);
                    request.extend_from_slice(&buffer[..count]);
                }
                stream.write_all(response.as_bytes()).unwrap();
                drop(stream);
                // Retain the listener, so the main test can check no redirected connection entered its backlog.
                (String::from_utf8(request).unwrap(), listener)
            });
            let target = Url::parse(&format!("http://{address}/unsubscribe?token=fixture")).unwrap();
            // Only this loopback fixture disables the production-only HTTPS gate;
            // all actual transports go through submit's public address checks.
            let client = isolated_client().https_only(false).build().unwrap();
            let result = tauri::async_runtime::block_on(deliver_one_click(&client, target));
            let (request, listener) = server.join().unwrap();
            assert_eq!(result.is_ok(), accepted);
            assert!(request.starts_with("POST /unsubscribe?token=fixture HTTP/1.1\r\n"));
            assert!(request.contains("content-type: application/x-www-form-urlencoded\r\n"));
            assert!(!request.contains("cookie:"));
            assert!(!request.contains("authorization:"));
            assert!(request.ends_with("\r\n\r\nList-Unsubscribe=One-Click"));
            listener.set_nonblocking(true).unwrap();
            assert_eq!(listener.accept().unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
        }
    }
}
