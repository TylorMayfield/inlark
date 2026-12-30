//! Native adapters for Zephyr. All HTTP and credential store work stays off the UI thread.
use inlark_tauri_preview::{
    jira::{Error, Result},
    zephyr::{
        Connected, CycleList, CycleTests, EntryDetail, Library, Project, StepChange, TestDetail,
        TestList, ZephyrState,
    },
};
use std::sync::Arc;
use tauri::State;

type Zephyr<'a> = State<'a, Arc<ZephyrState>>;

async fn run<T: Send + 'static>(
    zephyr: Zephyr<'_>,
    work: impl FnOnce(&ZephyrState) -> Result<T> + Send + 'static,
) -> Result<T> {
    let zephyr = zephyr.inner().clone();
    tauri::async_runtime::spawn_blocking(move || work(&zephyr))
        .await
        .map_err(|_| Error::other("Zephyr stopped responding. Try again."))?
}

#[tauri::command]
pub async fn zephyr_status(zephyr: Zephyr<'_>) -> Result<Option<Connected>> {
    run(zephyr, |zephyr| zephyr.status()).await
}

#[tauri::command]
pub async fn zephyr_connect(zephyr: Zephyr<'_>, token: String) -> Result<Connected> {
    run(zephyr, move |zephyr| zephyr.connect(&token)).await
}

#[tauri::command]
pub async fn zephyr_disconnect(zephyr: Zephyr<'_>) -> Result<()> {
    run(zephyr, |zephyr| zephyr.disconnect()).await
}

#[tauri::command]
pub async fn zephyr_projects(zephyr: Zephyr<'_>) -> Result<Vec<Project>> {
    run(zephyr, |zephyr| zephyr.projects()).await
}

#[tauri::command]
pub async fn zephyr_mine(zephyr: Zephyr<'_>, projects: Vec<String>) -> Result<TestList> {
    run(zephyr, move |zephyr| zephyr.mine(&projects)).await
}

#[tauri::command]
pub async fn zephyr_cycles(zephyr: Zephyr<'_>, projects: Vec<String>) -> Result<CycleList> {
    run(zephyr, move |zephyr| zephyr.cycles(&projects)).await
}

#[tauri::command]
pub async fn zephyr_cycle(zephyr: Zephyr<'_>, key: String) -> Result<CycleTests> {
    run(zephyr, move |zephyr| zephyr.cycle(&key)).await
}

#[tauri::command]
pub async fn zephyr_library(zephyr: Zephyr<'_>, projects: Vec<String>) -> Result<Library> {
    run(zephyr, move |zephyr| zephyr.library(&projects)).await
}

#[tauri::command]
pub async fn zephyr_case(zephyr: Zephyr<'_>, key: String) -> Result<EntryDetail> {
    run(zephyr, move |zephyr| zephyr.entry(&key)).await
}

#[tauri::command]
pub async fn zephyr_test(zephyr: Zephyr<'_>, id: String) -> Result<TestDetail> {
    run(zephyr, move |zephyr| zephyr.test(&id)).await
}

#[tauri::command]
pub async fn zephyr_result(zephyr: Zephyr<'_>, id: String, status: u64) -> Result<TestDetail> {
    run(zephyr, move |zephyr| zephyr.set_result(&id, status)).await
}

#[tauri::command]
pub async fn zephyr_comment(zephyr: Zephyr<'_>, id: String, text: String) -> Result<TestDetail> {
    run(zephyr, move |zephyr| zephyr.set_comment(&id, &text)).await
}

#[tauri::command]
pub async fn zephyr_steps(
    zephyr: Zephyr<'_>,
    id: String,
    changes: Vec<StepChange>,
) -> Result<TestDetail> {
    run(zephyr, move |zephyr| zephyr.set_steps(&id, &changes)).await
}
