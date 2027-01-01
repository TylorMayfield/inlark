use crate::spotify::{self, Action, Installed, Player};
use inlark_tauri_preview::spotify_library::{Account, Error, Item, Library, List, Section};
use std::sync::Arc;
use tauri::State;

async fn aside<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, &'static str> + Send + 'static,
) -> Result<T, &'static str> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| "Couldn’t reach Spotify.")?
}

/// Whether there is a Spotify to control. Asks macOS for no permission.
#[tauri::command]
pub async fn spotify_installed() -> Result<Installed, &'static str> {
    aside(spotify::installed).await
}

#[tauri::command]
pub async fn spotify_player() -> Result<Player, &'static str> {
    aside(|| spotify::player(None)).await
}

#[tauri::command]
pub async fn spotify_control(action: Action) -> Result<Player, &'static str> {
    aside(move || spotify::player(Some(action))).await
}

#[tauri::command]
pub async fn spotify_permissions() -> Result<(), &'static str> {
    aside(spotify::open_permissions).await
}

#[tauri::command]
pub async fn spotify_play(uri: String, context: Option<String>) -> Result<Player, &'static str> {
    aside(move || spotify::play(&uri, context.as_deref())).await
}

type Spotify<'a> = State<'a, Arc<Library>>;

async fn library<T: Send + 'static>(
    spotify: Spotify<'_>,
    work: impl FnOnce(&Library) -> Result<T, Error> + Send + 'static,
) -> Result<T, Error> {
    let spotify = spotify.inner().clone();
    tauri::async_runtime::spawn_blocking(move || work(&spotify))
        .await
        .map_err(|_| Error::other("Spotify stopped responding. Try again."))?
}

#[tauri::command]
pub async fn spotify_account(spotify: Spotify<'_>) -> Result<Account, Error> {
    library(spotify, |spotify| spotify.account()).await
}

/// Without a client ID, signs in again with the one already saved.
#[tauri::command]
pub async fn spotify_connect(
    spotify: Spotify<'_>,
    client_id: Option<String>,
) -> Result<Account, Error> {
    library(spotify, move |spotify| {
        spotify.connect(client_id.as_deref())
    })
    .await
}

#[tauri::command]
pub fn spotify_connect_cancel(spotify: Spotify<'_>) {
    spotify.cancel();
}

#[tauri::command]
pub async fn spotify_disconnect(spotify: Spotify<'_>) -> Result<(), Error> {
    library(spotify, |spotify| spotify.disconnect()).await
}

#[tauri::command]
pub async fn spotify_list(spotify: Spotify<'_>, list: List) -> Result<Vec<Item>, Error> {
    library(spotify, move |spotify| spotify.list(list)).await
}

#[tauri::command]
pub async fn spotify_search(spotify: Spotify<'_>, text: String) -> Result<Vec<Section>, Error> {
    library(spotify, move |spotify| spotify.search(&text)).await
}

/// The newest episodes of a podcast.
#[tauri::command]
pub async fn spotify_episodes(spotify: Spotify<'_>, show: String) -> Result<Vec<Item>, Error> {
    library(spotify, move |spotify| spotify.episodes(&show)).await
}
