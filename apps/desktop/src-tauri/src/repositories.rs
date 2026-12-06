//! Provider-neutral repository metadata. Project links persist these snapshots, never credentials.
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RepositoryReference {
    pub provider: Provider,
    pub owner: String,
    pub name: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Github,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Repository {
    pub provider: Provider,
    pub id: String,
    pub owner: String,
    pub name: String,
    pub description: Option<String>,
    pub private: bool,
    pub archived: bool,
    pub default_branch: Option<String>,
}

pub fn valid_owner(owner: &str) -> bool {
    !owner.is_empty()
        && owner.len() <= 39
        && owner
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && !owner.starts_with('-')
        && !owner.ends_with('-')
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

impl RepositoryReference {
    pub fn validate(&self) -> Result<(), &'static str> {
        if valid_owner(&self.owner) && valid_name(&self.name) {
            Ok(())
        } else {
            Err("Enter a GitHub repository as owner/name.")
        }
    }
}

impl Repository {
    pub fn valid(&self) -> bool {
        self.id
            .parse::<u64>()
            .is_ok_and(|id| id > 0 && id.to_string() == self.id)
            && valid_owner(&self.owner)
            && valid_name(&self.name)
            && self.description.as_ref().is_none_or(|s| s.len() <= 4096)
            && self.default_branch.as_ref().is_none_or(|s| s.len() <= 1024)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_provider_paths_before_constructing_requests() {
        for name in ["..", ".", "repo/issues", "repo?token=secret", "%2f", ""] {
            assert!(!valid_name(name));
        }
        for owner in ["..", "a/b", "-owner", "owner-", "user@evil.test", ""] {
            assert!(!valid_owner(owner));
        }
        assert!(valid_owner("TylorMayfield"));
        assert!(valid_name("inlark.desktop-v2"));
        assert!(serde_json::from_str::<RepositoryReference>(
            r#"{"provider":"gitlab","owner":"owner","name":"repo"}"#
        )
        .is_err());
    }
}
