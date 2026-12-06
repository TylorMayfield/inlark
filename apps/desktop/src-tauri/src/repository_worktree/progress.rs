use serde::Serialize;
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CloneStage {
    Receiving,
    Resolving,
    Checkout,
    Finalizing,
}

/// Only structured counters cross IPC; no credentials, remote output or file paths.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloneProgress {
    pub stage: CloneStage,
    pub completed: usize,
    pub total: usize,
    pub received_bytes: usize,
}

impl CloneProgress {
    pub(super) fn finalizing() -> Self {
        Self {
            stage: CloneStage::Finalizing,
            completed: 0,
            total: 0,
            received_bytes: 0,
        }
    }
}

pub(super) struct Reporter<'a> {
    receive: &'a (dyn Fn(CloneProgress) + Send + Sync),
    last: Option<(CloneStage, usize, bool)>,
    last_sent: Instant,
}

impl<'a> Reporter<'a> {
    pub(super) fn new(receive: &'a (dyn Fn(CloneProgress) + Send + Sync)) -> Self {
        Self {
            receive,
            last: None,
            last_sent: Instant::now(),
        }
    }

    pub(super) fn report(&mut self, progress: CloneProgress) {
        // Phase/percentage changes are immediate. Refresh counters during long
        // percentage points at most ten times a second.
        let percent = progress.completed.saturating_mul(100) / progress.total.max(1);
        let key = (progress.stage, percent.min(100), progress.total > 0);
        if self.last != Some(key) || self.last_sent.elapsed() >= Duration::from_millis(100) {
            self.last = Some(key);
            self.last_sent = Instant::now();
            (self.receive)(progress);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn reports_known_totals_and_refreshes_bytes_without_flooding_ipc() {
        let events = Mutex::new(Vec::new());
        let receive = |event| events.lock().unwrap().push(event);
        let mut reporter = Reporter::new(&receive);
        let mut progress = CloneProgress {
            stage: CloneStage::Receiving,
            completed: 0,
            total: 0,
            received_bytes: 0,
        };
        reporter.report(progress.clone());
        progress.total = 1000;
        reporter.report(progress.clone()); // Known total at 0% must appear.
        assert_eq!(events.lock().unwrap().len(), 2);
        progress.received_bytes = 100;
        reporter.report(progress.clone());
        assert_eq!(events.lock().unwrap().len(), 2);
        reporter.last_sent -= Duration::from_millis(100);
        reporter.report(progress.clone());
        assert_eq!(events.lock().unwrap().last().unwrap().received_bytes, 100);
        assert_eq!(events.lock().unwrap().len(), 3);
        progress.stage = CloneStage::Checkout;
        reporter.report(progress);
        assert_eq!(events.lock().unwrap().len(), 4);
    }
}
