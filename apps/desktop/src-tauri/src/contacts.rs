//! Local address book. No account credentials, providers, or network access.
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};

const MAX_BYTES: u64 = 8 * 1024 * 1024;
const MAX_CONTACTS: usize = 5_000;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LabeledValue {
    label: String,
    value: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Address {
    label: String,
    street: String,
    city: String,
    region: String,
    postal_code: String,
    country: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Contact {
    id: String,
    display_name: String,
    given_name: String,
    additional_name: String,
    family_name: String,
    prefix: String,
    suffix: String,
    nickname: String,
    organization: String,
    job_title: String,
    birthday: String,
    notes: String,
    emails: Vec<LabeledValue>,
    phones: Vec<LabeledValue>,
    websites: Vec<LabeledValue>,
    addresses: Vec<Address>,
    tags: Vec<String>,
}

fn field(value: &str, bytes: usize, multiline: bool) -> bool {
    value.len() <= bytes
        && !value
            .chars()
            .any(|c| c.is_control() && !(multiline && c == '\n'))
}

fn values(items: &[LabeledValue]) -> bool {
    items.len() <= 8
        && items.iter().all(|v| {
            field(&v.label, 128, false)
                && !v.value.trim().is_empty()
                && field(&v.value, 1024, false)
        })
}

impl Contact {
    fn valid(&self) -> bool {
        (1..=64).contains(&self.id.len())
            && self
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && [
                &self.display_name,
                &self.given_name,
                &self.additional_name,
                &self.family_name,
                &self.prefix,
                &self.suffix,
                &self.nickname,
                &self.organization,
                &self.job_title,
            ]
            .iter()
            .all(|s| field(s, 512, false))
            && field(&self.birthday, 16, false)
            && field(&self.notes, 16_384, true)
            && values(&self.emails)
            && values(&self.phones)
            && values(&self.websites)
            && self.addresses.len() <= 8
            && self.addresses.iter().all(|v| {
                field(&v.label, 128, false)
                    && field(&v.street, 2048, true)
                    && [&v.city, &v.region, &v.postal_code, &v.country]
                        .iter()
                        .all(|s| field(s, 512, false))
            })
            && self.tags.len() <= 32
            && self.tags.iter().all(|t| field(t, 128, false))
            && (!self.display_name.trim().is_empty()
                || !self.given_name.trim().is_empty()
                || !self.family_name.trim().is_empty()
                || !self.organization.trim().is_empty()
                || !self.nickname.trim().is_empty()
                || !self.emails.is_empty()
                || !self.phones.is_empty())
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Book {
    revision: u32,
    contacts: Vec<Contact>,
}

impl Book {
    fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        self.contacts.len() <= MAX_CONTACTS
            && self.contacts.iter().all(|c| c.valid() && ids.insert(&c.id))
    }
}

#[derive(Clone, Debug)]
pub struct Store {
    directory: PathBuf,
    lock: Arc<Mutex<()>>,
}

impl Store {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            lock: Arc::new(Mutex::new(())),
        }
    }
    fn path(&self) -> PathBuf {
        self.directory.join("contacts-v1.json")
    }

    fn load_unlocked(&self) -> Result<Book> {
        let file = match File::open(self.path()) {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Book::default()),
            Err(_) => return Err("Could not open your local contacts."),
        };
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "Could not read your local contacts.")?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("The local address book exceeds its storage limit.");
        }
        let book: Book = serde_json::from_slice(&bytes)
            .map_err(|_| "The local address book could not be read. It was left unchanged.")?;
        if !book.valid() {
            return Err("The local address book contains invalid contacts. It was left unchanged.");
        }
        Ok(book)
    }

    pub fn load(&self) -> Result<Book> {
        let _guard = self.lock.lock().map_err(|_| "Contacts are unavailable.")?;
        self.load_unlocked()
    }

    pub fn save(&self, expected_revision: u32, contacts: Vec<Contact>) -> Result<Book> {
        let _guard = self.lock.lock().map_err(|_| "Contacts are unavailable.")?;
        let before = self.load_unlocked()?;
        if before.revision != expected_revision {
            return Err("Contacts changed elsewhere. Reopen Contacts before saving.");
        }
        let result = Book {
            revision: before
                .revision
                .checked_add(1)
                .ok_or("The address book revision limit was reached.")?,
            contacts,
        };
        if !result.valid() {
            return Err("A contact is invalid, or the 5,000-contact limit was reached.");
        }
        let bytes =
            serde_json::to_vec(&result).map_err(|_| "Could not prepare contacts for saving.")?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("The address book exceeds its storage limit.");
        }
        fs::create_dir_all(&self.directory)
            .map_err(|_| "Could not create the local contacts folder.")?;
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let temp = self.directory.join(format!(
            "contacts-{}-{}.tmp",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let mut file =
            new_private_file(&temp).map_err(|_| "Could not open a temporary contacts file.")?;
        let write = (|| -> io::Result<()> {
            file.write_all(&bytes)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&temp, self.path())
        })();
        if write.is_err() {
            let _ = fs::remove_file(&temp);
            return Err("Could not save contacts. Your previous address book was left unchanged.");
        }
        Ok(result)
    }
}

