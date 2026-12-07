use super::{model::*, snapshot};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, io::Read, path::Path};
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Screen {
    pub id: String,
    pub title: String,
    pub route: String,
    pub file: String,
    pub width: u32,
    pub height: u32,
    pub theme: String,
    #[serde(default)]
    pub device_type: Option<DeviceType>,
    pub captured_at: String,
    #[serde(default)]
    pub features: Vec<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum DeviceType {
    Desktop,
    Phone,
    Ipad,
    Tablet,
}
#[derive(Serialize)]
pub struct Gallery {
    pub screens: Vec<Screen>,
    pub warnings: Vec<String>,
}
pub fn list(root: &Path) -> Result<Gallery> {
    let manifest = ".inlark/screens/manifest.json";
    if !root.join(manifest).exists() {
        return Ok(Gallery {
            screens: vec![],
            warnings: vec![],
        });
    }
    let json = snapshot::bounded_json(root, manifest, 1024 * 1024)?;
    if json.get("version").and_then(serde_json::Value::as_u64) != Some(1) {
        return Err("Screen captures need manifest version 1 in .inlark/screens/manifest.json.");
    }
    let rows: Vec<Screen> = serde_json::from_value(
        json.get("screens")
            .cloned()
            .ok_or("The screen manifest needs a screens array.")?,
    )
    .map_err(|_| "Screen capture metadata could not be read.")?;
    if rows.len() > 200 {
        return Err("This repository has more than 200 screen captures.");
    }
    let mut seen = BTreeSet::new();
    let mut screens = vec![];
    let mut warnings = vec![];
    for row in rows {
        if row.id.is_empty()
            || row.id.len() > 100
            || !seen.insert(row.id.clone())
            || row.title.is_empty()
            || row.title.len() > 200
            || row.route.len() > 1000
            || row.theme.len() > 40
            || row.captured_at.len() > 80
            || row.width == 0
            || row.height == 0
            || row.width > 10000
            || row.height > 20000
            || row.features.len() > 100
            || row.features.iter().any(|s| s.len() > 100)
            || !relative(&row.file, false)
            || !row.file.starts_with(".inlark/screens/")
        {
            return Err(
                "The screen manifest has invalid metadata or paths. Ask Codex to repair it.",
            );
        }
        if snapshot::inside(root, &row.file).is_err() {
            warnings.push(format!(
                "{}: image file is missing or outside this repository.",
                row.title
            ));
        }
        screens.push(row);
    }
    Ok(Gallery { screens, warnings })
}
pub fn image(root: &Path, id: &str) -> Result<String> {
    let gallery = list(root)?;
    let screen = gallery
        .screens
        .iter()
        .find(|s| s.id == id)
        .ok_or("This screen capture is unavailable.")?;
    let path = snapshot::inside(root, &screen.file)?;
    let mut bytes = vec![];
    std::fs::File::open(path)
        .and_then(|f| f.take(8 * 1024 * 1024 + 1).read_to_end(&mut bytes))
        .map_err(|_| "Could not read this screen capture.")?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("This capture is larger than 8 MB. Save a smaller image.");
    }
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else {
        return Err("Screen captures must be PNG, JPEG, or WebP images.");
    };
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}
