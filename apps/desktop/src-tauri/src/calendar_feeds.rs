use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::Duration,
};
use url::Url;

const MAX_FEEDS: usize = 8;
const MAX_CONFIG: u64 = 40_000;
const MAX_FEED: usize = 2 * 1024 * 1024;
const BROKEN: &str = "Calendar subscriptions could not be read.";
const SAVE: &str = "Calendar subscriptions could not be saved.";
static NEXT: AtomicU64 = AtomicU64::new(0);

pub struct FeedStore {
    root: PathBuf,
    lock: Mutex<()>,
}

#[derive(Deserialize, Serialize)]
struct Feed {
    id: String,
    name: String,
    url: String,
}

#[derive(Serialize)]
pub struct FeedDisplay {
    id: String,
    name: String,
    provider: &'static str,
}

fn provider_link(input: &str) -> Option<(Url, &'static str)> {
    let input = input.trim();
    if input.len() > 2048 || input.chars().any(char::is_control) {
        return None;
    }
    let url = if let Some(rest) = input.strip_prefix("webcal://") {
        Url::parse(&format!("https://{rest}")).ok()?
    } else {
        Url::parse(input).ok()?
    };
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
        || url.query().is_some()
    {
        return None;
    }
    let host = url.host_str()?;
    let path = url.path();
    let parts: Vec<_> = path.split('/').skip(1).collect();
    let valid_part = |x: &str| {
        !x.is_empty()
            && x.bytes()
                .all(|v| v.is_ascii_alphanumeric() || b"%_-.@+=~".contains(&v))
    };
    if !parts.iter().all(|p| valid_part(p)) {
        return None;
    }
    let apple_shard = host
        .strip_suffix("-caldav.icloud.com")
        .and_then(|s| s.strip_prefix('p'))
        .is_some_and(|n| !n.is_empty() && n.len() <= 3 && n.bytes().all(|b| b.is_ascii_digit()));
    let provider = match parts.as_slice() {
        ["calendar", "ical", _, mode, ending]
            if host == "calendar.google.com"
                && (*mode == "public" || mode.starts_with("private-"))
                && matches!(*ending, "basic.ics" | "full.ics") =>
        {
            "Google Calendar"
        }
        ["published", "2", _] if host == "caldav.icloud.com" || apple_shard => "iCloud",
        ["owa", "calendar", middle @ .., "calendar.ics"]
            if !middle.is_empty()
                && matches!(
                    host,
                    "outlook.live.com" | "outlook.office365.com" | "outlook.office.com"
                ) =>
        {
            "Outlook"
        }
        _ => return None,
    };
    Some((url, provider))
}

impl Feed {
    fn display(&self) -> Result<FeedDisplay, &'static str> {
        let (_, provider) = provider_link(&self.url).ok_or(BROKEN)?;
        Ok(FeedDisplay {
            id: self.id.clone(),
            name: self.name.clone(),
            provider,
        })
    }
}

impl FeedStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            lock: Mutex::new(()),
        }
    }

    fn load(&self) -> Result<Vec<Feed>, &'static str> {
        let path = self.root.join("calendar-feeds.json");
        let info = match fs::symlink_metadata(&path) {
            Ok(info) => info,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
            Err(_) => return Err(BROKEN),
        };
        if !info.is_file() || info.len() > MAX_CONFIG {
            return Err(BROKEN);
        }
        let bytes = fs::read(path).map_err(|_| BROKEN)?;
        let feeds: Vec<Feed> = serde_json::from_slice(&bytes).map_err(|_| BROKEN)?;
        if feeds.len() > MAX_FEEDS || feeds.iter().any(|feed| feed.display().is_err()) {
            return Err(BROKEN);
        }
        Ok(feeds)
    }
    fn save(&self, feeds: &[Feed]) -> Result<(), &'static str> {
        let data = serde_json::to_vec(feeds).map_err(|_| SAVE)?;
        fs::create_dir_all(&self.root).map_err(|_| SAVE)?;
        let tmp = self.root.join(format!(
            ".calendar-{}-{}.tmp",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let mut opts = OpenOptions::new();
        opts.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&tmp).map_err(|_| SAVE)?;
        let result = (|| -> io::Result<()> {
            file.write_all(&data)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&tmp, self.root.join("calendar-feeds.json"))
        })();
        if result.is_err() {
            let _ = fs::remove_file(tmp);
            return Err(SAVE);
        }
        Ok(())
    }
    pub fn list(&self) -> Result<Vec<FeedDisplay>, &'static str> {
        let _guard = self.lock.lock().map_err(|_| BROKEN)?;
        self.load()?.iter().map(Feed::display).collect()
    }
    pub fn add(&self, name: &str, link: &str) -> Result<FeedDisplay, &'static str> {
        let (url, _) = provider_link(link)
            .ok_or("Use a Google, iCloud, or Outlook calendar subscription link.")?;
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
            return Err("Enter a calendar name (60 characters max).");
        }
        let _guard = self.lock.lock().map_err(|_| SAVE)?;
        let mut feeds = self.load()?;
        let id: String = Sha256::digest(url.as_str().as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if feeds.iter().any(|feed| feed.id == id) {
            return Err("This calendar is already subscribed.");
        }
        if feeds.len() >= MAX_FEEDS {
            return Err("You can subscribe to up to eight calendars.");
        }
        let feed = Feed {
            id,
            name: name.to_owned(),
            url: url.to_string(),
        };
        let display = feed.display()?;
        feeds.push(feed);
        self.save(&feeds)?;
        Ok(display)
    }
    pub fn remove(&self, id: &str) -> Result<(), &'static str> {
        let _guard = self.lock.lock().map_err(|_| SAVE)?;
        let mut feeds = self.load()?;
        let count = feeds.len();
        feeds.retain(|feed| feed.id != id);
        if feeds.len() != count {
            self.save(&feeds)?;
        }
        Ok(())
    }
    pub fn url(&self, id: &str) -> Result<Url, &'static str> {
        let _guard = self.lock.lock().map_err(|_| BROKEN)?;
        self.load()?
            .into_iter()
            .find(|feed| feed.id == id)
            .and_then(|feed| provider_link(&feed.url).map(|x| x.0))
            .ok_or("This calendar subscription was removed.")
    }
}

