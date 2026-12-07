//! Fresh, bounded reference data for task answers. Credentials stay in this module's caller.
use super::{model::*, RevenueCat};
use serde::Serialize;
use std::{
    collections::HashSet,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const PROJECT_LIMIT: usize = 20;
const CONTEXT_LIMIT: usize = 48_000;
const METRICS: [&str; 6] = [
    "new_customers",
    "active_users",
    "revenue",
    "mrr",
    "active_subscriptions",
    "active_trials",
];

#[derive(Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ConnectionStatus {
    Configured,
    NotConnected,
    Unavailable,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantContext {
    pub status: ConnectionStatus,
    pub fetched_at_unix_ms: u64,
    pub projects: Vec<AssistantProject>,
    pub directory_complete: bool,
    pub truncated: bool,
    pub error: Option<&'static str>,
}

#[derive(Serialize)]
pub struct AssistantProject {
    pub project: Project,
    pub overview: Option<Overview>,
    pub error: Option<&'static str>,
}

impl AssistantContext {
    fn new() -> Self {
        Self {
            status: ConnectionStatus::Unavailable,
            fetched_at_unix_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            projects: Vec::new(),
            directory_complete: false,
            truncated: false,
            error: None,
        }
    }

    /// Account for JSON escaping, then retain only rows that fit the actual payload budget.
    fn fit_budget(&mut self) -> bool {
        let exceeds = |context: &Self| {
            serde_json::to_vec(context).map_or(true, |bytes| bytes.len() > CONTEXT_LIMIT)
        };
        if !exceeds(self) {
            return true;
        }
        if let Some(row) = self.projects.last_mut() {
            row.overview = None;
            row.error = Some("This project's metrics exceeded the task context size limit.");
        }
        self.truncated = true;
        if !exceeds(self) {
            return true;
        }
        self.directory_complete = false;
        self.error = Some("Some projects exceeded the task context size limit.");
        while exceeds(self) && !self.projects.is_empty() {
            self.projects.pop();
        }
        false
    }
}

fn clip(value: &mut String, limit: usize) -> bool {
    if value.len() <= limit {
        return false;
    }
    let mut end = limit;
    while !value.is_char_boundary(end) {
        end -= 1;
    }
    value.truncate(end);
    true
}

fn bounded_overview(mut overview: Overview, truncated: &mut bool) -> Option<Overview> {
    if overview.currency.len() > 16 {
        *truncated = true;
        return None;
    }
    let mut seen = HashSet::new();
    overview.metrics.retain_mut(|metric| {
        if !METRICS.contains(&metric.id.as_str()) {
            return false;
        }
        if !seen.insert(metric.id.clone())
            || !metric.value.is_finite()
            || metric.unit.len() > 32
            || metric.period.len() > 32
        {
            *truncated = true;
            return false;
        }
        *truncated |= clip(&mut metric.name, 128);
        *truncated |= clip(&mut metric.description, 256);
        true
    });
    Some(overview)
}

impl RevenueCat {
    /// One saved connection for the entire snapshot, independent of the selected UI project.
    /// Failures remain reference data, so an inaccessible metric never turns into zero.
    pub async fn assistant_context(&self) -> AssistantContext {
        self.assistant_context_with_budget(Duration::from_secs(15))
            .await
    }

    pub(super) async fn assistant_context_with_budget(&self, budget: Duration) -> AssistantContext {
        let _guard = self.operation.lock().await;
        let deadline = Instant::now() + budget;
        let api = self.api.with_deadline(deadline);
        let mut context = AssistantContext::new();
        let saved = match self.with_store(|store| store.load()).await {
            Ok(Some(saved)) => saved,
            Ok(None) => {
                context.status = ConnectionStatus::NotConnected;
                return context;
            }
            Err(error) => {
                context.error = Some(error);
                return context;
            }
        };
        context.status = ConnectionStatus::Configured;
        let mut cursor = None;
        let mut seen = HashSet::new();
        let mut projects = Vec::new();
        loop {
            if Instant::now() >= deadline {
                context.truncated = true;
                context.error = Some("The RevenueCat metrics check reached its time limit.");
                break;
            }
            let page = match api
                .page::<Project>(&saved.token, &["projects"], cursor.as_deref(), None)
                .await
            {
                Ok(page) => page,
                Err(error) => {
                    context.truncated |= Instant::now() >= deadline;
                    context.error = Some(error);
                    break;
                }
            };
            let page_count = page.items.len();
            let remaining = PROJECT_LIMIT - projects.len();
            for project in page.items.into_iter().take(remaining) {
                if !seen.insert(project.id.clone()) {
                    context.error = Some("RevenueCat returned a repeated project page.");
                    context.truncated = true;
                    break;
                }
                projects.push(project);
            }
            if context.error.is_some() {
                break;
            }
            if page_count > remaining
                || (projects.len() == PROJECT_LIMIT && page.next_cursor.is_some())
            {
                context.truncated = true;
                break;
            }
            cursor = page.next_cursor;
            if cursor.is_none() {
                context.directory_complete = true;
                break;
            }
        }
        for mut project in projects {
            let (overview, error) = if Instant::now() >= deadline {
                context.truncated = true;
                (
                    None,
                    Some("This project's metrics were not fetched before the check's time limit."),
                )
            } else {
                match api.overview(&saved.token, &project.id).await {
                    Ok(data) => (bounded_overview(data, &mut context.truncated), None),
                    Err(error) => {
                        context.truncated |= Instant::now() >= deadline;
                        (None, Some(error))
                    }
                }
            };
            context.truncated |= clip(&mut project.id, 128);
            context.truncated |= clip(&mut project.name, 256);
            context.projects.push(AssistantProject {
                project,
                overview,
                error,
            });
            if !context.fit_budget() {
                break;
            }
        }
        context
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_the_serialized_budget_even_when_metadata_needs_json_escaping() {
        let mut context = AssistantContext::new();
        context.directory_complete = true;
        for index in 0..PROJECT_LIMIT {
            let overview = Overview {
                currency: "\"".repeat(16),
                metrics: METRICS
                    .iter()
                    .map(|id| Metric {
                        id: id.to_string(),
                        name: "\"".repeat(128),
                        description: "\"".repeat(256),
                        unit: "\"".repeat(32),
                        period: "\"".repeat(32),
                        value: 1.0,
                    })
                    .collect(),
            };
            context.projects.push(AssistantProject {
                project: Project {
                    id: format!("{}{}", "\"".repeat(125), index),
                    name: "\u{1}".repeat(256),
                },
                overview: Some(overview),
                error: None,
            });
            let keep_collecting = context.fit_budget();
            assert!(serde_json::to_vec(&context).unwrap().len() <= CONTEXT_LIMIT);
            if !keep_collecting {
                break;
            }
        }
        assert!(context.truncated);
    }
}
