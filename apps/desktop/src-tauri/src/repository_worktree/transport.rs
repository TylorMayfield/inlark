//! libgit2 transports use fixed HTTPS GitHub origins and native credential callbacks.
//! No shell, hooks, credential helpers, external diffs, or checkout filter programs are run.
use super::{git, progress::Reporter, CloneProgress, CloneStage, Result};
use crate::repositories::Repository as Metadata;
use git2::{
    build::{CheckoutBuilder, RepoBuilder},
    Cred, FetchOptions, FetchPrune, Oid, ProxyOptions, PushOptions, Remote, RemoteCallbacks,
    RemoteRedirect, Repository,
};
use std::{
    cell::Cell,
    fs,
    path::Path,
    sync::OnceLock,
    time::{Duration, Instant},
};

const TRANSFER_LIMIT: Duration = Duration::from_secs(180);

static NETWORK: OnceLock<Result<()>> = OnceLock::new();

pub(super) unsafe fn configure_network() -> Result<()> {
    *NETWORK.get_or_init(|| {
        // All libgit2 transports in inlark pass through this initializer. Timeout
        // settings are written once, before any of these transports can start.
        unsafe {
            git2::opts::set_server_connect_timeout_in_milliseconds(10_000)
                .and_then(|_| git2::opts::set_server_timeout_in_milliseconds(30_000))
        }
        .map_err(|_| "Git networking could not be initialized.")
    })
}

fn initialize() -> Result<()> {
    #[cfg(test)]
    return Ok(());
    #[cfg(not(test))]
    NETWORK
        .get()
        .copied()
        .unwrap_or(Err("Git networking has not been initialized."))
}

fn remote<'repo>(repo: &'repo Repository, remote_url: &str) -> Result<Remote<'repo>> {
    if remote_url.starts_with("https://") {
        verify_tls_configuration(
            &repo
                .config()
                .map_err(|_| "The repository’s Git configuration could not be read.")?,
        )?;
    }
    let remote = repo
        .remote_anonymous(remote_url)
        .map_err(|_| "The GitHub remote could not be opened.")?;
    if !remote.url().is_ok_and(|url| url == remote_url)
        || !remote
            .pushurl()
            .is_ok_and(|url| url.is_none_or(|url| url == remote_url))
    {
        return Err("This checkout redirects its remote URL. Remove that Git URL rewrite before syncing in inlark.");
    }
    Ok(remote)
}

fn verify_tls_configuration(config: &git2::Config) -> Result<()> {
    if std::env::var("GIT_SSL_NO_VERIFY").is_ok_and(|value| {
        !matches!(
            value.to_ascii_lowercase().as_str(),
            "0" | "false" | "no" | "off" | ""
        )
    }) {
        return Err("GitHub sync requires HTTPS certificate verification. Turn off GIT_SSL_NO_VERIFY before syncing.");
    }
    let mut unsafe_override = false;
    config
        .entries(None)
        .map_err(|_| "The Git configuration could not be read.")?
        .for_each(|entry| {
            let Ok(name) = entry.name() else {
                unsafe_override = true;
                return;
            };
            let name = name.to_ascii_lowercase();
            if name.starts_with("http.")
                && (name.ends_with(".sslcainfo")
                    || name.ends_with(".sslcapath")
                    || name.ends_with(".sslbackend")
                    || (name.ends_with(".sslverify")
                        && entry.value().is_ok_and(|value| {
                            !matches!(
                                value.to_ascii_lowercase().as_str(),
                                "true" | "yes" | "on" | "1" | ""
                            )
                        })))
            {
                unsafe_override = true;
            }
        })
        .map_err(|_| "The Git configuration could not be read.")?;
    if unsafe_override {
        return Err("GitHub sync uses system HTTPS trust. Remove Git HTTP certificate overrides from this checkout before syncing.");
    }
    Ok(())
}

fn url(repository: &Metadata) -> Result<String> {
    if !repository.valid() {
        return Err("The repository details are invalid.");
    }
    Ok(format!(
        "https://github.com/{}/{}.git",
        repository.owner, repository.name
    ))
}

