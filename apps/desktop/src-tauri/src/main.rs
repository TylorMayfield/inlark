#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod calendar_commands;
mod calendar_feeds;
mod claude_api;
mod codex_commands;
mod codex_hook;
mod codex_mail;
mod contacts;
mod contacts_commands;
mod docker;
mod docker_commands;
mod local_process;
#[cfg(windows)]
mod local_process_windows;
mod local_tool_commands;
mod local_tools;
mod storage;
mod storage_commands;
mod subscription_commands;
mod subscription_store;

mod appstore_commands;
mod github_commands;
mod gmail_cleanup_commands;
mod gmail_commands;
mod gmail_drafts;
mod gmail_followups;
mod gmail_schedule;
mod google_commands;
mod jmap_commands;
mod mail_link;
mod profile;
mod project_commands;
mod projects;
mod repository_check_commands;
mod repository_checks;
mod repository_commands;
mod repository_dependencies;
mod repository_project_commands;
mod repository_task_claude;
mod repository_task_events;
mod repository_task_images;
mod repository_tasks;
mod revenuecat_commands;

use inlark_tauri_preview::{github, jmap_live, repositories};
use profile::{PreviewProfile, Theme};
use serde::Serialize;
use tauri::{webview::NewWindowResponse, Manager, State, Url, WebviewWindowBuilder};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo {
    api_version: u8,
    mode: &'static str,
    real_mail: bool,
    version: String,
    theme: Option<&'static str>,
}

#[tauri::command]
async fn preview_runtime_info(
    profile: State<'_, PreviewProfile>,
    app: tauri::AppHandle,
) -> Result<RuntimeInfo, &'static str> {
    Ok(RuntimeInfo {
        api_version: 1,
        mode: "tauri-preview",
        real_mail: false,
        version: app.package_info().version.to_string(),
        theme: profile
            .theme()
            .map_err(|_| "Could not read the preview preferences.")?
            .map(Theme::as_str),
    })
}

#[tauri::command]
async fn preview_set_theme(
    profile: State<'_, PreviewProfile>,
    theme: String,
) -> Result<(), &'static str> {
    let theme = Theme::parse(&theme).ok_or("Unsupported preview theme.")?;
    profile
        .set_theme(theme)
        .map_err(|_| "Could not save the preview theme.")
}

fn allowed_navigation(url: &Url, dev_url: Option<&Url>) -> bool {
    // Tauri serves its assets as tauri://localhost on Unix and http://tauri.localhost
    // on Windows. Ignore paths/fragments so router history remains available.
    let is_app = match (url.scheme(), url.host_str(), url.port()) {
        ("tauri", Some("localhost"), None) | ("http", Some("tauri.localhost"), None) => true,
        _ => false,
    };
    is_app
        || dev_url.is_some_and(|dev| {
            url.scheme() == dev.scheme()
                && url.host_str() == dev.host_str()
                && url.port_or_known_default() == dev.port_or_known_default()
        })
}

#[tauri::command]
async fn open_mail_link(url: String) -> Result<(), &'static str> {
    let url = mail_link::validated_web_url(&url).ok_or("This is not a valid web link.")?;
    tauri::async_runtime::spawn_blocking(move || open::that_detached(url.as_str()))
        .await
        .map_err(|_| "Could not start your browser.")?
        .map_err(|_| "Could not open this link in your browser.")
}

