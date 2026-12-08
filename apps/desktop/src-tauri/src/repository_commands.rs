//! IPC adapters for explicit local changes and publishing. No command accepts shell text.
use inlark_tauri_preview::{
    github::{GitHub, PullRequest, PullRequestDraft, PullRequestOutcome},
    repositories::{Repository, RepositoryReference},
    repository_worktree::{
        CloneProgress, Commit, CommitSnapshot, FileDiff, Result, Status, Worktrees,
    },
};
use std::{path::PathBuf, sync::Arc};
use tauri::State;
use tauri_plugin_dialog::DialogExt;

type Local<'a> = State<'a, Arc<Worktrees>>;
type Provider<'a> = State<'a, Arc<GitHub>>;

async fn run<T: Send + 'static>(job: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| "The repository operation could not finish.")?
}

async fn verified(github: &GitHub, requested: Repository) -> Result<Repository> {
    if !requested.valid() {
        return Err("The repository details are invalid.");
    }
    let reference: RepositoryReference = (&requested).into();
    let current = github.repository(&reference).await?;
    if current.id != requested.id {
        return Err("This GitHub repository has changed. Link it to the project again before choosing a local folder.");
    }
    Ok(current)
}

async fn attach_checkout(
    local: Arc<Worktrees>,
    github: &GitHub,
    repository: Repository,
    path: PathBuf,
) -> Result<Status> {
    let inspect = path.clone();
    let origin = run(move || Worktrees::origin_reference(&inspect)).await?;
    let reference: RepositoryReference = (&repository).into();
    if origin.owner.eq_ignore_ascii_case(&reference.owner)
        && origin.name.eq_ignore_ascii_case(&reference.name)
    {
        return run(move || local.attach(repository, path)).await;
    }
    let resolved = github.repository(&origin).await?;
    run(move || local.attach_verified_origin(repository, path, origin, resolved)).await
}

#[tauri::command]
pub async fn repository_choose_folder(app: tauri::AppHandle) -> Result<Option<String>> {
    run(move || {
        app.dialog()
            .file()
            .set_title("Choose a repository folder")
            .blocking_pick_folder()
            .map(|file| {
                file.into_path()
                    .map_err(|_| "The selected folder is unavailable.")?
                    .to_str()
                    .map(str::to_owned)
                    .ok_or("Choose a folder whose path can be displayed as text.")
            })
            .transpose()
    })
    .await
}

#[tauri::command]
pub async fn repository_local_status(
    local: Local<'_>,
    repository_id: String,
) -> Result<Option<Status>> {
    let local = local.inner().clone();
    run(move || local.status(&repository_id)).await
}

#[tauri::command]
pub async fn repository_clone(
    local: Local<'_>,
    github: Provider<'_>,
    repository: Repository,
    parent: String,
    on_progress: tauri::ipc::Channel<CloneProgress>,
) -> Result<Status> {
    let repository = verified(&github, repository).await?;
    let local = local.inner().clone();
    let parent = PathBuf::from(parent);
    let destination = parent.join(&repository.name);
    // A previous attempt may have completed the clone before its location was
    // saved. Reuse only a checkout verified as this same GitHub repository.
    if destination.exists() {
        return attach_checkout(local, &github, repository, destination).await;
    }
    github
        .git_operation(repository.private, move |token| {
            local.clone_repository(repository, parent, token, &move |progress| {
                let _ = on_progress.send(progress);
            })
        })
        .await
}

#[tauri::command]
pub async fn repository_attach(
    local: Local<'_>,
    github: Provider<'_>,
    repository: Repository,
    path: String,
) -> Result<Status> {
    let repository = verified(&github, repository).await?;
    let local = local.inner().clone();
    attach_checkout(local, &github, repository, PathBuf::from(path)).await
}

#[tauri::command]
pub async fn repository_diff(
    local: Local<'_>,
    repository_id: String,
    path: String,
    staged: bool,
) -> Result<FileDiff> {
    let local = local.inner().clone();
    run(move || local.diff(&repository_id, &path, staged)).await
}

