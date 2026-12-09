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
