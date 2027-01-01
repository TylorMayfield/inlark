//! Finds something to play: the person's own Spotify library, and search.
//!
//! Spotify asks for a registered app before it answers, and that app belongs to the person using
//! inlark. Its client ID and the sign-in stay in the system's credential store. Playing what was
//! picked is left to the Spotify app.
use crate::{event_log, google::oauth};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};
use url::Url;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    /// Connecting again is what helps.
    SignIn,
    Cancelled,
    Other,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct Error {
    pub kind: ErrorKind,
    pub message: String,
}

impl Error {
    fn new(kind: ErrorKind, message: &str) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
    pub fn other(message: &str) -> Self {
        Self::new(ErrorKind::Other, message)
    }
    fn sign_in() -> Self {
        Self::new(
            ErrorKind::SignIn,
            "Connect your Spotify account to pick something new.",
        )
    }
    fn because(self, cause: impl Into<String>) -> Self {
        event_log::note_cause(&self.message, cause);
        self
    }
}

const UNREACHABLE: &str = "Couldn’t reach Spotify. Check your connection and try again.";
const UNEXPECTED: &str = "Spotify couldn’t answer this. Try again.";

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Account {
    /// There is no client ID yet.
    None,
    /// Spotify ends every sign-in after six months.
    Expired,
    Connected,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub uri: String,
    pub name: String,
    /// The artist, the person who made the playlist, or the publisher.
    pub detail: String,
    pub artwork: Option<String>,
    /// What keeps playing afterwards.
    pub context: Option<String>,
    /// The day an episode came out.
    pub released: Option<String>,
    /// How long an episode lasts.
    pub minutes: Option<u64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Songs,
    Podcasts,
    Episodes,
    Artists,
    Albums,
    Playlists,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct Section {
    pub kind: Kind,
    pub items: Vec<Item>,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum List {
    Recent,
    Playlists,
    Podcasts,
}

fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// Whether this names something Spotify can play, and nothing else.
pub fn playable(uri: &str) -> bool {
    let parts: Vec<_> = uri.split(':').collect();
    matches!(
        parts.as_slice(),
        ["spotify", "track" | "album" | "artist" | "playlist" | "show" | "episode", id]
            if valid_id(id)
    )
}

fn valid_client_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn valid_secret(value: &str) -> bool {
    (1..=4096).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_graphic())
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
struct Saved {
    client_id: String,
    /// Gone once Spotify no longer takes it. The client ID is still good.
    refresh_token: Option<String>,
}

trait Vault: Send + Sync {
    fn load(&self) -> Result<Option<Saved>>;
    fn save(&self, saved: &Saved) -> Result<()>;
    fn delete(&self) -> Result<()>;
}

struct Keychain(String);

impl Keychain {
    fn new(profile: &Path) -> Self {
        let digest = Sha256::digest(profile.to_string_lossy().as_bytes());
        let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
        Self(format!("profile-{hex}"))
    }
    fn entry(&self) -> Result<keyring::Entry> {
        keyring::Entry::new("com.inlark.spotify", &self.0)
            .map_err(|_| Error::other("Could not open your system credential store for Spotify."))
    }
}

impl Vault for Keychain {
    fn load(&self) -> Result<Option<Saved>> {
        match self.entry()?.get_password() {
            // Unreadable is as good as gone: connecting again replaces it.
            Ok(saved) => Ok(serde_json::from_str(&saved).ok()),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(Error::other(
                "Could not read your Spotify sign-in. Unlock your system credential store and try again.",
            )),
        }
    }
    fn save(&self, saved: &Saved) -> Result<()> {
        let failed = || {
            Error::other(
                "Could not save your Spotify sign-in. Unlock your system credential store and try again.",
            )
        };
        let value = serde_json::to_string(saved).map_err(|_| failed())?;
        self.entry()?.set_password(&value).map_err(|_| failed())
    }
    fn delete(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(Error::other(
                "Could not remove your Spotify sign-in. Unlock your system credential store and try again.",
            )),
        }
    }
}

struct Reply {
    status: u16,
    body: Value,
}

trait Web: Send + Sync {
    fn get(&self, url: Url, token: &str) -> Result<Reply>;
    fn token(&self, form: &[(&str, &str)]) -> Result<Reply>;
}

struct Http(Client);

impl Http {
    fn new() -> Result<Self> {
        Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(20))
            .build()
            .map(Self)
            .map_err(|_| Error::other(UNREACHABLE))
    }
    fn read(response: reqwest::Result<reqwest::blocking::Response>) -> Result<Reply> {
        const LIMIT: u64 = 8 * 1024 * 1024;
        let lost = |cause: String| Error::other(UNREACHABLE).because(cause);
        let response = response.map_err(|error| lost(event_log::describe_http(&error)))?;
        let status = response.status().as_u16();
        let mut body = Vec::new();
        response
            .take(LIMIT)
            .read_to_end(&mut body)
            .map_err(|error| lost(event_log::describe_io(&error)))?;
        Ok(Reply {
            status,
            body: serde_json::from_slice(&body).unwrap_or(Value::Null),
        })
    }
}

