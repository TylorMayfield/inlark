//! Controls the Spotify app on this Mac through its scripting interface.
//!
//! Spotify itself plays the sound and holds the sign-in, so nothing here needs an account, a key
//! or a network request. Finding something to play does, in `spotify_library`.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Installed {
    /// Only the Mac app can be controlled this way.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    Unsupported,
    Missing,
    Ready,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    /// Opens Spotify in the background if needed, then plays.
    Start,
    Play,
    Pause,
    Next,
    Previous,
    Shuffle,
    /// Brings Spotify's own window to the front.
    Show,
}

impl Action {
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn name(self) -> &'static str {
        match self {
            Self::Start => "start",
            Self::Play => "play",
            Self::Pause => "pause",
            Self::Next => "next",
            Self::Previous => "previous",
            Self::Shuffle => "shuffle",
            Self::Show => "show",
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    id: String,
    name: String,
    artist: String,
    album: String,
    artwork: Option<String>,
    /// Seconds.
    duration: f64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Player {
    Missing,
    Closed,
    /// macOS was told not to let inlark control Spotify.
    Denied,
    Open {
        playing: bool,
        shuffling: bool,
        /// Seconds.
        position: f64,
        track: Option<Track>,
    },
}

#[cfg(target_os = "macos")]
const SCRIPT: &str = include_str!("spotify.js");
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const FAILED: &str = "Couldn’t reach Spotify.";

/// Reads what the script printed, or why macOS stopped it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn read(success: bool, stdout: &str, stderr: &str) -> Result<Player, &'static str> {
    if !success {
        // errAEEventNotPermitted, the same in every language.
        return if stderr.contains("-1743") {
            Ok(Player::Denied)
        } else {
            Err(FAILED)
        };
    }
    serde_json::from_str(stdout.trim()).map_err(|_| FAILED)
}

#[cfg(target_os = "macos")]
fn script(words: &[&str]) -> Result<crate::local_process::Output, &'static str> {
    use std::{path::Path, time::Duration};
    crate::local_process::invoke(
        Path::new("/usr/bin/osascript"),
        &[&["-l", "JavaScript", "-e", SCRIPT], words].concat(),
        "",
        Path::new("/"),
        // The first use waits here while macOS asks whether inlark may control Spotify.
        Duration::from_secs(60),
    )
    .map_err(|_| FAILED)
}

#[cfg(target_os = "macos")]
pub fn installed() -> Result<Installed, &'static str> {
    let output = script(&["installed"])?;
    match (output.success, output.stdout.trim()) {
        (true, "true") => Ok(Installed::Ready),
        (true, "false") => Ok(Installed::Missing),
        _ => Err(FAILED),
    }
}

#[cfg(target_os = "macos")]
pub fn player(action: Option<Action>) -> Result<Player, &'static str> {
    let output = script(&[action.map_or("status", Action::name)])?;
    read(output.success, &output.stdout, &output.stderr)
}

/// Plays something that was picked, within the album, playlist or podcast it was found in.
#[cfg(target_os = "macos")]
pub fn play(uri: &str, context: Option<&str>) -> Result<Player, &'static str> {
    use inlark_tauri_preview::spotify_library::playable;
    if !playable(uri) || !context.is_none_or(playable) {
        return Err("Spotify can’t play this.");
    }
    let output = script(&[&["pick", uri][..], context.as_slice()].concat())?;
    read(output.success, &output.stdout, &output.stderr)
}

#[cfg(target_os = "macos")]
pub fn open_permissions() -> Result<(), &'static str> {
    open::that_detached(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
    )
    .map_err(|_| "Could not open System Settings.")
}

#[cfg(not(target_os = "macos"))]
pub fn installed() -> Result<Installed, &'static str> {
    Ok(Installed::Unsupported)
}

#[cfg(not(target_os = "macos"))]
pub fn player(_: Option<Action>) -> Result<Player, &'static str> {
    Ok(Player::Missing)
}

#[cfg(not(target_os = "macos"))]
pub fn play(_: &str, _: Option<&str>) -> Result<Player, &'static str> {
    Ok(Player::Missing)
}

#[cfg(not(target_os = "macos"))]
pub fn open_permissions() -> Result<(), &'static str> {
    Err("Only a Mac has this setting.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_player() {
        let printed = r#"{"state":"open","playing":true,"shuffling":false,"position":12.5,
            "track":{"id":"spotify:track:1","name":"Song","artist":"Artist","album":"Album",
            "artwork":"https://i.scdn.co/image/1","duration":200}}"#;
        let Ok(Player::Open { playing, track, .. }) = read(true, printed, "") else {
            panic!("the player should be open");
        };
        assert!(playing);
        assert_eq!(track.unwrap().name, "Song");
        assert_eq!(
            read(true, "{\"state\":\"closed\"}\n", ""),
            Ok(Player::Closed)
        );
    }

    #[test]
    fn tells_a_refusal_from_a_failure() {
        let refused = "execution error: Error: Error: Not authorised to send Apple events. (-1743)";
        assert_eq!(read(false, "", refused), Ok(Player::Denied));
        assert_eq!(read(false, "", "execution error (-600)"), Err(FAILED));
        assert_eq!(read(true, "not json", ""), Err(FAILED));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_script_runs_without_touching_spotify() {
        // Asking what is installed sends Spotify nothing, so this needs neither it nor permission.
        assert!(matches!(
            installed(),
            Ok(Installed::Ready | Installed::Missing)
        ));
    }
}
