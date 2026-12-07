use serde::{Deserialize, Serialize};
pub type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub command: String,
    pub directory: String,
    pub report_path: String,
    pub coverage_path: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Configuration {
    pub dockerfile: String,
    pub timeout_seconds: u64,
    pub allow_network: bool,
    pub profiles: Vec<Profile>,
}
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Feature {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub unit: Vec<String>,
    #[serde(default)]
    pub e2e: Vec<String>,
    #[serde(default)]
    pub screens: Vec<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCase {
    pub name: String,
    pub file: String,
    pub suite: String,
    pub state: String,
    pub duration_ms: Option<f64>,
    pub message: Option<String>,
}
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct Metric {
    pub total: u64,
    pub covered: u64,
    pub pct: f64,
}
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct FileCoverage {
    pub file: String,
    pub lines: Metric,
    pub statements: Metric,
    pub functions: Metric,
    pub branches: Metric,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Coverage {
    pub total: FileCoverage,
    pub files: Vec<FileCoverage>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maestro: Option<super::maestro::RunDetails>,
    #[serde(default)]
    pub partial: bool,
    pub id: String,
    pub repository_id: String,
    pub profile: Profile,
    pub branch: Option<String>,
    pub commit: Option<String>,
    pub state: String,
    pub started_at: u64,
    pub finished_at: Option<u64>,
    pub exit_code: Option<i32>,
    pub log: String,
    pub message: Option<String>,
    pub tests: Vec<TestCase>,
    pub coverage: Option<Coverage>,
    #[serde(default)]
    pub docker_context: Option<String>,
}
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn active(state: &str) -> bool {
    matches!(state, "preparing" | "building" | "running" | "cancelling")
}
pub fn relative(value: &str, allow_root: bool) -> bool {
    if allow_root && value == "." {
        return true;
    }
    !value.is_empty()
        && value.len() <= 500
        && !value.contains(['\\', '\0', ':', ','])
        && !value.starts_with('/')
        && value
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != ".." && part != ".git")
}
impl Configuration {
    pub fn validate(&self) -> Result<()> {
        if !relative(&self.dockerfile, false)
            || !(30..=3600).contains(&self.timeout_seconds)
            || self.profiles.is_empty()
            || self.profiles.len() > 40
        {
            return Err("Choose a repository Dockerfile, a timeout between 30 and 3,600 seconds, and up to 40 checks.");
        }
        let mut ids = std::collections::HashSet::new();
        for p in &self.profiles {
            if p.id.is_empty()
                || p.id.len() > 80
                || !p
                    .id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
                || !ids.insert(&p.id)
                || p.name.trim().is_empty()
                || p.name.len() > 100
                || p.command.trim().is_empty()
                || p.command.len() > 4000
                || p.command.contains('\0')
                || !matches!(p.kind.as_str(), "unit" | "e2e" | "diagnostic" | "custom")
                || !relative(&p.directory, true)
                || (!p.report_path.is_empty() && !relative(&p.report_path, false))
                || (!p.coverage_path.is_empty() && !relative(&p.coverage_path, false))
            {
                return Err("Check names, commands, and report paths must be valid and stay inside the container workspace.");
            }
        }
        Ok(())
    }
}
