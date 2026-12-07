use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
pub struct Project {
    pub id: String,
    pub name: String,
}

#[derive(Deserialize, Serialize)]
pub struct App {
    pub id: String,
    pub name: String,
    pub r#type: String,
}

#[derive(Deserialize, Serialize)]
pub struct Product {
    pub id: String,
    pub app_id: String,
    pub store_identifier: String,
    pub display_name: Option<String>,
    pub r#type: String,
    pub state: Option<String>,
    pub subscription: Option<SubscriptionDuration>,
}

#[derive(Deserialize, Serialize)]
pub struct SubscriptionDuration {
    pub duration: Option<String>,
    pub trial_duration: Option<String>,
}

#[derive(Deserialize, Serialize)]
pub struct Overview {
    pub currency: String,
    pub metrics: Vec<Metric>,
}

#[derive(Deserialize, Serialize)]
pub struct Metric {
    pub id: String,
    pub name: String,
    pub description: String,
    pub unit: String,
    pub period: String,
    pub value: f64,
}

#[derive(Deserialize, Serialize)]
pub struct Customer {
    pub id: String,
    pub last_seen_country: Option<String>,
    pub last_seen_platform: Option<String>,
}

#[derive(Deserialize, Serialize)]
pub struct Subscription {
    pub id: String,
    pub product_id: String,
    pub status: String,
    pub gives_access: bool,
    pub auto_renewal_status: String,
    pub environment: String,
    pub store: String,
    pub current_period_ends_at: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page<T> {
    pub items: Vec<T>,
    pub next_cursor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key_kind: Option<KeyKind>,
}

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum KeyKind {
    Developer,
    ProjectSecret,
}
