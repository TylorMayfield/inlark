//! Normalize the public Codex JSONL stream into a small, durable task timeline.
use crate::repository_tasks::{Entry, Task};
use serde_json::Value;

pub fn entry(role: &str, text: &str) -> Entry {
    Entry {
        id: format!("{}-{}", now(), rand_id()),
        role: role.into(),
        text: text.chars().take(16_000).collect(),
        detail: None,
        state: None,
        created_at: now(),
        images: vec![],
    }
}
fn rand_id() -> String {
    let mut bytes = [0; 8];
    let _ = getrandom::fill(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
pub fn migrate(task: &mut Task) {
    if !task.entries.is_empty() {
        return;
    }
    let mut initial = entry("user", &task.prompt);
    initial.created_at = task.created_at;
    task.entries.push(initial);
    if let Some(result) = &task.result {
        task.entries.push(entry(
            if task.state == "completed" {
                "assistant"
            } else {
                "system"
            },
            result,
        ));
    }
}

pub fn apply(task: &mut Task, line: &str) -> bool {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return false;
    };
    let kind = value["type"].as_str().unwrap_or("");
    if kind == "thread.started" {
        if let Some(id) = value["thread_id"].as_str().filter(|id| {
            id.len() <= 100 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        }) {
            task.session_id = Some(id.into());
            return true;
        }
        return false;
    }
    if kind == "error" || kind == "turn.failed" {
        let text = value["message"]
            .as_str()
            .or_else(|| value["error"]["message"].as_str())
            .unwrap_or("Codex encountered an error.");
        task.entries.push(entry("system", text));
        trim_activity(task);
        return true;
    }
    if !matches!(kind, "item.started" | "item.updated" | "item.completed") {
        return false;
    }
    let item = &value["item"];
    let item_type = item["type"].as_str().unwrap_or("");
    // Only user-visible commentary, replies and tool activity; private reasoning is excluded.
    let (role, text, detail) = match item_type {
        "agent_message" => (
            "assistant",
            item["text"].as_str().unwrap_or("").to_owned(),
            None,
        ),
        "command_execution" => (
            "activity",
            item["command"].as_str().unwrap_or("Run command").to_owned(),
            item["aggregated_output"].as_str().map(str::to_owned),
        ),
        "file_change" => (
            "activity",
            "Updated files".into(),
            item["changes"].as_array().map(|changes| {
                changes
                    .iter()
                    .filter_map(|c| {
                        Some(format!(
                            "{}  {}",
                            c["kind"].as_str().unwrap_or("update"),
                            c["path"].as_str()?
                        ))
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            }),
        ),
        "mcp_tool_call" => (
            "activity",
            format!(
                "{} · {}",
                item["server"].as_str().unwrap_or("Tool"),
                item["tool"].as_str().unwrap_or("call")
            ),
            item.get("result").map(Value::to_string),
        ),
        "web_search" => (
            "activity",
            format!("Search · {}", item["query"].as_str().unwrap_or("Web")),
            None,
        ),
        _ => return false,
    };
    if text.is_empty() {
        return false;
    }
    let Some(id) = item["id"].as_str() else {
        return false;
    };
    // Prefix with the turn's user message ID: CLI item IDs restart on resume.
    let turn = task
        .entries
        .iter()
        .rev()
        .find(|e| e.role == "user" && e.state.as_deref() != Some("queued"))
        .map(|e| e.id.as_str())
        .unwrap_or("initial");
    let id = format!("{turn}:{id}");
    let state = item["status"]
        .as_str()
        .unwrap_or(if kind == "item.completed" {
            "completed"
        } else {
            "in_progress"
        });
    let mut next = entry(role, &text);
    next.id = id.clone();
    next.detail = detail.map(|d| {
        let mut text: String = d.chars().take(6_000).collect();
        if d.chars().count() > 6_000 {
            text.push_str("\n… Output truncated.");
        }
        text
    });
    next.state = Some(
        if item_type == "command_execution"
            && item["exit_code"].as_i64().is_some_and(|code| code != 0)
        {
            "failed"
        } else {
            state
        }
        .to_owned(),
    );
    if let Some(existing) = task.entries.iter_mut().find(|e| e.id == id) {
        next.created_at = existing.created_at;
        *existing = next;
    } else {
        task.entries.push(next);
    }
    trim_activity(task);
    true
}
fn trim_activity(task: &mut Task) {
    while task.entries.iter().filter(|e| e.role == "activity").count() > 80 {
        if let Some(index) = task.entries.iter().position(|e| e.role == "activity") {
            task.entries.remove(index);
        }
    }
}
