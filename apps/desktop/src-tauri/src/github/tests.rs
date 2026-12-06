use super::*;
use serde_json::json;
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex as StdMutex,
    },
};

const TOKEN: &str = "github_pat_fixture_secret";

#[derive(Default)]
struct MemoryStore {
    secret: StdMutex<Option<String>>,
    fail_save: AtomicBool,
    fail_load: AtomicBool,
}

impl CredentialStore for MemoryStore {
    fn load(&self) -> Result<Option<SavedConnection>> {
        if self.fail_load.load(Ordering::Relaxed) {
            return Err("Credential store is locked.");
        }
        Ok(self
            .secret
            .lock()
            .unwrap()
            .as_ref()
            .map(|secret| serde_json::from_str(secret).unwrap()))
    }
    fn save(&self, connection: &SavedConnection) -> Result<()> {
        if self.fail_save.load(Ordering::Relaxed) {
            return Err("Credential store is locked.");
        }
        *self.secret.lock().unwrap() = Some(serde_json::to_string(connection).unwrap());
        Ok(())
    }
    fn delete(&self) -> Result<()> {
        *self.secret.lock().unwrap() = None;
        Ok(())
    }
}

fn response(status: u16, body: serde_json::Value, headers: &str) -> String {
    let body = body.to_string();
    format!("HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n{body}", body.len())
}

fn fixture(
    responses: Vec<String>,
    store: Arc<MemoryStore>,
) -> (
    GitHub,
    Arc<StdMutex<Vec<String>>>,
    std::thread::JoinHandle<()>,
) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(StdMutex::new(vec![]));
    let captured = requests.clone();
    let thread = std::thread::spawn(move || {
        for response in responses {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                .unwrap();
            let mut request = Vec::new();
            let mut buffer = [0; 4096];
            while !request.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                let count = socket.read(&mut buffer).unwrap();
                assert!(count > 0);
                request.extend_from_slice(&buffer[..count]);
            }
            let header_end = request
                .windows(4)
                .position(|bytes| bytes == b"\r\n\r\n")
                .unwrap()
                + 4;
            let headers = String::from_utf8_lossy(&request[..header_end]);
            let content_length = headers
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().unwrap())
                })
                .unwrap_or(0);
            while request.len() < header_end + content_length {
                let count = socket.read(&mut buffer).unwrap();
                assert!(count > 0);
                request.extend_from_slice(&buffer[..count]);
            }
            captured
                .lock()
                .unwrap()
                .push(String::from_utf8(request).unwrap());
            socket.write_all(response.as_bytes()).unwrap();
        }
    });
    (
        GitHub {
            api: api::Api::fixture(origin),
            credentials: store,
            operation: Mutex::new(()),
        },
        requests,
        thread,
    )
}

fn user() -> serde_json::Value {
    json!({"id": 123, "login": "owner", "name": "Owner"})
}
fn repo() -> serde_json::Value {
    json!({"id": 9007199254740993u64, "name":"repo", "owner":{"login":"owner"}, "description":"Repository", "private":true, "archived":false, "default_branch":"main"})
}

#[test]
fn connects_restores_offline_pages_and_disconnects_without_exposing_the_token() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        let (github, requests, server) = fixture(
            vec![
                response(200, user(), ""),
                response(200, json!([]), ""),
                // Never follow provider-supplied pagination URLs; only return a page number.
                response(
                    200,
                    json!([repo()]),
                    "Link: <https://other.invalid/leak>; rel=\"next\"\r\n",
                ),
                response(404, json!({}), ""),
                response(200, repo(), ""),
            ],
            store.clone(),
        );
        assert!(github.connection().await.unwrap().is_none());
        let connected = github.connect(TOKEN.into()).await.unwrap();
        assert!(!serde_json::to_string(&connected).unwrap().contains(TOKEN));
        let page = github.repositories(2).await.unwrap();
        assert_eq!(page.next_page, Some(3));
        assert_eq!(page.repositories[0].id, "9007199254740993");
        let reference = RepositoryReference {
            provider: crate::repositories::Provider::Github,
            owner: "owner".into(),
            name: "repo".into(),
        };
        assert!(github.repository(&reference).await.unwrap().private);
        let reopened = GitHub {
            api: api::Api::new().unwrap(),
            credentials: store,
            operation: Mutex::new(()),
        };
        assert_eq!(reopened.connection().await.unwrap().unwrap().login, "owner");
        reopened.disconnect().await.unwrap();
        assert!(github.connection().await.unwrap().is_none());
        server.join().unwrap();
        let captured = requests.lock().unwrap();
        assert_eq!(captured.len(), 5);
        assert!(captured.iter().all(|request| request.starts_with("GET ")));
        assert!(captured[2]
            .starts_with("GET /user/repos?sort=updated&direction=desc&per_page=30&page=2 "));
        assert!(captured[3].starts_with("GET /repos/owner/repo "));
        assert!(captured.iter().enumerate().all(|(index, request)| request
            .to_lowercase()
            .contains("authorization: bearer github_pat_fixture_secret")
            == (index != 3)));
    });
}

