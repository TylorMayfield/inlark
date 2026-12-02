use crate::calendar_feeds::{download, FeedDisplay, FeedStore};
use tauri::State;

#[tauri::command]
pub async fn calendar_feeds_list(
    store: State<'_, FeedStore>,
) -> Result<Vec<FeedDisplay>, &'static str> {
    store.list()
}

#[tauri::command]
pub async fn calendar_feeds_add(
    store: State<'_, FeedStore>,
    name: String,
    link: String,
) -> Result<FeedDisplay, &'static str> {
    store.add(&name, &link)
}

#[tauri::command]
pub async fn calendar_feeds_remove(
    store: State<'_, FeedStore>,
    id: String,
) -> Result<(), &'static str> {
    store.remove(&id)
}

#[tauri::command]
pub async fn calendar_feeds_refresh(
    store: State<'_, FeedStore>,
    id: String,
) -> Result<String, &'static str> {
    let url = store.url(&id)?;
    download(url).await
}
