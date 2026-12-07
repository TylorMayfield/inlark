use crate::docker::{self, ContainerAction, Overview};

async fn alongside<T: Send + 'static>(
    exclusive: bool,
    job: impl FnOnce() -> Result<T, &'static str> + Send + 'static,
) -> Result<T, &'static str> {
    tauri::async_runtime::spawn_blocking(move || {
        if exclusive {
            let _guard = crate::local_tool_commands::OPERATION
                .try_write()
                .map_err(|_| "A tool operation is in progress. Try again in a moment.")?;
            job()
        } else {
            let _guard = crate::local_tool_commands::OPERATION
                .try_read()
                .map_err(|_| "A tool installation is in progress. Try again in a moment.")?;
            job()
        }
    })
    .await
    .map_err(|_| "The Docker operation could not finish.")?
}

#[tauri::command]
pub async fn docker_overview() -> Result<Overview, &'static str> {
    // Status checks must remain available while another tool is being managed.
    tauri::async_runtime::spawn_blocking(docker::overview)
        .await
        .map_err(|_| "Could not check Docker status.")?
}

#[tauri::command]
pub async fn docker_container_action(
    context: String,
    id: String,
    action: ContainerAction,
) -> Result<(), &'static str> {
    alongside(true, move || docker::action(&context, &id, action)).await
}

#[tauri::command]
pub async fn docker_container_logs(context: String, id: String) -> Result<String, &'static str> {
    alongside(false, move || docker::logs(&context, &id)).await
}

#[tauri::command]
pub async fn docker_open_desktop() -> Result<(), &'static str> {
    // Launching the app does not modify an installed tool.
    tauri::async_runtime::spawn_blocking(docker::open_desktop)
        .await
        .map_err(|_| "Could not open Docker Desktop.")?
}

#[tauri::command]
pub async fn docker_resources(context: String) -> Result<docker::storage::Resources, &'static str> {
    alongside(false, move || docker::storage::resources(&context)).await
}

#[tauri::command]
pub async fn docker_remove(
    context: String,
    targets: Vec<docker::storage::Target>,
) -> Result<docker::storage::RemovalResult, &'static str> {
    alongside(true, move || docker::storage::remove(&context, targets)).await
}
