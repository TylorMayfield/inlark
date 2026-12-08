//! Local Git worktrees. Persistence, Git operations and network transport have separate owners.
mod commit_message;
mod git;
mod images;
mod index;
mod persistence;
mod progress;
mod transport;

pub use commit_message::{CommitContext, CommitSnapshot};
pub use progress::{CloneProgress, CloneStage};

use crate::repositories::{Repository, RepositoryReference};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};

pub type Result<T> = std::result::Result<T, &'static str>;

/// Configure libgit2 before the desktop starts worker threads.
///
/// # Safety
/// Call once at process startup, before starting threads or using libgit2.
pub unsafe fn initialize_network() -> Result<()> {
    unsafe { transport::configure_network() }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Checkout {
    repository: Repository,
    path: PathBuf,
    git_directory: PathBuf,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub path: String,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub index_version: String,
    pub worktree_version: String,
    pub branches: Vec<String>,
    pub upstream: Option<String>,
    pub ahead: Option<usize>,
    pub behind: Option<usize>,
    pub changes: Vec<FileChange>,
    pub operation: Option<&'static str>,
    pub author: Option<Author>,
    pub last_commit: Option<String>,
    pub requires_signing: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    pub old_path: Option<String>,
    pub related_paths: Vec<String>,
    #[serde(skip)]
    pub(super) index_paths: Vec<String>,
    #[serde(skip)]
    pub(super) worktree_paths: Vec<String>,
    pub index: Option<&'static str>,
    pub worktree: Option<&'static str>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Author {
    pub name: String,
    pub email: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Commit {
    pub message: String,
    pub author: Author,
    pub expected_head: Option<String>,
    pub expected_index: String,
    pub expected_branch: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub staged: bool,
    pub patch: String,
    pub binary: bool,
    pub truncated: bool,
    pub images: Option<images::ImageDiff>,
}

pub struct Worktrees {
    file: PathBuf,
    profile: PathBuf,
    operation: Mutex<()>,
}

/// Held for the whole task, including by inherited Unix children. A restarted
/// app cannot mutate repositories until an earlier task has actually stopped.
pub fn execution_lock(profile: &Path) -> Result<std::fs::File> {
    std::fs::create_dir_all(profile)
        .map_err(|_| "Could not prepare the project execution lock.")?;
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(profile.join("repository-task-execution.lock"))
        .map_err(|_| "Could not open the project execution lock.")?;
    file.try_lock().map_err(|_| {
        "A repository operation or Codex task is still running. Wait for it to finish."
    })?;
    Ok(file)
}

impl Worktrees {
    pub fn new(profile: &Path) -> Self {
        Self {
            file: profile.join("repository-worktrees-v1.json"),
            profile: profile.to_owned(),
            operation: Mutex::new(()),
        }
    }

    fn with<T>(
        &self,
        id: &str,
        job: impl FnOnce(&Checkout, &git2::Repository) -> Result<T>,
    ) -> Result<T> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Repository operations are unavailable.")?;
        let records = persistence::load(&self.file)?;
        let checkout = records
            .iter()
            .find(|item| item.repository.id == id)
            .ok_or("Choose a local folder for this repository first.")?;
        let repo = git::open(checkout)?;
        job(checkout, &repo)
    }

    fn with_mutation<T>(
        &self,
        id: &str,
        job: impl FnOnce(&Checkout, &git2::Repository) -> Result<T>,
    ) -> Result<T> {
        self.with(id, |checkout, repo| {
            let _lease = execution_lock(&self.profile)?;
            job(checkout, repo)
        })
    }

    /// Tasks work on the existing checkout, including any uncommitted changes.
    pub fn reserve_task(
        &self,
        id: &str,
        expected_path: &str,
        expected_branch: Option<&str>,
    ) -> Result<std::fs::File> {
        self.with(id, |checkout, repo| {
            let lease = execution_lock(&self.profile)?;
            let status = git::status(repo, &checkout.path)?;
            if status.path != expected_path || status.branch.as_deref() != expected_branch {
                return Err("The repository folder or branch changed. Return to the task's branch and folder before running it.");
            }
            if status.branch.is_none() || status.operation.is_some() {
                return Err("Return to a branch and finish any Git operation before running Codex.");
            }
            Ok(lease)
        })
    }

    pub fn status(&self, id: &str) -> Result<Option<Status>> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Repository operations are unavailable.")?;
        let records = persistence::load(&self.file)?;
        let Some(checkout) = records.iter().find(|item| item.repository.id == id) else {
            return Ok(None);
        };
        git::status(&git::open(checkout)?, &checkout.path).map(Some)
    }

    pub fn repository(&self, id: &str) -> Result<Repository> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Repository operations are unavailable.")?;
        persistence::load(&self.file)?
            .into_iter()
            .find(|checkout| checkout.repository.id == id)
            .map(|checkout| checkout.repository)
            .ok_or("Choose a local folder for this repository first.")
    }

    /// Resolve only saved, validated checkouts; IPC callers never supply execution paths.
    pub fn project_path(&self, id: &str) -> Result<PathBuf> {
        self.with(id, |checkout, _| Ok(checkout.path.clone()))
    }

    /// Current working files may be tested; app Git mutations wait until copying is complete.
    pub fn reserve_check_snapshot(&self, id: &str) -> Result<(PathBuf, Status, std::fs::File)> {
        self.with(id, |checkout, repo| {
            let lease = execution_lock(&self.profile)?;
            let status = git::status(repo, &checkout.path)?;
            if status.operation.is_some() {
                return Err("Finish the current Git operation before running checks.");
            }
            Ok((checkout.path.clone(), status, lease))
        })
    }

    pub fn package_manifests(&self, id: &str) -> Result<Vec<String>> {
        self.with(id, |_, repo| {
            let index = repo
                .index()
                .map_err(|_| "Could not read repository files.")?;
            let mut paths = std::collections::BTreeSet::new();
            for entry in index.iter() {
                let Ok(path) = std::str::from_utf8(&entry.path) else {
                    continue;
                };
                if path == "package.json" || path.ends_with("/package.json") {
                    if !path
                        .split('/')
                        .any(|part| matches!(part, "node_modules" | "vendor" | ".git"))
                    {
                        paths.insert(path.to_owned());
                    }
                }
            }
            if paths.len() > 200 {
                return Err("This repository has more than 200 package manifests.");
            }
            Ok(paths.into_iter().collect())
        })
    }

    pub fn attach(&self, repository: Repository, path: PathBuf) -> Result<Status> {
        let origin = (&repository).into();
        self.attach_verified_origin(repository.clone(), path, origin, repository)
    }

    pub fn origin_reference(path: &Path) -> Result<RepositoryReference> {
        let repo =
            git2::Repository::open(path).map_err(|_| "This folder is not a Git checkout.")?;
        let remote = repo
            .find_remote("origin")
            .map_err(|_| "This checkout has no origin remote.")?;
        remote
            .url()
            .ok()
            .and_then(git::origin_reference)
            .ok_or("Choose a checkout with a GitHub origin remote.")
    }

    /// The IPC adapter resolves `origin` through GitHub before calling this.
    /// Compare permanent IDs so old owner/name URLs work after a transfer.
    pub fn attach_verified_origin(
        &self,
        repository: Repository,
        path: PathBuf,
        origin: RepositoryReference,
        resolved: Repository,
    ) -> Result<Status> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Repository operations are unavailable.")?;
        let _lease = execution_lock(&self.profile)?;
        if !repository.valid() || !resolved.valid() || repository.id != resolved.id {
            return Err("This folder belongs to a different GitHub repository.");
        }
        origin.validate()?;
        let mut alias = repository.clone();
        alias.owner = origin.owner;
        alias.name = origin.name;
        let mut checkout = git::binding(alias, &path)?;
        checkout.repository = repository;
        let repo = git::open(&checkout)?;
        // Remember a validated folder even if listing its changes fails.
        persistence::put(&self.file, checkout.clone())?;
        git::status(&repo, &checkout.path)
    }

    pub fn clone_repository(
        &self,
        repository: Repository,
        parent: PathBuf,
        token: Option<&str>,
        progress: &(dyn Fn(CloneProgress) + Send + Sync),
    ) -> Result<Status> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Repository operations are unavailable.")?;
        let _lease = execution_lock(&self.profile)?;
        if persistence::load(&self.file)?
            .iter()
            .any(|item| item.repository.id == repository.id)
        {
            return Err("This repository already has a local folder. Open it or attach a different checkout.");
        }
        let path = transport::clone_repository(&repository, &parent, token, progress)?;
        let checkout = git::binding(repository, &path)?;
        let repo = git::open(&checkout)?;
        persistence::put(&self.file, checkout.clone())
            .map_err(|_| "The repository was cloned, but its location could not be saved. Use Open existing folder to attach the clone.")?;
        git::status(&repo, &checkout.path)
    }

    pub fn diff(&self, id: &str, path: &str, staged: bool) -> Result<FileDiff> {
        self.with(id, |checkout, repo| {
            git::diff(repo, &checkout.path, path, staged)
        })
    }

    pub fn stage(
        &self,
        id: &str,
        paths: &[String],
        staged: bool,
        expected_index: &str,
    ) -> Result<Status> {
        self.with_mutation(id, |checkout, repo| {
            git::stage(repo, &checkout.path, paths, staged, expected_index)?;
            git::status(repo, &checkout.path)
        })
    }

    pub fn commit(&self, id: &str, commit: Commit) -> Result<Status> {
        self.with_mutation(id, |checkout, repo| {
            git::commit(repo, &checkout.path, commit)?;
            git::status(repo, &checkout.path)
        })
    }

    pub fn create_branch(&self, id: &str, name: &str) -> Result<Status> {
        self.with_mutation(id, |checkout, repo| {
            git::create_branch(repo, name)?;
            git::status(repo, &checkout.path)
        })
    }

    pub fn switch_branch(&self, id: &str, name: &str) -> Result<Status> {
        self.with_mutation(id, |checkout, repo| {
            git::switch_branch(repo, &checkout.path, name)?;
            git::status(repo, &checkout.path)
        })
    }

    pub fn fetch(&self, id: &str, token: Option<&str>) -> Result<Status> {
        self.with_mutation(id, |checkout, repo| {
            transport::fetch(repo, &checkout.repository, token)?;
            git::status(repo, &checkout.path)
        })
    }

    pub fn pull(&self, id: &str, token: Option<&str>) -> Result<Status> {
        self.with_mutation(id, |checkout, repo| {
            git::require_clean(repo)?;
            let branch = git::current_branch(repo)?;
            let head = git::head(repo);
            transport::fetch(repo, &checkout.repository, token)?;
            if git::current_branch(repo)? != branch || git::head(repo) != head {
                return Err(
                    "The local branch changed while fetching. Refresh before pulling updates.",
                );
            }
            git::fast_forward(repo, &checkout.path)?;
            git::status(repo, &checkout.path)
        })
    }

    pub fn push(
        &self,
        id: &str,
        expected_head: &str,
        expected_branch: &str,
        token: &str,
    ) -> Result<Status> {
        self.with_mutation(id, |checkout, repo| {
            git::require_idle(repo)?;
            transport::push(
                repo,
                &checkout.repository,
                expected_head,
                expected_branch,
                token,
            )?;
            git::status(repo, &checkout.path)
        })
    }

    pub fn verify_pull_request(
        &self,
        id: &str,
        branch: &str,
        expected_head: &str,
    ) -> Result<Repository> {
        self.with_mutation(id, |checkout, repo| {
            git::require_clean(repo)?;
            let status = git::status(repo, &checkout.path)?;
            if status.branch.as_deref() != Some(branch) || status.head.as_deref() != Some(expected_head) {
                return Err("The local branch changed. Refresh the repository before creating a pull request.");
            }
            Ok(checkout.repository.clone())
        })
    }

    pub fn reveal(&self, id: &str) -> Result<()> {
        self.with(id, |checkout, _| {
            open::that_detached(&checkout.path).map_err(|_| "Could not open the repository folder.")
        })
    }
}

#[cfg(test)]
mod tests;
