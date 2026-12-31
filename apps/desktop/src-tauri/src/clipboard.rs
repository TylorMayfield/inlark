//! Puts formatted text on the clipboard. A web view would rewrite the HTML on its way there and add
//! a colour and font to every paragraph, which other apps then keep.
use arboard::Clipboard;
use std::sync::Mutex;

/// Kept open because on Linux the text is gone once its owner is.
static CLIPBOARD: Mutex<Option<Clipboard>> = Mutex::new(None);

fn copy(html: String, text: String) -> Result<(), arboard::Error> {
    let mut held = CLIPBOARD.lock().unwrap_or_else(|held| held.into_inner());
    let clipboard = match held.take() {
        Some(open) => open,
        None => Clipboard::new()?,
    };
    held.insert(clipboard).set().html(html, Some(text))
}

#[tauri::command]
pub async fn copy_formatted(html: String, text: String) -> Result<(), &'static str> {
    tauri::async_runtime::spawn_blocking(move || copy(html, text))
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or("Could not copy this.")
}
