//! Repository-owned journey documentation and exploratory evidence. No remote media is loaded.
use super::{model::Result, snapshot};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
};

const MANIFEST: &str = ".inlark/flows/manifest.json";
const VIDEO_LIMIT: u64 = 32 * 1024 * 1024;
const INVALID: &str =
    "The flow manifest has invalid metadata. Ask Codex to repair .inlark/flows/manifest.json.";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Recording {
    file: String,
    captured_at: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    action: String,
    expected: String,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Flow {
    id: String,
    title: String,
    goal: String,
    status: String,
    platform: String,
    source_commit: String,
    updated_at: String,
    preconditions: Vec<String>,
    steps: Vec<Step>,
    notes: String,
    recording: Option<Recording>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    maestro: Option<MaestroMapping>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct MaestroMapping {
    files: Vec<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    title: String,
    outcome: String,
    notes: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Finding {
    id: String,
    title: String,
    severity: String,
    reproducibility: String,
    steps: Vec<String>,
    expected: String,
    actual: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    evidence: Vec<super::evidence::Evidence>,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Exploration {
    id: String,
    title: String,
    charter: String,
    status: String,
    platform: String,
    source_commit: String,
    updated_at: String,
    flow_ids: Vec<String>,
    summary: String,
    cases: Vec<Case>,
    findings: Vec<Finding>,
    recording: Option<Recording>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    version: u32,
    #[serde(default)]
    flows: Vec<Flow>,
    #[serde(default)]
    explorations: Vec<Exploration>,
}
#[derive(Serialize)]
pub struct Catalog {
    flows: Vec<Flow>,
    explorations: Vec<Exploration>,
    warnings: Vec<String>,
}
fn text(value: &str, limit: usize, required: bool) -> bool {
    value.chars().count() <= limit && (!required || !value.trim().is_empty())
}
fn timestamp(value: &str) -> bool {
    value.len() <= 80 && chrono::DateTime::parse_from_rfc3339(value).is_ok()
}
fn strings(values: &[String], limit: usize) -> bool {
    values.len() <= 100 && values.iter().all(|v| text(v, limit, true))
}
fn recording(value: &Option<Recording>) -> bool {
    value.as_ref().is_none_or(|r| {
        r.file.len() <= 1000
            && super::model::relative(&r.file, false)
            && r.file.starts_with(".inlark/flows/videos/")
            && matches!(
                Path::new(&r.file).extension().and_then(|s| s.to_str()),
                Some("webm" | "mp4")
            )
            && timestamp(&r.captured_at)
    })
}
// Reject symlinks and special files, including FIFOs, before opening repository artifacts.
pub(super) fn artifact(root: &Path, name: &str) -> Result<PathBuf> {
    let path = snapshot::inside(root, name)?;
    let mut current = root.to_path_buf();
    for part in Path::new(name).components() {
        current.push(part);
        if fs::symlink_metadata(&current)
            .map_err(|_| "The flow artifact is unavailable.")?
            .file_type()
            .is_symlink()
        {
            return Err("Flow artifacts cannot be symbolic links.");
        }
    }
    if !path.metadata().is_ok_and(|m| m.is_file()) {
        return Err("The flow artifact must be an ordinary file.");
    }
    Ok(path)
}
pub fn list(root: &Path) -> Result<Catalog> {
    match fs::symlink_metadata(root.join(MANIFEST)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Catalog {
                flows: vec![],
                explorations: vec![],
                warnings: vec![],
            })
        }
        Err(_) => return Err("Could not inspect the flow manifest."),
        Ok(_) => {}
    }
    artifact(root, MANIFEST)?;
    let json = snapshot::bounded_json(root, MANIFEST, 2 * 1024 * 1024)?;
    let manifest: Manifest = serde_json::from_value(json).map_err(|_| INVALID)?;
    if manifest.version != 1 || manifest.flows.len() > 200 || manifest.explorations.len() > 100 {
        return Err(
            "Flows need a version 1 manifest with at most 200 flows and 100 exploratory sessions.",
        );
    }
    let mut ids = BTreeSet::new();
    let mut warnings = vec![];
    let mut check_video = |title: &str, video: &Option<Recording>| {
        if let Some(video) = video {
            match artifact(root, &video.file) {
                Ok(path) if path.metadata().is_ok_and(|m| m.len() <= VIDEO_LIMIT) => {}
                _ => warnings.push(format!(
                    "{title}: recording is missing, unsafe, or larger than 32 MB."
                )),
            }
        }
    };
    for flow in &manifest.flows {
        if !text(&flow.id, 100, true)
            || !ids.insert(flow.id.clone())
            || !text(&flow.title, 200, true)
            || !text(&flow.goal, 4000, true)
            || !matches!(flow.status.as_str(), "discovered" | "verified" | "blocked")
            || !text(&flow.platform, 200, true)
            || !text(&flow.source_commit, 100, true)
            || !timestamp(&flow.updated_at)
            || !strings(&flow.preconditions, 4000)
            || flow.steps.is_empty()
            || flow.steps.len() > 100
            || flow
                .steps
                .iter()
                .any(|s| !text(&s.action, 4000, true) || !text(&s.expected, 4000, true))
            || !text(&flow.notes, 4000, false)
            || !recording(&flow.recording)
            || flow.maestro.as_ref().is_some_and(|m| {
                m.files.is_empty()
                    || m.files.len() > 20
                    || m.files.iter().any(|file| !super::maestro::flow_file(file))
            })
        {
            return Err(INVALID);
        }
        check_video(&flow.title, &flow.recording);
    }
    ids.clear();
    for session in &manifest.explorations {
        let mut findings = BTreeSet::new();
        if !text(&session.id, 100, true)
            || !ids.insert(session.id.clone())
            || !text(&session.title, 200, true)
            || !text(&session.charter, 4000, true)
            || !matches!(session.status.as_str(), "completed" | "blocked")
            || !text(&session.platform, 200, true)
            || !text(&session.source_commit, 100, true)
            || !timestamp(&session.updated_at)
            || !strings(&session.flow_ids, 100)
            || !text(&session.summary, 4000, true)
            || !recording(&session.recording)
            || session.cases.len() > 100
            || session.findings.len() > 100
            || session.cases.iter().any(|c| {
                !text(&c.title, 200, true)
                    || !matches!(c.outcome.as_str(), "passed" | "failed" | "blocked")
                    || !text(&c.notes, 4000, true)
            })
            || session.findings.iter().any(|f| {
                !text(&f.id, 100, true)
                    || !findings.insert(f.id.clone())
                    || !text(&f.title, 200, true)
                    || !matches!(f.severity.as_str(), "critical" | "high" | "medium" | "low")
                    || !matches!(
                        f.reproducibility.as_str(),
                        "reproduced" | "intermittent" | "unconfirmed"
                    )
                    || f.steps.is_empty()
                    || !strings(&f.steps, 4000)
                    || !text(&f.expected, 4000, true)
                    || !text(&f.actual, 4000, true)
                    || !super::evidence::valid(&f.evidence)
            })
        {
            return Err(INVALID);
        }
        check_video(&session.title, &session.recording);
    }
    Ok(Catalog {
        flows: manifest.flows,
        explorations: manifest.explorations,
        warnings,
    })
}
pub fn video(root: &Path, kind: &str, id: &str) -> Result<String> {
    let catalog = list(root)?;
    let recording = match kind {
        "flow" => catalog
            .flows
            .iter()
            .find(|f| f.id == id)
            .and_then(|f| f.recording.as_ref()),
        "exploration" => catalog
            .explorations
            .iter()
            .find(|e| e.id == id)
            .and_then(|e| e.recording.as_ref()),
        _ => return Err("Choose a flow or exploratory session recording."),
    }
    .ok_or("This entry has no recording.")?;
    let path = artifact(root, &recording.file)?;
    let mut bytes = vec![];
    fs::File::open(path)
        .and_then(|f| f.take(VIDEO_LIMIT + 1).read_to_end(&mut bytes))
        .map_err(|_| "Could not read the flow recording.")?;
    if bytes.len() as u64 > VIDEO_LIMIT {
        return Err("This recording exceeds 32 MB. Save a shorter or compressed video.");
    }
    let mime = if recording.file.ends_with(".webm") && bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3])
    {
        "video/webm"
    } else if recording.file.ends_with(".mp4") && bytes.get(4..8) == Some(b"ftyp") {
        "video/mp4"
    } else {
        return Err("Recordings must be WebM or MP4 videos with matching file extensions.");
    };
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

pub fn finding_evidence(
    root: &Path,
    entry_id: &str,
    finding_id: &str,
    index: usize,
) -> Result<String> {
    let catalog = list(root)?;
    let item = catalog
        .explorations
        .iter()
        .find(|s| s.id == entry_id)
        .and_then(|s| s.findings.iter().find(|f| f.id == finding_id))
        .and_then(|f| f.evidence.get(index))
        .ok_or("This finding has no matching evidence.")?;
    super::evidence::read(root, item)
}

pub fn maestro_target(root: &Path, id: &str) -> Result<(Vec<String>, String)> {
    let flow = list(root)?
        .flows
        .into_iter()
        .find(|f| f.id == id)
        .ok_or("This user flow is no longer available.")?;
    let mapping = flow
        .maestro
        .ok_or("This user flow has no linked Maestro tests. Create its test first.")?;
    Ok((mapping.files, flow.platform))
}

#[cfg(test)]
mod tests;