#[test]
fn failed_validation_or_credential_writes_preserve_the_previous_connection() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        store
            .save(&SavedConnection {
                connection: Connection {
                    id: "999".into(),
                    login: "previous".into(),
                    name: None,
                },
                token: TOKEN.into(),
            })
            .unwrap();
        let (github, _, server) = fixture(
            vec![
                response(200, user(), ""),
                response(403, json!({"message": TOKEN}), ""),
                response(200, user(), ""),
                response(200, json!([]), ""),
            ],
            store.clone(),
        );
        let error = github.connect(TOKEN.into()).await.err().unwrap();
        assert!(!error.contains(TOKEN));
        assert_eq!(
            github.connection().await.unwrap().unwrap().login,
            "previous"
        );
        store.fail_save.store(true, Ordering::Relaxed);
        assert!(github.connect(TOKEN.into()).await.is_err());
        assert_eq!(
            github.connection().await.unwrap().unwrap().login,
            "previous"
        );
        assert!(github.connect("unsafe\r\nheader".into()).await.is_err());
        assert!(github.repositories(0).await.is_err());
        server.join().unwrap();
    });
}

#[test]
fn transferred_repository_lookup_follows_stable_ids_on_the_api_origin() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        let (github, requests, server) = fixture(
            vec![
                response(200, user(), ""),
                response(200, json!([]), ""),
                response(404, json!({}), ""),
                response(
                    301,
                    json!({}),
                    "Location: /repositories/9007199254740993\r\n",
                ),
                response(200, repo(), ""),
            ],
            store,
        );
        github.connect(TOKEN.into()).await.unwrap();
        let result = github
            .repository(&RepositoryReference {
                provider: crate::repositories::Provider::Github,
                owner: "former-owner".into(),
                name: "repo".into(),
            })
            .await
            .unwrap();
        assert_eq!(result.id, "9007199254740993");
        assert_eq!(result.owner, "owner");
        server.join().unwrap();
        let requests = requests.lock().unwrap();
        assert!(requests[4].starts_with("GET /repositories/9007199254740993 "));
        assert!(requests[4].contains(TOKEN));
    });
}

#[test]
fn public_lookup_is_anonymous_and_redirects_are_not_followed() {
    tauri::async_runtime::block_on(async {
        let (github, requests, server) = fixture(
            vec![
                response(200, repo(), ""),
                response(302, json!({}), "Location: https://other.invalid/leak\r\n"),
            ],
            Arc::new(MemoryStore::default()),
        );
        let reference = RepositoryReference {
            provider: crate::repositories::Provider::Github,
            owner: "owner".into(),
            name: "repo".into(),
        };
        github.repository(&reference).await.unwrap();
        assert!(github
            .repository(&reference)
            .await
            .err()
            .unwrap()
            .contains("has moved"));
        server.join().unwrap();
        assert!(requests
            .lock()
            .unwrap()
            .iter()
            .all(|request| !request.to_lowercase().contains("authorization:")));
    });
}

#[test]
fn public_lookup_works_with_revoked_tokens_or_an_unavailable_credential_store() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        store
            .save(&SavedConnection {
                connection: Connection {
                    id: "123".into(),
                    login: "owner".into(),
                    name: None,
                },
                token: "github_pat_revoked_secret".into(),
            })
            .unwrap();
        let mut public_repo = repo();
        public_repo["private"] = json!(false);
        let (github, requests, server) = fixture(
            vec![
                response(200, public_repo.clone(), ""),
                response(200, public_repo, ""),
            ],
            store.clone(),
        );
        let reference = RepositoryReference {
            provider: crate::repositories::Provider::Github,
            owner: "owner".into(),
            name: "repo".into(),
        };
        assert!(!github.repository(&reference).await.unwrap().private);
        store.fail_load.store(true, Ordering::Relaxed);
        assert!(!github.repository(&reference).await.unwrap().private);
        server.join().unwrap();
        assert!(requests
            .lock()
            .unwrap()
            .iter()
            .all(|request| !request.to_lowercase().contains("authorization:")));
    });
}

