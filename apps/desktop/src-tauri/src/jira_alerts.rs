//! Shows news about watched Jira tickets: in the app, and as a system notification while the
//! person is somewhere else.
use inlark_tauri_preview::jira::{Error, JiraState, News, Result};
use notify_rust::Notification;
use std::sync::{Arc, Mutex};
use tauri::{ipc::Channel, AppHandle, Manager, State};

/// More at once become a single notification.
const SEPARATELY: usize = 3;

#[derive(Default)]
pub struct Listener(Mutex<Option<Channel<Vec<News>>>>);

impl Listener {
    fn tell(&self, news: Vec<News>) {
        if let Some(channel) = &*self.0.lock().unwrap_or_else(|e| e.into_inner()) {
            let _ = channel.send(news);
        }
    }
}

pub fn start(app: AppHandle, jira: Arc<JiraState>) {
    std::thread::spawn(move || {
        jira.watch_for_news(|news| {
            let away = !app
                .get_webview_window("main")
                .and_then(|window| window.is_focused().ok())
                .unwrap_or(false);
            app.state::<Listener>().tell(news.clone());
            if away {
                for (title, text) in notifications(&news) {
                    // The app itself shows the same news, so nothing is lost without permission.
                    let _ = notify(&app, &title, &text);
                }
            }
        })
    });
}

fn notifications(news: &[News]) -> Vec<(String, String)> {
    if news.len() > SEPARATELY {
        let keys: Vec<_> = news.iter().take(5).map(|item| item.key.as_str()).collect();
        let more = if news.len() > keys.len() {
            " and more"
        } else {
            ""
        };
        return vec![(
            format!("{} watched tickets changed", news.len()),
            format!("{}{more}", keys.join(", ")),
        )];
    }
    news.iter()
        .map(|item| {
            let title = format!("{} {}", item.key, item.title);
            (title.trim().to_owned(), item.text.clone())
        })
        .collect()
}

fn notify(app: &AppHandle, title: &str, text: &str) -> notify_rust::error::Result<()> {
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
    notification.show().map(|_| ())
}

/// Where the app wants to hear about news. A reloaded window replaces the one before.
#[tauri::command]
pub fn jira_alerts_listen(listener: State<'_, Listener>, news: Channel<Vec<News>>) {
    *listener.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(news);
}

#[tauri::command]
pub async fn jira_alerts_set(jira: State<'_, Arc<JiraState>>, on: bool, every: u32) -> Result<()> {
    let jira = jira.inner().clone();
    tauri::async_runtime::spawn_blocking(move || jira.set_alerts(on, every))
        .await
        .map_err(|_| Error::other("Jira stopped responding. Try again."))?
}

#[tauri::command]
pub async fn jira_alerts_test(app: AppHandle) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        notify(
            &app,
            "Jira alerts look like this",
            "Priya Nair: A comment on a ticket you watch",
        )
    })
    .await
    .map_err(|_| Error::other("The test alert couldn’t be sent."))?
    .map_err(|_| Error::other("Your system didn’t accept the test alert."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn many_changes_become_one_notification() {
        let news = |count: usize| -> Vec<News> {
            (1..=count)
                .map(|n| News {
                    key: format!("SHOP-{n}"),
                    title: "Checkout".into(),
                    text: "Priya: Hi".into(),
                })
                .collect()
        };
        assert_eq!(notifications(&news(3)).len(), 3);
        assert_eq!(notifications(&news(1))[0].0, "SHOP-1 Checkout");
        assert_eq!(
            notifications(&news(7)),
            [(
                "7 watched tickets changed".to_owned(),
                "SHOP-1, SHOP-2, SHOP-3, SHOP-4, SHOP-5 and more".to_owned()
            )]
        );
    }
}
