use super::{api, credentials::SavedKey, AppStore};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use ring::{
    rand::SystemRandom,
    signature::{
        EcdsaKeyPair, KeyPair, UnparsedPublicKey, ECDSA_P256_SHA256_FIXED,
        ECDSA_P256_SHA256_FIXED_SIGNING,
    },
};
use std::{
    io::{Read, Write},
    net::TcpListener,
};

const ISSUER: &str = "00000000-1111-2222-3333-444444444444";

// A throwaway key generated per run, so no private key lives in the repository.
fn key() -> (String, Vec<u8>) {
    let random = SystemRandom::new();
    let der = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &random).unwrap();
    let pair =
        EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, der.as_ref(), &random).unwrap();
    (
        format!(
            "-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\n",
            STANDARD.encode(der.as_ref())
        ),
        pair.public_key().as_ref().to_vec(),
    )
}

#[test]
fn signs_short_lived_tokens_for_app_store_connect() {
    let (pem, public) = key();
    let token = SavedKey::new(ISSUER, "ABC123DEFG", &pem)
        .unwrap()
        .token()
        .unwrap();
    let parts: Vec<_> = token.split('.').collect();
    let claims: serde_json::Value =
        serde_json::from_slice(&URL_SAFE_NO_PAD.decode(parts[1]).unwrap()).unwrap();
    assert_eq!(claims["aud"], "appstoreconnect-v1");
    assert_eq!(claims["iss"], ISSUER);
    assert_eq!(
        claims["exp"].as_u64().unwrap() - claims["iat"].as_u64().unwrap(),
        600
    );
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, public)
        .verify(
            format!("{}.{}", parts[0], parts[1]).as_bytes(),
            &URL_SAFE_NO_PAD.decode(parts[2]).unwrap(),
        )
        .unwrap();
}

#[test]
fn rejects_incomplete_credentials() {
    let (pem, _) = key();
    assert!(SavedKey::new("nope", "ABC123DEFG", &pem).is_err());
    assert!(SavedKey::new(ISSUER, "bad key", &pem).is_err());
    assert!(SavedKey::new(ISSUER, "ABC123DEFG", "not a key").is_err());
}

#[test]
fn keeps_only_the_cursor_and_rejects_unsafe_app_identifiers() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}/", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut request = [0; 4096];
        let read = stream.read(&mut request).unwrap();
        let body = r#"{"data":[{"id":"1","attributes":{"name":"Sample","bundleId":"com.example.sample"}}],"links":{"next":"https://elsewhere.invalid/v1/apps?cursor=abc"}}"#;
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        String::from_utf8_lossy(&request[..read]).into_owned()
    });
    tauri::async_runtime::block_on(async {
        let mut api = api::Api::new().unwrap();
        api.origin = origin;
        let page = api.apps("token", None).await.unwrap();
        assert_eq!(page.next_cursor.as_deref(), Some("abc"));
        assert_eq!(
            serde_json::to_value(&page.items[0]).unwrap(),
            serde_json::json!({ "id": "1", "name": "Sample", "bundleId": "com.example.sample" })
        );
        assert!(api.reviews("token", "../users").await.is_err());
    });
    assert!(server.join().unwrap().starts_with("GET /v1/apps?limit=200"));
    assert!(AppStore::new(std::path::Path::new("/tmp/profile")).is_ok());
}
