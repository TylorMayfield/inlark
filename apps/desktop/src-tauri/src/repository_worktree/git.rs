use super::{Author, Checkout, Commit, FileChange, FileDiff, Result, Status};
use crate::repositories::{Provider, Repository as Metadata, RepositoryReference};
use git2::{
    BranchType, DiffFormat, DiffOptions, ErrorCode, Oid, Repository, RepositoryState, StatusOptions,
};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::Read,
    path::{Component, Path},
};

const MAX_CHANGES: usize = 3000;

pub(super) fn binding(repository: Metadata, path: &Path) -> Result<Checkout> {
    if !repository.valid() {
        return Err("The repository details are invalid.");
    }
    if !path.is_absolute() {
        return Err("Choose an absolute folder path.");
    }
    let path = fs::canonicalize(path).map_err(|_| "The repository folder could not be opened.")?;
    let repo = Repository::open(&path).map_err(|_| "This folder is not a Git checkout.")?;
    if repo.is_bare()
        || repo
            .workdir()
            .and_then(|p| fs::canonicalize(p).ok())
            .as_deref()
            != Some(&path)
    {
        return Err("Choose the root folder of a working Git checkout.");
    }
    let origin = repo.find_remote("origin").map_err(|_| {
        "This checkout has no origin remote. Choose a checkout of the linked GitHub repository."
    })?;
    if !origin
        .url()
        .is_ok_and(|url| origin_matches(url, &repository))
    {
        return Err("This folder belongs to a different repository. Choose a checkout of the linked GitHub repository.");
    }
    let git_directory =
        fs::canonicalize(repo.path()).map_err(|_| "The Git directory could not be opened.")?;
    Ok(Checkout {
        repository,
        path,
        git_directory,
    })
}

pub(super) fn open(checkout: &Checkout) -> Result<Repository> {
    if fs::canonicalize(&checkout.path).ok().as_deref() != Some(&checkout.path) {
        return Err(
            "The repository folder has moved or is unavailable. Attach its current location.",
        );
    }
    let repo = Repository::open(&checkout.path)
        .map_err(|_| "The local Git checkout could not be opened.")?;
    if repo.is_bare()
        || fs::canonicalize(repo.path()).ok().as_deref() != Some(&checkout.git_directory)
        || repo
            .workdir()
            .and_then(|p| fs::canonicalize(p).ok())
            .as_deref()
            != Some(&checkout.path)
    {
        return Err("The checkout at this location has changed. Attach the repository again.");
    }
    Ok(repo)
}

pub(super) fn origin_matches(raw: &str, repository: &Metadata) -> bool {
    origin_reference(raw).is_some_and(|reference| {
        reference.owner.eq_ignore_ascii_case(&repository.owner)
            && reference.name.eq_ignore_ascii_case(&repository.name)
    })
}

pub(super) fn origin_reference(raw: &str) -> Option<RepositoryReference> {
    let path = if let Some(path) = raw.strip_prefix("git@github.com:") {
        path.to_owned()
    } else {
        let url = url::Url::parse(raw).ok()?;
        if url.host_str() != Some("github.com")
            || url.port().is_some()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || !((url.scheme() == "https" && url.username().is_empty())
                || (url.scheme() == "ssh" && url.username() == "git"))
        {
            return None;
        }
        url.path().trim_start_matches('/').to_owned()
    };
    let (owner, name) = path
        .trim_end_matches('/')
        .strip_suffix(".git")
        .unwrap_or(path.trim_end_matches('/'))
        .split_once('/')?;
    let reference = RepositoryReference {
        provider: Provider::Github,
        owner: owner.to_owned(),
        name: name.to_owned(),
    };
    reference.validate().ok()?;
    Some(reference)
}

pub(super) fn valid_branch(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && !name.chars().any(char::is_control)
        && git2::Branch::name_is_valid(name).unwrap_or(false)
}

pub(super) fn head(repo: &Repository) -> Option<Oid> {
    repo.head().ok().and_then(|head| head.target())
}

