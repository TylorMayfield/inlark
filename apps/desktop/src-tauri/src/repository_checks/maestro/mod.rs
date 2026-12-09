mod adb_bridge;
mod android_build;
mod apps;
mod container;
mod devices;
mod environment;
mod headless;
mod junit;
pub mod probe;
mod runner;
pub use apps::{inspect as inspect_apps, install as install_app, AppRequest, AppStatus};
pub use devices::{create as create_device, DeviceOutcome, DeviceRequest};
pub use environment::{environment, flow_file, Environment};
pub use runner::{evidence, start};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunDetails {
    pub flow_id: Option<String>,
    pub files: Vec<String>,
    pub device_id: String,
    pub artifacts: Vec<super::evidence::Evidence>,
    #[serde(default)]
    pub platform: Option<String>,
    #[serde(default)]
    pub phase: Option<String>,
    /// Generated exploration rather than the repository's own tests.
    #[serde(default)]
    pub probe: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub flow_id: Option<String>,
    pub files: Vec<String>,
    pub device_id: String,
    pub timeout_seconds: u64,
}
#[test]
#[ignore]
fn zz_real_probe() {
    let var = |k: &str| std::env::var(k).unwrap();
    let root = std::path::PathBuf::from(var("PROBE_ROOT"));
    let out = std::path::PathBuf::from(var("PROBE_OUT"));
    std::fs::create_dir_all(&out).unwrap();
    let plan = probe::plan(&root, &probe::Options { setup: Some(".maestro/subflows/inlark-skip.yaml".into()), start_screen: None }).unwrap();
    let files: Vec<(String, String)> = plan.probes.into_iter().map(|p| (p.file, p.yaml)).collect();
    let details = RunDetails { flow_id: None, files: files.iter().map(|f| f.0.clone()).collect(), device_id: "inlark-headless-36".into(), artifacts: vec![], platform: Some("android".into()), phase: None, probe: true };
    let probes = runner::Probes { app_id: plan.app_id, offline: true, files };
    let result = container::execute(&root, &details, "zz-real-probe", "colima", &out, 900, &std::sync::atomic::AtomicBool::new(false), Some(&probes), |p| { println!("PHASE {p}"); Ok(()) }, |l| { print!("{l}"); });
    println!("RESULT {:?}", result.map(|o| o.code));
    if let Ok(bytes) = std::fs::read(out.join("report.xml")) {
        for t in junit::parse(&bytes).unwrap() { println!("CASE {} {} {} {:?}", t.name, t.file, t.state, t.message); }
    }
}
