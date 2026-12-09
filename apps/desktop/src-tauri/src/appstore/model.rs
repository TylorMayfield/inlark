use serde::{Deserialize, Serialize};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page<T> {
    pub items: Vec<T>,
    pub next_cursor: Option<String>,
}

/// One JSON:API resource, flattened for the renderer.
#[derive(Serialize)]
pub struct Resource<T> {
    pub id: String,
    #[serde(flatten)]
    pub attributes: T,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all(serialize = "camelCase", deserialize = "camelCase"))]
pub struct AppAttributes {
    pub name: String,
    pub bundle_id: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionAttributes {
    pub platform: Option<String>,
    pub version_string: Option<String>,
    pub app_version_state: Option<String>,
    // Older field, still the only one set on some historical versions.
    pub app_store_state: Option<String>,
    pub created_date: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewAttributes {
    pub rating: u8,
    pub title: Option<String>,
    pub body: Option<String>,
    pub reviewer_nickname: Option<String>,
    pub created_date: Option<String>,
    pub territory: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildAttributes {
    pub version: Option<String>,
    pub uploaded_date: Option<String>,
    pub expiration_date: Option<String>,
    pub expired: Option<bool>,
    pub processing_state: Option<String>,
}

pub type App = Resource<AppAttributes>;
pub type Version = Resource<VersionAttributes>;
pub type Review = Resource<ReviewAttributes>;
pub type Build = Resource<BuildAttributes>;
