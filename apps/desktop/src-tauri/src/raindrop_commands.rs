//! Native adapters for Raindrop. All HTTP and credential store work stays off the UI thread.
use inlark_tauri_preview::{
    jira::{Error, Result},
    raindrop::{
        Account, Added, Bookmark, BookmarkChange, BookmarkList, BookmarkQuery, Collection,
        RaindropState, Shelf,
    },
};
use std::sync::Arc;
use tauri::State;

type Raindrop<'a> = State<'a, Arc<RaindropState>>;

async fn run<T: Send + 'static>(
    raindrop: Raindrop<'_>,
    work: impl FnOnce(&RaindropState) -> Result<T> + Send + 'static,
) -> Result<T> {
    let raindrop = raindrop.inner().clone();
    tauri::async_runtime::spawn_blocking(move || work(&raindrop))
        .await
        .map_err(|_| Error::other("Raindrop stopped responding. Try again."))?
}

#[tauri::command]
pub async fn raindrop_status(raindrop: Raindrop<'_>) -> Result<Option<Account>> {
    run(raindrop, |raindrop| raindrop.status()).await
}

#[tauri::command]
pub async fn raindrop_connect(raindrop: Raindrop<'_>, token: String) -> Result<Account> {
    run(raindrop, move |raindrop| raindrop.connect(&token)).await
}

#[tauri::command]
pub async fn raindrop_disconnect(raindrop: Raindrop<'_>) -> Result<()> {
    run(raindrop, |raindrop| raindrop.disconnect()).await
}

#[tauri::command]
pub async fn raindrop_shelf(raindrop: Raindrop<'_>) -> Result<Shelf> {
    run(raindrop, |raindrop| raindrop.shelf()).await
}

#[tauri::command]
pub async fn raindrop_list(raindrop: Raindrop<'_>, query: BookmarkQuery) -> Result<BookmarkList> {
    run(raindrop, move |raindrop| raindrop.list(&query)).await
}

#[tauri::command]
pub async fn raindrop_add(
    raindrop: Raindrop<'_>,
    link: String,
    collection: Option<i64>,
    tags: Vec<String>,
) -> Result<Added> {
    run(raindrop, move |raindrop| {
        raindrop.add(&link, collection, &tags)
    })
    .await
}

#[tauri::command]
pub async fn raindrop_change(
    raindrop: Raindrop<'_>,
    id: i64,
    change: BookmarkChange,
) -> Result<Bookmark> {
    run(raindrop, move |raindrop| raindrop.change(id, &change)).await
}

#[tauri::command]
pub async fn raindrop_trash(raindrop: Raindrop<'_>, id: i64) -> Result<()> {
    run(raindrop, move |raindrop| raindrop.trash(id)).await
}

#[tauri::command]
pub async fn raindrop_remove(raindrop: Raindrop<'_>, id: i64) -> Result<()> {
    run(raindrop, move |raindrop| raindrop.remove(id)).await
}

#[tauri::command]
pub async fn raindrop_create_collection(
    raindrop: Raindrop<'_>,
    title: String,
) -> Result<Collection> {
    run(raindrop, move |raindrop| raindrop.create_collection(&title)).await
}
