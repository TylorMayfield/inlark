use crate::{
    github::{Connection, GitHub, RepositoryPage, Result},
    repositories::{Repository, RepositoryReference},
};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn github_connection(state: State<'_, Arc<GitHub>>) -> Result<Option<Connection>> {
    state.connection().await
}

#[tauri::command]
pub async fn github_connect(state: State<'_, Arc<GitHub>>, token: String) -> Result<Connection> {
    state.connect(token).await
}

#[tauri::command]
pub async fn github_disconnect(state: State<'_, Arc<GitHub>>) -> Result<()> {
    state.disconnect().await
}

#[tauri::command]
pub async fn github_repositories(
    state: State<'_, Arc<GitHub>>,
    page: u32,
) -> Result<RepositoryPage> {
    state.repositories(page).await
}

#[tauri::command]
pub async fn github_repository(
    state: State<'_, Arc<GitHub>>,
    reference: RepositoryReference,
) -> Result<Repository> {
    state.repository(&reference).await
}