fn new_private_file(path: &Path) -> io::Result<File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

/// Only generate a fresh, owner-private export in the OS Downloads folder.
pub fn export_in(directory: &Path, format: &str, content: &str) -> Result<PathBuf> {
    if !matches!(format, "vcf" | "csv")
        || content.is_empty()
        || content.len() as u64 > MAX_BYTES * 4
    {
        return Err("The contacts export format or size is not supported.");
    }
    for index in 0..1000 {
        let name = if index == 0 {
            format!("inlark-contacts.{format}")
        } else {
            format!("inlark-contacts ({index}).{format}")
        };
        let path = directory.join(name);
        let mut file = match new_private_file(&path) {
            Ok(file) => file,
            Err(ref e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err("Could not create a contacts export in Downloads."),
        };
        let result = file
            .write_all(content.as_bytes())
            .and_then(|_| file.sync_all());
        drop(file);
        if result.is_err() {
            let _ = fs::remove_file(&path);
            return Err("Could not finish the contacts export.");
        }
        return Ok(path);
    }
    Err("Too many exports already exist in Downloads. Move an older export and try again.")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> Store {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        Store::new(std::env::temp_dir().join(format!(
            "inlark-contacts-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        )))
    }

    fn example() -> Contact {
        serde_json::from_value(serde_json::json!({
            "id":"abcdef","displayName":"Ada","givenName":"","additionalName":"","familyName":"",
            "prefix":"","suffix":"","nickname":"","organization":"","jobTitle":"","birthday":"","notes":"",
            "emails":[{"label":"Work","value":"ada@example.test"}],"phones":[],"websites":[],"addresses":[],"tags":[]
        })).unwrap()
    }

    #[test]
    fn saves_and_reopens_without_stale_overwrites() {
        let store = store();
        assert_eq!(store.load().unwrap().revision, 0);
        assert_eq!(store.save(0, vec![example()]).unwrap().revision, 1);
        let second = Store::new(store.directory.clone());
        assert!(second.save(0, vec![]).is_err());
        assert_eq!(second.load().unwrap().contacts[0].display_name, "Ada");
        assert!(second.save(1, vec![example(), example()]).is_err());
        assert_eq!(second.save(1, vec![]).unwrap().revision, 2);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(store.path()).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        fs::remove_dir_all(store.directory).unwrap();
    }

    #[test]
    fn preserves_corrupt_file_and_exports_without_clobbering() {
        let store = store();
        fs::create_dir_all(&store.directory).unwrap();
        fs::write(store.path(), "bad data").unwrap();
        assert!(store.save(0, vec![example()]).is_err());
        assert_eq!(fs::read_to_string(store.path()).unwrap(), "bad data");
        let a = export_in(&store.directory, "vcf", "first").unwrap();
        let b = export_in(&store.directory, "vcf", "second").unwrap();
        assert_ne!(a, b);
        assert_eq!(fs::read_to_string(a).unwrap(), "first");
        assert_eq!(fs::read_to_string(b).unwrap(), "second");
        assert!(export_in(&store.directory, "../", "x").is_err());
        fs::remove_dir_all(store.directory).unwrap();
    }
}