fn callbacks<'a>(
    repository: &'a Metadata,
    token: Option<&'a str>,
    progress: Option<&'a (dyn Fn(CloneProgress) + Send + Sync)>,
) -> RemoteCallbacks<'a> {
    let start = Instant::now();
    let mut attempts = 0;
    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(move |url, _, allowed| {
        attempts += 1;
        if attempts > 3
            || !git::origin_matches(url, repository)
            || !url.starts_with("https://github.com/")
        {
            return Err(git2::Error::from_str(
                "GitHub credentials are unavailable for this endpoint.",
            ));
        }
        let token = token.ok_or_else(|| {
            git2::Error::from_str("Connect GitHub with repository Contents permission.")
        })?;
        if allowed.is_user_pass_plaintext() {
            Cred::userpass_plaintext("x-access-token", token)
        } else if allowed.is_username() {
            Cred::username("x-access-token")
        } else {
            Err(git2::Error::from_str("Unsupported GitHub authentication."))
        }
    });
    let mut reporter = progress.map(Reporter::new);
    callbacks.transfer_progress(move |stats| {
        if let Some(reporter) = &mut reporter {
            let resolving = stats.total_objects() > 0
                && stats.received_objects() == stats.total_objects()
                && stats.total_deltas() > 0;
            reporter.report(CloneProgress {
                stage: if resolving {
                    CloneStage::Resolving
                } else {
                    CloneStage::Receiving
                },
                completed: if resolving {
                    stats.indexed_deltas()
                } else {
                    stats.received_objects()
                },
                total: if resolving {
                    stats.total_deltas()
                } else {
                    stats.total_objects()
                },
                received_bytes: stats.received_bytes(),
            });
        }
        start.elapsed() < TRANSFER_LIMIT
    });
    callbacks.sideband_progress(move |_| start.elapsed() < TRANSFER_LIMIT);
    callbacks.push_update_reference(|_, status| {
        if status.is_some() {
            Err(git2::Error::from_str(
                "The remote rejected the branch update.",
            ))
        } else {
            Ok(())
        }
    });
    callbacks
}

fn fetch_options<'a>(repository: &'a Metadata, token: Option<&'a str>) -> FetchOptions<'a> {
    let proxy = ProxyOptions::new(); // Proxies are disabled by default.
    let mut options = FetchOptions::new();
    options
        .remote_callbacks(callbacks(repository, token, None))
        .follow_redirects(RemoteRedirect::None)
        .proxy_options(proxy)
        .prune(FetchPrune::On)
        .update_fetchhead(false);
    options
}

pub(super) fn clone_repository(
    repository: &Metadata,
    parent: &Path,
    token: Option<&str>,
    progress: &(dyn Fn(CloneProgress) + Send + Sync),
) -> Result<std::path::PathBuf> {
    initialize()?;
    clone_from(repository, parent, &url(repository)?, token, progress)
}