pub async fn download(url: Url) -> Result<String, &'static str> {
    const ERROR: &str =
        "Could not refresh this calendar. Check the subscription link and sharing settings.";
    let client = reqwest::Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| ERROR)?;
    let mut response = client
        .get(url)
        .header("Accept", "text/calendar, application/octet-stream;q=0.8")
        .send()
        .await
        .map_err(|_| ERROR)?;
    if !response.status().is_success() {
        return Err(ERROR);
    }
    if response
        .content_length()
        .is_some_and(|n| n > MAX_FEED as u64)
    {
        return Err("This calendar feed is too large.");
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ERROR)? {
        if chunk.len() > MAX_FEED - bytes.len() {
            return Err("This calendar feed is too large.");
        }
        bytes.extend_from_slice(&chunk);
    }
    let text = String::from_utf8(bytes)
        .map_err(|_| "The calendar is not a readable UTF-8 iCalendar feed.")?;
    let text = text.trim_start_matches('\u{feff}').trim();
    if !text
        .lines()
        .next()
        .is_some_and(|l| l.eq_ignore_ascii_case("BEGIN:VCALENDAR"))
    {
        return Err("The provider returned a page instead of a calendar feed.");
    }
    Ok(text.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_only_recognized_secure_subscription_endpoints() {
        for (link, provider) in [
            (
                "https://calendar.google.com/calendar/ical/a%40gmail.com/private-demo/basic.ics",
                "Google Calendar",
            ),
            (
                "https://calendar.google.com/calendar/ical/holiday/public/basic.ics",
                "Google Calendar",
            ),
            ("webcal://p24-caldav.icloud.com/published/2/test", "iCloud"),
            (
                "https://outlook.office365.com/owa/calendar/sample/token/calendar.ics",
                "Outlook",
            ),
        ] {
            assert_eq!(provider_link(link).unwrap().1, provider);
        }
        for bad in [
            "http://calendar.google.com/calendar/ical/owner/private-token/basic.ics",
            "https://127.0.0.1/a.ics",
            "https://calendar.google.com.evil.test/calendar/ical/a/private-b/basic.ics",
            "https://calendar.google.com@evil.test/calendar/ical/a/private-b/basic.ics",
            "https://user@calendar.google.com/calendar/ical/a/private-b/basic.ics",
            "https://p24-caldav.icloud.com:8443/published/2/test",
            "https://p24-caldav.icloud.com/published/2/test?next=example.test",
            "https://calendar.google.com/calendar/u/0/r",
        ] {
            assert!(provider_link(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn persists_and_removes_subscriptions_without_serializing_secrets_to_display() {
        let home = std::env::temp_dir().join(format!(
            "inlark-test-cal-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let store = FeedStore::new(home.clone());
        let link = "https://calendar.google.com/calendar/ical/owner/private-test-secret/basic.ics";
        let feed = store.add("Family", link).unwrap();
        assert!(store.add("Duplicate", link).is_err());
        assert!(!serde_json::to_string(&store.list().unwrap())
            .unwrap()
            .contains("private-test-secret"));
        assert_eq!(
            FeedStore::new(home.clone()).url(&feed.id).unwrap().as_str(),
            link
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(home.join("calendar-feeds.json"))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
        store.remove(&feed.id).unwrap();
        assert!(store.list().unwrap().is_empty());
        fs::remove_dir_all(home).unwrap();
    }
}
