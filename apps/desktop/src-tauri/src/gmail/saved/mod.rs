//! A copy of each Gmail account's mail on this device, so search answers while typing and works
//! without a connection. It holds text, never attachments, in one encrypted file per account.
//! The key stays in the system's credential store, and disconnecting an account deletes its copy.
mod query;
mod store;
mod sync;
mod text;

use super::{connection::GmailState, mailbox::email_location, pool, Result};
use crate::event_log::{self, Event, State as Outcome};
use keyring::Entry;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex, MutexGuard},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use store::Store;
use sync::Turn;

pub use query::Search;
pub use store::{Progress, SavedPage};

const OFF: &str = "Search on this device is turned off.";
const BUSY: &str = "Search on this device is unavailable.";
const LOOK_EVERY: Duration = Duration::from_secs(60);
/// Signing in happens soon after start, and tells nobody.
const LOOK_FOR_ACCOUNTS: Duration = Duration::from_secs(4);
/// Time for the rest of the app between requests.
const REST: Duration = Duration::from_millis(150);
/// The copy stops growing before the disk gets this full.
const FREE_SPACE: u64 = 3 * 1024 * 1024 * 1024;

/// Something done to an email in inlark.
#[derive(Clone, Copy)]
pub enum Change {
    Read(bool),
    Starred(bool),
    Removed,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    #[default]
    Working,
    Ready,
    /// Reached the day's download limit.
    Limited,
    /// Gmail can't be reached. What is saved still works.
    Waiting,
    DiskFull,
    /// The key or the file couldn't be used.
    Unavailable,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    account_id: String,
    phase: Phase,
    #[serde(flatten)]
    progress: Progress,
}

#[derive(Serialize)]
pub struct Status {
    enabled: bool,
    accounts: Vec<AccountStatus>,
}

#[derive(Default)]
struct State {
    stores: HashMap<String, Arc<Store>>,
    phases: HashMap<String, Phase>,
    key: Option<String>,
    /// Counts removals, so a download already under way can't bring a copy back.
    removals: u64,
    nudged: bool,
}

struct Inner {
    directory: PathBuf,
    profile_key: String,
    gmail: GmailState,
    state: Mutex<State>,
    wake: Condvar,
}

#[derive(Clone)]
pub struct SavedMail(Arc<Inner>);

struct Account<'a> {
    gmail: &'a GmailState,
    id: &'a str,
}
impl sync::Mailbox for Account<'_> {
    fn read<R>(&self, work: impl FnMut(&mut pool::Session) -> Result<R>) -> Result<R> {
        pool::with_session(self.gmail, self.id, work)
    }
}

impl SavedMail {
    pub fn new(profile: &Path, gmail: GmailState) -> Self {
        let digest = Sha256::digest(profile.to_string_lossy().as_bytes());
        Self(Arc::new(Inner {
            directory: profile.join("mail-search"),
            profile_key: digest.iter().map(|b| format!("{b:02x}")).collect(),
            gmail,
            state: Mutex::default(),
            wake: Condvar::new(),
        }))
    }

    /// Keeps the copies up to date for as long as the app runs.
    pub fn start(&self) {
        let saved = self.clone();
        std::thread::spawn(move || loop {
            let wait = saved.round();
            let Ok(state) = saved.0.state.lock() else {
                return;
            };
            let Ok((mut state, _)) = saved
                .0
                .wake
                .wait_timeout_while(state, wait, |state| !state.nudged)
            else {
                return;
            };
            state.nudged = false;
        });
    }

