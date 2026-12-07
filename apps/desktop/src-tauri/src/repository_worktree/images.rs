//! Bounded image snapshots from the same Git sides as the text diff.
use base64::Engine;
use git2::{Delta, Diff, DiffFile, FileMode, Repository};
use serde::Serialize;
use std::{fs, io::Read, path::Path};

const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageVersion {
    data_url: Option<String>,
    bytes: Option<usize>,
    message: Option<&'static str>,
}

#[derive(Debug, Serialize)]
pub struct ImageDiff {
    before: Option<ImageVersion>,
    after: Option<ImageVersion>,
}

fn supported(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            matches!(
                ext.to_ascii_lowercase().as_str(),
                "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "ico" | "svg" | "avif"
            )
        })
}

fn unavailable(message: &'static str, bytes: Option<usize>) -> ImageVersion {
    ImageVersion {
        data_url: None,
        bytes,
        message: Some(message),
    }
}

fn encode(path: &Path, bytes: &[u8]) -> ImageVersion {
    if bytes.len() > MAX_IMAGE_BYTES {
        return unavailable("Image exceeds the 8 MB preview limit.", Some(bytes.len()));
    }
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        "image/gif"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else if bytes.starts_with(b"BM") {
        "image/bmp"
    } else if bytes.starts_with(&[0, 0, 1, 0]) {
        "image/x-icon"
    } else if bytes.get(4..8) == Some(b"ftyp")
        && bytes
            .get(8..12)
            .is_some_and(|brand| brand == b"avif" || brand == b"avis")
    {
        "image/avif"
    } else if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("svg"))
        && std::str::from_utf8(bytes).is_ok_and(|text| text.contains("<svg"))
    {
        // SVG stays in an <img>, never inline markup or a browsing context.
        "image/svg+xml"
    } else {
        return unavailable("This file is not a supported image.", Some(bytes.len()));
    };
    ImageVersion {
        data_url: Some(format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )),
        bytes: Some(bytes.len()),
        message: None,
    }
}

fn version(
    repo: &Repository,
    root: &Path,
    file: DiffFile<'_>,
    worktree: bool,
) -> Option<ImageVersion> {
    let path = file.path()?;
    if !supported(path) {
        return None;
    }
    if !matches!(file.mode(), FileMode::Blob | FileMode::BlobExecutable) {
        return Some(unavailable(
            "Only regular image files can be previewed.",
            None,
        ));
    }
    if !worktree {
        // Reading the header avoids decompressing an oversized Git object into memory.
        match repo.odb().and_then(|odb| odb.read_header(file.id())) {
            Ok((size, git2::ObjectType::Blob)) if size <= MAX_IMAGE_BYTES => {}
            Ok((size, git2::ObjectType::Blob)) => {
                return Some(unavailable(
                    "Image exceeds the 8 MB preview limit.",
                    Some(size),
                ));
            }
            _ => return Some(unavailable("This image version could not be read.", None)),
        }
        return Some(match repo.find_blob(file.id()) {
            Ok(blob) if blob.size() <= MAX_IMAGE_BYTES => encode(path, blob.content()),
            Ok(blob) => unavailable("Image exceeds the 8 MB preview limit.", Some(blob.size())),
            Err(_) => unavailable("This image version could not be read.", None),
        });
    }
    let Some(relative) = path.to_str() else {
        return Some(unavailable("This image path could not be read.", None));
    };
    // Check the final component too: never follow image symlinks out of the checkout.
    let joined = root.join(path);
    if super::git::safe_path(root, relative).is_err()
        || !fs::symlink_metadata(&joined).is_ok_and(|meta| meta.is_file())
        || !fs::canonicalize(&joined).is_ok_and(|resolved| resolved.starts_with(root))
    {
        return Some(unavailable(
            "This image is unavailable in the repository.",
            None,
        ));
    }
    let mut bytes = vec![];
    let result = fs::File::open(joined).and_then(|file| {
        if file.metadata()?.len() > MAX_IMAGE_BYTES as u64 {
            return Ok(false);
        }
        file.take(MAX_IMAGE_BYTES as u64 + 1)
            .read_to_end(&mut bytes)?;
        Ok(true)
    });
    Some(match result {
        Ok(true) => encode(path, &bytes),
        Ok(false) => unavailable("Image exceeds the 8 MB preview limit.", None),
        Err(_) => unavailable("This image version could not be read.", None),
    })
}

pub(super) fn preview(
    repo: &Repository,
    root: &Path,
    diff: &Diff<'_>,
    staged: bool,
) -> Option<ImageDiff> {
    let mut images = ImageDiff {
        before: None,
        after: None,
    };
    for delta in diff.deltas() {
        if !matches!(delta.status(), Delta::Added | Delta::Untracked) {
            if let Some(before) = version(repo, root, delta.old_file(), false) {
                images.before = Some(before);
            }
        }
        if delta.status() != Delta::Deleted {
            if let Some(after) = version(repo, root, delta.new_file(), !staged) {
                images.after = Some(after);
            }
        }
    }
    (images.before.is_some() || images.after.is_some()).then_some(images)
}
