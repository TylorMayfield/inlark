//! Regenerate only native files owned by this runner, while moving (never copying) build caches.
use crate::repository_checks::model::Result;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{fs, io::Read, path::Path};

fn fingerprint(root: &Path, native: bool) -> Result<String> {
    fn visit(
        root: &Path,
        dir: &Path,
        native: bool,
        digest: &mut Sha256,
        count: &mut usize,
        total: &mut u64,
    ) -> Result<()> {
        let mut entries: Vec<_> = fs::read_dir(dir)
            .map_err(|_| "Could not inspect Android build inputs.")?
            .collect::<std::io::Result<_>>()
            .map_err(|_| "Could not inspect Android build inputs.")?;
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if matches!(
                name.as_ref(),
                ".git"
                    | ".agents"
                    | ".claude"
                    | ".codex"
                    | "node_modules"
                    | ".inlark"
                    | ".expo"
                    | ".gradle"
                    | ".cxx"
                    | ".kotlin"
                    | "build"
                    | "dist"
                    | "coverage"
                    | "deploy"
                    | "artifacts"
                    | "AppStore"
                    | "test-results"
                    | "playwright-report"
                    | ".inlark-results"
                    | ".DS_Store"
                    | "local.properties"
            ) || (!native && matches!(name.as_ref(), "android" | "ios"))
            {
                continue;
            }
            *count += 1;
            if *count > 30000 {
                return Err("This app has too many build inputs to verify safely.");
            }
            let kind = entry
                .file_type()
                .map_err(|_| "Could not inspect Android build inputs.")?;
            if kind.is_symlink() {
                return Err("An Android build input is a symbolic link. Keep the app’s build inputs in its checkout.");
            }
            if kind.is_dir() {
                visit(root, &entry.path(), native, digest, count, total)?;
            } else if kind.is_file() {
                let path = entry.path();
                let size = entry
                    .metadata()
                    .map_err(|_| "Could not inspect an Android build input.")?
                    .len();
                *total += size;
                if *total > 512 * 1024 * 1024 {
                    return Err("This app’s source inputs exceed the 512 MB verification limit.");
                }
                digest.update(
                    path.strip_prefix(root)
                        .unwrap()
                        .to_string_lossy()
                        .as_bytes(),
                );
                digest.update(size.to_le_bytes());
                let mut file =
                    fs::File::open(path).map_err(|_| "Could not read an Android build input.")?;
                let mut buffer = [0; 65536];
                loop {
                    let read = file
                        .read(&mut buffer)
                        .map_err(|_| "Could not read an Android build input.")?;
                    if read == 0 {
                        break;
                    }
                    digest.update(&buffer[..read]);
                }
            }
        }
        Ok(())
    }
    let mut digest = Sha256::new();
    visit(root, root, native, &mut digest, &mut 0, &mut 0)?;
    Ok(digest
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

const CACHE_PATHS: [&str; 6] = [
    ".gradle",
    "build",
    "app/build",
    ".cxx",
    "app/.cxx",
    ".kotlin",
];

fn save(path: &Path, value: &serde_json::Value) -> Result<()> {
    use std::io::Write;
    let mut file = tempfile::NamedTempFile::new_in(path.parent().unwrap())
        .map_err(|_| "Could not save Android build recovery state.")?;
    file.write_all(&serde_json::to_vec(value).unwrap())
        .and_then(|_| file.as_file().sync_all())
        .map_err(|_| "Could not save Android build recovery state.")?;
    file.persist(path)
        .map_err(|_| "Could not save Android build recovery state.")?;
    Ok(())
}

fn read(path: &Path) -> serde_json::Value {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn retain_interrupted_source(android: &Path, cache: &Path) -> Result<()> {
    if !android.exists() {
        return Ok(());
    }
    for index in 0..3 {
        let destination = cache.join(format!("recovered-native-{index}"));
        if !destination.exists() {
            return fs::rename(android, destination)
                .map_err(|_| "Could not preserve interrupted Android generation.");
        }
    }
    Err("Several interrupted Android projects were preserved. Review them before preparing another build.")
}

fn restore_caches(android: &Path, cache: &Path) -> Result<()> {
    for (index, relative) in CACHE_PATHS.iter().enumerate() {
        let saved = cache.join(format!("cache-{index}"));
        if !saved.exists() {
            continue;
        }
        let destination = android.join(relative);
        if destination.exists() {
            return Err(
                "An Android build cache could not be restored. The original cache has been kept.",
            );
        }
        fs::create_dir_all(destination.parent().unwrap())
            .map_err(|_| "Could not restore Android build cache folders.")?;
        fs::rename(saved, destination)
            .map_err(|_| "Could not restore the app’s incremental Android build cache.")?;
    }
    Ok(())
}

fn recover(android: &Path, cache: &Path) -> Result<()> {
    let transaction_file = cache.join("in-progress.json");
    if !transaction_file.exists() {
        return Ok(());
    }
    let transaction = read(&transaction_file);
    if !transaction["hadAndroid"].is_boolean() {
        return Err(
            "Android build recovery state could not be read. Existing files have been kept.",
        );
    }
    let previous = cache.join("previous-native");
    if transaction["committed"] == true {
        if previous.exists() {
            fs::remove_dir_all(&previous)
                .map_err(|_| "Could not finish Android build recovery.")?;
        }
        fs::remove_file(transaction_file)
            .map_err(|_| "Could not finish Android build recovery.")?;
        return Ok(());
    }
    if previous.exists() || transaction["hadAndroid"] == false {
        // A crash may occur halfway through putting caches back into the new source tree.
        // Move those caches back out before preserving that partial source and restoring the old tree.
        for (index, relative) in CACHE_PATHS.iter().enumerate() {
            let from = android.join(relative);
            let saved = cache.join(format!("cache-{index}"));
            if from.exists() && !saved.exists() {
                fs::rename(from, saved).map_err(|_| "Could not recover an Android build cache.")?;
            }
        }
    }
    if previous.exists() {
        retain_interrupted_source(android, cache)?;
        fs::rename(previous, android)
            .map_err(|_| "Could not restore the previous generated Android project.")?;
    } else if transaction["hadAndroid"] == false {
        retain_interrupted_source(android, cache)?;
    }
    restore_caches(android, cache)?;
    let receipt = cache.join("generated.json");
    if transaction["receipt"].is_null() {
        if receipt.exists() {
            fs::remove_file(&receipt).map_err(|_| "Could not finish Android build recovery.")?;
        }
    } else {
        save(&receipt, &transaction["receipt"])?;
    }
    fs::remove_file(transaction_file).map_err(|_| "Could not finish Android build recovery.")?;
    Ok(())
}

pub(super) fn prepare(root: &Path, generate: impl FnOnce() -> Result<()>) -> Result<()> {
    let android = root.join("android");
    let cache = root.join(".inlark/qa/android-native");
    for path in [root.join(".inlark"), root.join(".inlark/qa"), cache.clone()] {
        if fs::symlink_metadata(&path)
            .is_ok_and(|meta| !meta.is_dir() || meta.file_type().is_symlink())
        {
            return Err("The app’s Android build storage must be an ordinary folder.");
        }
        fs::create_dir_all(path).map_err(|_| "Could not prepare Android build storage.")?;
    }
    recover(&android, &cache)?;
    let source = fingerprint(root, false)?;
    let receipt_file = cache.join("generated.json");
    let receipt = read(&receipt_file);
    if android.exists() {
        if fs::symlink_metadata(&android).is_ok_and(|meta| meta.file_type().is_symlink()) {
            return Err("The app’s Android project cannot be a symbolic link.");
        }
        let current = fingerprint(&android, true)?;
        if receipt["native"].as_str() != Some(&current) {
            return Err("This app has an existing Android project with local native changes. Commit that native project to preserve it before automatic generation, or restore the generated project.");
        }
        if receipt["source"].as_str() == Some(&source) {
            return Ok(());
        }
    }
    let ignore = root.join(".inlark/qa/.gitignore");
    if !ignore.exists() {
        fs::write(ignore, "*\n").map_err(|_| "Could not ignore Android build storage.")?;
    }
    let previous = cache.join("previous-native");
    if previous.exists()
        || CACHE_PATHS
            .iter()
            .enumerate()
            .any(|(index, _)| cache.join(format!("cache-{index}")).exists())
    {
        return Err(
            "Android build cache ownership could not be verified. Existing files have been kept.",
        );
    }
    // The transaction is durable before the first rename. A restarted run can restore the old
    // generated project and caches even if the process exited in the middle of clean prebuild.
    let transaction_file = cache.join("in-progress.json");
    save(
        &transaction_file,
        &json!({ "hadAndroid": android.exists(), "receipt": receipt }),
    )?;
    let result = (|| {
        for (index, relative) in CACHE_PATHS.iter().enumerate() {
            let from = android.join(relative);
            if from.exists() {
                fs::rename(from, cache.join(format!("cache-{index}")))
                    .map_err(|_| "Could not preserve the app’s incremental Android build cache.")?;
            }
        }
        if android.exists() {
            fs::rename(&android, &previous)
                .map_err(|_| "Could not preserve the previous generated Android project.")?;
        }
        generate()?;
        let native = fingerprint(&android, true)?;
        save(
            &receipt_file,
            &json!({ "source": source, "native": native }),
        )?;
        restore_caches(&android, &cache)?;
        save(
            &transaction_file,
            &json!({ "hadAndroid": previous.exists(), "committed": true }),
        )?;
        // This is the verified, runner-owned generated source, with all reusable build caches moved out.
        if previous.exists() {
            fs::remove_dir_all(&previous)
                .map_err(|_| "Could not finish Android project preparation.")?;
        }
        fs::remove_file(&transaction_file)
            .map_err(|_| "Could not finish Android project preparation.")?;
        Ok(())
    })();
    if result.is_err() {
        recover(&android, &cache)?;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn regenerates_changed_source_without_losing_build_cache_or_native_edits() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("app.config.js"), "plugin enabled").unwrap();
        prepare(root.path(), || {
            fs::create_dir_all(root.path().join("android/app")).unwrap();
            fs::write(root.path().join("android/app/config"), "generated plugin").unwrap();
            Ok(())
        })
        .unwrap();
        let build = root.path().join("android/app/build");
        fs::create_dir_all(&build).unwrap();
        fs::write(build.join("reusable-output"), "cached").unwrap();
        prepare(root.path(), || {
            panic!("unchanged sources must reuse native generation")
        })
        .unwrap();
        fs::write(root.path().join("app.config.js"), "plugin removed").unwrap();
        prepare(root.path(), || {
            fs::create_dir_all(root.path().join("android/app")).unwrap();
            fs::write(root.path().join("android/app/config"), "no plugin").unwrap();
            Ok(())
        })
        .unwrap();
        assert!(build.join("reusable-output").exists());
        fs::write(root.path().join("android/app/config"), "manual native work").unwrap();
        assert!(prepare(root.path(), || panic!("must preserve manual edits")).is_err());
        assert_eq!(
            fs::read_to_string(root.path().join("android/app/config")).unwrap(),
            "manual native work"
        );
    }
    #[test]
    fn never_cleans_an_unowned_native_project_and_recovers_failed_generation() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("android")).unwrap();
        fs::write(root.path().join("android/work"), "untracked experiment").unwrap();
        assert!(prepare(root.path(), || panic!(
            "must not discard untracked native work"
        ))
        .is_err());
        fs::remove_dir_all(root.path().join("android")).unwrap();
        assert!(prepare(root.path(), || {
            fs::create_dir(root.path().join("android")).unwrap();
            fs::write(root.path().join("android/work"), "partial generated output").unwrap();
            Err("Generation failed")
        })
        .is_err());
        let mut retried = false;
        prepare(root.path(), || {
            retried = true;
            fs::create_dir(root.path().join("android")).unwrap();
            Ok(())
        })
        .unwrap();
        assert!(retried);
    }
    #[test]
    fn recovers_a_process_exit_between_moving_cache_and_finishing_clean_generation() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("app.config.js"), "before").unwrap();
        prepare(root.path(), || {
            fs::create_dir_all(root.path().join("android/app")).unwrap();
            fs::write(
                root.path().join("android/app/config"),
                "old generated source",
            )
            .unwrap();
            Ok(())
        })
        .unwrap();
        let cache = root.path().join(".inlark/qa/android-native");
        let receipt = read(&cache.join("generated.json"));
        let output = root.path().join("android/app/build");
        fs::create_dir_all(&output).unwrap();
        fs::write(output.join("last-usable.apk"), "last build").unwrap();
        save(
            &cache.join("in-progress.json"),
            &json!({ "hadAndroid": true, "receipt": receipt }),
        )
        .unwrap();
        fs::rename(&output, cache.join("cache-2")).unwrap();
        fs::rename(root.path().join("android"), cache.join("previous-native")).unwrap();
        fs::create_dir(root.path().join("android")).unwrap();
        fs::write(root.path().join("android/partial"), "interrupted source").unwrap();
        fs::write(root.path().join("app.config.js"), "after").unwrap();
        prepare(root.path(), || {
            fs::create_dir_all(root.path().join("android/app")).unwrap();
            fs::write(
                root.path().join("android/app/config"),
                "latest generated source",
            )
            .unwrap();
            Ok(())
        })
        .unwrap();
        assert!(output.join("last-usable.apk").exists());
        assert!(cache.join("recovered-native-0/partial").exists());
        assert!(!cache.join("in-progress.json").exists());
        assert_eq!(
            fs::read_to_string(root.path().join("android/app/config")).unwrap(),
            "latest generated source"
        );
    }
}