impl Web for Http {
    fn get(&self, url: Url, token: &str) -> Result<Reply> {
        Self::read(self.0.get(url).bearer_auth(token).send())
    }
    fn token(&self, form: &[(&str, &str)]) -> Result<Reply> {
        Self::read(
            self.0
                .post("https://accounts.spotify.com/api/token")
                .form(form)
                .send(),
        )
    }
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    expires_in: u64,
    /// Left out while the one before still works.
    refresh_token: Option<String>,
}

fn tokens(reply: Reply) -> Result<Tokens> {
    if reply.status == 400 || reply.status == 401 {
        return Err(match reply.body["error"].as_str() {
            Some("invalid_client") => Error::other(
                "Spotify doesn’t know this client ID. Copy it again from your Spotify dashboard.",
            ),
            Some("invalid_grant") => Error::new(
                ErrorKind::SignIn,
                "Your Spotify sign-in has ended. Connect again.",
            ),
            _ => Error::other("Spotify didn’t accept this sign-in. Try again."),
        });
    }
    if reply.status != 200 {
        return Err(refused(reply.status));
    }
    serde_json::from_value::<Tokens>(reply.body)
        .ok()
        .filter(|tokens| {
            valid_secret(&tokens.access_token)
                && tokens.refresh_token.as_deref().is_none_or(valid_secret)
        })
        .ok_or_else(|| Error::other(UNEXPECTED))
}

fn refused(status: u16) -> Error {
    match status {
        403 => Error::other(
            "Spotify didn’t allow this. The account that made the app in Spotify’s dashboard needs Premium.",
        ),
        429 => Error::other("Spotify is getting too many requests. Try again in a minute."),
        _ => Error::other(UNEXPECTED),
    }
    .because(format!("HTTP {status}"))
}

#[derive(Default)]
struct Session {
    read: bool,
    saved: Option<Saved>,
    access: Option<(String, Instant)>,
}

impl Session {
    fn keep(&mut self, tokens: &Tokens) {
        let lasts = Duration::from_secs(tokens.expires_in.min(86_400).saturating_sub(60));
        self.access = Some((tokens.access_token.clone(), Instant::now() + lasts));
    }
}

pub struct Library {
    vault: Box<dyn Vault>,
    web: Box<dyn Fn() -> Result<Arc<dyn Web>> + Send + Sync>,
    session: Mutex<Session>,
    /// Counts up to stop a sign-in that is waiting for the browser.
    attempt: AtomicU64,
}

impl Library {
    pub fn new(profile: &Path) -> Self {
        let http = Mutex::new(None::<Arc<dyn Web>>);
        Self::with(
            Box::new(Keychain::new(profile)),
            // Made on first use: most people never connect Spotify.
            Box::new(move || {
                let mut http = http.lock().unwrap_or_else(|held| held.into_inner());
                if http.is_none() {
                    *http = Some(Arc::new(Http::new()?));
                }
                Ok(http.clone().unwrap())
            }),
        )
    }

    fn with(
        vault: Box<dyn Vault>,
        web: Box<dyn Fn() -> Result<Arc<dyn Web>> + Send + Sync>,
    ) -> Self {
        Self {
            vault,
            web,
            session: Mutex::default(),
            attempt: AtomicU64::new(0),
        }
    }