pub(super) fn current_branch(repo: &Repository) -> Result<String> {
    let reference = repo
        .find_reference("HEAD")
        .map_err(|_| "The current branch could not be read.")?;
    reference
        .symbolic_target()
        .map_err(|_| "The current branch could not be read.")?
        .and_then(|target| target.strip_prefix("refs/heads/"))
        .filter(|branch| valid_branch(branch))
        .map(str::to_owned)
        .ok_or("This checkout has a detached HEAD. Switch to a local branch first.")
}

pub(super) fn index_version(repo: &Repository) -> Result<String> {
    let path = repo
        .index()
        .map_err(|_| "The staging area could not be opened.")?
        .path()
        .ok_or("The staging area is unavailable.")?
        .to_owned();
    let mut bytes = vec![];
    match File::open(path) {
        Ok(file) => {
            file.take(16 * 1024 * 1024 + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| "The staging area could not be read.")?;
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("The staging area could not be read."),
    }
    if bytes.len() > 16 * 1024 * 1024 {
        return Err("This repository’s staging area is too large for inlark.");
    }
    Ok(Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn changes(repo: &Repository) -> Result<Vec<FileChange>> {
    let mut options = StatusOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false)
        .renames_head_to_index(true)
        .renames_index_to_workdir(true);
    let entries = repo
        .statuses(Some(&mut options))
        .map_err(|_| "The changed files could not be read.")?;
    if entries.len() > MAX_CHANGES {
        return Err("There are more than 3,000 changed files. Add generated folders to .gitignore, then refresh.");
    }
    let mut result = Vec::new();
    for entry in entries.iter() {
        let status = entry.status();
        let delta = entry.index_to_workdir().or_else(|| entry.head_to_index());
        let path = delta.as_ref().and_then(|delta| delta.new_file().path()).and_then(Path::to_str)
            .or_else(|| entry.path().ok()).ok_or("A changed filename cannot be displayed as text. Rename it with your Git tools, then refresh.")?.to_owned();
        let mut index_paths = Vec::new();
        let mut worktree_paths = Vec::new();
        for (delta, paths) in [
            (entry.head_to_index(), &mut index_paths),
            (entry.index_to_workdir(), &mut worktree_paths),
        ] {
            if let Some(delta) = delta {
                for file in [delta.old_file(), delta.new_file()] {
                    if let Some(name) = file.path() {
                        let name = name
                            .to_str()
                            .ok_or("A changed filename cannot be displayed as text.")?
                            .to_owned();
                        if !paths.contains(&name) {
                            paths.push(name);
                        }
                    }
                }
            }
        }
        let related: std::collections::BTreeSet<_> =
            index_paths.iter().chain(&worktree_paths).cloned().collect();
        let old_path = related.iter().find(|old| **old != path).cloned();
        let related_paths = related.into_iter().collect();
        let index = if status.is_conflicted() {
            Some("conflicted")
        } else if status.is_index_renamed() {
            Some("renamed")
        } else if status.is_index_new() {
            Some("added")
        } else if status.is_index_deleted() {
            Some("deleted")
        } else if status.is_index_typechange() {
            Some("typeChanged")
        } else if status.is_index_modified() {
            Some("modified")
        } else {
            None
        };
        let worktree = if status.is_conflicted() {
            Some("conflicted")
        } else if status.is_wt_renamed() {
            Some("renamed")
        } else if status.is_wt_new() {
            Some("untracked")
        } else if status.is_wt_deleted() {
            Some("deleted")
        } else if status.is_wt_typechange() {
            Some("typeChanged")
        } else if status.is_wt_modified() {
            Some("modified")
        } else {
            None
        };
        result.push(FileChange {
            path,
            old_path,
            related_paths,
            index_paths,
            worktree_paths,
            index,
            worktree,
        });
    }
    result.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(result)
}

fn requires_signing(repo: &Repository) -> bool {
    repo.config()
        .and_then(|config| config.get_bool("commit.gpgsign"))
        .map_or_else(|error| error.code() != ErrorCode::NotFound, |signed| signed)
}

pub(super) fn status(repo: &Repository, path: &Path) -> Result<Status> {
    let branch = current_branch(repo).ok();
    let head = head(repo);
    let upstream = branch.as_ref().and_then(|branch| {
        [
            format!("refs/remotes/inlark/{branch}"),
            format!("refs/remotes/origin/{branch}"),
        ]
        .into_iter()
        .find(|name| repo.find_reference(name).is_ok())
    });
    let counts = head
        .zip(upstream.as_ref().and_then(|name| {
            repo.find_reference(name)
                .ok()
                .and_then(|reference| reference.target())
        }))
        .and_then(|(head, remote)| repo.graph_ahead_behind(head, remote).ok());
    let author = repo.signature().ok().and_then(|signature| {
        Some(Author {
            name: signature.name().ok()?.to_owned(),
            email: signature.email().ok()?.to_owned(),
        })
    });
    let last_commit = head
        .and_then(|id| repo.find_commit(id).ok())
        .and_then(|commit| commit.summary().ok().flatten().map(str::to_owned));
    let mut branches: Vec<_> = repo
        .branches(Some(BranchType::Local))
        .map_err(|_| "The local branches could not be read.")?
        .filter_map(|branch| {
            branch
                .ok()
                .and_then(|(branch, _)| branch.name().ok().flatten().map(str::to_owned))
        })
        .collect();
    branches.sort();
    if let Some(branch) = &branch {
        if !branches.contains(branch) {
            branches.push(branch.clone());
        }
    }
    let changed = changes(repo)?;
    let mut version = Sha256::new();
    for file in &changed {
        version.update(file.path.as_bytes());
        version.update(format!("{:?}{:?}", file.index, file.worktree).as_bytes());
        if let Ok(metadata) = fs::symlink_metadata(path.join(&file.path)) {
            version.update(metadata.len().to_le_bytes());
            if let Ok(modified) = metadata.modified().and_then(|time| {
                time.duration_since(std::time::UNIX_EPOCH)
                    .map_err(std::io::Error::other)
            }) {
                version.update(modified.as_nanos().to_le_bytes());
            }
        }
    }
    let worktree_version = version
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Ok(Status {
        path: path.to_str().ok_or("The repository path cannot be displayed as text.")?.to_owned(),
        branch, head: head.map(|head| head.to_string()), index_version: index_version(repo)?, worktree_version, branches,
        upstream: upstream.map(|name| name.trim_start_matches("refs/remotes/").to_owned()),
        ahead: counts.map(|(ahead, _)| ahead), behind: counts.map(|(_, behind)| behind), changes: changed,
        operation: (repo.state() != RepositoryState::Clean).then_some("A merge, rebase, or another Git operation is in progress. Finish it with your Git tools, then refresh."),
        author, last_commit, requires_signing: requires_signing(repo),
    })
}

pub(super) fn safe_path(root: &Path, path: &str) -> Result<()> {
    let relative = Path::new(path);
    if path.is_empty() || path.len() > 4096 || path.contains('\0')
        || relative.components().any(|component| !matches!(component, Component::Normal(name) if !name.to_string_lossy().eq_ignore_ascii_case(".git"))) {
        return Err("The selected file path is invalid.");
    }
    let joined = root.join(relative);
    let mut parent = joined
        .parent()
        .ok_or("The selected file path is invalid.")?;
    while !parent.exists() {
        parent = parent.parent().ok_or("The selected file is unavailable.")?;
    }
    if !fs::canonicalize(parent).is_ok_and(|parent| parent.starts_with(root)) {
        return Err("The selected file points outside this repository.");
    }
    Ok(())
}

pub(super) fn diff(repo: &Repository, root: &Path, path: &str, staged: bool) -> Result<FileDiff> {
    safe_path(root, path)?;
    let entries = changes(repo)?;
    let change = entries
        .iter()
        .find(|entry| entry.path == path)
        .ok_or("This file no longer has changes. Refresh the repository.")?;
    let mut options = DiffOptions::new();
    options
        .disable_pathspec_match(true)
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .show_untracked_content(true)
        .max_size(1024 * 1024);
    let side_paths = if staged {
        &change.index_paths
    } else {
        &change.worktree_paths
    };
    if side_paths.is_empty() {
        return Err(
            "This file no longer has changes on the selected side. Refresh the repository.",
        );
    }
    for related in side_paths {
        safe_path(root, related)?;
        options.pathspec(related);
    }
    let tree = repo.head().ok().and_then(|head| head.peel_to_tree().ok());
    let diff = if staged {
        repo.diff_tree_to_index(tree.as_ref(), None, Some(&mut options))
    } else {
        repo.diff_index_to_workdir(None, Some(&mut options))
    }
    .map_err(|_| "The file diff could not be read.")?;
    let mut patch = String::new();
    let mut binary = false;
    let mut truncated = false;
    let result = diff.print(DiffFormat::Patch, |delta, _, line| {
        binary |= delta.flags().is_binary() || line.origin() == 'B';
        let Ok(content) = std::str::from_utf8(line.content()) else {
            binary = true;
            return true;
        };
        if patch.len() + content.len() + 1 > 200 * 1024 {
            truncated = true;
            return false;
        }
        if matches!(line.origin(), '+' | '-' | ' ') {
            patch.push(line.origin());
        }
        patch.push_str(content);
        true
    });
    if result.is_err() && !truncated {
        return Err("The file diff could not be read.");
    }
    Ok(FileDiff {
        path: path.into(),
        staged,
        patch,
        binary,
        truncated,
        images: super::images::preview(repo, root, &diff, staged),
    })
}

pub(super) fn require_idle(repo: &Repository) -> Result<()> {
    if repo.state() != RepositoryState::Clean {
        return Err("Finish the current merge or rebase with your Git tools, then refresh.");
    }
    Ok(())
}

pub(super) fn require_clean(repo: &Repository) -> Result<()> {
    require_idle(repo)?;
    if !changes(repo)?.is_empty() {
        return Err("Commit or move your local changes before updating this branch.");
    }
    Ok(())
}

pub(super) fn stage(
    repo: &Repository,
    root: &Path,
    paths: &[String],
    staged: bool,
    expected_index: &str,
) -> Result<()> {
    require_idle(repo)?;
    let lock = super::index::IndexLock::acquire(repo)?;
    repo.index()
        .and_then(|mut index| index.read(true))
        .map_err(|_| "The staging area could not be refreshed.")?;
    if index_version(repo)? != expected_index {
        return Err("The staging area changed. Refresh before continuing.");
    }
    if paths.is_empty() || paths.len() > MAX_CHANGES {
        return Err("Choose the files to stage or unstage.");
    }
    let entries = changes(repo)?;
    let mut selected = std::collections::BTreeSet::new();
    for path in paths {
        safe_path(root, path)?;
        let entry = entries
            .iter()
            .find(|entry| &entry.path == path)
            .ok_or("A selected file changed. Refresh before continuing.")?;
        let side_paths = if staged {
            &entry.worktree_paths
        } else {
            &entry.index_paths
        };
        if side_paths.is_empty() {
            return Err("The selected file changed. Refresh before staging or unstaging it.");
        }
        for related in side_paths {
            safe_path(root, related)?;
            selected.insert(related.as_str());
        }
    }
    if staged {
        for path in &selected {
            let filter = repo
                .get_attr(
                    Path::new(path),
                    "filter",
                    git2::AttrCheckFlags::FILE_THEN_INDEX,
                )
                .map_err(|_| {
                    "The file’s Git attributes could not be read. Stage it with your Git tools."
                })?;
            if matches!(
                git2::AttrValue::from_string(filter),
                git2::AttrValue::String(_)
            ) {
                return Err("This file uses Git LFS or a custom filter. Stage it with your Git tools, then refresh.");
            }
        }
    }
    if !staged {
        // reset_default uses pathspecs. Copy exact index entries instead so names
        // such as [route].tsx cannot unstage another file through glob matching.
        let mut original =
            git2::Index::new().map_err(|_| "The original file versions could not be read.")?;
        if let Some(tree) = repo.head().ok().and_then(|head| head.peel_to_tree().ok()) {
            original
                .read_tree(&tree)
                .map_err(|_| "The original file versions could not be read.")?;
        }
        return super::index::update(repo, lock, |index| {
            for path in selected {
                if let Some(entry) = original.get_path(Path::new(path), 0) {
                    index
                        .add(&entry)
                        .map_err(|_| "The selected file could not be unstaged.")?;
                } else if let Err(error) = index.remove_path(Path::new(path)) {
                    if error.code() != ErrorCode::NotFound {
                        return Err("The selected file could not be unstaged.");
                    }
                }
            }
            Ok(())
        });
    }
    super::index::update(repo, lock, |index| {
        for path in selected {
            if fs::symlink_metadata(root.join(path)).is_ok() {
                index
                    .add_path(Path::new(path))
                    .map_err(|_| "The selected file could not be staged.")?;
            } else if let Err(error) = index.remove_path(Path::new(path)) {
                if error.code() != ErrorCode::NotFound {
                    return Err("The deleted file could not be staged.");
                }
            }
        }
        Ok(())
    })
}

pub(super) fn commit(repo: &Repository, _root: &Path, commit: Commit) -> Result<()> {
    require_idle(repo)?;
    if requires_signing(repo) {
        return Err(
            "This repository requires signed commits. Commit with your Git tools, then refresh.",
        );
    }
    if commit.message.trim().is_empty()
        || commit.message.len() > 32_000
        || commit.message.contains('\0')
    {
        return Err("Enter a commit message of up to 32,000 bytes.");
    }
    if commit.author.name.trim().is_empty()
        || commit.author.name.len() > 200
        || commit.author.email.len() > 320
        || !commit.author.email.contains('@')
        || commit
            .author
            .name
            .chars()
            .chain(commit.author.email.chars())
            .any(char::is_control)
    {
        return Err("Enter the name and email address to use for this commit.");
    }
    let author = git2::Signature::now(commit.author.name.trim(), commit.author.email.trim())
        .map_err(|_| "Enter a valid commit author name and email.")?;
    let _index_lock = super::index::IndexLock::acquire(repo)?;
    repo.index()
        .and_then(|mut index| index.read(true))
        .map_err(|_| "The staging area could not be refreshed.")?;
    let branch = current_branch(repo)?;
    if branch != commit.expected_branch {
        return Err("The selected branch changed. Review it before committing.");
    }
    let reference = format!("refs/heads/{branch}");
    let mut transaction = repo
        .transaction()
        .map_err(|_| "The branch could not be locked for this commit.")?;
    transaction
        .lock_ref("HEAD")
        .and_then(|_| transaction.lock_ref(&reference))
        .map_err(|_| "Another Git operation is changing this branch. Refresh before committing.")?;
    if current_branch(repo)? != branch
        || head(repo).map(|head| head.to_string()) != commit.expected_head
        || index_version(repo)? != commit.expected_index
    {
        return Err(
            "The branch or staged files changed. Review the latest changes before committing.",
        );
    }
    let mut index = repo
        .index()
        .map_err(|_| "The staging area could not be read.")?;
    if index.has_conflicts() {
        return Err("Resolve the conflicted files before committing.");
    }
    let tree_id = index
        .write_tree()
        .map_err(|_| "The staged files could not be prepared for a commit.")?;
    let parent = head(repo)
        .map(|head| repo.find_commit(head))
        .transpose()
        .map_err(|_| "The current commit could not be read.")?;
    if parent
        .as_ref()
        .is_some_and(|parent| parent.tree_id() == tree_id)
        || (parent.is_none() && index.is_empty())
    {
        return Err("Stage some changes before committing.");
    }
    let tree = repo
        .find_tree(tree_id)
        .map_err(|_| "The staged files could not be read.")?;
    let parents: Vec<_> = parent.iter().collect();
    let id = repo
        .commit(
            None,
            &author,
            &author,
            commit.message.trim(),
            &tree,
            &parents,
        )
        .map_err(|_| "The commit could not be created.")?;
    transaction
        .set_target(&reference, id, Some(&author), "inlark: commit")
        .and_then(|_| transaction.commit())
        .map_err(|_| {
            "The commit could not be recorded on this branch. Refresh before trying again."
        })
}

pub(super) fn create_branch(repo: &Repository, name: &str) -> Result<()> {
    require_idle(repo)?;
    if !valid_branch(name) {
        return Err("Enter a valid branch name, such as feature/update.");
    }
    let commit = repo
        .head()
        .and_then(|head| head.peel_to_commit())
        .map_err(|_| "Create an initial commit before adding another branch.")?;
    repo.branch(name, &commit, false)
        .map_err(|_| "This branch could not be created. Its name may already be in use.")?;
    repo.set_head(&format!("refs/heads/{name}"))
        .map_err(|_| "The branch was created but could not be selected. Refresh before continuing.")
}

pub(super) fn switch_branch(repo: &Repository, _root: &Path, name: &str) -> Result<()> {
    require_clean(repo)?;
    if !valid_branch(name) {
        return Err("Choose a valid local branch.");
    }
    let branch = repo
        .find_branch(name, BranchType::Local)
        .map_err(|_| "This local branch no longer exists.")?;
    let target = branch
        .get()
        .peel_to_commit()
        .map_err(|_| "The selected branch could not be read.")?;
    repo.checkout_tree(
        target.as_object(),
        Some(
            git2::build::CheckoutBuilder::new()
                .safe()
                .overwrite_ignored(false),
        ),
    )
    .map_err(|_| "The branch could not be checked out. Refresh to check your local files.")?;
    repo.set_head(&format!("refs/heads/{name}"))
        .map_err(|_| "The branch could not be selected. Refresh to check its state.")
}

pub(super) fn fast_forward(repo: &Repository, _root: &Path) -> Result<()> {
    require_clean(repo)?;
    let branch = current_branch(repo)?;
    let remote = repo
        .find_reference(&format!("refs/remotes/inlark/{branch}"))
        .map_err(|_| "This branch does not exist on GitHub yet. Push it to publish it.")?
        .target()
        .ok_or("The remote branch could not be read.")?;
    let current = head(repo).ok_or("The current branch has no commits yet.")?;
    if current == remote {
        return Ok(());
    }
    if repo.graph_descendant_of(current, remote).unwrap_or(false) {
        return Ok(());
    }
    if !repo
        .graph_descendant_of(remote, current)
        .map_err(|_| "The branch histories could not be compared.")?
    {
        return Err("The local and remote branches have diverged. Merge or rebase with your Git tools, then refresh.");
    }
    let reference = format!("refs/heads/{branch}");
    let mut transaction = repo
        .transaction()
        .map_err(|_| "The branch could not be locked.")?;
    transaction
        .lock_ref("HEAD")
        .and_then(|_| transaction.lock_ref(&reference))
        .map_err(|_| "Another Git operation is updating this branch.")?;
    if head(repo) != Some(current) || current_branch(repo)? != branch {
        return Err("The branch changed while updating. Refresh before pulling.");
    }
    require_clean(repo)?;
    let target = repo
        .find_object(remote, None)
        .map_err(|_| "The fetched commit could not be read.")?;
    repo.checkout_tree(
        &target,
        Some(
            git2::build::CheckoutBuilder::new()
                .safe()
                .overwrite_ignored(false),
        ),
    )
    .map_err(|_| "The update could not be applied safely. Refresh to check your local files.")?;
    let signature = git2::Signature::now("inlark", "local@inlark.invalid")
        .map_err(|_| "The update could not be recorded.")?;
    transaction.set_target(&reference, remote, Some(&signature), "inlark: fast-forward pull")
        .and_then(|_| transaction.commit()).map_err(|_| "Files were updated but the branch could not be advanced. Refresh and check this checkout before continuing.")
}
