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

const TOKEN: &str = "sk_fixture_secret_key_for_tests";
#[derive(Default)]
struct MemoryStore {
    secret: StdMutex<Option<String>>,
    locked: AtomicBool,
}
impl CredentialStore for MemoryStore {
    fn load(&self) -> Result<Option<SavedConnection>> {
        if self.locked.load(Ordering::Relaxed) {
            return Err("Credential store is locked.");
        }
        Ok(self
            .secret
            .lock()
            .unwrap()
            .as_ref()
            .map(|token| SavedConnection {
                token: token.clone(),
            }))
    }
    fn save(&self, saved: &SavedConnection) -> Result<()> {
        if self.locked.load(Ordering::Relaxed) {
            return Err("Credential store is locked.");
        }
        *self.secret.lock().unwrap() = Some(saved.token.clone());
        Ok(())
    }
    fn delete(&self) -> Result<()> {
        if self.locked.load(Ordering::Relaxed) {
            return Err("Credential store is locked.");
        }
        *self.secret.lock().unwrap() = None;
        Ok(())
    }
}
fn fixture(
    responses: Vec<(u16, serde_json::Value)>,
    store: Arc<MemoryStore>,
) -> (
    RevenueCat,
    Arc<StdMutex<Vec<String>>>,
    std::thread::JoinHandle<()>,
) {
    fixture_with_stall(responses, store, None)
}

fn fixture_with_stall(
    responses: Vec<(u16, serde_json::Value)>,
    store: Arc<MemoryStore>,
    stall: Option<(usize, bool)>,
) -> (
    RevenueCat,
    Arc<StdMutex<Vec<String>>>,
    std::thread::JoinHandle<()>,
) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}/v2/", listener.local_addr().unwrap());
    let requests = Arc::new(StdMutex::new(Vec::new()));
    let captured = requests.clone();
    let server = std::thread::spawn(move || {
        for (index, (status, body)) in responses.into_iter().enumerate() {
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
            captured
                .lock()
                .unwrap()
                .push(String::from_utf8(request).unwrap());
            let body = body.to_string();
            let header = format!("HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            if let Some((_, body_only)) = stall.filter(|(stalled, _)| *stalled == index) {
                if body_only {
                    socket.write_all(header.as_bytes()).unwrap();
                }
                std::thread::sleep(std::time::Duration::from_millis(600));
                if !body_only {
                    let _ = socket.write_all(header.as_bytes());
                }
                let _ = socket.write_all(body.as_bytes());
            } else {
                socket.write_all(header.as_bytes()).unwrap();
                socket.write_all(body.as_bytes()).unwrap();
            }
        }
    });
    let mut api = api::Api::new().unwrap();
    api.set_fixture_origin(origin);
    (
        RevenueCat {
            api,
            credentials: store,
            operation: Mutex::new(()),
        },
        requests,
        server,
    )
}
fn projects() -> serde_json::Value {
    json!({"items":[{"id":"projtest","name":"Test app"}],"next_page":null})
}

#[test]
fn validates_keys_and_preserves_working_credentials_after_failed_replacement() {
    for token in [
        "appl_public_sdk_key_for_tests",
        "sk_short",
        "sk_fixture_secret_key\ninjection",
    ] {
        assert!(validate_token(token).is_err());
    }
    assert!(validate_token("dk_fixture_developer_key_for_tests").is_ok());
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        let (revenue, _, server) = fixture(
            vec![(200, projects()), (401, json!({"message": TOKEN}))],
            store.clone(),
        );
        assert!(!revenue.connected().await.unwrap());
        revenue.connect(TOKEN.into()).await.unwrap();
        let error = revenue
            .connect("sk_another_secret_key_for_tests".into())
            .await
            .unwrap_err();
        assert!(!error.contains(TOKEN));
        assert_eq!(store.secret.lock().unwrap().as_deref(), Some(TOKEN));
        assert!(revenue.connected().await.unwrap());
        revenue.disconnect().await.unwrap();
        assert!(!revenue.connected().await.unwrap());
        assert!(revenue.projects(None).await.is_err());
        server.join().unwrap();
    });
}

#[test]
fn paginates_on_fixed_origin_and_returns_only_safe_app_fields() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        *store.secret.lock().unwrap() = Some(TOKEN.into());
        let (revenue, requests, server) = fixture(
            vec![
                (
                    200,
                    json!({"items":[{"id":"projone","name":"One"}],"next_page":"https://evil.invalid/steal"}),
                ),
                (200, projects()),
                (
                    200,
                    json!({"items":[{"id":"appone","name":"One","type":"app_store","app_store":{"shared_secret":"never expose"}}],"next_page":null}),
                ),
            ],
            store,
        );
        let first = revenue.projects(None).await.unwrap();
        assert_eq!(
            serde_json::to_value(&first).unwrap()["keyKind"],
            "project-secret"
        );
        assert_eq!(first.next_cursor.as_deref(), Some("projone"));
        revenue
            .projects(first.next_cursor.as_deref())
            .await
            .unwrap();
        let apps = revenue.apps("projtest", None).await.unwrap();
        assert!(!serde_json::to_string(&apps).unwrap().contains("secret"));
        server.join().unwrap();
        let requests = requests.lock().unwrap();
        assert!(requests[1].starts_with("GET /v2/projects?limit=100&starting_after=projone "));
        assert!(requests.iter().all(|request| request
            .to_lowercase()
            .contains(&format!("authorization: bearer {TOKEN}"))));
    });
}

