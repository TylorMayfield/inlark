fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "preview_runtime_info",
            "preview_set_theme",
            "jmap_connect",
            "jmap_disconnect",
            "jmap_mailboxes",
            "jmap_email_query",
            "jmap_email_get",
            "jmap_identities",
            "jmap_send",
            "gmail_connect",
            "gmail_disconnect",
            "gmail_mailboxes",
            "gmail_email_query",
            "gmail_email_get",
            "gmail_identities",
            "gmail_send",
            "gmail_send_scheduled",
            "gmail_drafts_supported",
            "gmail_draft_load",
            "gmail_draft_save",
            "gmail_draft_clear",
        ]),
    ))
    .expect("could not configure inlark preview capabilities");
}
