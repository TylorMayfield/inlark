use crate::storage::{Folder, Locations, Progress, Storage};
use std::sync::Arc;
use tauri::State;

type Service<'a> = State<'a, Arc<Storage>>;

#[tauri::command]
pub async fn storage_locations(storage: Service<'_>) -> Result<Locations, String> {
    let storage = storage.inner().clone();
    tauri::async_runtime::spawn_blocking(move || storage.locations())
        .await
        .map_err(|_| "Couldn’t read your drives.".into())
}

#[tauri::command]
pub async fn storage_scan_start(storage: Service<'_>, path: String) -> Result<Progress, String> {
    let storage = storage.inner().clone();
    tauri::async_runtime::spawn_blocking(move || storage.start(path))
        .await
        .map_err(|_| "Couldn’t start the scan.")?
}

#[tauri::command]
pub fn storage_scan_status(storage: Service<'_>, scan_id: u64) -> Result<Progress, String> {
    storage.status(scan_id)
}

#[tauri::command]
pub fn storage_scan_cancel(storage: Service<'_>, scan_id: u64) -> Result<(), String> {
    storage.cancel(scan_id)
}

#[tauri::command]
pub async fn storage_folder(
    storage: Service<'_>,
    scan_id: u64,
    entry_id: usize,
    offset: usize,
) -> Result<Folder, String> {
    let storage = storage.inner().clone();
    tauri::async_runtime::spawn_blocking(move || storage.folder(scan_id, entry_id, offset))
        .await
        .map_err(|_| "Couldn’t read the scan.")?
}

#[tauri::command]
pub async fn storage_reveal(
    storage: Service<'_>,
    scan_id: u64,
    entry_id: usize,
) -> Result<(), String> {
    let storage = storage.inner().clone();
    tauri::async_runtime::spawn_blocking(move || storage.reveal(scan_id, entry_id))
        .await
        .map_err(|_| "Couldn’t open your file manager.")?
}

#[tauri::command]
pub async fn storage_trash(
    storage: Service<'_>,
    scan_id: u64,
    entry_id: usize,
) -> Result<(), String> {
    let storage = storage.inner().clone();
    tauri::async_runtime::spawn_blocking(move || storage.trash(scan_id, entry_id))
        .await
        .map_err(|_| "Couldn’t move that item to Trash.")?
}