#[test]
fn identifies_the_exact_saved_developer_key_without_returning_secret_material() {
    tauri::async_runtime::block_on(async {
        let token = "dk_fixture_developer_key_for_tests";
        let store = Arc::new(MemoryStore::default());
        *store.secret.lock().unwrap() = Some(token.into());
        let (revenue, _, server) = fixture(vec![(200, projects())], store);
        let page = revenue.projects(None).await.unwrap();
        let json = serde_json::to_value(&page).unwrap();
        assert_eq!(json["keyKind"], "developer");
        assert_eq!(json["items"].as_array().unwrap().len(), 1);
        let serialized = json.to_string();
        assert!(!serialized.contains(token));
        assert!(!serialized.contains("dk_"));
        assert!(!serialized.contains("token"));
        server.join().unwrap();
    });
}

#[test]
fn escapes_customer_ids_and_searches_and_preserves_authoritative_access() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        *store.secret.lock().unwrap() = Some(TOKEN.into());
        let (revenue, requests, server) = fixture(
            vec![
                (200, json!({"items":[],"next_page":null})),
                (
                    200,
                    json!({"items":[{"id":"subone","product_id":"prodone","status":"in_grace_period","gives_access":true,"auto_renewal_status":"will_not_renew","environment":"sandbox","store":"app_store","current_period_ends_at":null}],"next_page":null}),
                ),
            ],
            store,
        );
        assert!(revenue.customers("projtest", "  ", None).await.is_err());
        revenue
            .customers("projtest", "person+tag@example.com", None)
            .await
            .unwrap();
        let subscriptions = revenue
            .subscriptions("projtest", "user/with?query#fragment", None)
            .await
            .unwrap();
        assert!(subscriptions.items[0].gives_access);
        assert_eq!(subscriptions.items[0].environment, "sandbox");
        server.join().unwrap();
        let requests = requests.lock().unwrap();
        assert!(requests[0].contains("search=person%2Btag%40example.com"));
        assert!(requests[1].contains("user%2Fwith%3Fquery%23fragment/subscriptions"));
    });
}

#[test]
fn locked_credential_store_is_an_error_not_disconnected_or_success() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        store.locked.store(true, Ordering::Relaxed);
        let (revenue, _, server) = fixture(vec![], store);
        assert!(revenue.connected().await.is_err());
        assert!(revenue.disconnect().await.is_err());
        server.join().unwrap();
    });
}

fn overview(value: u32) -> serde_json::Value {
    json!({"currency":"USD", "metrics":[
        {"id":"new_customers", "name":"New customers", "description":"Customer identities", "unit":"#", "period":"P28D", "value":value},
        {"id":"active_subscriptions", "name":"Active subscriptions", "description":"", "unit":"#", "period":"P0D", "value":0}
    ]})
}

#[test]
fn assistant_reads_all_project_pages_and_fresh_metrics_without_exposing_keys() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        *store.secret.lock().unwrap() = Some(TOKEN.into());
        let (revenue, requests, server) = fixture(
            vec![
                (
                    200,
                    json!({"items":[{"id":"one","name":"PuppyOnTrack"}],"next_page":"https://ignored.invalid"}),
                ),
                (
                    200,
                    json!({"items":[{"id":"two","name":"DokuDoku"}],"next_page":null}),
                ),
                (200, overview(42)),
                (200, overview(0)),
                (200, projects()),
                (200, overview(43)),
            ],
            store,
        );
        let first = serde_json::to_value(revenue.assistant_context().await).unwrap();
        assert_eq!(first["status"], "configured");
        assert_eq!(first["directoryComplete"], true);
        assert_eq!(first["truncated"], false);
        assert_eq!(first["projects"].as_array().unwrap().len(), 2);
        assert_eq!(
            first["projects"][0]["overview"]["metrics"][0]["value"],
            42.0
        );
        assert_eq!(first["projects"][1]["overview"]["metrics"][0]["value"], 0.0);
        assert_eq!(
            first["projects"][0]["overview"]["metrics"][0]["period"],
            "P28D"
        );
        assert!(first["fetchedAtUnixMs"].as_u64().unwrap() > 0);
        assert!(!first.to_string().contains(TOKEN));
        let second = serde_json::to_value(revenue.assistant_context().await).unwrap();
        assert_eq!(
            second["projects"][0]["overview"]["metrics"][0]["value"],
            43.0
        );
        server.join().unwrap();
        let requests = requests.lock().unwrap();
        assert!(requests[1].starts_with("GET /v2/projects?limit=100&starting_after=one "));
        assert!(requests[2].starts_with("GET /v2/projects/one/metrics/overview?currency=USD "));
        assert!(requests.iter().all(|request| request.starts_with("GET ")));
    });
}

