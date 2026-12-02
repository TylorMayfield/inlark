use inlark_tauri_preview::gmail::Subscription;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};
type Result<T> = std::result::Result<T, &'static str>;
const MAX: usize = 600;
const MAX_BYTES: u64 = 1024 * 1024;
static NEXT: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    #[default]
    Found,
    Uncertain,
    Accepted,
    Rejected,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Entry {
    pub source: Subscription,
    pub outcome: Outcome,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Index {
    scanned_at: Option<i64>,
    lists: BTreeMap<String, Entry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub scanned_at: Option<i64>,
    pub lists: Vec<Entry>,
}

#[derive(Clone)]
pub struct Store {
    root: PathBuf,
    lock: Arc<Mutex<()>>,
}
impl Store {
    pub fn new(profile: PathBuf) -> Self {
        Self {
            root: profile.join("subscriptions-v1"),
            lock: Arc::new(Mutex::new(())),
        }
    }
    fn path(&self, account: &str) -> Result<PathBuf> {
        let suffix = account
            .strip_prefix("gmail-")
            .ok_or("Invalid Gmail account.")?;
        if suffix.len() != 64
            || !suffix
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err("Invalid Gmail account.");
        }
        Ok(self.root.join(format!("{suffix}.json")))
    }
    fn load(&self, account: &str) -> Result<Index> {
        let path = self.path(account)?;
        let file = match File::open(path) {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Index::default()),
            Err(_) => return Err("Could not read the subscription directory."),
        };
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "Could not read the subscription directory.")?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("The subscription directory exceeds its limit.");
        }
        let index: Index = serde_json::from_slice(&bytes)
            .map_err(|_| "The subscription directory could not be opened.")?;
        if index.lists.len() > MAX {
            return Err("The subscription directory exceeds its limit.");
        }
        Ok(index)
    }
    fn change(&self, account: &str, op: impl FnOnce(&mut Index) -> Result<()>) -> Result<Snapshot> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| "The subscription directory is busy.")?;
        let path = self.path(account)?;
        let mut index = self.load(account)?;
        op(&mut index)?;
        let data = serde_json::to_vec(&index)
            .map_err(|_| "Could not encode the subscription directory.")?;
        if data.len() as u64 > MAX_BYTES {
            return Err("The subscription directory exceeds its limit.");
        }
        fs::create_dir_all(&self.root).map_err(|_| "Could not save the subscription directory.")?;
        let temp = self.root.join(format!(
            ".subscriptions-{}-{}.tmp",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let mut options = OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&temp)
            .map_err(|_| "Could not save the subscription directory.")?;
        let result = (|| -> io::Result<()> {
            file.write_all(&data)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&temp, &path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temp);
            return Err("Could not save the subscription directory.");
        }
        Ok(snapshot(index))
    }
    pub fn list(&self, account: &str) -> Result<Snapshot> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| "The subscription directory is busy.")?;
        self.load(account).map(snapshot)
    }
    pub fn merge(
        &self,
        account: &str,
        discovered: Vec<Subscription>,
        now: i64,
    ) -> Result<Snapshot> {
        self.change(account, |index| {
            index.scanned_at = Some(now);
            for source in discovered {
                let id = source.list_id.clone();
                if let Some(entry) = index.lists.get_mut(&id) {
                    if source.seen_at >= entry.source.seen_at {
                        entry.source = source;
                    }
                } else if index.lists.len() < MAX {
                    index.lists.insert(
                        id,
                        Entry {
                            source,
                            outcome: Outcome::Found,
                        },
                    );
                }
            }
            Ok(())
        })
    }
    pub fn entry(&self, account: &str, list: &str, host: &str) -> Result<Entry> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| "The subscription directory is busy.")?;
        let mut index = self.load(account)?;
        let entry = index
            .lists
            .remove(list)
            .ok_or("This list was not found. Scan recent mail again.")?;
        can_act(&entry, host)?;
        Ok(entry)
    }
    pub fn start(&self, account: &str, expected: &Entry, host: &str) -> Result<()> {
        self.change(account, |index| {
            let entry = index
                .lists
                .get_mut(&expected.source.list_id)
                .ok_or("This list was not found.")?;
            can_act(entry, host)?;
            if !entry.source.same_source(&expected.source) {
                return Err("The source message changed; review the list again.");
            }
            // Record uncertainty before sending so collisions, crashes and timeouts cannot
            // trigger a silent second request.
            entry.outcome = Outcome::Uncertain;
            Ok(())
        })
        .map(|_| ())
    }
    pub fn completed(&self, account: &str, list: &str, outcome: Outcome) -> Result<Snapshot> {
        self.change(account, |index| {
            let entry = index
                .lists
                .get_mut(list)
                .ok_or("This list was not found.")?;
            if entry.outcome != Outcome::Uncertain {
                return Err("The request status changed.");
            }
            entry.outcome = outcome;
            Ok(())
        })
    }
}