pub(super) fn clone_from(
    repository: &Metadata,
    parent: &Path,
    remote_url: &str,
    token: Option<&str>,
    progress: &(dyn Fn(CloneProgress) + Send + Sync),
) -> Result<std::path::PathBuf> {
    if remote_url.starts_with("https://") {
        verify_tls_configuration(
            &git2::Config::open_default()
                .map_err(|_| "The Git configuration could not be read.")?,
        )?;
    }
    if !parent.is_absolute() {
        return Err("Choose an absolute destination folder.");
    }
    let parent =
        fs::canonicalize(parent).map_err(|_| "The destination folder could not be opened.")?;
    if !parent.is_dir() {
        return Err("Choose a destination folder.");
    }
    let destination = parent.join(&repository.name);
    if fs::symlink_metadata(&destination).is_ok() {
        return Err("A file or folder with this repository’s name already exists. Open it as an existing checkout or choose another destination.");
    }
    let temporary = tempfile::Builder::new()
        .prefix(".inlark-clone-")
        .tempdir_in(&parent)
        .map_err(|_| {
            "Could not create the repository folder. Check the destination’s permissions."
        })?;
    let mut fetch = fetch_options(repository, token);
    fetch.remote_callbacks(callbacks(repository, token, Some(progress)));
    let checking_out = Cell::new(false);
    let mut checkout = CheckoutBuilder::new();
    let mut reporter = Reporter::new(progress);
    checkout.progress(|_, completed, total| {
        checking_out.set(true);
        reporter.report(CloneProgress {
            stage: CloneStage::Checkout,
            completed,
            total,
            received_bytes: 0,
        });
    });
    let started = Instant::now();
    RepoBuilder::new()
        .remote_create(|repo, name, url| {
            let remote = repo.remote(name, url)?;
            if !remote.url().is_ok_and(|actual| actual == url)
                || !remote
                    .pushurl()
                    .is_ok_and(|actual| actual.is_none_or(|actual| actual == url))
            {
                return Err(git2::Error::from_str("Git URL rewrites are unsupported."));
            }
            Ok(remote)
        })
        .fetch_options(fetch)
        .with_checkout(checkout)
        .clone(remote_url, temporary.path())
        .map_err(|error| clone_error(&error, checking_out.get(), started.elapsed()))?;
    progress(CloneProgress::finalizing());
    rename_exclusive(temporary.path(), &destination).map_err(|_| {
        "The completed clone could not be moved into place. The destination may already exist."
    })?;
    Ok(destination)
}

/// Explains a failed clone without exposing libgit2's text, which can hold local paths.
pub(super) fn clone_error(
    error: &git2::Error,
    checking_out: bool,
    elapsed: Duration,
) -> &'static str {
    use git2::{ErrorClass as Class, ErrorCode as Code};
    let message = error.message();
    let status = message
        .strip_prefix("unexpected http status code: ")
        .and_then(|status| status.trim().parse::<u16>().ok());
    if checking_out {
        return "The repository downloaded, but its files could not be written. Check free disk space and the destination’s permissions.";
    }
    match status {
        Some(403) => return "GitHub refused the download. Give your token Contents read permission for this repository, and check any organization approval or single sign-on.",
        Some(404) => return "GitHub could not find this repository. Check that it still exists and that your token includes it.",
        Some(429) => return "GitHub is limiting requests. Wait a few minutes, then try again.",
        Some(500..=599) => return "GitHub is having trouble right now. Try again in a few minutes.",
        _ => {}
    }
    // The first two messages come from this module's credential callback.
    if error.code() == Code::Auth
        || message.contains("GitHub credentials are unavailable")
        || message.contains("Connect GitHub with repository Contents")
        || message.contains("authentication")
        || status == Some(401)
    {
        return "GitHub did not accept your sign-in. Reconnect GitHub with a current token that has Contents read permission.";
    }
    if message.contains("URL rewrites") {
        return "Your Git configuration redirects GitHub URLs. Remove that URL rewrite, then try again.";
    }
    if error.code() == Code::Certificate || error.class() == Class::Ssl {
        return "A secure connection to GitHub could not be established. Check your system clock, VPN, or network filtering.";
    }
    if elapsed >= TRANSFER_LIMIT {
        return "The download took longer than 3 minutes and was stopped. Try a faster connection, or clone it with Git and use Open existing folder.";
    }
    if error.class() == Class::Net || error.class() == Class::Http {
        return "The connection to GitHub failed or was interrupted. Check your connection and try again. Networks that require a proxy are not supported.";
    }
    if matches!(error.class(), Class::Os | Class::Filesystem) {
        return "The repository could not be saved. Check free disk space and the destination’s permissions.";
    }
    "The repository could not be cloned. Try again, or clone it with Git and use Open existing folder."
}

pub(super) fn rename_exclusive(source: &Path, target: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let source = CString::new(source.as_os_str().as_bytes())?;
        let target = CString::new(target.as_os_str().as_bytes())?;
        #[cfg(target_os = "macos")]
        let result =
            unsafe { libc::renamex_np(source.as_ptr(), target.as_ptr(), libc::RENAME_EXCL) };
        #[cfg(target_os = "linux")]
        let result = unsafe {
            libc::renameat2(
                libc::AT_FDCWD,
                source.as_ptr(),
                libc::AT_FDCWD,
                target.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        };
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        let result = -1;
        if result != 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let source: Vec<_> = source.as_os_str().encode_wide().chain(Some(0)).collect();
        let target: Vec<_> = target.as_os_str().encode_wide().chain(Some(0)).collect();
        let result = unsafe {
            windows_sys::Win32::Storage::FileSystem::MoveFileW(source.as_ptr(), target.as_ptr())
        };
        if result == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    }
}

