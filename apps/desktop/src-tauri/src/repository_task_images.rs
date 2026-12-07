//! Private, bounded image copies. Task JSON contains metadata, never image payloads.
use base64::{engine::general_purpose::STANDARD, Engine};
use inlark_tauri_preview::repository_worktree::Result;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

pub const LIMIT: usize = 10 * 1024 * 1024;
pub const COUNT: usize = 4;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Image {
    pub id: String,
    pub name: String,
    pub mime_type: String,
    pub bytes: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    pub name: String,
    pub data_url: String,
}
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_hexdigit())
}
fn directory(root: &Path, task: &str) -> Result<PathBuf> {
    if !valid_id(task) {
        return Err("This image is unavailable.");
    }
    Ok(root.join("repository-task-images").join(task))
}
pub fn path(root: &Path, task: &str, image: &Image) -> Result<PathBuf> {
    if !valid_id(&image.id) {
        return Err("This image is unavailable.");
    }
    let extension = match image.mime_type.as_str() {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => return Err("Choose a PNG, JPEG, WebP, or GIF image."),
    };
    Ok(directory(root, task)?.join(format!("{}.{}", image.id, extension)))
}
fn mime(bytes: &[u8]) -> Result<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Ok("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Ok("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Ok("image/webp")
    } else {
        Err("Choose a PNG, JPEG, WebP, or GIF image.")
    }
}
fn read(path: &Path) -> Result<Vec<u8>> {
    let file = fs::File::open(path).map_err(|_| "This image is no longer available.")?;
    let mut bytes = vec![];
    file.take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "Could not read this image.")?;
    if bytes.is_empty() || bytes.len() > LIMIT {
        return Err("Images must be smaller than 10 MB.");
    }
    mime(&bytes)?;
    Ok(bytes)
}
pub fn save(root: &Path, task: &str, name: &str, bytes: &[u8]) -> Result<Image> {
    if bytes.is_empty() || bytes.len() > LIMIT {
        return Err("Images must be smaller than 10 MB.");
    }
    let image = Image {
        id: Sha256::digest(bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect(),
        name: name.chars().filter(|c| !c.is_control()).take(160).collect(),
        mime_type: mime(bytes)?.into(),
        bytes: bytes.len(),
        source: None,
    };
    let path = path(root, task, &image)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|_| "Could not save this image.")?;
    if !path.exists() {
        use std::io::Write;
        let mut file = tempfile::NamedTempFile::new_in(path.parent().unwrap())
            .map_err(|_| "Could not save this image.")?;
        file.write_all(bytes)
            .map_err(|_| "Could not save this image.")?;
        file.as_file()
            .sync_all()
            .map_err(|_| "Could not save this image.")?;
        file.persist(&path)
            .map_err(|_| "Could not save this image.")?;
    }
    Ok(image)
}
pub fn attach(root: &Path, task: &str, input: Input) -> Result<Image> {
    if input.data_url.len() > LIMIT * 4 / 3 + 128 {
        return Err("Images must be smaller than 10 MB.");
    }
    let (header, data) = input
        .data_url
        .split_once(',')
        .ok_or("Could not read this image.")?;
    if !matches!(
        header,
        "data:image/png;base64"
            | "data:image/jpeg;base64"
            | "data:image/webp;base64"
            | "data:image/gif;base64"
    ) {
        return Err("Choose a PNG, JPEG, WebP, or GIF image.");
    }
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| "Could not read this image.")?;
    save(root, task, &input.name, &bytes)
}
pub fn data_url(root: &Path, task: &str, image: &Image) -> Result<String> {
    let bytes = read(&path(root, task, image)?)?;
    Ok(format!(
        "data:{};base64,{}",
        mime(&bytes)?,
        STANDARD.encode(bytes)
    ))
}
pub fn validate(root: &Path, task: &str, images: &[Image]) -> Result<()> {
    if images.len() > COUNT {
        return Err("Attach up to four images per message.");
    }
    let mut total = 0;
    for image in images {
        total += read(&path(root, task, image)?)?.len();
    }
    if total > 20 * 1024 * 1024 {
        return Err("Keep the images in one message under 20 MB.");
    }
    Ok(())
}
/// Only copy explicit image references from replies, contained within the linked checkout.
/// No network requests, arbitrary filesystem reads, or SVG execution.
pub fn from_message(root: &Path, task: &str, checkout: &str, text: &str) -> Vec<Image> {
    let Ok(checkout) = Path::new(checkout).canonicalize() else {
        return vec![];
    };
    let mut images = vec![];
    for tail in text.split("](").skip(1).take(40) {
        let Some(target) = tail.split(')').next() else {
            continue;
        };
        let original = target.trim().trim_matches(['<', '>']);
        let target = original;
        let target = target.strip_prefix("sandbox:").unwrap_or(target);
        if target.contains("://") || target.starts_with("data:") {
            continue;
        }
        let candidate = Path::new(target);
        let candidate = if candidate.is_absolute() {
            candidate.to_path_buf()
        } else {
            checkout.join(candidate)
        };
        let Ok(candidate) = candidate.canonicalize() else {
            continue;
        };
        if !candidate.starts_with(&checkout) {
            continue;
        }
        let Some(name) = candidate.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let extension = candidate
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif") {
            continue;
        }
        if let Ok(bytes) = read(&candidate) {
            if let Ok(mut image) = save(root, task, name, &bytes) {
                image.source = Some(original.into());
                if !images.iter().any(|i: &Image| i.id == image.id) {
                    images.push(image);
                }
            }
        }
        if images.len() == COUNT {
            break;
        }
    }
    images
}

#[cfg(test)]
mod tests {
    use super::*;
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfixture";
    #[test]
    fn persists_bounded_raster_images_and_rejects_traversal() {
        let root = tempfile::tempdir().unwrap();
        let image = save(root.path(), "abc123", "screenshot.png", PNG).unwrap();
        assert!(data_url(root.path(), "abc123", &image)
            .unwrap()
            .starts_with("data:image/png;base64,"));
        assert!(save(root.path(), "../outside", "image.png", PNG).is_err());
        assert!(save(root.path(), "abc123", "vector.svg", b"<svg/>").is_err());
        assert!(validate(root.path(), "abc123", &vec![image; 5]).is_err());
        assert!(save(root.path(), "abc123", "big.png", &vec![0; LIMIT + 1]).is_err());
    }
    #[test]
    fn imports_only_images_contained_in_the_checkout() {
        let profile = tempfile::tempdir().unwrap();
        let checkout = tempfile::tempdir().unwrap();
        fs::write(checkout.path().join("shot.png"), PNG).unwrap();
        fs::write(profile.path().join("secret.png"), PNG).unwrap();
        let text = format!("![Screenshot](shot.png) ![Outside]({}/secret.png) ![Remote](https://example.com/x.png)", profile.path().display());
        let images = from_message(
            profile.path(),
            "abc123",
            checkout.path().to_str().unwrap(),
            &text,
        );
        assert_eq!(images.len(), 1);
        assert_eq!(images[0].name, "shot.png");
        fs::remove_file(checkout.path().join("shot.png")).unwrap();
        assert!(data_url(profile.path(), "abc123", &images[0]).is_ok());
    }
}