    fn session(&self) -> Result<MutexGuard<'_, Session>> {
        let mut session = self.session.lock().unwrap_or_else(|held| held.into_inner());
        if !session.read {
            session.saved = self.vault.load()?;
            session.read = true;
        }
        Ok(session)
    }

    pub fn account(&self) -> Result<Account> {
        Ok(match &self.session()?.saved {
            None => Account::None,
            Some(saved) if saved.refresh_token.is_none() => Account::Expired,
            Some(_) => Account::Connected,
        })
    }

    pub fn cancel(&self) {
        self.attempt.fetch_add(1, Ordering::SeqCst);
    }

    pub fn disconnect(&self) -> Result<()> {
        self.cancel();
        let mut session = self.session()?;
        self.vault.delete()?;
        *session = Session {
            read: true,
            ..Session::default()
        };
        Ok(())
    }

    /// Waits until the person has answered in their browser.
    pub fn connect(&self, client_id: Option<&str>) -> Result<Account> {
        let attempt = self.attempt.fetch_add(1, Ordering::SeqCst) + 1;
        let current = || self.attempt.load(Ordering::SeqCst) == attempt;
        let client_id = match client_id.map(str::trim) {
            Some(id) => id.to_owned(),
            None => self
                .session()?
                .saved
                .as_ref()
                .ok_or_else(Error::sign_in)?
                .client_id
                .clone(),
        };
        if !valid_client_id(&client_id) {
            return Err(Error::other(
                "That isn’t a client ID. It has 32 letters and numbers, and is on your app’s page in Spotify’s dashboard.",
            ));
        }
        let (code, asked) = ask(&client_id, &current)?;
        let tokens = tokens((self.web)()?.token(&[
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", &asked.redirect),
            ("client_id", &client_id),
            ("code_verifier", &asked.verifier),
        ])?)?;
        self.signed_in(client_id, tokens, &current)
    }

    fn signed_in(
        &self,
        client_id: String,
        tokens: Tokens,
        current: &dyn Fn() -> bool,
    ) -> Result<Account> {
        let mut session = self.session()?;
        // Cancelled or disconnected while Spotify was answering.
        if !current() {
            return Err(cancelled());
        }
        let saved = Saved {
            client_id,
            refresh_token: Some(
                tokens
                    .refresh_token
                    .clone()
                    .ok_or_else(|| Error::other(UNEXPECTED))?,
            ),
        };
        self.vault.save(&saved)?;
        session.saved = Some(saved);
        session.keep(&tokens);
        Ok(Account::Connected)
    }

    /// One refresh serves everyone waiting for it.
    fn access(&self, web: &dyn Web, refused: Option<&str>) -> Result<String> {
        let mut session = self.session()?;
        if let Some((token, until)) = &session.access {
            if *until > Instant::now() && refused != Some(token) {
                return Ok(token.clone());
            }
        }
        let mut saved = session.saved.clone().ok_or_else(Error::sign_in)?;
        let refresh = saved.refresh_token.clone().ok_or_else(Error::sign_in)?;
        let fresh = match tokens(web.token(&[
            ("grant_type", "refresh_token"),
            ("refresh_token", &refresh),
            ("client_id", &saved.client_id),
        ])?) {
            Ok(fresh) => fresh,
            Err(error) => {
                if error.kind == ErrorKind::SignIn {
                    saved.refresh_token = None;
                    let _ = self.vault.save(&saved);
                    session.saved = Some(saved);
                    session.access = None;
                }
                return Err(error);
            }
        };
        session.keep(&fresh);
        if let Some(next) = &fresh.refresh_token {
            if *next != refresh {
                saved.refresh_token = Some(next.clone());
                // Kept for this run even if it can't be saved; the old one may still work later.
                session.saved = Some(saved.clone());
                let _ = self.vault.save(&saved);
            }
        }
        Ok(fresh.access_token)
    }

    fn get(&self, path: &str, query: &[(&str, &str)]) -> Result<Value> {
        let web = (self.web)()?;
        let mut url = Url::parse("https://api.spotify.com/v1/").unwrap();
        url.set_path(&format!("v1/{path}"));
        url.query_pairs_mut().extend_pairs(query);
        let token = self.access(web.as_ref(), None)?;
        let mut reply = web.get(url.clone(), &token)?;
        if reply.status == 401 {
            let token = self.access(web.as_ref(), Some(&token))?;
            reply = web.get(url, &token)?;
        }
        match reply.status {
            200 => Ok(reply.body),
            401 => Err(Error::new(
                ErrorKind::SignIn,
                "Spotify no longer accepts this sign-in. Connect again.",
            )),
            status => Err(refused(status)),
        }
    }

    pub fn list(&self, list: List) -> Result<Vec<Item>> {
        match list {
            List::Recent => {
                let body = self.get("me/player/recently-played", &[("limit", "50")])?;
                let mut songs: Vec<Item> = Vec::new();
                for played in items(&body) {
                    let Some(mut item) = song(&played["track"]) else {
                        continue;
                    };
                    // Carries on with the playlist it was heard in, if there was one.
                    if let Some(from) = played["context"]["uri"]
                        .as_str()
                        .filter(|uri| uri.starts_with("spotify:playlist:") && playable(uri))
                    {
                        item.context = Some(from.into());
                    }
                    if songs.iter().all(|song| song.uri != item.uri) {
                        songs.push(item);
                    }
                }
                Ok(songs)
            }
            List::Playlists => self.all("me/playlists", playlist),
            List::Podcasts => self.all("me/shows", |saved| podcast(&saved["show"])),
        }
    }

    fn all(&self, path: &str, read: impl Fn(&Value) -> Option<Item>) -> Result<Vec<Item>> {
        const PAGE: usize = 50;
        // Enough for nearly everyone; search finds the rest.
        const PAGES: usize = 4;
        let mut found = Vec::new();
        for page in 0..PAGES {
            let offset = (page * PAGE).to_string();
            let body = self.get(path, &[("limit", "50"), ("offset", &offset)])?;
            found.extend(items(&body).iter().filter_map(&read));
            if body["next"].is_null() {
                break;
            }
        }
        Ok(found)
    }

    pub fn search(&self, text: &str) -> Result<Vec<Section>> {
        let text: String = text.trim().chars().take(200).collect();
        if text.is_empty() {
            return Ok(Vec::new());
        }
        let body = self.get(
            "search",
            &[
                ("q", &text),
                ("type", "track,show,episode,artist,album,playlist"),
                ("limit", "5"),
            ],
        )?;
        type Read = fn(&Value) -> Option<Item>;
        let sections: [(Kind, &str, Read); 6] = [
            (Kind::Songs, "tracks", song),
            (Kind::Podcasts, "shows", podcast),
            (Kind::Episodes, "episodes", |value| episode(value, None)),
            (Kind::Artists, "artists", artist),
            (Kind::Albums, "albums", album),
            (Kind::Playlists, "playlists", playlist),
        ];
        Ok(sections
            .into_iter()
            .map(|(kind, name, read)| Section {
                kind,
                items: items(&body[name]).iter().filter_map(read).collect(),
            })
            .filter(|section| !section.items.is_empty())
            .collect())
    }

    pub fn episodes(&self, show: &str) -> Result<Vec<Item>> {
        let id = show
            .strip_prefix("spotify:show:")
            .filter(|id| valid_id(id))
            .ok_or_else(|| Error::other("Spotify can’t find this podcast."))?;
        let body = self.get(&format!("shows/{id}/episodes"), &[("limit", "50")])?;
        Ok(items(&body)
            .iter()
            .filter_map(|value| episode(value, Some(show)))
            .collect())
    }
}

