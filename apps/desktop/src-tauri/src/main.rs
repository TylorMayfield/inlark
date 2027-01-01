#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app_update;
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
mod event_log_commands;
mod local_process;
mod local_tool_commands;
mod local_tools;
mod location;
mod spotify;
mod spotify_commands;
mod storage;
mod storage_commands;
mod subscription_commands;
mod subscription_store;
mod weather;

mod clipboard;
mod gmail_cleanup_commands;
mod gmail_commands;
mod gmail_drafts;
mod gmail_followups;
mod gmail_schedule;
mod gmail_senders_commands;
mod google_commands;
mod jira_alerts;
mod jira_commands;
mod jmap_commands;
mod mail_alerts;
mod mail_link;
mod notes_commands;
mod notifications;
mod profile;
mod project_commands;
mod projects;
mod raindrop_commands;
mod zephyr_commands;

use inlark_tauri_preview::{
    event_log::{self, Event},
    jmap_live,
};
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
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            preview_runtime_info,
            preview_set_theme,
            open_mail_link,
            app_update::app_update_waiting,
            app_update::app_update_install,
            event_log_commands::event_log_changes,
            event_log_commands::event_log_record,
            event_log_commands::event_log_clear,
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
            spotify_commands::spotify_installed,
            spotify_commands::spotify_player,
            spotify_commands::spotify_control,
            spotify_commands::spotify_permissions,
            spotify_commands::spotify_play,
            spotify_commands::spotify_account,
            spotify_commands::spotify_connect,
            spotify_commands::spotify_connect_cancel,
            spotify_commands::spotify_disconnect,
            spotify_commands::spotify_list,
            spotify_commands::spotify_search,
            spotify_commands::spotify_episodes,
            weather::weather_forecast,
            weather::weather_towns,
            location::location_find,
            location::location_permissions,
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
            subscription_commands::gmail_subscriptions_list,
            subscription_commands::gmail_subscriptions_scan,
            subscription_commands::gmail_subscriptions_unsubscribe,
            gmail_cleanup_commands::gmail_cleanup_list,
            gmail_cleanup_commands::gmail_cleanup_add,
            gmail_cleanup_commands::gmail_cleanup_remove,
            gmail_cleanup_commands::gmail_cleanup_tick,
            gmail_senders_commands::gmail_senders_scan,
            gmail_senders_commands::gmail_senders_clear,
            gmail_senders_commands::gmail_senders_kept_out,
            gmail_senders_commands::gmail_senders_keep_out,
            gmail_senders_commands::gmail_senders_let_in,
            gmail_senders_commands::gmail_senders_tick,
            zephyr_commands::zephyr_status,
            zephyr_commands::zephyr_connect,
            zephyr_commands::zephyr_disconnect,
            zephyr_commands::zephyr_projects,
            zephyr_commands::zephyr_mine,
            zephyr_commands::zephyr_cycles,
            zephyr_commands::zephyr_cycle,
            zephyr_commands::zephyr_library,
            zephyr_commands::zephyr_case,
            zephyr_commands::zephyr_test,
            zephyr_commands::zephyr_picture,
            zephyr_commands::zephyr_result,
            zephyr_commands::zephyr_comment,
            zephyr_commands::zephyr_steps,
            zephyr_commands::zephyr_recent,
            zephyr_commands::zephyr_options,
            zephyr_commands::zephyr_create_case,
            zephyr_commands::zephyr_save_case,
            zephyr_commands::zephyr_create_cycle,
            zephyr_commands::zephyr_plan,
            zephyr_commands::zephyr_log_run,
            raindrop_commands::raindrop_status,
            raindrop_commands::raindrop_connect,
            raindrop_commands::raindrop_disconnect,
            raindrop_commands::raindrop_shelf,
            raindrop_commands::raindrop_list,
            raindrop_commands::raindrop_add,
            raindrop_commands::raindrop_change,
            raindrop_commands::raindrop_trash,
            raindrop_commands::raindrop_remove,
            raindrop_commands::raindrop_create_collection,
            clipboard::copy_formatted,
            notes_commands::notes_list,
            notes_commands::notes_read,
            notes_commands::notes_create,
            notes_commands::notes_save,
            notes_commands::notes_star,
            notes_commands::notes_arrange,
            notes_commands::notes_trash,
            notes_commands::notes_restore,
            notes_commands::notes_remove,
            notes_commands::notes_search,
            notes_commands::notes_files_folder,
            notes_commands::notes_file_begin,
            notes_commands::notes_file_append,
            notes_commands::notes_file_finish,
            notes_commands::notes_file_cancel,
            notes_commands::notes_file_read,
            notes_commands::notes_file_open,
            notes_commands::notes_folder_open,
            notes_commands::notes_bucket,
            notes_commands::notes_bucket_connect,
            notes_commands::notes_bucket_disconnect,
            notes_commands::notes_sync,
            jira_commands::jira_status,
            jira_commands::jira_connect,
            jira_commands::jira_disconnect,
            jira_commands::jira_tickets,
            jira_commands::jira_ticket,
            jira_commands::jira_image,
            jira_commands::jira_media,
            jira_commands::jira_comments,
            jira_commands::jira_comment,
            jira_commands::jira_people,
            jira_commands::jira_transitions,
            jira_commands::jira_transition,
            jira_commands::jira_watch,
            jira_commands::jira_assign_to_me,
            jira_commands::jira_relations,
            jira_commands::jira_link,
            jira_commands::jira_unlink,
            jira_commands::jira_labels,
            jira_commands::jira_boards,
            jira_commands::jira_board,
            jira_commands::jira_sprints,
            jira_commands::jira_branches,
            jira_commands::jira_teams,
            jira_commands::jira_releases,
            jira_commands::jira_release_names,
            jira_commands::jira_label,
            jira_alerts::jira_alerts_listen,
            jira_alerts::jira_alerts_set,
            jira_alerts::jira_alerts_test,
            mail_alerts::mail_alert_show,
            mail_alerts::mail_alerts_listen,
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
            gmail_commands::gmail_conversation_find,
            gmail_commands::gmail_saved_search,
            gmail_commands::gmail_saved_text,
            gmail_commands::gmail_saved_status,
            gmail_commands::gmail_saved_enable,
            gmail_commands::gmail_unsubscribe,
            gmail_commands::gmail_attachment_get,
            gmail_commands::gmail_identities,
            gmail_commands::gmail_send,
            gmail_commands::gmail_invite_answer,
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
            gmail_commands::gmail_draft_list,
            gmail_commands::gmail_draft_load,
            gmail_commands::gmail_draft_save,
            gmail_commands::gmail_draft_clear
        ])
        .setup(|app| {
            app.manage(jmap_live::JmapState::default());
            let profile = app.path().app_data_dir()?;
            let version = app_update::running_build()
                .unwrap_or_else(|| app.package_info().version.to_string());
            event_log::start(&profile, &version);
            let updates = std::sync::Arc::new(app_update::Updates::new(&profile));
            app.manage(updates.clone());
            std::thread::spawn(move || updates.clean());
            app.manage(std::sync::Arc::new(storage::Storage::new(
                app.path().home_dir()?,
                profile.clone(),
            )));
            let gmail = inlark_tauri_preview::gmail::GmailState::persistent(&profile);
            let saved = inlark_tauri_preview::gmail::SavedMail::new(&profile, gmail.clone());
            saved.start();
            app.manage(saved);
            app.manage(gmail);
            app.manage(std::sync::Arc::new(codex_hook::CodexHook::new(
                profile.clone(),
            )));
            app.manage(gmail_drafts::Store::new(profile.clone()));
            app.manage(gmail_schedule::Store::new(profile.clone()));
            app.manage(gmail_followups::Store::new(profile.clone()));
            app.manage(gmail_cleanup_commands::Store::new(profile.clone()));
            app.manage(gmail_senders_commands::Store::new(profile.clone()));
            app.manage(calendar_feeds::FeedStore::new(profile.clone()));
            let jira = std::sync::Arc::new(inlark_tauri_preview::jira::JiraState::new(&profile));
            app.manage(std::sync::Arc::new(
                inlark_tauri_preview::zephyr::ZephyrState::new(&profile, jira.clone()),
            ));
            app.manage(std::sync::Arc::new(
                inlark_tauri_preview::spotify_library::Library::new(&profile),
            ));
            app.manage(std::sync::Arc::new(
                inlark_tauri_preview::raindrop::RaindropState::new(&profile),
            ));
            app.manage(mail_alerts::Opener::default());
            app.manage(jira_alerts::Listener::default());
            jira_alerts::start(app.handle().clone(), jira.clone());
            app.manage(jira);
            app.manage(std::sync::Arc::new(
                inlark_tauri_preview::notes::NotesState::new(&profile),
            ));
            app.manage(contacts::Store::new(profile.clone()));
            app.manage(projects::Store::new(profile.clone()));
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
        .build(tauri::generate_context!())
        .expect("could not start the inlark Tauri preview")
        .run(|_, event| {
            if let tauri::RunEvent::Exit = event {
                event_log::add(Event::new("app_close", event_log::State::Noted));
            }
        });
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
