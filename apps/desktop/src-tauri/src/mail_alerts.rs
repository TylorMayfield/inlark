//! Shows alerts about mail as system notifications, and opens the email when one is clicked. The
//! workspace decides which mail deserves one.
use crate::notifications;
use serde::Deserialize;
use std::sync::Mutex;
use tauri::{ipc::Channel, AppHandle, Manager, State};

#[derive(Default)]
pub struct Opener(Mutex<Option<Channel<String>>>);

#[derive(Deserialize)]
pub struct Alert {
    id: String,
    title: String,
    account: String,
    text: String,
}

/// Where the app wants to hear about clicks. A reloaded window replaces the one before.
#[tauri::command]
pub fn mail_alerts_listen(opener: State<'_, Opener>, opened: Channel<String>) {
    *opener.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(opened);
}

#[tauri::command]
pub fn mail_alert_show(app: AppHandle, alert: Alert) -> Result<(), &'static str> {
    let mut notification = notifications::new(&app, &alert.title, &alert.text);
    if !alert.account.is_empty() {
        notification.subtitle(&alert.account);
    }
    // Waiting for a click lasts as long as the notification does.
    std::thread::Builder::new()
        .name("mail-alert".into())
        .spawn(move || {
            let clicked = notifications::show_until_clicked(notification);
            if clicked {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                let opener = app.state::<Opener>();
                let channel = opener.0.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(channel) = &*channel {
                    let _ = channel.send(alert.id);
                }
            }
        })
        .map(|_| ())
        .map_err(|_| "The alert couldn’t be shown.")
}
