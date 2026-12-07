//! Select a supported local Android build JDK without changing the user's shell or system Java.
use std::{
    env, fs,
    io::Read,
    path::{Path, PathBuf},
};

pub struct Jdk {
    pub home: PathBuf,
    pub major: u32,
}

fn inspect(home: PathBuf) -> Option<Jdk> {
    if !home.is_absolute()
        || !["java", "javac"].iter().all(|name| {
            home.join("bin")
                .join(if cfg!(windows) {
                    format!("{name}.exe")
                } else {
                    (*name).into()
                })
                .is_file()
        })
    {
        return None;
    }
    let release = fs::read_to_string(home.join("release")).ok()?;
    let version = release.lines().find_map(|line| {
        line.trim()
            .strip_prefix("JAVA_VERSION=")
            .map(|value| value.trim_matches('"'))
    })?;
    let major = version.split(['.', '-', '+']).next()?.parse().ok()?;
    matches!(major, 17 | 21).then_some(Jdk { home, major })
}

fn select(
    explicit: Option<PathBuf>,
    candidates: Vec<PathBuf>,
    required: Option<u32>,
) -> Option<Jdk> {
    let matches = |jdk: &Jdk| required.is_none_or(|major| major == jdk.major);
    if let Some(jdk) = explicit.and_then(inspect).filter(matches) {
        return Some(jdk);
    }
    let mut candidates: Vec<_> = candidates
        .into_iter()
        .filter_map(inspect)
        .filter(matches)
        .collect();
    // React Native recommends 17. Java 21 also avoids Java 24+'s Prefab/JNA stderr warning,
    // which Android Gradle Plugin treats as a native configuration failure.
    candidates.sort_by_key(|jdk| jdk.major);
    candidates.into_iter().next()
}

fn installations(directory: &Path, candidates: &mut Vec<PathBuf>) {
    if let Ok(entries) = fs::read_dir(directory) {
        for entry in entries.flatten().take(100) {
            candidates.push(entry.path());
            candidates.push(entry.path().join("Contents/Home"));
        }
    }
}

pub fn daemon_version(android: &Path) -> Result<Option<u32>, &'static str> {
    let file = android.join("gradle/gradle-daemon-jvm.properties");
    let file = match fs::File::open(file) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Could not read this app’s Gradle daemon Java settings."),
    };
    let mut contents = String::new();
    file.take(65537)
        .read_to_string(&mut contents)
        .map_err(|_| "Could not read this app’s Gradle daemon Java settings.")?;
    if contents.len() > 65536 {
        return Err("This app’s Gradle daemon Java settings are too large to read.");
    }
    let version = contents.lines().find_map(|line| {
        let line = line.trim();
        if line.starts_with(['#', '!']) {
            return None;
        }
        let separator = line.find(|c: char| c == '=' || c == ':' || c.is_whitespace())?;
        let (key, value) = line.split_at(separator);
        (key == "toolchainVersion").then(|| value.trim_start_matches(['=', ':', ' ', '\t']).trim())
    });
    match version.and_then(|version| version.parse::<u32>().ok()) {
        Some(major @ (17 | 21)) => Ok(Some(major)),
        _ => Err("This app’s Gradle daemon settings must select JDK 17 or 21 for local Android tests. Update toolchainVersion in gradle/gradle-daemon-jvm.properties, then run again."),
    }
}