fn main() {
    // Configure libgit2 globals before Tauri creates worker threads.
    unsafe { inlark_tauri_preview::repository_worktree::initialize_network() }
        .expect("could not initialize repository networking");
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            preview_runtime_info,
            preview_set_theme,
            open_mail_link,
            google_commands::google_status,
            google_commands::google_connect,
            google_commands::google_cancel_connect,
            google_commands::google_calendar_list,
            google_commands::google_calendar_events,
            google_commands::google_calendar_event,
            google_commands::google_calendar_create,
            google_commands::google_calendar_update,
            google_commands::google_calendar_delete,
            codex_commands::codex_enabled,
            codex_commands::codex_set_enabled,
            codex_commands::codex_status,
            codex_commands::codex_run,
            codex_commands::codex_task_run,
            codex_commands::codex_plan_mail,
            codex_commands::assistant_provider,
            codex_commands::assistant_set_provider,
            codex_commands::claude_set_key,
            local_tool_commands::local_tools_status,
            local_tool_commands::local_tool_manage,
            docker_commands::docker_overview,
            docker_commands::docker_resources,
            docker_commands::docker_remove,
            docker_commands::docker_container_action,
            docker_commands::docker_container_logs,
            docker_commands::docker_open_desktop,
            storage_commands::storage_locations,
            storage_commands::storage_scan_start,
            storage_commands::storage_scan_status,
            storage_commands::storage_scan_cancel,
            storage_commands::storage_folder,
            storage_commands::storage_reveal,
            storage_commands::storage_trash,
            calendar_commands::calendar_feeds_list,
            calendar_commands::calendar_feeds_add,
            calendar_commands::calendar_feeds_remove,
            calendar_commands::calendar_feeds_refresh,
            contacts_commands::contacts_list,
            contacts_commands::contacts_save,
            contacts_commands::contacts_export,
            project_commands::projects_list,
            project_commands::projects_edit,
            project_commands::projects_link,
            project_commands::projects_open,
            project_commands::projects_link_repository,
            appstore_commands::appstore_connected,
            appstore_commands::appstore_connect,
            appstore_commands::appstore_disconnect,
            appstore_commands::appstore_apps,
            appstore_commands::appstore_versions,
            appstore_commands::appstore_reviews,
            appstore_commands::appstore_builds,
            revenuecat_commands::revenuecat_connected,
            revenuecat_commands::revenuecat_connect,
            revenuecat_commands::revenuecat_disconnect,
            revenuecat_commands::revenuecat_projects,
            revenuecat_commands::revenuecat_overview,
            revenuecat_commands::revenuecat_apps,
            revenuecat_commands::revenuecat_products,
            revenuecat_commands::revenuecat_customers,
            revenuecat_commands::revenuecat_subscriptions,
            github_commands::github_connection,
            github_commands::github_connect,
            github_commands::github_disconnect,
            github_commands::github_repositories,
            github_commands::github_repository,
            repository_commands::repository_choose_folder,
            repository_commands::repository_local_status,
            repository_commands::repository_clone,
            repository_commands::repository_attach,
            repository_commands::repository_diff,
            repository_commands::repository_stage,
            repository_commands::repository_commit,
            repository_commands::repository_generate_commit_message,
            repository_commands::repository_create_branch,
            repository_commands::repository_switch_branch,
            repository_commands::repository_fetch,
            repository_commands::repository_pull,
            repository_commands::repository_push,
            repository_commands::repository_reveal,
            repository_commands::repository_create_pull_request,
            repository_commands::repository_find_pull_request,
            repository_project_commands::repository_dependencies,
            repository_project_commands::repository_dependencies_saved,
            repository_check_commands::repository_check_environment,
            repository_check_commands::repository_check_configure,
            repository_check_commands::repository_check_runs,
            repository_check_commands::repository_check_start,
            repository_check_commands::repository_check_cancel,
            repository_check_commands::repository_check_scaffold,
            repository_check_commands::repository_screens,
            repository_check_commands::repository_flows,
            repository_check_commands::repository_screen_scan,
            repository_check_commands::repository_probe_plan,
            repository_check_commands::repository_probe_start,
            repository_check_commands::repository_flow_video,
            repository_check_commands::repository_qa_evidence,
            repository_check_commands::repository_maestro_environment,
            repository_check_commands::repository_maestro_apps,
            repository_check_commands::repository_maestro_install_app,
            repository_check_commands::repository_maestro_start,
            repository_check_commands::repository_maestro_create_device,
            repository_check_commands::repository_screen_image,
            repository_project_commands::repository_tasks,
            repository_project_commands::repository_task_create,
            repository_project_commands::repository_task_start,
            repository_project_commands::repository_task_reply,
            repository_project_commands::repository_task_attach_image,
            repository_project_commands::repository_task_image,
            subscription_commands::gmail_subscriptions_list,
            subscription_commands::gmail_subscriptions_scan,
            subscription_commands::gmail_subscriptions_unsubscribe,
            gmail_cleanup_commands::gmail_cleanup_list,
            gmail_cleanup_commands::gmail_cleanup_add,
            gmail_cleanup_commands::gmail_cleanup_remove,
            gmail_cleanup_commands::gmail_cleanup_tick,
            jmap_commands::jmap_connect,
            jmap_commands::jmap_disconnect,
            jmap_commands::jmap_mailboxes,
            jmap_commands::jmap_email_query,
            jmap_commands::jmap_email_get,
            jmap_commands::jmap_identities,
            jmap_commands::jmap_send,
            gmail_commands::gmail_connect,
            gmail_commands::gmail_restore,
            gmail_commands::gmail_disconnect,
            gmail_commands::gmail_mailboxes,
            gmail_commands::gmail_email_query,
            gmail_commands::gmail_email_get,
            gmail_commands::gmail_conversation_get,
            gmail_commands::gmail_unsubscribe,
            gmail_commands::gmail_attachment_get,
            gmail_commands::gmail_identities,
            gmail_commands::gmail_send,
            gmail_commands::gmail_schedule_list,
            gmail_commands::gmail_schedule_add,
            gmail_commands::gmail_schedule_cancel,
            gmail_commands::gmail_schedule_remove,
            gmail_commands::gmail_schedule_tick,
            gmail_commands::gmail_schedule_reconcile,
            gmail_followups::gmail_followup_list,
            gmail_followups::gmail_followup_add,
            gmail_followups::gmail_followup_dismiss,
            gmail_followups::gmail_followup_check,
            gmail_followups::gmail_followup_resolve,
            gmail_commands::gmail_set_read,
            gmail_commands::gmail_set_starred,
            gmail_commands::gmail_archive,
            gmail_commands::gmail_trash,
            gmail_commands::gmail_undo_move,
            gmail_commands::gmail_drafts_supported,
            gmail_commands::gmail_draft_load,
            gmail_commands::gmail_draft_save,
            gmail_commands::gmail_draft_clear
        ])
        .setup(|app| {
            app.manage(jmap_live::JmapState::default());
            let profile = app.path().app_data_dir()?;
            app.manage(std::sync::Arc::new(storage::Storage::new(
                app.path().home_dir()?,
                profile.clone(),
            )));
            app.manage(inlark_tauri_preview::gmail::GmailState::persistent(
                &profile,
            ));
            app.manage(std::sync::Arc::new(codex_hook::CodexHook::new(
                profile.clone(),
            )));
            app.manage(gmail_drafts::Store::new(profile.clone()));
            app.manage(gmail_schedule::Store::new(profile.clone()));
            app.manage(gmail_followups::Store::new(profile.clone()));
            app.manage(gmail_cleanup_commands::Store::new(profile.clone()));
            app.manage(calendar_feeds::FeedStore::new(profile.clone()));
            app.manage(contacts::Store::new(profile.clone()));
            app.manage(projects::Store::new(profile.clone()));
            app.manage(std::sync::Arc::new(github::GitHub::new(&profile)?));
            app.manage(std::sync::Arc::new(
                inlark_tauri_preview::appstore::AppStore::new(&profile)?,
            ));
            app.manage(std::sync::Arc::new(
                inlark_tauri_preview::revenuecat::RevenueCat::new(&profile)?,
            ));
            app.manage(std::sync::Arc::new(
                inlark_tauri_preview::repository_worktree::Worktrees::new(&profile),
            ));
            app.manage(std::sync::Arc::new(repository_tasks::Store::new(
                profile.clone(),
            )));
            app.manage(std::sync::Arc::new(repository_dependencies::Cache::new(
                profile.clone(),
            )));
            app.manage(std::sync::Arc::new(repository_checks::Store::new(
                profile.clone(),
            )));
            app.manage(subscription_store::Store::new(profile.clone()));
            app.manage(PreviewProfile::new(profile));
            let config = app.config();
            let dev_url = if tauri::is_dev() {
                config.build.dev_url.clone()
            } else {
                None
            };
            WebviewWindowBuilder::from_config(app, &config.app.windows[0])?
                .on_navigation(move |url| allowed_navigation(url, dev_url.as_ref()))
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("could not start the inlark Tauri preview");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restricts_navigation_to_tauri_assets_and_explicit_development_origin() {
        let dev = Url::parse("http://127.0.0.1:1420").unwrap();
        let allowed = |url: &str, dev| allowed_navigation(&Url::parse(url).unwrap(), dev);
        assert!(allowed("tauri://localhost/index.html#/inbox", None));
        assert!(allowed("http://tauri.localhost/index.html", None));
        assert!(allowed("http://127.0.0.1:1420/index.html", Some(&dev)));
        assert!(!allowed("http://127.0.0.1:1420/index.html", None));
        assert!(!allowed("http://127.0.0.1:1421", Some(&dev)));
        assert!(!allowed("https://tauri.localhost.evil.test", Some(&dev)));
        assert!(!allowed("http://tauri.localhost:8080", None));
        assert!(!allowed("file:///tmp/index.html", None));
    }
}
