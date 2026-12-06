//! Account-scoped, local-only project metadata. Never persists email bodies or IMAP UIDs.
use crate::repositories::Repository;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};

type Result<T> = std::result::Result<T, &'static str>;
const MAX_BYTES: u64 = 4 * 1024 * 1024;
const MAX_PROJECTS: usize = 100;
const MAX_ITEMS: usize = 500;
const MAX_REPOSITORIES: usize = 20;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Item {
    Conversation { thread_key: String, subject: String },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Project {
    id: String,
    name: String,
    items: Vec<Item>,
    // Additive to projects-v1: existing conversation-only files remain readable.
    #[serde(default)]
    repositories: Vec<Repository>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Directory {
    projects: Vec<Project>,
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Edit {
    Create {
        id: String,
        name: String,
    },
    Rename {
        project_id: String,
        name: String,
    },
    Delete {
        project_id: String,
    },
    Unlink {
        project_id: String,
        thread_key: String,
    },
    UnlinkRepository {
        project_id: String,
        repository_id: String,
    },
}

fn valid_account(s: &str) -> bool {
    s.strip_prefix("gmail-").is_some_and(|h| {
        h.len() == 64
            && h.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

fn valid_project_id(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_digit() || (b'a'..=b'f').contains(&b)
            }
        })
}

pub fn thread_number(s: &str) -> Result<u64> {
    s.parse::<u64>()
        .ok()
        .filter(|&n| n > 0 && n.to_string() == s)
        .ok_or("The Gmail conversation identifier is invalid.")
}

fn valid_text(s: &str, max: usize) -> bool {
    s.len() <= max && !s.chars().any(|c| c.is_control())
}

fn valid_name(s: &str) -> bool {
    !s.trim().is_empty() && valid_text(s, 400)
}

fn validate(directory: &Directory) -> bool {
    let mut ids = HashSet::new();
    directory.projects.len() <= MAX_PROJECTS
        && directory.projects.iter().all(|project| {
            let mut keys = HashSet::new();
            let mut repositories = HashSet::new();
            valid_project_id(&project.id)
                && ids.insert(&project.id)
                && valid_name(&project.name)
                && project.repositories.len() <= MAX_REPOSITORIES
                && project
                    .repositories
                    .iter()
                    .all(|repo| repo.valid() && repositories.insert((&repo.provider, &repo.id)))
                && project.items.len() <= MAX_ITEMS
                && project.items.iter().all(|item| match item {
                    Item::Conversation {
                        thread_key,
                        subject,
                    } => {
                        thread_number(thread_key).is_ok()
                            && valid_text(subject, 1024)
                            && keys.insert(thread_key)
                    }
                })
        })
}

#[derive(Clone)]
pub struct Store {
    root: PathBuf,
    lock: Arc<Mutex<()>>,
}

impl Store {
    pub fn new(profile: PathBuf) -> Self {
        Self {
            root: profile.join("projects-v1"),
            lock: Arc::new(Mutex::new(())),
        }
    }

    fn target(&self, account: &str) -> Result<PathBuf> {
        if !valid_account(account) {
            return Err("Projects require a valid Gmail account.");
        }
        Ok(self.root.join(format!("{account}.json")))
    }

    pub fn list(&self, account: &str) -> Result<Directory> {
        let _guard = self.lock.lock().map_err(|_| "Projects are unavailable.")?;
        load(&self.target(account)?)
    }

    fn change(
        &self,
        account: &str,
        action: impl FnOnce(&mut Directory) -> Result<()>,
    ) -> Result<Directory> {
        let _guard = self.lock.lock().map_err(|_| "Projects are unavailable.")?;
        let target = self.target(account)?;
        let mut directory = load(&target)?;
        action(&mut directory)?;
        if !validate(&directory) {
            return Err("The project is invalid or the project limits were reached.");
        }
        let bytes = serde_json::to_vec(&directory).map_err(|_| "Could not encode projects.")?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("The project storage limit was reached.");
        }
        fs::create_dir_all(&self.root).map_err(|_| "Could not open the local projects folder.")?;
        save(&target, &bytes)
            .map_err(|_| "Could not save projects. Your previous projects were kept.")?;
        Ok(directory)
    }

    pub fn edit(&self, account: &str, edit: Edit) -> Result<Directory> {
        self.change(account, |directory| {
            match edit {
                Edit::Create { id, name } => directory.projects.push(Project { id, name: name.trim().to_owned(), items: vec![], repositories: vec![] }),
                Edit::Rename { project_id, name } => find_mut(directory, &project_id)?.name = name.trim().to_owned(),
                Edit::Delete { project_id } => {
                    let index = directory.projects.iter().position(|p| p.id == project_id).ok_or("This project no longer exists.")?;
                    directory.projects.remove(index);
                }
                Edit::Unlink { project_id, thread_key } => {
                    let project = find_mut(directory, &project_id)?;
                    project.items.retain(|item| !matches!(item, Item::Conversation { thread_key: key, .. } if *key == thread_key));
                }
                Edit::UnlinkRepository { project_id, repository_id } => {
                    find_mut(directory, &project_id)?.repositories.retain(|repo| repo.id != repository_id);
                }
            }
            Ok(())
        })
    }

    pub fn link(
        &self,
        account: &str,
        project_id: &str,
        thread_key: String,
        subject: String,
    ) -> Result<Directory> {
        self.change(account, |directory| {
            let project = find_mut(directory, project_id)?;
            if !project.items.iter().any(|item| matches!(item, Item::Conversation { thread_key: key, .. } if *key == thread_key)) {
                let subject: String = subject.chars().filter(|c| !c.is_control()).take(240).collect();
                project.items.push(Item::Conversation { thread_key, subject: subject.trim().to_owned() });
            }
            Ok(())
        })
    }

    pub fn linked(&self, account: &str, project_id: &str, thread_key: &str) -> Result<()> {
        let mut directory = self.list(account)?;
        if find_mut(&mut directory, project_id)?
            .items
            .iter()
            .any(|i| matches!(i, Item::Conversation { thread_key: key, .. } if key == thread_key))
        {
            Ok(())
        } else {
            Err("This conversation is not linked to the project.")
        }
    }

    pub fn link_repository(
        &self,
        account: &str,
        project_id: &str,
        repository: Repository,
    ) -> Result<Directory> {
        self.change(account, |directory| {
            let project = find_mut(directory, project_id)?;
            // Stable provider IDs preserve identity after a repository is renamed or transferred.
            if let Some(existing) = project
                .repositories
                .iter_mut()
                .find(|repo| repo.provider == repository.provider && repo.id == repository.id)
            {
                *existing = repository;
            } else {
                project.repositories.push(repository);
            }
            Ok(())
        })
    }
}

fn find_mut<'a>(directory: &'a mut Directory, id: &str) -> Result<&'a mut Project> {
    directory
        .projects
        .iter_mut()
        .find(|p| p.id == id)
        .ok_or("This project no longer exists.")
}

