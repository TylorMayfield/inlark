use super::{model::Result, snapshot};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, fs, path::Path};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Finding {
    id: String,
    title: String,
    detail: String,
    verdict: String,
    severity: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    evidence: Vec<super::evidence::Evidence>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Counts {
    passed: u32,
    failed: u32,
    skipped: u32,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Report {
    id: String,
    provider: String,
    title: String,
    status: String,
    summary: String,
    branch: Option<String>,
    source_commit: Option<String>,
    updated_at: String,
    runtime: String,
    checks: Option<Counts>,
    findings: Vec<Finding>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    version: u32,
    reports: Vec<Report>,
}
fn text(value: &str, limit: usize) -> bool {
    !value.trim().is_empty() && value.chars().count() <= limit
}
pub fn reports(root: &Path) -> Result<Vec<Report>> {
    const FILE: &str = ".inlark/qa/manifest.json";
    match fs::symlink_metadata(root.join(FILE)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(_) => return Err("Could not inspect QA reports."),
        Ok(_) => {}
    }
    super::flows::artifact(root, FILE)?;
    let raw = snapshot::bounded_json(root, FILE, 2 * 1024 * 1024)?;
    let manifest: Manifest = serde_json::from_value(raw)
        .map_err(|_| "QA report metadata could not be read. Repair .inlark/qa/manifest.json.")?;
    if manifest.version != 1 || manifest.reports.len() > 100 {
        return Err("QA reports need manifest version 1 with at most 100 reports.");
    }
    let mut ids = BTreeSet::new();
    for report in &manifest.reports {
        let mut findings = BTreeSet::new();
        if !text(&report.id, 100)
            || !ids.insert(&report.id)
            || !matches!(report.provider.as_str(), "maestro" | "cloudflare-security")
            || !text(&report.title, 200)
            || !text(&report.summary, 4000)
            || !matches!(
                report.status.as_str(),
                "completed" | "blocked" | "incomplete"
            )
            || !text(&report.runtime, 200)
            || report.branch.as_ref().is_some_and(|s| !text(s, 200))
            || report.source_commit.as_ref().is_some_and(|s| !text(s, 100))
            || report.updated_at.len() > 80
            || chrono::DateTime::parse_from_rfc3339(&report.updated_at).is_err()
            || report.findings.len() > 200
            || report.checks.as_ref().is_some_and(|c| {
                [c.passed, c.failed, c.skipped]
                    .iter()
                    .any(|n| *n > 1_000_000)
            })
            || report.findings.iter().any(|f| {
                !text(&f.id, 200)
                    || !findings.insert(&f.id)
                    || !text(&f.title, 200)
                    || !text(&f.detail, 4000)
                    || !super::evidence::valid(&f.evidence)
                    || !matches!(
                        f.verdict.as_str(),
                        "confirmed" | "needs_validation" | "rejected" | "observed"
                    )
                    || f.severity.as_ref().is_some_and(|s| {
                        !matches!(
                            s.as_str(),
                            "critical" | "high" | "medium" | "low" | "informational"
                        )
                    })
                    || (report.provider == "cloudflare-security"
                        && (f.verdict == "observed"
                            || (f.verdict == "confirmed" && f.severity.is_none())
                            || (f.verdict != "confirmed" && f.severity.is_some())))
            })
        {
            return Err("QA reports contain invalid or ambiguous evidence. Repair .inlark/qa/manifest.json.");
        }
    }
    Ok(manifest.reports)
}

pub fn evidence(root: &Path, report_id: &str, finding_id: &str, index: usize) -> Result<String> {
    let reports = reports(root)?;
    let item = reports
        .iter()
        .find(|r| r.id == report_id)
        .and_then(|r| r.findings.iter().find(|f| f.id == finding_id))
        .and_then(|f| f.evidence.get(index))
        .ok_or("This finding has no matching evidence.")?;
    super::evidence::read(root, item)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn security_verdicts_do_not_promote_unvalidated_leads_to_severity() {
        let dir = tempfile::tempdir().unwrap();
        assert!(reports(dir.path()).unwrap().is_empty());
        fs::create_dir_all(dir.path().join(".inlark/qa")).unwrap();
        let mut value = json!({"version":1,"reports":[{"id":"scan","provider":"cloudflare-security","title":"Security audit","status":"incomplete","summary":"Validation blocked","branch":"main","sourceCommit":null,"updatedAt":"2026-12-07T12:00:00Z","runtime":"source audit","checks":null,"findings":[{"id":"lead","title":"A source-grounded lead","detail":"Runtime sandbox unavailable","verdict":"needs_validation","severity":null}]}]});
        let file = dir.path().join(".inlark/qa/manifest.json");
        fs::write(&file, serde_json::to_vec(&value).unwrap()).unwrap();
        assert_eq!(
            reports(dir.path()).unwrap()[0].findings[0].verdict,
            "needs_validation"
        );
        value["reports"][0]["findings"][0]["severity"] = json!("high");
        fs::write(&file, serde_json::to_vec(&value).unwrap()).unwrap();
        assert!(reports(dir.path()).is_err());
        value["reports"][0]["findings"][0]["verdict"] = json!("confirmed");
        fs::write(&file, serde_json::to_vec(&value).unwrap()).unwrap();
        assert!(reports(dir.path()).is_ok());
        value["version"] = json!(2);
        fs::write(&file, serde_json::to_vec(&value).unwrap()).unwrap();
        assert!(reports(dir.path()).is_err());
        fs::write(&file, vec![b' '; 2 * 1024 * 1024 + 1]).unwrap();
        assert!(reports(dir.path()).is_err());
    }
}
