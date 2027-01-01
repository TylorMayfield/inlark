//! Settings → Activity log. The page reports the commands it ran; the rest comes from inside.
use inlark_tauri_preview::event_log::{self, Changes, Event};

const AT_ONCE: usize = 500;

#[tauri::command]
pub fn event_log_changes(after: u64) -> Option<Changes> {
    event_log::get().map(|log| log.changes(after))
}

#[tauri::command]
pub fn event_log_record(events: Vec<Event>) {
    for event in events.into_iter().take(AT_ONCE) {
        event_log::add(event);
    }
}

#[tauri::command]
pub fn event_log_clear() {
    if let Some(log) = event_log::get() {
        log.clear();
    }
}
