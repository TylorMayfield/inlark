//! Read only the reviewed index; working files and repository instructions stay out of the prompt.
use super::{git, Result, Worktrees};
use git2::{DiffFormat, DiffOptions, Repository, RepositoryState};
use serde::{Deserialize, Serialize};

const PATCH_LIMIT: usize = 48 * 1024;
const FILES_LIMIT: usize = 16 * 1024;
const STALE: &str = "The branch or staging area changed. Close the commit dialog and review the latest staged files.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommitSnapshot {
    pub expected_head: Option<String>,
    pub expected_index: String,
    pub expected_branch: String,
}

#[derive(Serialize)]
pub struct CommitContext {
    files: Vec<String>,
    total_files: usize,
    patch: String,
    truncated: bool,
}

impl CommitContext {
    pub fn payload(&self) -> Result<String> {
        serde_json::to_string(self)
            .map_err(|_| "Could not prepare staged changes for the assistant.")
    }
}

fn verify(repo: &Repository, snapshot: &CommitSnapshot) -> Result<()> {
    if repo.state() != RepositoryState::Clean {
        return Err("Finish the current Git operation before generating a commit message.");
    }
    if git::current_branch(repo)? != snapshot.expected_branch
        || git::head(repo).map(|id| id.to_string()) != snapshot.expected_head
        || git::index_version(repo)? != snapshot.expected_index
    {
        return Err(STALE);
    }
    Ok(())
}

impl Worktrees {
    pub fn verify_commit_snapshot(&self, id: &str, snapshot: &CommitSnapshot) -> Result<()> {
        self.with(id, |_, repo| verify(repo, snapshot))
    }

    pub fn commit_context(&self, id: &str, snapshot: &CommitSnapshot) -> Result<CommitContext> {
        self.with(id, |_, repo| {
            verify(repo, snapshot)?;
            let index = repo
                .index()
                .map_err(|_| "Could not read the staging area.")?;
            if index.has_conflicts() {
                return Err("Resolve staged conflicts before generating a commit message.");
            }
            let tree = repo.head().ok().and_then(|head| head.peel_to_tree().ok());
            let mut options = DiffOptions::new();
            options.max_size(1024 * 1024);
            let diff = repo
                .diff_tree_to_index(tree.as_ref(), Some(&index), Some(&mut options))
                .map_err(|_| "Could not read the staged changes.")?;
            let total_files = diff.deltas().len();
            if total_files == 0 {
                return Err("Stage some changes before generating a commit message.");
            }
            let mut context = CommitContext {
                files: vec![],
                total_files,
                patch: String::new(),
                truncated: false,
            };
            let mut file_bytes = 0;
            for delta in diff.deltas() {
                let path = delta.new_file().path().or_else(|| delta.old_file().path());
                let file = format!(
                    "{:?}: {}",
                    delta.status(),
                    path.map(|p| p.to_string_lossy()).unwrap_or_default()
                );
                if file_bytes + file.len() > FILES_LIMIT {
                    context.truncated = true;
                    break;
                }
                file_bytes += file.len();
                context.files.push(file);
            }
            let mut stopped = false;
            let result = diff.print(DiffFormat::Patch, |_, _, line| {
                let Ok(content) = std::str::from_utf8(line.content()) else {
                    context.truncated = true;
                    return true;
                };
                if context.patch.len() + content.len() + 1 > PATCH_LIMIT {
                    context.truncated = true;
                    stopped = true;
                    return false;
                }
                if matches!(line.origin(), '+' | '-' | ' ') {
                    context.patch.push(line.origin());
                }
                context.patch.push_str(content);
                true
            });
            if result.is_err() && !stopped {
                return Err("Could not read the staged changes.");
            }
            verify(repo, snapshot)?;
            Ok(context)
        })
    }
}
