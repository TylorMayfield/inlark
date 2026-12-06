//! Use Git's standard index.lock protocol across review, preparation and atomic replacement.
use super::Result;
use git2::{Index, Repository};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::PathBuf,
};

pub(super) struct IndexLock {
    target: PathBuf,
    path: PathBuf,
    file: Option<File>,
    owned: bool,
}

impl IndexLock {
    pub fn acquire(repo: &Repository) -> Result<Self> {
        let target = repo
            .index()
            .map_err(|_| "The staging area could not be opened.")?
            .path()
            .ok_or("The staging area is unavailable.")?
            .to_owned();
        let mut name = target
            .file_name()
            .ok_or("The staging area is unavailable.")?
            .to_os_string();
        name.push(".lock");
        let path = target.with_file_name(name);
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let file = options.open(&path).map_err(|_| "Another Git operation is changing the staging area. Wait for it to finish, then refresh.")?;
        Ok(Self {
            target,
            path,
            file: Some(file),
            owned: true,
        })
    }

    fn persist(&mut self, source: &std::path::Path) -> Result<()> {
        let mut bytes = vec![];
        File::open(source)
            .and_then(|file| file.take(16 * 1024 * 1024 + 1).read_to_end(&mut bytes))
            .map_err(|_| "The prepared staging area could not be read.")?;
        if bytes.len() > 16 * 1024 * 1024 {
            return Err("The staging area exceeds inlark’s size limit.");
        }
        let file = self
            .file
            .as_mut()
            .ok_or("The staging area lock was lost.")?;
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| "The staging area could not be saved.")?;
        drop(self.file.take());
        fs::rename(&self.path, &self.target).map_err(|_| {
            "The staging area could not be replaced. Its previous contents were kept."
        })?;
        self.owned = false; // A new index.lock created after this rename belongs to another writer.
        Ok(())
    }
}

impl Drop for IndexLock {
    fn drop(&mut self) {
        drop(self.file.take());
        if self.owned {
            let _ = fs::remove_file(&self.path);
        }
    }
}

pub(super) fn update(
    repo: &Repository,
    mut lock: IndexLock,
    action: impl FnOnce(&mut Index) -> Result<()>,
) -> Result<()> {
    let mut original = repo
        .index()
        .map_err(|_| "The staging area could not be opened.")?;
    original
        .read(true)
        .map_err(|_| "The staging area could not be refreshed.")?;
    let temporary = tempfile::Builder::new()
        .prefix(".inlark-index-")
        .tempfile_in(
            lock.target
                .parent()
                .ok_or("The staging area is unavailable.")?,
        )
        .map_err(|_| "A temporary staging area could not be created.")?
        .into_temp_path();
    if lock.target.exists() {
        fs::copy(&lock.target, &temporary).map_err(|_| "The staging area could not be copied.")?;
    } else {
        fs::remove_file(&temporary).map_err(|_| "A temporary staging area could not be opened.")?;
    }
    let mut prepared =
        Index::open(&temporary).map_err(|_| "The temporary staging area could not be opened.")?;
    repo.set_index(&mut prepared)
        .map_err(|_| "The temporary staging area could not be selected.")?;
    let result = (|| {
        action(&mut prepared)?;
        prepared
            .write()
            .map_err(|_| "The selected files could not be staged.")?;
        lock.persist(&temporary)
    })();
    // Restore this Repository handle's original index path, including on failure.
    let restored = repo.set_index(&mut original).and_then(|_| original.read(true))
        .map_err(|_| "The staging area was saved but could not be refreshed. Refresh the repository before continuing.");
    result.and(restored)
}
