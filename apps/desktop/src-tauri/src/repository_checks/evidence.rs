use super::{flows, model::Result};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::{fs, io::Read, path::Path};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Evidence {
    pub kind: String,
    pub file: String,
    pub caption: String,
}

pub fn valid(items: &[Evidence]) -> bool {
    items.len() <= 8
        && items.iter().all(|e| {
            !e.caption.trim().is_empty()
                && e.caption.chars().count() <= 300
                && e.file.len() <= 1000
                && super::model::relative(&e.file, false)
                && [".inlark/qa/media/", ".inlark/flows/", ".inlark/screens/"]
                    .iter()
                    .any(|prefix| e.file.starts_with(prefix))
                && matches!(
                    (
                        e.kind.as_str(),
                        Path::new(&e.file).extension().and_then(|s| s.to_str())
                    ),
                    ("image", Some("png" | "jpg" | "jpeg" | "webp"))
                        | ("video", Some("mp4" | "webm"))
                )
        })
}

pub fn read(root: &Path, item: &Evidence) -> Result<String> {
    if !valid(std::slice::from_ref(item)) {
        return Err("This issue's evidence metadata is invalid.");
    }
    let path = flows::artifact(root, &item.file)?;
    let limit = if item.kind == "video" {
        32 * 1024 * 1024
    } else {
        8 * 1024 * 1024
    };
    let mut bytes = vec![];
    fs::File::open(path)
        .and_then(|f| f.take(limit + 1).read_to_end(&mut bytes))
        .map_err(|_| "Could not read this issue's evidence. Run the capture again.")?;
    if bytes.len() as u64 > limit {
        return Err("Issue screenshots must be at most 8 MB and videos at most 32 MB.");
    }
    let extension = Path::new(&item.file)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let mime = match extension {
        "png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => "image/png",
        "jpg" | "jpeg" if bytes.starts_with(&[0xff, 0xd8, 0xff]) => "image/jpeg",
        "webp" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => "image/webp",
        "mp4" if bytes.get(4..8) == Some(b"ftyp") => "video/mp4",
        "webm" if bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) => "video/webm",
        _ => return Err("This evidence file does not match its image or video format."),
    };
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn evidence_is_bounded_local_and_format_checked() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(".inlark/qa/media")).unwrap();
        let mut item = Evidence {
            kind: "image".into(),
            file: ".inlark/qa/media/issue.png".into(),
            caption: "Save action".into(),
        };
        fs::write(dir.path().join(&item.file), b"\x89PNG\r\n\x1a\nfixture").unwrap();
        assert!(read(dir.path(), &item)
            .unwrap()
            .starts_with("data:image/png;base64,"));
        fs::write(dir.path().join(&item.file), b"not an image").unwrap();
        assert!(read(dir.path(), &item).is_err());
        fs::write(dir.path().join(&item.file), vec![0; 8 * 1024 * 1024 + 1]).unwrap();
        assert!(read(dir.path(), &item).is_err());
        for path in [
            "../../secret.png",
            ".env.png",
            "https://example.com/image.png",
            ".inlark/qa/media/../private.png",
        ] {
            item.file = path.into();
            assert!(!valid(std::slice::from_ref(&item)));
        }
    }
    #[cfg(unix)]
    #[test]
    fn evidence_does_not_follow_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(".inlark/qa/media")).unwrap();
        let secret = dir.path().join("secret.png");
        fs::write(&secret, b"\x89PNG\r\n\x1a\nsecret").unwrap();
        let file = ".inlark/qa/media/issue.png";
        std::os::unix::fs::symlink(&secret, dir.path().join(file)).unwrap();
        let item = Evidence {
            kind: "image".into(),
            file: file.into(),
            caption: "Issue".into(),
        };
        assert!(read(dir.path(), &item).is_err());
    }
}