    fn state(&self) -> Result<MutexGuard<'_, State>> {
        self.0.state.lock().map_err(|_| BUSY)
    }

    fn off_file(&self) -> PathBuf {
        self.0.directory.join("off")
    }

    pub fn enabled(&self) -> bool {
        !self.off_file().exists()
    }

    fn file(&self, account: &str) -> PathBuf {
        self.0.directory.join(format!("{account}.db"))
    }

    fn key(&self, state: &mut State) -> Result<String> {
        if let Some(key) = &state.key {
            return Ok(key.clone());
        }
        let entry = Entry::new("com.inlark.mail-search", &self.0.profile_key).map_err(|_| BUSY)?;
        let key = match entry.get_password() {
            Ok(key) if key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit()) => key,
            // Without the key an existing copy can't be read, so a new one replaces both.
            Ok(_) | Err(keyring::Error::NoEntry) => {
                let mut bytes = [0u8; 32];
                getrandom::fill(&mut bytes).map_err(|_| BUSY)?;
                let key: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
                entry.set_password(&key).map_err(|_| BUSY)?;
                key
            }
            Err(_) => return Err(BUSY),
        };
        state.key = Some(key.clone());
        Ok(key)
    }

    /// The account's copy. Only opened for accounts that are signed in.
    fn store(&self, account: &str) -> Result<Arc<Store>> {
        super::require_account(&self.0.gmail, account)?;
        if !self.enabled() {
            return Err(OFF);
        }
        let mut state = self.state()?;
        if let Some(store) = state.stores.get(account) {
            return Ok(store.clone());
        }
        fs::create_dir_all(&self.0.directory).map_err(|_| BUSY)?;
        let key = self.key(&mut state)?;
        let store = Arc::new(Store::open(self.file(account), &key)?);
        state.stores.insert(account.to_owned(), store.clone());
        Ok(store)
    }

    fn set_phase(&self, account: &str, phase: Phase) {
        if let Ok(mut state) = self.state() {
            state.phases.insert(account.to_owned(), phase);
        }
    }

    /// Gives every account a turn. Returns how long to wait before the next round.
    fn round(&self) -> Duration {
        if !self.enabled() {
            return LOOK_EVERY;
        }
        // An account that isn't remembered leaves nothing behind when the app closes.
        let accounts = super::connection::remembered(&self.0.gmail);
        if accounts.is_empty() {
            return LOOK_FOR_ACCOUNTS;
        }
        let mut more = false;
        for account in accounts {
            let (phase, problem) = self.turn(&account);
            more |= phase == Phase::Working;
            self.log(&account, phase, problem);
            self.set_phase(&account, phase);
        }
        if more {
            REST
        } else {
            LOOK_EVERY
        }
    }

    /// Notes how the copy is doing, and nothing while there is nothing new to say.
    fn log(&self, account: &str, phase: Phase, problem: Option<&'static str>) {
        let before = self
            .state()
            .ok()
            .and_then(|state| state.phases.get(account).copied());
        let event = |state| Event::new("search_copy", state).account(account);
        let progress = || {
            self.store(account)
                .and_then(|store| store.progress())
                .unwrap_or_default()
        };
        event_log::add(match phase {
            Phase::Working => {
                let Progress {
                    saved, remaining, ..
                } = progress();
                event(Outcome::Done)
                    .routine()
                    .detail(format!("{saved} emails saved, {remaining} unfinished"))
            }
            Phase::Waiting => event(Outcome::Failed).because(problem.unwrap_or(BUSY)),
            _ if before == Some(phase) => return,
            Phase::Ready => event(Outcome::Done)
                .detail(format!("Up to date, {} emails saved", progress().saved)),
            Phase::Limited => {
                event(Outcome::Noted).detail("Reached today’s download limit. Continues tomorrow")
            }
            Phase::DiskFull => event(Outcome::Failed)
                .because("Paused, because less than 3 GB of disk space is free."),
            Phase::Unavailable => event(Outcome::Failed).because(problem.unwrap_or(BUSY)),
        });
    }

    fn turn(&self, account: &str) -> (Phase, Option<&'static str>) {
        let Ok(removals) = self.state().map(|state| state.removals) else {
            return (Phase::Unavailable, None);
        };
        let store = match self.store(account) {
            Ok(store) => store,
            Err(problem) => return (Phase::Unavailable, Some(problem)),
        };
        if free_space(&self.0.directory).is_some_and(|free| free < FREE_SPACE) {
            return (Phase::DiskFull, None);
        }
        let stop = || {
            self.state()
                .map_or(true, |state| state.removals != removals)
        };
        let mailbox = Account {
            gmail: &self.0.gmail,
            id: account,
        };
        let pace = sync::Pace {
            now: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |time| time.as_secs() as i64),
            rest: REST,
            stop: &stop,
        };
        match sync::turn(&mailbox, &store, &pace) {
            Ok(Turn::Done) => (Phase::Ready, None),
            Ok(Turn::More | Turn::Stopped) => (Phase::Working, None),
            Ok(Turn::Limited) => (Phase::Limited, None),
            Err(problem) => (Phase::Waiting, Some(problem)),
        }
    }

    /// Looks for changes now, such as after moving mail.
    pub fn nudge(&self) {
        if let Ok(mut state) = self.state() {
            state.nudged = true;
        }
        self.0.wake.notify_all();
    }

    pub fn search(
        &self,
        account: &str,
        search: &Search,
        position: u64,
        limit: usize,
    ) -> Result<SavedPage> {
        self.store(account)?.search(search, position, limit)
    }

    /// The saved text of an email found by searching.
    pub fn text(&self, account: &str, email_id: &str) -> Result<Option<String>> {
        let (folder, _, validity, uid) = email_location(email_id)?;
        self.store(account)?.text(folder, validity, uid)
    }

    /// Repeats a confirmed change here. Only an email from All Mail can be recognized, which is
    /// where search results come from. The next look at Gmail catches the rest.
    pub fn changed(&self, account: &str, email_id: &str, conversation: bool, change: Change) {
        let saved = self.enabled().then(|| self.store(account).ok()).flatten();
        if let (Some(store), Ok((folder, _, validity, uid))) = (saved, email_location(email_id)) {
            if store.is_from(folder, validity) {
                let _ = store.changed(uid, conversation, change);
            }
        }
        self.nudge();
    }

    pub fn status(&self) -> Result<Status> {
        let enabled = self.enabled();
        let mut accounts = Vec::new();
        if enabled {
            for account in super::connection::remembered(&self.0.gmail) {
                let phase = self.state()?.phases.get(&account).copied();
                let progress = self.store(&account).and_then(|store| store.progress());
                accounts.push(AccountStatus {
                    account_id: account,
                    phase: if progress.is_ok() {
                        phase.unwrap_or_default()
                    } else {
                        Phase::Unavailable
                    },
                    progress: progress.unwrap_or_default(),
                });
            }
        }
        Ok(Status { enabled, accounts })
    }

    /// Turning it off deletes every copy.
    pub fn set_enabled(&self, enabled: bool) -> Result<()> {
        const ERROR: &str = "That setting couldn’t be saved.";
        if enabled {
            match fs::remove_file(self.off_file()) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(ERROR),
                _ => {}
            }
        } else {
            fs::create_dir_all(&self.0.directory).map_err(|_| ERROR)?;
            fs::write(self.off_file(), "").map_err(|_| ERROR)?;
            self.forget(None)?;
        }
        self.nudge();
        Ok(())
    }

    /// Deletes one account's copy, or every copy.
    pub fn forget(&self, account: Option<&str>) -> Result<()> {
        let mut state = self.state()?;
        state.removals += 1;
        let gone: Vec<_> = match account {
            Some(account) => state.stores.remove(account).into_iter().collect(),
            None => state.stores.drain().map(|(_, store)| store).collect(),
        };
        for store in gone {
            store.destroy();
        }
        match account {
            Some(account) => {
                state.phases.remove(account);
                store::remove_files(&self.file(account));
            }
            None => {
                state.phases.clear();
                for entry in fs::read_dir(&self.0.directory)
                    .into_iter()
                    .flatten()
                    .flatten()
                {
                    if entry.path().extension().is_some_and(|kind| kind == "db") {
                        store::remove_files(&entry.path());
                    }
                }
            }
        }
        Ok(())
    }
}

/// Free space where the copies are kept, when the system says.
fn free_space(directory: &Path) -> Option<u64> {
    let disks = sysinfo::Disks::new_with_refreshed_list().ok()?;
    disks
        .iter()
        .filter(|disk| directory.starts_with(disk.mount_point()))
        .max_by_key(|disk| disk.mount_point().as_os_str().len())
        .map(|disk| disk.available_space())
}

#[cfg(test)]
mod tests;
