//! Bounded native preferences for the isolated Tauri preview. Never put account secrets here.
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Theme {
    System,
    Light,
    Dark,
}

impl Theme {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "system" => Some(Self::System),
            "light" => Some(Self::Light),
            "dark" => Some(Self::Dark),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
}

#[derive(Debug, Eq, PartialEq)]
pub enum ProfileError {
    Read,
    Write,
    Busy,
}

pub struct PreviewProfile {
    directory: PathBuf,
    operation: Mutex<()>,
}

impl PreviewProfile {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            operation: Mutex::new(()),
        }
    }

    fn file(&self) -> PathBuf {
        self.directory.join("theme-v1")
    }

    pub fn theme(&self) -> Result<Option<Theme>, ProfileError> {
        let _guard = self.operation.lock().map_err(|_| ProfileError::Busy)?;
        let file = match File::open(self.file()) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(ProfileError::Read),
        };
        let mut bytes = Vec::new();
        // Accept only the tiny file format the writer emits, irrespective of file size on disk.
        file.take(8)
            .read_to_end(&mut bytes)
            .map_err(|_| ProfileError::Read)?;
        Ok(std::str::from_utf8(&bytes)
            .ok()
            .and_then(|stored| stored.strip_suffix('\n'))
            .and_then(Theme::parse))
    }

    pub fn set_theme(&self, theme: Theme) -> Result<(), ProfileError> {
        let _guard = self.operation.lock().map_err(|_| ProfileError::Busy)?;
        fs::create_dir_all(&self.directory).map_err(|_| ProfileError::Write)?;
        replace(&self.file(), theme).map_err(|_| ProfileError::Write)
    }
}

fn replace(target: &Path, theme: Theme) -> std::io::Result<()> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);
    let temp = target.with_extension(format!(
        "tmp-{}-{}",
        std::process::id(),
        NEXT_TEMP.fetch_add(1, Ordering::Relaxed)
    ));
    let file = File::create_new(&temp)?;
    let result = (|| {
        let mut file = file;
        writeln!(file, "{}", theme.as_str())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, target)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            Self(std::env::temp_dir().join(format!(
                "inlark-theme-test-{}-{nonce}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            )))
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
            let _ = fs::remove_file(&self.0);
        }
    }

    #[test]
    fn persists_and_replaces_the_theme_across_profile_starts() {
        let dir = TempDir::new();
        let profile = PreviewProfile::new(dir.0.clone());
        assert_eq!(profile.theme(), Ok(None));
        assert!(!dir.0.exists());
        profile.set_theme(Theme::Light).unwrap();
        let reopened = PreviewProfile::new(dir.0.clone());
        assert_eq!(reopened.theme(), Ok(Some(Theme::Light)));
        reopened.set_theme(Theme::Dark).unwrap();
        assert_eq!(profile.theme(), Ok(Some(Theme::Dark)));
        profile.set_theme(Theme::System).unwrap();
        assert_eq!(reopened.theme(), Ok(Some(Theme::System)));
    }

    #[test]
    fn malformed_content_does_not_become_a_preference() {
        let dir = TempDir::new();
        let profile = PreviewProfile::new(dir.0.clone());
        fs::create_dir_all(&dir.0).unwrap();
        for input in ["bad\n", "light\nextra", "dark", "dark\n\n"] {
            fs::write(profile.file(), input).unwrap();
            assert_eq!(profile.theme(), Ok(None));
        }
        assert_eq!(Theme::parse("../../anything"), None);
    }

    #[test]
    fn write_failure_is_reported_without_a_successful_preference() {
        let dir = TempDir::new();
        File::create(&dir.0).unwrap();
        let profile = PreviewProfile::new(dir.0.clone());
        assert_eq!(profile.set_theme(Theme::Dark), Err(ProfileError::Write));
        assert!(dir.0.is_file());
    }
}
