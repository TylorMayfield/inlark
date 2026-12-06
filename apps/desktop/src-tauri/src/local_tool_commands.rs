use crate::{
    codex_hook::CodexHook,
    local_tools::{self, ActionResult, Tool, ToolStatus},
};
use std::sync::{Arc, RwLock};
use tauri::State;

pub(crate) static OPERATION: RwLock<()> = RwLock::new(());

#[tauri::command]
pub async fn local_tools_status(updates: bool) -> Result<Vec<ToolStatus>, &'static str> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OPERATION
            .try_read()
            .map_err(|_| "Wait for the current tool operation to finish.")?;
        Ok(vec![
            local_tools::status(Tool::Git, updates),
            local_tools::status(Tool::Codex, updates),
            local_tools::status(Tool::Docker, updates),
        ])
    })
    .await
    .map_err(|_| "Could not check your local tools.")?
}

#[tauri::command]
pub async fn local_tool_manage(
    state: State<'_, Arc<CodexHook>>,
    tool: Tool,
) -> Result<ActionResult, &'static str> {
    let codex = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OPERATION
            .try_write()
            .map_err(|_| "Wait for the current tool operation to finish.")?;
        // Do not replace Codex while the command bar is using it.
        let _codex_guard = if tool == Tool::Codex {
            Some(codex.lock()?)
        } else {
            None
        };
        local_tools::manage(tool)
    })
    .await
    .map_err(|_| "Could not finish the tool installation.")?
}
