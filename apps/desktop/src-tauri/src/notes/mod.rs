//! Notes: Markdown pages and their files in a folder on this computer, and a bucket to sync it with.
mod credentials;
pub mod page;
mod s3;
mod store;
mod sync;
#[cfg(test)]
mod tests;

use credentials::CredentialStore;
pub use page::Match;
pub use s3::BucketForm;
use s3::{Bucket, S3};
use serde::Serialize;
use std::{
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, MutexGuard,
    },
};
pub use store::{Added, NewPage, OpenPage, PageChange, PageInfo, SavedPage, Store};
use sync::{MemoryFile, Sync};
pub use sync::{Outcome, Progress};

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    /// The bucket refuses the keys, or there is no such bucket.
    SignIn,
    /// Something that was filled in can't be right.
    Form,
    Network,
    /// The person disconnected in the meantime.
    Stopped,
    Other,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Error {
    pub kind: ErrorKind,
    pub message: String,
}

impl Error {
    fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
    pub fn other(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Other, message)
    }
}

/// The connected bucket, without its keys.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connected {
    pub bucket: String,
    pub folder: String,
    /// The service, unless it is Amazon.
    pub endpoint: Option<String>,
    pub region: String,
    /// When everything was last the same in both places.
    pub finished: Option<String>,
}

enum Saved {
    NotAsked,
    Known(Option<Bucket>),
}

pub struct NotesState {
    pub store: Store,
    credentials: CredentialStore,
    saved: Mutex<Saved>,
    memory: MemoryFile,
    syncing: Mutex<()>,
    /// Counts connections, so that syncing stops when the bucket is disconnected or replaced.
    connection: AtomicU64,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

impl NotesState {
    pub fn new(profile: &Path) -> Self {
        let root = profile.join("notes");
        Self {
            memory: MemoryFile(root.join("sync.json")),
            store: Store::new(root),
            credentials: CredentialStore::new(profile),
            saved: Mutex::new(Saved::NotAsked),
            syncing: Mutex::new(()),
            connection: AtomicU64::new(0),
        }
    }

    fn bucket(&self) -> Result<Option<Bucket>> {
        let mut saved = lock(&self.saved);
        if let Saved::Known(bucket) = &*saved {
            return Ok(bucket.clone());
        }
        let bucket = self.credentials.load()?;
        *saved = Saved::Known(bucket.clone());
        Ok(bucket)
    }

    fn about(&self, bucket: &Bucket) -> Connected {
        let memory = self.memory.read();
        Connected {
            bucket: bucket.bucket.clone(),
            folder: bucket.folder.clone(),
            endpoint: (!bucket.is_amazon()).then(|| bucket.endpoint.clone()),
            region: bucket.region.clone(),
            finished: memory.finished.filter(|_| memory.target == bucket.target()),
        }
    }

    pub fn connected(&self) -> Result<Option<Connected>> {
        Ok(self.bucket()?.map(|bucket| self.about(&bucket)))
    }

    pub fn connect(&self, form: BucketForm) -> Result<Connected> {
        let bucket = form.check()?;
        let mut s3 = S3::new(bucket)?;
        if s3.bucket.is_amazon() && s3.bucket.region.is_empty() {
            s3.find_region()?;
        }
        s3.try_out()?;
        self.credentials.save(&s3.bucket)?;
        self.connection.fetch_add(1, Ordering::SeqCst);
        let about = self.about(&s3.bucket);
        *lock(&self.saved) = Saved::Known(Some(s3.bucket));
        Ok(about)
    }

    /// Notes stay here and in the bucket. Only the connection goes.
    pub fn disconnect(&self) -> Result<()> {
        self.credentials.delete()?;
        *lock(&self.saved) = Saved::Known(None);
        self.connection.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    /// Returns nothing when no bucket is connected.
    pub fn sync(&self, progress: &dyn Fn(Progress)) -> Result<Option<Outcome>> {
        let _syncing = lock(&self.syncing);
        let connection = self.connection.load(Ordering::SeqCst);
        let Some(bucket) = self.bucket()? else {
            return Ok(None);
        };
        let target = bucket.target();
        Sync {
            store: &self.store,
            remote: &S3::new(bucket)?,
            file: &self.memory,
            target,
            stopped: &|| self.connection.load(Ordering::SeqCst) != connection,
            progress,
        }
        .run()
        .map(Some)
    }
}