pub fn for_build(root: &Path) -> Result<Jdk, &'static str> {
    let android = if root
        .join("android")
        .join(if cfg!(windows) {
            "gradlew.bat"
        } else {
            "gradlew"
        })
        .is_file()
    {
        root.join("android")
    } else {
        root.to_owned()
    };
    let required = daemon_version(&android)?;
    let explicit = env::var_os("JAVA_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from);
    let mut candidates = Vec::new();
    if let Some(home) = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        let home = PathBuf::from(home);
        for directory in [
            ".sdkman/candidates/java",
            ".jdks",
            ".local/share/mise/installs/java",
            "Library/Java/JavaVirtualMachines",
        ] {
            installations(&home.join(directory), &mut candidates);
        }
    }
    #[cfg(target_os = "macos")]
    {
        for prefix in ["/opt/homebrew/opt", "/usr/local/opt"] {
            for version in [17, 21] {
                candidates.push(PathBuf::from(format!(
                    "{prefix}/openjdk@{version}/libexec/openjdk.jdk/Contents/Home"
                )));
            }
        }
        installations(
            Path::new("/Library/Java/JavaVirtualMachines"),
            &mut candidates,
        );
        candidates.push(PathBuf::from(
            "/Applications/Android Studio.app/Contents/jbr/Contents/Home",
        ));
    }
    #[cfg(target_os = "linux")]
    {
        installations(Path::new("/usr/lib/jvm"), &mut candidates);
        candidates.extend(
            ["/opt/android-studio/jbr", "/usr/local/android-studio/jbr"].map(PathBuf::from),
        );
    }
    #[cfg(windows)]
    if let Some(programs) = env::var_os("ProgramFiles") {
        let programs = PathBuf::from(programs);
        for directory in ["Java", "Eclipse Adoptium", "Microsoft", "Zulu"] {
            installations(&programs.join(directory), &mut candidates);
        }
        candidates.push(programs.join("Android/Android Studio/jbr"));
    }
    for directory in crate::local_tools::search_directories() {
        let java = directory.join(if cfg!(windows) { "java.exe" } else { "java" });
        if let Ok(java) = fs::canonicalize(java) {
            if let Some(home) = java.parent().and_then(Path::parent) {
                candidates.push(home.to_owned());
            }
        }
    }
    select(explicit, candidates, required).ok_or(if required.is_some() {
        "Install the JDK 17 or 21 version selected by this app’s Gradle daemon settings, then run again. inlark detects standard installations automatically."
    } else {
        "Android app builds need JDK 17 or 21. Install JDK 17, then run again; inlark detects standard installations automatically. Java 24 and newer can fail native library setup."
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(root: &Path, name: &str, version: &str) -> PathBuf {
        let home = root.join(name);
        fs::create_dir_all(home.join("bin")).unwrap();
        for tool in ["java", "javac"] {
            fs::write(
                home.join("bin").join(if cfg!(windows) {
                    format!("{tool}.exe")
                } else {
                    tool.into()
                }),
                "fixture",
            )
            .unwrap();
        }
        fs::write(
            home.join("release"),
            format!("JAVA_VERSION=\"{version}\"\n"),
        )
        .unwrap();
        home
    }

    #[test]
    fn finds_homebrew_java_17_instead_of_the_system_java_25() {
        let root = tempfile::tempdir().unwrap();
        let newest = fixture(root.path(), "system-java", "25.0.1");
        let supported = fixture(root.path(), "homebrew-java", "17.0.17");
        let jdk = select(Some(newest.clone()), vec![newest, supported.clone()], None).unwrap();
        assert_eq!(jdk.home, supported);
        assert_eq!(jdk.major, 17);
    }

    #[test]
    fn keeps_supported_explicit_java_and_prefers_17_during_discovery() {
        let root = tempfile::tempdir().unwrap();
        let seventeen = fixture(root.path(), "jdk-17", "17.0.17+1");
        let twenty_one = fixture(root.path(), "JDK with spaces", "21.0.9");
        assert_eq!(
            select(Some(twenty_one.clone()), vec![seventeen.clone()], None)
                .unwrap()
                .home,
            twenty_one
        );
        assert_eq!(
            select(None, vec![twenty_one.clone(), seventeen.clone()], None)
                .unwrap()
                .home,
            seventeen
        );
        assert_eq!(select(None, vec![twenty_one], None).unwrap().major, 21);
    }

    #[test]
    fn rejects_unsupported_incomplete_and_unidentified_java_installations() {
        let root = tempfile::tempdir().unwrap();
        let java_25 = fixture(root.path(), "jdk-25", "25.0.1");
        let java_11 = fixture(root.path(), "jdk-11", "11.0.2");
        let incomplete = fixture(root.path(), "jdk-17", "17.0.17");
        fs::remove_file(incomplete.join("release")).unwrap();
        assert!(select(
            Some(java_25.clone()),
            vec![java_25, java_11, incomplete],
            None
        )
        .is_none());
        assert!(select(Some(PathBuf::from("relative-jdk")), vec![], None).is_none());
    }

    #[test]
    fn respects_supported_daemon_criteria_instead_of_running_a_different_java() {
        let root = tempfile::tempdir().unwrap();
        let seventeen = fixture(root.path(), "jdk-17", "17.0.17");
        let twenty_one = fixture(root.path(), "jdk-21", "21.0.9");
        assert_eq!(daemon_version(root.path()).unwrap(), None);
        fs::create_dir(root.path().join("gradle")).unwrap();
        let file = root.path().join("gradle/gradle-daemon-jvm.properties");
        for contents in [
            "toolchainVersion=21\n",
            "# generated\n toolchainVersion : 21\n",
            "toolchainVersion 21\n",
        ] {
            fs::write(&file, contents).unwrap();
            let required = daemon_version(root.path()).unwrap();
            assert_eq!(required, Some(21));
            assert_eq!(
                select(Some(seventeen.clone()), vec![twenty_one.clone()], required)
                    .unwrap()
                    .major,
                21
            );
            assert!(select(None, vec![seventeen.clone()], required).is_none());
        }
        for contents in [
            "toolchainVersion=25\n",
            "toolchainVersion=invalid\n",
            "# no version\n",
        ] {
            fs::write(&file, contents).unwrap();
            assert!(daemon_version(root.path())
                .unwrap_err()
                .contains("toolchainVersion"));
        }
    }
}