#[tauri::command]
pub async fn repository_stage(
    local: Local<'_>,
    repository_id: String,
    paths: Vec<String>,
    staged: bool,
    expected_index: String,
) -> Result<Status> {
    let local = local.inner().clone();
    run(move || local.stage(&repository_id, &paths, staged, &expected_index)).await
}

#[tauri::command]
pub async fn repository_commit(
    local: Local<'_>,
    repository_id: String,
    commit: Commit,
) -> Result<Status> {
    let local = local.inner().clone();
    run(move || local.commit(&repository_id, commit)).await
}

#[tauri::command]
pub async fn repository_generate_commit_message(
    local: Local<'_>,
    codex: State<'_, Arc<crate::codex_hook::CodexHook>>,
    repository_id: String,
    snapshot: CommitSnapshot,
) -> Result<String> {
    let local = local.inner().clone();
    let codex = codex.inner().clone();
    run(move || {
        let context = local.commit_context(&repository_id, &snapshot)?;
        let message = codex.generate_commit_message(context)?;
        local.verify_commit_snapshot(&repository_id, &snapshot)?;
        Ok(message)
    })
    .await
}

#[tauri::command]
pub async fn repository_create_branch(
    local: Local<'_>,
    repository_id: String,
    name: String,
) -> Result<Status> {
    let local = local.inner().clone();
    run(move || local.create_branch(&repository_id, &name)).await
}

#[tauri::command]
pub async fn repository_switch_branch(
    local: Local<'_>,
    repository_id: String,
    name: String,
) -> Result<Status> {
    let local = local.inner().clone();
    run(move || local.switch_branch(&repository_id, &name)).await
}

#[tauri::command]
pub async fn repository_fetch(
    local: Local<'_>,
    github: Provider<'_>,
    repository_id: String,
) -> Result<Status> {
    let local = local.inner().clone();
    let lookup = local.clone();
    let id = repository_id.clone();
    let repository = run(move || lookup.repository(&id)).await?;
    github
        .git_operation(repository.private, move |token| {
            local.fetch(&repository_id, token)
        })
        .await
}

#[tauri::command]
pub async fn repository_pull(
    local: Local<'_>,
    github: Provider<'_>,
    repository_id: String,
) -> Result<Status> {
    let local = local.inner().clone();
    let lookup = local.clone();
    let id = repository_id.clone();
    let repository = run(move || lookup.repository(&id)).await?;
    github
        .git_operation(repository.private, move |token| {
            local.pull(&repository_id, token)
        })
        .await
}

#[tauri::command]
pub async fn repository_push(
    local: Local<'_>,
    github: Provider<'_>,
    repository_id: String,
    expected_head: String,
    expected_branch: String,
) -> Result<Status> {
    let local = local.inner().clone();
    github
        .git_operation(true, move |token| {
            local.push(
                &repository_id,
                &expected_head,
                &expected_branch,
                token.ok_or("Connect GitHub before pushing a branch.")?,
            )
        })
        .await
}

#[tauri::command]
pub async fn repository_reveal(local: Local<'_>, repository_id: String) -> Result<()> {
    let local = local.inner().clone();
    run(move || local.reveal(&repository_id)).await
}

#[tauri::command]
pub async fn repository_create_pull_request(
    local: Local<'_>,
    github: Provider<'_>,
    repository_id: String,
    draft: PullRequestDraft,
) -> Result<PullRequestOutcome> {
    let local = local.inner().clone();
    let head = draft.head.clone();
    let expected_head = draft.expected_head.clone();
    let repository =
        run(move || local.verify_pull_request(&repository_id, &head, &expected_head)).await?;
    github.create_pull_request(&repository, draft).await
}

#[tauri::command]
pub async fn repository_find_pull_request(
    local: Local<'_>,
    github: Provider<'_>,
    repository_id: String,
    head: String,
    base: String,
) -> Result<Option<PullRequest>> {
    let local = local.inner().clone();
    let repository = run(move || local.repository(&repository_id)).await?;
    github.find_pull_request(&repository, &head, &base).await
}
