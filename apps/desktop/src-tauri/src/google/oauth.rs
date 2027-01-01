use super::{
    auth::{EMAIL, EVENTS, LIST, MAIL},
    Config, Error, Result, Session,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::Arc,
    time::{Duration, Instant},
};
use url::Url;

struct Authorization {
    url: Url,
    redirect: String,
    verifier: String,
    state: String,
}

pub(crate) fn random() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| Error::Provider)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}
pub(crate) fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

impl Authorization {
    fn new(config: &Config, port: u16, hint: Option<&str>) -> Result<Self> {
        if hint.is_some_and(|hint| hint.len() > 254 || hint.chars().any(char::is_control)) {
            return Err(Error::InvalidInput);
        }
        let verifier = random()?;
        let state = random()?;
        let redirect = format!("http://127.0.0.1:{port}/");
        let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
        url.query_pairs_mut().extend_pairs([
            ("client_id", config.client_id.as_str()),
            ("redirect_uri", redirect.as_str()),
            ("response_type", "code"),
            ("scope", &[EMAIL, MAIL, LIST, EVENTS].join(" ")),
            ("access_type", "offline"),
            ("prompt", "consent"),
            ("code_challenge_method", "S256"),
            ("code_challenge", challenge(&verifier).as_str()),
            ("state", state.as_str()),
        ]);
        if let Some(hint) = hint.filter(|s| !s.trim().is_empty()) {
            url.query_pairs_mut().append_pair("login_hint", hint.trim());
        }
        Ok(Self {
            url,
            verifier,
            state,
            redirect,
        })
    }
    fn callback(&self, target: &str) -> Result<String> {
        if !target.starts_with("/?") || target.len() > 8192 {
            return Err(Error::InvalidInput);
        }
        let url = Url::parse(&format!(
            "{}{}",
            self.redirect.trim_end_matches('/'),
            target
        ))
        .map_err(|_| Error::InvalidInput)?;
        if url.fragment().is_some() {
            return Err(Error::InvalidInput);
        }
        let params: Vec<_> = url.query_pairs().collect();
        let one = |key: &str| -> Result<Option<String>> {
            let values: Vec<_> = params.iter().filter(|(name, _)| name == key).collect();
            if values.len() > 1 {
                return Err(Error::InvalidInput);
            }
            Ok(values.first().map(|(_, value)| value.to_string()))
        };
        let state = one("state")?.ok_or(Error::InvalidInput)?;
        // Fixed length, constant-work comparison for the random CSRF token.
        if state.len() != self.state.len()
            || state
                .bytes()
                .zip(self.state.bytes())
                .fold(0, |a, (b, c)| a | (b ^ c))
                != 0
        {
            return Err(Error::InvalidInput);
        }
        let code = one("code")?;
        let error = one("error")?;
        if code.is_some() && error.is_some() {
            return Err(Error::InvalidInput);
        }
        if let Some(error) = error {
            return Err(if error == "access_denied" {
                Error::Cancelled
            } else {
                Error::Provider
            });
        }
        code.filter(|code| super::auth::valid_secret(code, 4096))
            .ok_or(Error::InvalidInput)
    }
}

/// Reads where one browser request goes, and nothing else of it.
pub(crate) fn callback_request(
    stream: &mut TcpStream,
    deadline: Instant,
    current: &impl Fn() -> bool,
) -> Result<String> {
    let request_deadline = Instant::now() + Duration::from_secs(2);
    stream
        .set_write_timeout(Some(Duration::from_millis(750)))
        .map_err(|_| Error::Network)?;
    let mut bytes = Vec::new();
    let mut part = [0; 1024];
    while bytes.len() <= 8192 {
        if !current() {
            return Err(Error::Cancelled);
        }
        let now = Instant::now();
        if now >= deadline {
            return Err(Error::TimedOut);
        }
        if now >= request_deadline {
            return Err(Error::InvalidInput);
        }
        stream
            .set_read_timeout(Some(
                Duration::from_millis(250)
                    .min(deadline - now)
                    .min(request_deadline - now),
            ))
            .map_err(|_| Error::Network)?;
        let count = match stream.read(&mut part) {
            Ok(count) => count,
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                continue
            }
            Err(_) => return Err(Error::InvalidInput),
        };
        if count == 0 {
            return Err(Error::InvalidInput);
        }
        bytes.extend_from_slice(&part[..count]);
        if bytes.windows(4).any(|p| p == b"\r\n\r\n") {
            break;
        }
    }
    if bytes.len() > 8192 {
        return Err(Error::InvalidInput);
    }
    let text = std::str::from_utf8(&bytes).map_err(|_| Error::InvalidInput)?;
    let line = text.lines().next().ok_or(Error::InvalidInput)?;
    let parts: Vec<_> = line.split_whitespace().collect();
    match parts.as_slice() {
        ["GET", target, "HTTP/1.1" | "HTTP/1.0"] => Ok(target.to_string()),
        _ => Err(Error::InvalidInput),
    }
}