fn pr_store() -> Arc<MemoryStore> {
    let store = Arc::new(MemoryStore::default());
    store
        .save(&SavedConnection {
            connection: Connection {
                id: "123".into(),
                login: "owner".into(),
                name: None,
            },
            token: TOKEN.into(),
        })
        .unwrap();
    store
}

fn pr_repository() -> Repository {
    Repository {
        provider: crate::repositories::Provider::Github,
        id: "1234".into(),
        owner: "owner".into(),
        name: "repo".into(),
        description: None,
        private: false,
        archived: false,
        default_branch: Some("main".into()),
    }
}

fn pr_draft() -> PullRequestDraft {
    PullRequestDraft {
        title: "Review an update".into(),
        body: "Description with `literal code` and\nnewlines.".into(),
        base: "main".into(),
        head: "feature/update".into(),
        expected_head: "1".repeat(40),
        draft: true,
    }
}

#[test]
fn creates_a_reviewed_draft_pull_request_with_one_explicit_post() {
    tauri::async_runtime::block_on(async {
        let (github, requests, server) = fixture(
            vec![
                response(200, json!({"object":{"sha":"1".repeat(40)}}), ""),
                response(200, json!([]), ""),
                response(201, json!({"number": 12,"title":"Review an update"}), ""),
            ],
            pr_store(),
        );
        let result = github
            .create_pull_request(&pr_repository(), pr_draft())
            .await
            .unwrap();
        assert!(matches!(result, PullRequestOutcome::Created { .. }));
        let serialized = serde_json::to_value(result).unwrap();
        assert_eq!(
            serialized["pullRequest"]["url"],
            "https://github.com/owner/repo/pull/12"
        );
        assert!(!serialized.to_string().contains(TOKEN));
        server.join().unwrap();
        let requests = requests.lock().unwrap();
        assert_eq!(requests.len(), 3);
        assert!(requests[0].starts_with("GET /repos/owner/repo/git/ref/heads/feature%2Fupdate "));
        assert!(requests[2].starts_with("POST /repos/owner/repo/pulls "));
        let body: serde_json::Value =
            serde_json::from_str(requests[2].split_once("\r\n\r\n").unwrap().1).unwrap();
        assert_eq!(body["draft"], true);
        assert_eq!(body["base"], "main");
        assert_eq!(body["head"], "feature/update");
        assert_eq!(body["body"], pr_draft().body);
    });
}

#[test]
fn reuses_existing_pull_requests_and_rejects_unreviewed_remote_heads() {
    tauri::async_runtime::block_on(async {
        let (github, requests, server) = fixture(
            vec![
                response(200, json!({"object":{"sha":"1".repeat(40)}}), ""),
                response(200, json!([{"number":12,"title":"Existing"}]), ""),
                response(200, json!({"object":{"sha":"2".repeat(40)}}), ""),
            ],
            pr_store(),
        );
        assert!(matches!(
            github
                .create_pull_request(&pr_repository(), pr_draft())
                .await
                .unwrap(),
            PullRequestOutcome::Existing { .. }
        ));
        assert!(github
            .create_pull_request(&pr_repository(), pr_draft())
            .await
            .err()
            .unwrap()
            .contains("differs"));
        server.join().unwrap();
        assert!(requests
            .lock()
            .unwrap()
            .iter()
            .all(|request| request.starts_with("GET ")));
    });
}

#[test]
fn reconciles_lost_pr_responses_without_repeating_post_and_preserves_uncertainty() {
    tauri::async_runtime::block_on(async {
        let (github, requests, server) = fixture(
            vec![
                response(200, json!({"object":{"sha":"1".repeat(40)}}), ""),
                response(200, json!([]), ""),
                String::new(),
                response(200, json!([{"number":12,"title":"Recovered"}]), ""),
                response(200, json!({"object":{"sha":"1".repeat(40)}}), ""),
                response(200, json!([]), ""),
                String::new(),
                response(503, json!({"message":TOKEN}), ""),
            ],
            pr_store(),
        );
        assert!(matches!(
            github
                .create_pull_request(&pr_repository(), pr_draft())
                .await
                .unwrap(),
            PullRequestOutcome::Existing { .. }
        ));
        let result = github
            .create_pull_request(&pr_repository(), pr_draft())
            .await
            .unwrap();
        assert!(matches!(result, PullRequestOutcome::Uncertain { .. }));
        assert!(!serde_json::to_string(&result).unwrap().contains(TOKEN));
        server.join().unwrap();
        assert_eq!(
            requests
                .lock()
                .unwrap()
                .iter()
                .filter(|request| request.starts_with("POST "))
                .count(),
            2
        );
    });
}
