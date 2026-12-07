mod android_build;
mod apps;
mod devices;
mod environment;
mod expo_native;
mod junit;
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
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub flow_id: Option<String>,
    pub files: Vec<String>,
    pub device_id: String,
    pub timeout_seconds: u64,
}