fn load(target: &Path) -> Result<Directory> {
    let file = match File::open(target) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Directory::default()),
        Err(_) => return Err("Could not read projects."),
    };
    let mut bytes = vec![];
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Could not read projects.")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("The project storage limit was reached.");
    }
    let directory = serde_json::from_slice(&bytes)
        .map_err(|_| "The projects file could not be read and was not changed.")?;
    if !validate(&directory) {
        return Err("The projects file contains invalid data and was not changed.");
    }
    Ok(directory)
}

fn save(target: &Path, bytes: &[u8]) -> io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let temp = target.with_extension(format!(
        "{}.{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temp)?;
    let outcome = (|| {
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, target)
    })();
    if outcome.is_err() {
        let _ = fs::remove_file(temp);
    }
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "12345678-abcd-1234-abcd-123456789abc";

    #[test]
    fn persists_across_restarts_without_duplicates_or_cross_account_leaks() {
        let root =
            std::env::temp_dir().join(format!("inlark-projects-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let one = format!("gmail-{}", "0".repeat(64));
        let two = format!("gmail-{}", "1".repeat(64));
        let store = Store::new(root.clone());
        store
            .edit(
                &one,
                Edit::Create {
                    id: ID.into(),
                    name: " Research ".into(),
                },
            )
            .unwrap();
        store
            .link(&one, ID, u64::MAX.to_string(), "Subject".into())
            .unwrap();
        store
            .link(&one, ID, u64::MAX.to_string(), "Duplicate".into())
            .unwrap();
        let reopened = Store::new(root.clone());
        let directory = reopened.list(&one).unwrap();
        assert_eq!(directory.projects[0].name, "Research");
        assert_eq!(directory.projects[0].items.len(), 1);
        assert!(reopened.list(&two).unwrap().projects.is_empty());
        assert!(reopened.linked(&two, ID, &u64::MAX.to_string()).is_err());
        assert!(reopened.list("../projects").is_err());
        reopened
            .edit(
                &one,
                Edit::Rename {
                    project_id: ID.into(),
                    name: "Reading".into(),
                },
            )
            .unwrap();
        reopened
            .edit(
                &one,
                Edit::Unlink {
                    project_id: ID.into(),
                    thread_key: u64::MAX.to_string(),
                },
            )
            .unwrap();
        assert!(reopened.linked(&one, ID, &u64::MAX.to_string()).is_err());
        assert!(thread_number("7 OR ALL").is_err());
        assert!(thread_number("001").is_err());
        reopened
            .edit(
                &one,
                Edit::Delete {
                    project_id: ID.into(),
                },
            )
            .unwrap();
        assert!(reopened.list(&one).unwrap().projects.is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn upgrades_conversation_only_projects_and_preserves_links_by_stable_repository_id() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("inlark-repository-projects-{nonce}"));
        let account = format!("gmail-{}", "a".repeat(64));
        let other = format!("gmail-{}", "b".repeat(64));
        let store = Store::new(root.clone());
        fs::create_dir_all(&store.root).unwrap();
        let target = store.target(&account).unwrap();
        let old = serde_json::json!({"projects":[{"id":ID,"name":"Research","items":[{"kind":"conversation","threadKey":"123","subject":"A conversation"}]}]});
        fs::write(&target, serde_json::to_vec(&old).unwrap()).unwrap();
        assert!(store.list(&account).unwrap().projects[0]
            .repositories
            .is_empty());
        let mut repository = Repository {
            provider: crate::repositories::Provider::Github,
            id: "1234".into(),
            owner: "owner".into(),
            name: "old-name".into(),
            description: None,
            private: true,
            archived: false,
            default_branch: Some("main".into()),
        };
        store
            .link_repository(&account, ID, repository.clone())
            .unwrap();
        repository.name = "renamed".into();
        store
            .link_repository(&account, ID, repository.clone())
            .unwrap();
        let reopened = Store::new(root.clone());
        let directory = reopened.list(&account).unwrap();
        assert_eq!(directory.projects[0].items.len(), 1);
        assert_eq!(directory.projects[0].repositories.len(), 1);
        assert_eq!(directory.projects[0].repositories[0].name, "renamed");
        assert!(reopened.list(&other).unwrap().projects.is_empty());
        let before = fs::read(&target).unwrap();
        repository.name = "../../unsafe".into();
        assert!(reopened.link_repository(&account, ID, repository).is_err());
        assert_eq!(fs::read(&target).unwrap(), before);
        let unlinked = reopened
            .edit(
                &account,
                Edit::UnlinkRepository {
                    project_id: ID.into(),
                    repository_id: "1234".into(),
                },
            )
            .unwrap();
        assert!(unlinked.projects[0].repositories.is_empty());
        assert_eq!(unlinked.projects[0].items.len(), 1);
        fs::remove_dir_all(root).unwrap();
    }
}