pub(super) fn fetch(repo: &Repository, repository: &Metadata, token: Option<&str>) -> Result<()> {
    initialize()?;
    fetch_from(repo, repository, &url(repository)?, token)
}

pub(super) fn fetch_from(
    repo: &Repository,
    repository: &Metadata,
    remote_url: &str,
    token: Option<&str>,
) -> Result<()> {
    let mut remote = remote(repo, remote_url)?;
    remote
        .fetch(
            &["+refs/heads/*:refs/remotes/inlark/*"],
            Some(&mut fetch_options(repository, token)),
            Some("inlark: fetch"),
        )
        .map_err(|_| {
            "Could not fetch GitHub updates. Check your connection and Contents read permission."
        })
}

fn remote_head(
    repo: &Repository,
    repository: &Metadata,
    remote_url: &str,
    branch: &str,
    token: &str,
) -> Result<Option<Oid>> {
    let mut remote = remote(repo, remote_url)?;
    remote
        .fetch(
            &[format!("+refs/heads/{branch}:refs/remotes/inlark/{branch}")],
            Some(&mut fetch_options(repository, Some(token))),
            Some("inlark: verify push"),
        )
        .map_err(|_| {
            "Could not confirm the branch upload. Fetch to check GitHub before retrying."
        })?;
    let reference = format!("refs/heads/{branch}");
    Ok(remote
        .list()
        .map_err(|_| "The remote branch could not be verified.")?
        .iter()
        .find(|head| head.name() == reference)
        .map(|head| head.oid()))
}

pub(super) fn push(
    repo: &Repository,
    repository: &Metadata,
    expected_head: &str,
    expected_branch: &str,
    token: &str,
) -> Result<()> {
    initialize()?;
    push_to(
        repo,
        repository,
        &url(repository)?,
        expected_head,
        expected_branch,
        token,
    )
}

pub(super) fn push_to(
    repo: &Repository,
    repository: &Metadata,
    remote_url: &str,
    expected_head: &str,
    expected_branch: &str,
    token: &str,
) -> Result<()> {
    let branch = expected_branch;
    if !git::valid_branch(branch) || git::current_branch(repo)? != branch {
        return Err("The selected branch changed. Review it before pushing.");
    }
    let expected = Oid::from_str(expected_head).map_err(|_| "The reviewed commit is invalid.")?;
    if repo.head().ok().and_then(|head| head.target()) != Some(expected) {
        return Err("The local branch changed. Review its latest commit before pushing.");
    }
    let mut remote = remote(repo, remote_url)?;
    let proxy = ProxyOptions::new();
    let mut options = PushOptions::new();
    options
        .remote_callbacks(callbacks(repository, Some(token), None))
        .follow_redirects(RemoteRedirect::None)
        .proxy_options(proxy);
    // No force marker: a remote branch that advanced independently must be reconciled first.
    // Publish the reviewed object, even if an external Git process advances the
    // local branch while the network request is starting.
    let result = remote.push(
        &[format!("{expected}:refs/heads/{branch}")],
        Some(&mut options),
    );
    let confirmed = remote_head(repo, repository, remote_url, &branch, token)? == Some(expected);
    if !confirmed {
        return Err(if result.is_err() {
            "The branch was not pushed. Fetch and reconcile remote changes, or check Contents write permission."
        } else {
            "Could not confirm the branch upload. Fetch before retrying."
        });
    }
    repo.reference(&format!("refs/remotes/inlark/{branch}"), expected, true, "inlark: confirmed push")
        .map_err(|_| "The branch was pushed, but local tracking could not be updated. Fetch to refresh its status.")?;
    Ok(())
}
