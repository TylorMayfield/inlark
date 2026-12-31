//! Native adapters for notes. All disk and network work stays off the UI thread.
use inlark_tauri_preview::notes::{
    Added, BucketForm, Connected, Error, Match, NewPage, NotesState, OpenPage, Outcome, PageChange,
    PageInfo, Progress, Result, SavedPage,
};
use std::sync::Arc;
use tauri::{
    ipc::{Channel, InvokeBody, Request, Response},
    State,
};

type Notes<'a> = State<'a, Arc<NotesState>>;

async fn run<T: Send + 'static>(
    notes: Notes<'_>,
    work: impl FnOnce(&NotesState) -> Result<T> + Send + 'static,
) -> Result<T> {
    let notes = notes.inner().clone();
    tauri::async_runtime::spawn_blocking(move || work(&notes))
        .await
        .map_err(|_| Error::other("Notes stopped responding. Try again."))?
}

#[tauri::command]
pub async fn notes_list(notes: Notes<'_>) -> Result<Vec<PageInfo>> {
    run(notes, |notes| notes.store.list()).await
}

#[tauri::command]
pub async fn notes_read(notes: Notes<'_>, id: String) -> Result<OpenPage> {
    run(notes, move |notes| notes.store.read(&id)).await
}

#[tauri::command]
pub async fn notes_create(notes: Notes<'_>, page: NewPage) -> Result<PageInfo> {
    run(notes, move |notes| notes.store.create(page)).await
}

#[tauri::command]
pub async fn notes_save(
    notes: Notes<'_>,
    id: String,
    rev: String,
    change: PageChange,
) -> Result<SavedPage> {
    run(notes, move |notes| notes.store.save(&id, &rev, change)).await
}

#[tauri::command]
pub async fn notes_star(notes: Notes<'_>, id: String, starred: bool) -> Result<()> {
    run(notes, move |notes| notes.store.star(&id, starred)).await
}

#[tauri::command]
pub async fn notes_arrange(
    notes: Notes<'_>,
    id: String,
    parent: Option<String>,
    before: Option<String>,
) -> Result<()> {
    run(notes, move |notes| {
        notes
            .store
            .arrange(&id, parent.as_deref(), before.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn notes_trash(notes: Notes<'_>, id: String) -> Result<()> {
    run(notes, move |notes| notes.store.trash(&id)).await
}

#[tauri::command]
pub async fn notes_restore(notes: Notes<'_>, id: String) -> Result<()> {
    run(notes, move |notes| notes.store.restore(&id)).await
}

#[tauri::command]
pub async fn notes_remove(notes: Notes<'_>, id: String) -> Result<()> {
    run(notes, move |notes| notes.store.remove(&id)).await
}

#[tauri::command]
pub async fn notes_search(notes: Notes<'_>, query: String) -> Result<Vec<Match>> {
    run(notes, move |notes| notes.store.search(&query)).await
}

/// Where the pictures and videos are, for the addresses the page shows them from.
#[tauri::command]
pub async fn notes_files_folder(notes: Notes<'_>) -> Result<String> {
    Ok(notes.store.files_folder().to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn notes_file_begin(notes: Notes<'_>, name: String, length: u64) -> Result<String> {
    run(notes, move |notes| notes.store.begin(&name, length)).await
}

/// The part itself is the body of the message, so that a long video never becomes text.
#[tauri::command]
pub async fn notes_file_append(notes: Notes<'_>, request: Request<'_>) -> Result<()> {
    let failed = || Error::other("This file could not be added. Try again.");
    let id = request
        .headers()
        .get("x-file")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(failed)?
        .to_owned();
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        // Used when the webview can't send bytes.
        InvokeBody::Json(value) => {
            serde_json::from_value::<Vec<u8>>(value.clone()).map_err(|_| failed())?
        }
    };
    run(notes, move |notes| notes.store.append(&id, &bytes)).await
}

#[tauri::command]
pub async fn notes_file_finish(notes: Notes<'_>, id: String) -> Result<Added> {
    run(notes, move |notes| notes.store.finish(&id)).await
}

#[tauri::command]
pub async fn notes_file_cancel(notes: Notes<'_>, id: String) -> Result<()> {
    run(notes, move |notes| {
        notes.store.cancel(&id);
        Ok(())
    })
    .await
}

/// The bytes of a PDF, which inlark draws itself.
#[tauri::command]
pub async fn notes_file_read(notes: Notes<'_>, file: String) -> Result<Response> {
    run(notes, move |notes| notes.store.file_bytes(&file))
        .await
        .map(Response::new)
}

#[tauri::command]
pub async fn notes_file_open(notes: Notes<'_>, file: String) -> Result<()> {
    run(notes, move |notes| {
        let path = notes.store.file_path(&file)?;
        if !path.is_file() {
            return Err(Error::other("This file isn’t on this computer yet."));
        }
        open::that_detached(path).map_err(|_| Error::other("Could not open this file."))
    })
    .await
}

#[tauri::command]
pub async fn notes_folder_open(notes: Notes<'_>) -> Result<()> {
    run(notes, |notes| {
        let folder = notes.store.root();
        std::fs::create_dir_all(folder)
            .ok()
            .and_then(|()| open::that_detached(folder).ok())
            .ok_or_else(|| Error::other("Could not open the folder."))
    })
    .await
}

#[tauri::command]
pub async fn notes_bucket(notes: Notes<'_>) -> Result<Option<Connected>> {
    run(notes, |notes| notes.connected()).await
}

#[tauri::command]
pub async fn notes_bucket_connect(notes: Notes<'_>, form: BucketForm) -> Result<Connected> {
    run(notes, move |notes| notes.connect(form)).await
}

#[tauri::command]
pub async fn notes_bucket_disconnect(notes: Notes<'_>) -> Result<()> {
    run(notes, |notes| notes.disconnect()).await
}

#[tauri::command]
pub async fn notes_sync(notes: Notes<'_>, progress: Channel<Progress>) -> Result<Option<Outcome>> {
    run(notes, move |notes| {
        notes.sync(&|now| {
            let _ = progress.send(now);
        })
    })
    .await
}