fn reply(stream: &mut TcpStream, accepted: bool) {
    let (status, text) = if accepted {
        (
            "200 OK",
            "Google replied. Return to inlark to finish signing in. You can close this tab.",
        )
    } else {
        (
            "400 Bad Request",
            "This request did not match the Google sign-in in progress.",
        )
    };
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{text}", text.len());
}

/// Run on a blocking worker. Opens the system browser, never an embedded Google sign-in page.
pub fn sign_in(
    config: Config,
    hint: Option<&str>,
    current: impl Fn() -> bool,
) -> Result<(String, Arc<Session>)> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|_| Error::Network)?;
    listener.set_nonblocking(true).map_err(|_| Error::Network)?;
    let auth = Authorization::new(
        &config,
        listener.local_addr().map_err(|_| Error::Network)?.port(),
        hint,
    )?;
    open::that_detached(auth.url.as_str()).map_err(|_| Error::Provider)?;
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        if !current() {
            return Err(Error::Cancelled);
        }
        if Instant::now() >= deadline {
            return Err(Error::TimedOut);
        }
        match listener.accept() {
            Ok((mut stream, peer)) => {
                if !peer.ip().is_loopback() {
                    continue;
                }
                let result = callback_request(&mut stream, deadline, &current)
                    .and_then(|target| auth.callback(&target));
                reply(&mut stream, !matches!(result, Err(Error::InvalidInput)));
                match result {
                    Ok(code) => {
                        if !current() {
                            return Err(Error::Cancelled);
                        }
                        return Session::exchange(config, code, auth.redirect, auth.verifier);
                    }
                    Err(Error::InvalidInput) => continue,
                    Err(error) => return Err(error),
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(25))
            }
            Err(_) => return Err(Error::Network),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn uses_pkce_offline_access_and_both_product_permissions_without_a_client_secret_in_the_url() {
        assert_eq!(
            challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        let config = Config::new(
            "fixture.apps.googleusercontent.com",
            Some("fixture-secret".into()),
        )
        .unwrap();
        let a = Authorization::new(&config, 41234, Some("fixture@example.test")).unwrap();
        let b = Authorization::new(&config, 41235, None).unwrap();
        let pairs: std::collections::HashMap<_, _> = a.url.query_pairs().collect();
        assert_eq!(pairs["code_challenge_method"], "S256");
        assert_eq!(pairs["access_type"], "offline");
        assert!(pairs["scope"].contains(MAIL) && pairs["scope"].contains(EVENTS));
        assert!(!a.url.as_str().contains("fixture-secret"));
        assert_ne!(a.state, b.state);
        assert_ne!(a.verifier, b.verifier);
        assert_eq!(a.verifier.len(), 43);
    }
    #[test]
    fn validates_the_callback_before_using_a_code_or_accepting_denial() {
        let a = Authorization::new(
            &Config::new("fixture.apps.googleusercontent.com", None).unwrap(),
            41234,
            None,
        )
        .unwrap();
        let good = format!("/?state={}&code=fixture-code", a.state);
        assert_eq!(a.callback(&good), Ok("fixture-code".into()));
        for bad in [
            "https://evil.test/?code=x".into(),
            "/?state=wrong&code=x".into(),
            format!("{good}&state={}", a.state),
            format!("{good}&code=other"),
            format!("{good}&error=access_denied"),
        ] {
            assert_eq!(a.callback(&bad), Err(Error::InvalidInput));
        }
        assert_eq!(
            a.callback(&format!("/?state={}&error=access_denied", a.state)),
            Err(Error::Cancelled)
        );
        assert_eq!(
            a.callback("/?state=wrong&error=access_denied"),
            Err(Error::InvalidInput)
        );
    }
    #[test]
    fn callback_reads_obey_the_overall_deadline_and_cancellation() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let mut sender = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut receiver, _) = listener.accept().unwrap();
        let started = Instant::now();
        let thread = std::thread::spawn(move || {
            for _ in 0..12 {
                if sender.write_all(b"G").is_err() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(15));
            }
        });
        assert_eq!(
            callback_request(&mut receiver, started + Duration::from_millis(70), &|| true),
            Err(Error::TimedOut)
        );
        assert!(started.elapsed() < Duration::from_secs(1));
        assert_eq!(
            callback_request(
                &mut receiver,
                Instant::now() + Duration::from_secs(1),
                &|| false
            ),
            Err(Error::Cancelled)
        );
        drop(receiver);
        thread.join().unwrap();
    }
}
