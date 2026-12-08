//! A couple of signed-in Gmail IMAP sessions kept per account, so reads skip the
//! TCP, TLS and sign-in handshake on every page change.
//!
//! A borrowed session belongs to one request until it is returned; requests that
//! find no idle session open their own. Each request opens (EXAMINE) whatever
//! folder it needs, so nothing depends on what a previous borrower selected.
use super::connection::{transient_imap_error, CredentialsOnly, GmailState, SessionSlot};
use super::{Result, TIMEOUT};
use std::{
    io::{Read, Write},
    net::TcpStream,
    sync::{Arc, Mutex, Weak},
    time::{Duration, Instant},
};

/// Idle sessions kept per account. Enough for a page load overlapping an open message.
const MAX_IDLE: usize = 2;
/// Gmail drops idle connections after about 30 minutes; close ours well before that.
const IDLE_LIMIT: Duration = Duration::from_secs(5 * 60);
/// A session idle for longer is checked with NOOP before it is reused.
const PROBE_AFTER: Duration = Duration::from_secs(60);
/// A probe of a silently dropped connection must not hold a request for the full timeout.
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
/// Sign in again now and then, so a session never outlives what its sign-in allowed
/// (a Google access token lasts an hour).
const MAX_AGE: Duration = Duration::from_secs(30 * 60);
const REAP_EVERY: Duration = Duration::from_secs(30);

const REFUSED: &str =
    "Gmail ended the connection to this account. Reconnect the account if this continues.";

pub(super) trait ReadWrite: Read + Write + Send {}
impl<T: Read + Write + Send> ReadWrite for T {}
pub(super) type Session = imap::Session<Box<dyn ReadWrite>>;

pub(super) struct Conn {
    session: Session,
    /// The underlying socket, to shorten read timeouts while probing.
    socket: Option<TcpStream>,
    opened: Instant,
}

impl Conn {
    pub(super) fn new(session: Session, socket: Option<TcpStream>) -> Self {
        Self {
            session,
            socket,
            opened: Instant::now(),
        }
    }

    fn read_timeout(&self, timeout: Duration) {
        if let Some(socket) = &self.socket {
            let _ = socket.set_read_timeout(Some(timeout));
        }
    }

    /// Whether the connection still answers; the error says why it does not.
    fn probe(&mut self) -> std::result::Result<(), imap::error::Error> {
        self.read_timeout(PROBE_TIMEOUT);
        let result = self.session.noop();
        self.read_timeout(TIMEOUT);
        result
    }
}

struct Idle {
    conn: Conn,
    owner: Arc<CredentialsOnly>,
    generation: u64,
    since: Instant,
}

#[derive(Default)]
pub(super) struct Pool {
    idle: Vec<Idle>,
    reaping: bool,
}

#[cfg(test)]
impl Pool {
    pub(super) fn idle_count(&self, account: &str) -> usize {
        self.idle
            .iter()
            .filter(|idle| idle.owner.account_id == account)
            .count()
    }

    /// Pretend every idle session was returned `by` earlier.
    pub(super) fn age(&mut self, by: Duration) {
        for idle in &mut self.idle {
            idle.since = idle.since.checked_sub(by).unwrap();
            idle.conn.opened = idle.conn.opened.checked_sub(by).unwrap();
        }
    }
}

/// Run a read on a pooled session for `account`, reconnecting once if a reused
/// session turns out to be dead. `work` may run twice, so it must only read.
pub(super) fn with_session<R>(
    state: &GmailState,
    account: &str,
    work: impl FnMut(&mut Session) -> Result<R>,
) -> Result<R> {
    run(state, account, super::connection::pooled_session, work)
}

pub(super) fn run<R>(
    state: &GmailState,
    account: &str,
    mut connect: impl FnMut(&CredentialsOnly) -> Result<Conn>,
    mut work: impl FnMut(&mut Session) -> Result<R>,
) -> Result<R> {
    let (owner, generation, idle) = checkout(state, account)?;
    if let Some((mut conn, idle_for)) = idle {
        // A long-idle session may have been dropped by Gmail or the network.
        let checked = if idle_for < PROBE_AFTER {
            Ok(())
        } else {
            conn.probe()
        };
        match checked {
            // Gmail refused the account itself; signing in again would not help.
            Err(refused) if !transient_imap_error(&refused) => {
                close(vec![conn]);
                return Err(REFUSED);
            }
            Err(_) => close(vec![conn]),
            Ok(()) => match work(&mut conn.session) {
                Ok(value) => {
                    checkin(state, conn, owner, generation);
                    return Ok(value);
                }
                Err(error) => match conn.probe() {
                    // The connection is fine, so the failure is the answer.
                    Ok(()) => {
                        checkin(state, conn, owner, generation);
                        return Err(error);
                    }
                    Err(dead) if !transient_imap_error(&dead) => {
                        close(vec![conn]);
                        return Err(error);
                    }
                    // The connection died under the request: retry once on a new one.
                    // A fresh sign-in reports any rejection of the account itself.
                    Err(_) => close(vec![conn]),
                },
            },
        }
    }
    let mut conn = connect(&owner)?;
    let result = work(&mut conn.session);
    if result.is_ok() || conn.probe().is_ok() {
        checkin(state, conn, owner, generation);
    } else {
        close(vec![conn]);
    }
    result
}