/// Spotify sometimes answers with nothing in place of an item, which the readers below skip.
fn items(page: &Value) -> &[Value] {
    page["items"].as_array().map_or(&[], Vec::as_slice)
}

fn item(value: &Value, detail: String, images: &Value) -> Option<Item> {
    let uri = value["uri"].as_str().filter(|uri| playable(uri))?;
    let name = value["name"].as_str().filter(|name| !name.is_empty())?;
    if value["is_playable"] == false {
        return None;
    }
    Some(Item {
        uri: uri.into(),
        name: name.into(),
        detail,
        artwork: picture(images),
        context: None,
        released: None,
        minutes: None,
    })
}

/// The smallest that is still sharp at the size of a row.
fn picture(images: &Value) -> Option<String> {
    let images = images.as_array()?;
    let width = |image: &&Value| image["width"].as_u64().unwrap_or(u64::MAX);
    images
        .iter()
        .filter(|image| width(image) >= 64)
        .min_by_key(width)
        .or_else(|| images.first())
        .and_then(|image| image["url"].as_str())
        .filter(|url| url.starts_with("https://"))
        .map(str::to_owned)
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().into()
}

fn names(artists: &Value) -> String {
    let artists = artists.as_array().map_or(&[][..], Vec::as_slice);
    let names: Vec<_> = artists.iter().filter_map(|a| a["name"].as_str()).collect();
    names.join(", ")
}

