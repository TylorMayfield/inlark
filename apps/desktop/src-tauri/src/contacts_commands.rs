use crate::contacts::{self, Book, Contact, Store};
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub async fn contacts_list(store: State<'_, Store>) -> Result<Book, &'static str> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.load())
        .await
        .map_err(|_| "Could not load your local contacts.")?
}

#[tauri::command]
pub async fn contacts_save(
    store: State<'_, Store>,
    expected_revision: u32,
    contacts: Vec<Contact>,
) -> Result<Book, &'static str> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.save(expected_revision, contacts))
        .await
        .map_err(|_| "Could not save your local contacts.")?
}

#[tauri::command]
pub async fn contacts_export(
    app: AppHandle,
    format: String,
    content: String,
) -> Result<String, &'static str> {
    let dir = app
        .path()
        .download_dir()
        .map_err(|_| "The Downloads folder is unavailable.")?;
    tauri::async_runtime::spawn_blocking(move || {
        contacts::export_in(&dir, &format, &content).map(|path| path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|_| "Could not finish the contacts export.")?
}
