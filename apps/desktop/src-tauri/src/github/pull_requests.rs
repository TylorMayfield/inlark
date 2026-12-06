use super::{
    api::{Api, RequestError},
    GitHub, Result,
};
use crate::repositories::{Repository, RepositoryReference};
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PullRequestDraft {
    pub title: String,
    pub body: String,
    pub base: String,
    pub head: String,
    pub expected_head: String,
    pub draft: bool,
}

#[derive(Serialize)]
pub struct PullRequest {
    pub number: u64,
    pub url: String,
    pub title: String,
}

#[derive(Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PullRequestOutcome {
    Created { pull_request: PullRequest },
    Existing { pull_request: PullRequest },
    Uncertain { message: &'static str },
}

fn valid_branch(branch: &str) -> bool {
    !branch.is_empty()
        && branch.len() <= 200
        && !branch.chars().any(char::is_control)
        && git2::Branch::name_is_valid(branch).unwrap_or(false)
}

impl PullRequestDraft {
    fn validate(&self) -> Result<()> {
        if !valid_branch(&self.head)
            || !valid_branch(&self.base)
            || self.head == self.base
            || git2::Oid::from_str(&self.expected_head).is_err()
        {
            return Err("Choose different source and target branches for the pull request.");
        }
        if self.title.trim().is_empty()
            || self.title.len() > 256
            || self.title.chars().any(char::is_control)
            || self.body.len() > 65_536
            || self.body.contains('\0')
        {
            return Err(
                "Enter a title of up to 256 bytes and a description of up to 65,536 bytes.",
            );
        }
        Ok(())
    }
}

#[derive(Deserialize)]
struct ApiPullRequest {
    number: u64,
    title: String,
}

impl ApiPullRequest {
    fn into_pull_request(self, repository: &Repository) -> Result<PullRequest> {
        if self.number == 0 || self.number > 9_007_199_254_740_991 || self.title.len() > 4096 {
            return Err("GitHub returned invalid pull request details.");
        }
        Ok(PullRequest {
            number: self.number,
            title: self.title,
            url: format!(
                "https://github.com/{}/{}/pull/{}",
                repository.owner, repository.name, self.number
            ),
        })
    }
}

impl Api {
    async fn find_pull_request(
        &self,
        token: &str,
        repository: &Repository,
        head: &str,
        base: &str,
    ) -> Result<Option<PullRequest>> {
        if !repository.valid() || !valid_branch(head) || !valid_branch(base) {
            return Err("The pull request branches are invalid.");
        }
        let query = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("state", "open")
            .append_pair("head", &format!("{}:{head}", repository.owner))
            .append_pair("base", base)
            .append_pair("per_page", "1")
            .finish();
        let path = format!(
            "/repos/{}/{}/pulls?{query}",
            repository.owner, repository.name
        );
        let (requests, _) = self
            .get::<Vec<ApiPullRequest>>(&path, Some(token))
            .await
            .map_err(RequestError::message)?;
        requests
            .into_iter()
            .next()
            .map(|request| request.into_pull_request(repository))
            .transpose()
    }

    async fn verify_remote_head(
        &self,
        token: &str,
        repository: &Repository,
        draft: &PullRequestDraft,
    ) -> Result<()> {
        #[derive(Deserialize)]
        struct GitObject {
            sha: String,
        }
        #[derive(Deserialize)]
        struct GitReference {
            object: GitObject,
        }
        let branch: String = url::form_urlencoded::byte_serialize(draft.head.as_bytes()).collect();
        let path = format!(
            "/repos/{}/{}/git/ref/heads/{branch}",
            repository.owner, repository.name
        );
        let (reference, _) = self
            .get::<GitReference>(&path, Some(token))
            .await
            .map_err(RequestError::message)?;
        if reference.object.sha != draft.expected_head {
            return Err("The GitHub branch differs from your reviewed commit. Fetch or push the branch, then review it again.");
        }
        Ok(())
    }
}

impl GitHub {
    pub async fn find_pull_request(
        &self,
        repository: &Repository,
        head: &str,
        base: &str,
    ) -> Result<Option<PullRequest>> {
        let _guard = self.operation.lock().await;
        let saved = self
            .with_store(|store| store.load())
            .await?
            .ok_or("Connect GitHub to view or create pull requests.")?;
        self.api
            .find_pull_request(&saved.token, repository, head, base)
            .await
    }

    pub async fn create_pull_request(
        &self,
        repository: &Repository,
        draft: PullRequestDraft,
    ) -> Result<PullRequestOutcome> {
        draft.validate()?;
        if !repository.valid() {
            return Err("The repository details are invalid.");
        }
        let _guard = self.operation.lock().await;
        let saved = self
            .with_store(|store| store.load())
            .await?
            .ok_or("Connect GitHub with Contents read and Pull requests write permissions.")?;
        self.api
            .verify_remote_head(&saved.token, repository, &draft)
            .await?;
        if let Some(pull_request) = self
            .api
            .find_pull_request(&saved.token, repository, &draft.head, &draft.base)
            .await?
        {
            return Ok(PullRequestOutcome::Existing { pull_request });
        }
        let path = format!("/repos/{}/{}/pulls", repository.owner, repository.name);
        let result = self.api.post::<ApiPullRequest>(&path, &saved.token, serde_json::json!({
            "title": draft.title.trim(), "body": draft.body, "head": draft.head, "base": draft.base, "draft": draft.draft,
        })).await;
        match result {
            Ok(request) => match request.into_pull_request(repository) {
                Ok(pull_request) => Ok(PullRequestOutcome::Created { pull_request }),
                Err(_) => Ok(PullRequestOutcome::Uncertain { message: "GitHub accepted the request, but its result could not be read. Check for the pull request before trying again." }),
            },
            Err(error) => {
                // Reconcile a lost response or an already-created request; never repeat POST.
                if let Ok(Some(pull_request)) = self.api.find_pull_request(&saved.token, repository, &draft.head, &draft.base).await {
                    return Ok(PullRequestOutcome::Existing { pull_request });
                }
                match error {
                    RequestError::Http(status, _) if status == reqwest::StatusCode::UNPROCESSABLE_ENTITY => Err("GitHub could not create this pull request. Check that the branches differ and that a request is not already open."),
                    RequestError::Http(status, _) if status.is_client_error() => Err("GitHub denied the pull request. Check the token’s Pull requests write and Contents read permissions, repository selection, and organization approval."),
                    _ => Ok(PullRequestOutcome::Uncertain { message: "GitHub’s response was interrupted. The pull request may already exist. Check its status before trying again." }),
                }
            }
        }
    }
}

impl From<&Repository> for RepositoryReference {
    fn from(repository: &Repository) -> Self {
        Self {
            provider: repository.provider.clone(),
            owner: repository.owner.clone(),
            name: repository.name.clone(),
        }
    }
}