fn song(value: &Value) -> Option<Item> {
    let album = &value["album"];
    let mut song = item(value, names(&value["artists"]), &album["images"])?;
    song.context = album["uri"]
        .as_str()
        .filter(|uri| playable(uri))
        .map(str::to_owned);
    Some(song)
}

fn album(value: &Value) -> Option<Item> {
    item(value, names(&value["artists"]), &value["images"])
}

fn artist(value: &Value) -> Option<Item> {
    item(value, String::new(), &value["images"])
}

fn playlist(value: &Value) -> Option<Item> {
    item(
        value,
        text(&value["owner"]["display_name"]),
        &value["images"],
    )
}

fn podcast(value: &Value) -> Option<Item> {
    item(value, text(&value["publisher"]), &value["images"])
}

fn episode(value: &Value, show: Option<&str>) -> Option<Item> {
    let mut episode = item(value, String::new(), &value["images"])?;
    episode.context = show.map(str::to_owned);
    episode.released = value["release_date"].as_str().map(str::to_owned);
    episode.minutes = value["duration_ms"]
        .as_u64()
        .map(|length| length.div_ceil(60_000));
    Some(episode)
}

fn cancelled() -> Error {
    Error::new(ErrorKind::Cancelled, "Spotify sign-in was canceled.")
}

const SCOPES: &str =
    "user-library-read user-read-recently-played playlist-read-private playlist-read-collaborative";

struct Asked {
    url: Url,
    redirect: String,
    verifier: String,
    state: String,
}

impl Asked {
    /// Spotify takes any port on this computer, as long as the path is the registered one.
    fn new(client_id: &str, port: u16) -> Result<Self> {
        let random = || oauth::random().map_err(|_| Error::other(UNEXPECTED));
        let (verifier, state) = (random()?, random()?);
        let redirect = format!("http://127.0.0.1:{port}/spotify");
        let mut url = Url::parse("https://accounts.spotify.com/authorize").unwrap();
        url.query_pairs_mut().extend_pairs([
            ("client_id", client_id),
            ("response_type", "code"),
            ("redirect_uri", &redirect),
            ("scope", SCOPES),
            ("code_challenge_method", "S256"),
            ("code_challenge", &oauth::challenge(&verifier)),
            ("state", &state),
        ]);
        Ok(Self {
            url,
            redirect,
            verifier,
            state,
        })
    }

    /// The code in an answer to this sign-in, or nothing if it answers something else.
    fn answer(&self, target: &str) -> Option<Result<String>> {
        let query = target.strip_prefix("/spotify?")?;
        let (mut code, mut error, mut state) = (None, None, None);
        for (name, value) in url::form_urlencoded::parse(query.as_bytes()) {
            let place = match &*name {
                "code" => &mut code,
                "error" => &mut error,
                "state" => &mut state,
                _ => continue,
            };
            if place.replace(value.into_owned()).is_some() {
                return None;
            }
        }
        if state? != self.state {
            return None;
        }
        match (code, error) {
            (Some(code), None) if valid_secret(&code) => Some(Ok(code)),
            (None, Some(error)) if error == "access_denied" => Some(Err(cancelled())),
            (None, Some(_)) => Some(Err(Error::other(
                "Spotify didn’t accept this sign-in. Try again.",
            ))),
            _ => None,
        }
    }
}

fn say(stream: &mut TcpStream, understood: bool) {
    let (status, text) = if understood {
        (
            "200 OK",
            "Spotify replied. Return to inlark. You can close this tab.",
        )
    } else {
        (
            "400 Bad Request",
            "This request did not match the Spotify sign-in in progress.",
        )
    };
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{text}", text.len());
}