#[test]
fn assistant_preserves_partial_results_and_sanitized_access_errors() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        *store.secret.lock().unwrap() = Some(TOKEN.into());
        let (revenue, _, server) = fixture(
            vec![
                (
                    200,
                    json!({"items":[{"id":"one","name":"One"},{"id":"two","name":"Two"}],"next_page":null}),
                ),
                (200, overview(0)),
                (403, json!({"message":TOKEN})),
            ],
            store,
        );
        let context = serde_json::to_value(revenue.assistant_context().await).unwrap();
        assert_eq!(context["status"], "configured");
        assert_eq!(
            context["projects"][0]["overview"]["metrics"][0]["value"],
            0.0
        );
        assert!(context["projects"][1]["overview"].is_null());
        assert!(context["projects"][1]["error"]
            .as_str()
            .unwrap()
            .contains("read permissions"));
        assert!(!context.to_string().contains(TOKEN));
        server.join().unwrap();
    });
}

#[test]
fn assistant_distinguishes_missing_connections_locked_credentials_and_rejected_keys() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        let (revenue, requests, server) =
            fixture(vec![(401, json!({"message":TOKEN}))], store.clone());
        let missing = serde_json::to_value(revenue.assistant_context().await).unwrap();
        assert_eq!(missing["status"], "not-connected");
        assert!(requests.lock().unwrap().is_empty());
        store.locked.store(true, Ordering::Relaxed);
        let locked = serde_json::to_value(revenue.assistant_context().await).unwrap();
        assert_eq!(locked["status"], "unavailable");
        assert!(locked["error"].as_str().unwrap().contains("locked"));
        store.locked.store(false, Ordering::Relaxed);
        *store.secret.lock().unwrap() = Some(TOKEN.into());
        let denied = serde_json::to_value(revenue.assistant_context().await).unwrap();
        assert_eq!(denied["status"], "configured");
        assert_eq!(denied["directoryComplete"], false);
        assert!(denied["error"].as_str().unwrap().contains("revoked"));
        assert!(!denied.to_string().contains(TOKEN));
        server.join().unwrap();
    });
}

#[test]
fn assistant_bounds_project_coverage_and_provider_metadata() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        *store.secret.lock().unwrap() = Some(TOKEN.into());
        let projects: Vec<_> = (0..21)
            .map(|index| json!({"id":format!("proj{index}"),"name":"界".repeat(500)}))
            .collect();
        let mut oversized = overview(0);
        oversized["metrics"][0]["description"] = json!("界".repeat(1000));
        let mut responses = vec![(200, json!({"items":projects,"next_page":null}))];
        responses.extend((0..20).map(|_| (200, oversized.clone())));
        let (revenue, requests, server) = fixture(responses, store);
        let context = revenue.assistant_context().await;
        assert_eq!(context.projects.len(), 20);
        assert!(!context.directory_complete);
        assert!(context.truncated);
        assert!(context.projects[0].project.name.len() <= 256);
        assert!(
            context.projects[0].overview.as_ref().unwrap().metrics[0]
                .description
                .len()
                <= 256
        );
        assert!(serde_json::to_vec(&context).unwrap().len() < 64_000);
        server.join().unwrap();
        assert_eq!(requests.lock().unwrap().len(), 21);
    });
}

#[test]
fn assistant_stops_on_repeated_directory_pages_without_double_counting_projects() {
    tauri::async_runtime::block_on(async {
        let store = Arc::new(MemoryStore::default());
        *store.secret.lock().unwrap() = Some(TOKEN.into());
        let (revenue, _, server) = fixture(
            vec![
                (
                    200,
                    json!({"items":[{"id":"one","name":"One"}],"next_page":"ignored"}),
                ),
                (
                    200,
                    json!({"items":[{"id":"two","name":"Two"}],"next_page":"ignored"}),
                ),
                (
                    200,
                    json!({"items":[{"id":"one","name":"One"}],"next_page":"ignored"}),
                ),
                (200, overview(1)),
                (200, overview(2)),
            ],
            store,
        );
        let context = revenue.assistant_context().await;
        assert_eq!(context.projects.len(), 2);
        assert!(!context.directory_complete);
        assert!(context.truncated);
        assert!(context.error.unwrap().contains("repeated"));
        server.join().unwrap();
    });
}

#[test]
fn assistant_reports_header_and_body_deadlines_as_incomplete_metrics() {
    tauri::async_runtime::block_on(async {
        for body_only in [false, true] {
            let store = Arc::new(MemoryStore::default());
            *store.secret.lock().unwrap() = Some(TOKEN.into());
            let (revenue, _, server) = fixture_with_stall(
                vec![(200, projects()), (200, overview(7))],
                store,
                Some((1, body_only)),
            );
            let context = revenue
                .assistant_context_with_budget(std::time::Duration::from_millis(300))
                .await;
            assert!(context.directory_complete);
            assert!(context.truncated);
            assert!(context.projects[0].overview.is_none());
            assert!(context.projects[0].error.unwrap().contains("time limit"));
            server.join().unwrap();
        }
    });
}