fn can_act(entry: &Entry, host: &str) -> Result<()> {
    if entry.source.host.as_deref() != Some(host) {
        return Err("The destination changed; review the list again.");
    }
    if !matches!(entry.outcome, Outcome::Found | Outcome::Rejected) {
        return Err("An unsubscribe request was already sent or may have been sent.");
    }
    Ok(())
}
fn snapshot(index: Index) -> Snapshot {
    let mut lists: Vec<_> = index.lists.into_values().collect();
    lists.sort_by(|a, b| {
        b.source
            .seen_at
            .cmp(&a.source.seen_at)
            .then_with(|| a.source.list_id.cmp(&b.source.list_id))
    });
    Snapshot {
        scanned_at: index.scanned_at,
        lists,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const ACCOUNT: &str = "gmail-1111111111111111111111111111111111111111111111111111111111111111";
    const OTHER: &str = "gmail-2222222222222222222222222222222222222222222222222222222222222222";
    fn source(uid: &str, seen: i64) -> Subscription {
        serde_json::from_value(serde_json::json!({
            "listId":"news.sender.com", "label":"Weekly", "seenAt":seen,
            "emailId":uid, "host":"sender.com"
        }))
        .unwrap()
    }
    #[test]
    fn records_uncertainty_before_post_and_preserves_outcome_across_scan_and_restart() {
        let path = std::env::temp_dir().join(format!(
            "inlark-subscriptions-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let store = Store::new(path.clone());
        assert!(store.list(OTHER).unwrap().lists.is_empty());
        store.merge(ACCOUNT, vec![source("abc-1-2", 1)], 2).unwrap();
        assert!(store
            .entry(ACCOUNT, "news.sender.com", "mismatch.com")
            .is_err());
        let old = store
            .entry(ACCOUNT, "news.sender.com", "sender.com")
            .unwrap();
        store.merge(ACCOUNT, vec![source("abc-1-3", 2)], 3).unwrap();
        assert!(store.start(ACCOUNT, &old, "sender.com").is_err());
        let fresh = store
            .entry(ACCOUNT, "news.sender.com", "sender.com")
            .unwrap();
        store.start(ACCOUNT, &fresh, "sender.com").unwrap();
        assert!(store.start(ACCOUNT, &fresh, "sender.com").is_err());
        let restarted = Store::new(path.clone());
        assert!(restarted
            .entry(ACCOUNT, "news.sender.com", "sender.com")
            .is_err());
        assert_eq!(
            restarted.list(ACCOUNT).unwrap().lists[0].outcome,
            Outcome::Uncertain
        );
        restarted
            .completed(ACCOUNT, "news.sender.com", Outcome::Accepted)
            .unwrap();
        let rescanned = restarted
            .merge(ACCOUNT, vec![source("abc-1-4", 3)], 4)
            .unwrap();
        assert_eq!(rescanned.lists[0].outcome, Outcome::Accepted);
        assert!(restarted.list(OTHER).unwrap().lists.is_empty());
        let _ = fs::remove_dir_all(path);
    }
}