/// The credentials and generation a request runs under, and an idle session with how long it waited.
type Checkout = (Arc<CredentialsOnly>, u64, Option<(Conn, Duration)>);

fn checkout(state: &GmailState, account: &str) -> Result<Checkout> {
    let now = Instant::now();
    let mut slot = state
        .0
        .lock()
        .map_err(|_| "The Gmail session is unavailable.")?;
    let owner = slot
        .credentials
        .get(account)
        .cloned()
        .ok_or("This Gmail account is not connected.")?;
    let generation = slot.generation;
    let gone = prune(&mut slot, now);
    // The most recently returned session is the least likely to have gone stale.
    let idle = slot
        .pool
        .idle
        .iter()
        .rposition(|idle| idle.owner.account_id == account)
        .map(|at| {
            let idle = slot.pool.idle.remove(at);
            (idle.conn, now.saturating_duration_since(idle.since))
        });
    drop(slot);
    close(gone);
    Ok((owner, generation, idle))
}

fn checkin(state: &GmailState, mut conn: Conn, owner: Arc<CredentialsOnly>, generation: u64) {
    // Untagged updates are not read between requests; do not let them pile up.
    drop(conn.session.take_all_unsolicited());
    let now = Instant::now();
    let Ok(mut slot) = state.0.lock() else {
        return close(vec![conn]);
    };
    let mut gone = prune(&mut slot, now);
    let held = slot
        .pool
        .idle
        .iter()
        .filter(|idle| idle.owner.account_id == owner.account_id)
        .count();
    if current(&slot, &owner, generation) && held < MAX_IDLE {
        slot.pool.idle.push(Idle {
            conn,
            owner,
            generation,
            since: now,
        });
        if !slot.pool.reaping {
            slot.pool.reaping = true;
            let weak = Arc::downgrade(&state.0);
            std::thread::spawn(move || reap(weak));
        }
    } else {
        gone.push(conn);
    }
    drop(slot);
    close(gone);
}

/// A session may only be reused while its account is signed in with the same
/// credentials and nothing has connected or disconnected since it was opened.
fn current(slot: &SessionSlot, owner: &Arc<CredentialsOnly>, generation: u64) -> bool {
    slot.generation == generation
        && slot
            .credentials
            .get(&owner.account_id)
            .is_some_and(|credentials| Arc::ptr_eq(credentials, owner))
}

fn prune(slot: &mut SessionSlot, now: Instant) -> Vec<Conn> {
    let idle = std::mem::take(&mut slot.pool.idle);
    let (keep, gone): (Vec<_>, Vec<_>) = idle.into_iter().partition(|idle| {
        now.saturating_duration_since(idle.since) < IDLE_LIMIT
            && now.saturating_duration_since(idle.conn.opened) < MAX_AGE
            && current(slot, &idle.owner, idle.generation)
    });
    slot.pool.idle = keep;
    gone.into_iter().map(|idle| idle.conn).collect()
}

/// Close idle sessions for one account, or for every account when `account` is None.
pub(super) fn forget(slot: &mut SessionSlot, account: Option<&str>) {
    let idle = std::mem::take(&mut slot.pool.idle);
    let (gone, keep): (Vec<_>, Vec<_>) = idle
        .into_iter()
        .partition(|idle| account.is_none_or(|account| idle.owner.account_id == account));
    slot.pool.idle = keep;
    close(gone.into_iter().map(|idle| idle.conn).collect());
}

fn reap(slot: Weak<Mutex<SessionSlot>>) {
    loop {
        std::thread::sleep(REAP_EVERY);
        let Some(slot) = slot.upgrade() else {
            return;
        };
        let Ok(mut guard) = slot.lock() else {
            return;
        };
        let gone = prune(&mut guard, Instant::now());
        let empty = guard.pool.idle.is_empty();
        if empty {
            guard.pool.reaping = false;
        }
        drop(guard);
        close(gone);
        if empty {
            return;
        }
    }
}

/// Log out off the caller's thread: an unreachable server must not hold up a request.
fn close(conns: Vec<Conn>) {
    if conns.is_empty() {
        return;
    }
    std::thread::spawn(move || {
        for mut conn in conns {
            conn.read_timeout(PROBE_TIMEOUT);
            let _ = conn.session.logout();
        }
    });
}
