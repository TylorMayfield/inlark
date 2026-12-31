use crate::spotify::{self, Action, Installed, Player};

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