/// Opens Spotify's own page in the browser and waits for its answer on this computer.
fn ask(client_id: &str, current: &impl Fn() -> bool) -> Result<(String, Asked)> {
    let busy = |_| Error::other("Could not prepare the Spotify sign-in. Try again.");
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(busy)?;
    listener.set_nonblocking(true).map_err(busy)?;
    let asked = Asked::new(client_id, listener.local_addr().map_err(busy)?.port())?;
    open::that_detached(asked.url.as_str())
        .map_err(|_| Error::other("Could not open your browser for the Spotify sign-in."))?;
    wait(
        &listener,
        &asked,
        Instant::now() + Duration::from_secs(300),
        current,
    )
    .map(|code| (code, asked))
}

fn wait(
    listener: &TcpListener,
    asked: &Asked,
    deadline: Instant,
    current: &impl Fn() -> bool,
) -> Result<String> {
    loop {
        if !current() {
            return Err(cancelled());
        }
        if Instant::now() >= deadline {
            return Err(Error::other(
                "The Spotify sign-in took too long. Try again.",
            ));
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let answer = oauth::callback_request(&mut stream, deadline, current)
                    .ok()
                    .and_then(|target| asked.answer(&target));
                say(&mut stream, answer.is_some());
                if let Some(answer) = answer {
                    return answer;
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::VecDeque;

    const CLIENT: &str = "0123456789abcdef0123456789abcdef";

    #[derive(Default)]
    struct Memory(Mutex<Option<Saved>>);
    impl Vault for Arc<Memory> {
        fn load(&self) -> Result<Option<Saved>> {
            Ok(self.0.lock().unwrap().clone())
        }
        fn save(&self, saved: &Saved) -> Result<()> {
            *self.0.lock().unwrap() = Some(saved.clone());
            Ok(())
        }
        fn delete(&self) -> Result<()> {
            *self.0.lock().unwrap() = None;
            Ok(())
        }
    }

    #[derive(Default)]
    struct Fake {
        asked: Mutex<Vec<String>>,
        replies: Mutex<VecDeque<Reply>>,
    }
    impl Fake {
        fn reply(&self, status: u16, body: Value) -> &Self {
            self.replies
                .lock()
                .unwrap()
                .push_back(Reply { status, body });
            self
        }
        fn next(&self, asked: String) -> Result<Reply> {
            self.asked.lock().unwrap().push(asked);
            let next = self.replies.lock().unwrap().pop_front();
            next.ok_or_else(|| Error::other(UNREACHABLE))
        }
    }
    impl Web for Fake {
        fn get(&self, url: Url, token: &str) -> Result<Reply> {
            let query = url.query().unwrap_or_default();
            self.next(format!("{token} {}?{query}", url.path()))
        }
        fn token(&self, form: &[(&str, &str)]) -> Result<Reply> {
            self.next(
                form.iter()
                    .map(|(name, value)| format!("{name}={value}"))
                    .collect::<Vec<_>>()
                    .join("&"),
            )
        }
    }

    fn library(refresh: Option<&str>) -> (Library, Arc<Fake>, Arc<Memory>) {
        let web = Arc::new(Fake::default());
        let vault = Arc::new(Memory::default());
        vault
            .save(&Saved {
                client_id: CLIENT.into(),
                refresh_token: refresh.map(str::to_owned),
            })
            .unwrap();
        let shared = web.clone();
        let library = Library::with(
            Box::new(vault.clone()),
            Box::new(move || Ok(shared.clone() as Arc<dyn Web>)),
        );
        (library, web, vault)
    }

    fn access(token: &str) -> Value {
        json!({"access_token": token, "token_type": "Bearer", "expires_in": 3600})
    }

    #[test]
    fn plays_only_what_spotify_can() {
        assert!(playable("spotify:track:4abc"));
        assert!(playable("spotify:show:9Z"));
        for bad in [
            "spotify:local:a:b:c:2",
            "spotify:track:",
            "spotify:track:a b",
            "spotify:user:me:collection",
            "https://open.spotify.com/track/4abc",
            "--help",
        ] {
            assert!(!playable(bad), "{bad}");
        }
    }

    #[test]
    fn refreshes_once_then_reuses_the_token_and_keeps_a_rotated_sign_in() {
        let (library, web, vault) = library(Some("first"));
        let mut tokens = access("one");
        tokens["refresh_token"] = "second".into();
        web.reply(200, tokens)
            .reply(200, json!({"items": [], "next": null}))
            .reply(200, json!({"items": [], "next": null}));
        library.list(List::Playlists).unwrap();
        library.list(List::Podcasts).unwrap();
        assert_eq!(
            *web.asked.lock().unwrap(),
            [
                format!("grant_type=refresh_token&refresh_token=first&client_id={CLIENT}"),
                "one /v1/me/playlists?limit=50&offset=0".into(),
                "one /v1/me/shows?limit=50&offset=0".into(),
            ]
        );
        let saved = vault.load().unwrap().unwrap();
        assert_eq!(saved.refresh_token.as_deref(), Some("second"));
    }

    #[test]
    fn an_ended_sign_in_keeps_the_client_id_and_stops_asking() {
        let (library, web, vault) = library(Some("old"));
        web.reply(400, json!({"error": "invalid_grant"}));
        let error = library.search("x").unwrap_err();
        assert_eq!(error.kind, ErrorKind::SignIn);
        assert_eq!(library.account(), Ok(Account::Expired));
        assert_eq!(vault.load().unwrap().unwrap().client_id, CLIENT);
        assert_eq!(library.search("x").unwrap_err().kind, ErrorKind::SignIn);
        assert_eq!(web.asked.lock().unwrap().len(), 1);
    }

    #[test]
    fn a_lost_connection_keeps_the_sign_in() {
        let (library, _, _) = library(Some("good"));
        assert_eq!(library.search("x").unwrap_err().kind, ErrorKind::Other);
        assert_eq!(library.account(), Ok(Account::Connected));
    }

    #[test]
    fn a_refused_token_is_replaced_once() {
        let (library, web, _) = library(Some("good"));
        web.reply(200, access("one"))
            .reply(401, Value::Null)
            .reply(200, access("two"))
            .reply(200, json!({}));
        assert_eq!(library.search("x"), Ok(vec![]));
        assert!(web.asked.lock().unwrap()[3].starts_with("two /v1/search?"));
    }

    #[test]
    fn search_skips_gaps_and_plays_songs_within_their_album() {
        let (library, web, _) = library(Some("good"));
        web.reply(200, access("one")).reply(
            200,
            json!({
                "tracks": {"items": [null, {
                    "uri": "spotify:track:t1", "name": "Sample song",
                    "artists": [{"name": "One"}, {"name": "Two"}],
                    "album": {"uri": "spotify:album:a1", "images": [
                        {"url": "https://i.example/640", "width": 640},
                        {"url": "https://i.example/64", "width": 64},
                    ]},
                }]},
                "playlists": {"items": [null, null]},
                "episodes": {"items": [
                    {"uri": "spotify:episode:e0", "name": "Gone", "is_playable": false},
                    {"uri": "spotify:episode:e1", "name": "Episode", "images": [],
                     "release_date": "2026-12-30", "duration_ms": 1_830_000},
                ]},
            }),
        );
        let found = library.search("  sample ").unwrap();
        let kinds: Vec<_> = found.iter().map(|section| section.kind).collect();
        assert_eq!(kinds, [Kind::Songs, Kind::Episodes]);
        let song = &found[0].items[0];
        assert_eq!(song.detail, "One, Two");
        assert_eq!(song.context.as_deref(), Some("spotify:album:a1"));
        assert_eq!(song.artwork.as_deref(), Some("https://i.example/64"));
        assert_eq!(found[1].items.len(), 1);
        assert_eq!(found[1].items[0].minutes, Some(31));
    }

    #[test]
    fn recent_songs_appear_once_and_return_to_their_playlist() {
        let (library, web, _) = library(Some("good"));
        let played = |id: &str, context: Value| {
            json!({"track": {"uri": format!("spotify:track:{id}"), "name": id, "artists": [],
                "album": {"uri": "spotify:album:a1", "images": []}}, "context": context})
        };
        web.reply(200, access("one")).reply(
            200,
            json!({"items": [
                played("a", json!({"uri": "spotify:playlist:p1"})),
                played("b", Value::Null),
                played("a", Value::Null),
                played("c", json!({"uri": "spotify:user:me:collection"})),
            ]}),
        );
        let songs = library.list(List::Recent).unwrap();
        let from: Vec<_> = songs
            .iter()
            .map(|song| (song.name.as_str(), song.context.as_deref().unwrap()))
            .collect();
        assert_eq!(
            from,
            [
                ("a", "spotify:playlist:p1"),
                ("b", "spotify:album:a1"),
                ("c", "spotify:album:a1")
            ]
        );
    }

    #[test]
    fn episodes_are_asked_for_by_a_checked_id() {
        let (library, web, _) = library(Some("good"));
        assert!(library.episodes("spotify:show:../me").is_err());
        assert!(web.asked.lock().unwrap().is_empty());
        web.reply(200, access("one")).reply(
            200,
            json!({"items": [{"uri": "spotify:episode:e1", "name": "First"}]}),
        );
        let episodes = library.episodes("spotify:show:s1").unwrap();
        assert_eq!(episodes[0].context.as_deref(), Some("spotify:show:s1"));
    }

    #[test]
    fn disconnecting_during_a_sign_in_wins() {
        let (library, _, vault) = library(Some("good"));
        library.disconnect().unwrap();
        let fresh = Tokens {
            access_token: "one".into(),
            expires_in: 3600,
            refresh_token: Some("late".into()),
        };
        let late = library.signed_in(CLIENT.into(), fresh, &|| false);
        assert_eq!(late.unwrap_err().kind, ErrorKind::Cancelled);
        assert_eq!(vault.load().unwrap(), None);
        assert_eq!(library.account(), Ok(Account::None));
    }

    #[test]
    fn a_client_id_is_checked_before_the_browser_opens() {
        let (library, _, _) = library(None);
        let error = library.connect(Some("my app")).unwrap_err();
        assert!(error.message.contains("isn’t a client ID"));
    }

    #[test]
    fn takes_only_the_answer_to_its_own_sign_in() {
        let asked = Asked::new(CLIENT, 41234).unwrap();
        let pairs: std::collections::HashMap<_, _> = asked.url.query_pairs().collect();
        assert_eq!(pairs["redirect_uri"], "http://127.0.0.1:41234/spotify");
        assert_eq!(pairs["code_challenge"], oauth::challenge(&asked.verifier));
        let state = &asked.state;
        let good = format!("/spotify?code=abc&state={state}");
        assert_eq!(asked.answer(&good), Some(Ok("abc".into())));
        for other in [
            "/spotify?code=abc&state=wrong".to_owned(),
            "/spotify?code=abc".into(),
            format!("/?code=abc&state={state}"),
            format!("{good}&code=two"),
            format!("{good}&error=access_denied"),
            "/favicon.ico".into(),
        ] {
            assert_eq!(asked.answer(&other), None, "{other}");
        }
        let denied = asked.answer(&format!("/spotify?error=access_denied&state={state}"));
        assert_eq!(denied.unwrap().unwrap_err().kind, ErrorKind::Cancelled);
    }

    #[test]
    fn waits_past_other_requests_for_the_answer() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let asked = Asked::new(CLIENT, port).unwrap();
        let answer = format!("/spotify?code=abc&state={}", asked.state);
        let browser = std::thread::spawn(move || {
            ["/favicon.ico", &answer].map(|target| {
                let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
                write!(stream, "GET {target} HTTP/1.1\r\n\r\n").unwrap();
                let mut reply = String::new();
                stream.read_to_string(&mut reply).unwrap();
                reply[9..12].to_owned()
            })
        });
        let deadline = Instant::now() + Duration::from_secs(10);
        assert_eq!(
            wait(&listener, &asked, deadline, &|| true),
            Ok("abc".into())
        );
        assert_eq!(browser.join().unwrap(), ["400", "200"]);
        let stopped = wait(&listener, &asked, deadline, &|| false);
        assert_eq!(stopped.unwrap_err().kind, ErrorKind::Cancelled);
    }
}
