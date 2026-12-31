//! The system's notifications, under inlark's own name where the system allows it.
use notify_rust::{Notification, NotificationResponse};
use tauri::AppHandle;

pub fn new(app: &AppHandle, title: &str, text: &str) -> Notification {
    let id = &app.config().identifier;
    let mut notification = Notification::new();
    notification.summary(title).body(text);
    #[cfg(target_os = "macos")]
    {
        // Only an installed app has a name of its own to macOS.
        let sender = if tauri::is_dev() {
            "com.apple.Terminal"
        } else {
            id
        };
        let _ = notify_rust::set_application(sender);
    }
    #[cfg(windows)]
    if !tauri::is_dev() {
        notification.app_id(id);
    }
    #[cfg(target_os = "linux")]
    {
        let _ = id;
        notification.appname("inlark");
    }
    notification
}

/// Shows it and waits until it is clicked or gone. Blocks, so it needs a thread of its own.
pub fn show_until_clicked(mut notification: Notification) -> bool {
    // Linux only reports a click on a notification that offers one.
    #[cfg(target_os = "linux")]
    notification.action("default", "Open");
    #[cfg(not(target_os = "linux"))]
    let _ = &mut notification;
    let mut clicked = false;
    if let Ok(shown) = notification.show() {
        let _ = shown.wait_for_response(|response: &NotificationResponse| {
            clicked = matches!(response, NotificationResponse::Default);
        });
    }
    clicked
}
