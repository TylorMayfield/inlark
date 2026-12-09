//! Run repository tasks with the Claude Code CLI. Its `stream-json` output is translated
//! into the same item events the task timeline already understands, so history, resume
//! and activity display behave identically for every assistant.
use serde_json::{json, Value};
use std::collections::HashMap;

/// Commands the model may never run, whatever the sandbox allows. The task prompt also says so.
const DENIED: &str =
    "Bash(git commit:*),Bash(git push:*),Bash(git tag:*),Bash(gh pr:*),Bash(gh release:*)";

/// Windows has no Claude Code sandbox, so permit only a narrow set of common read-only
/// and verification commands instead of auto-approving every shell call.
const WINDOWS_ALLOWED: &[&str] = &[
    "Bash(git status:*)",
    "Bash(git diff:*)",
    "Bash(git log:*)",
    "Bash(npm run:*)",
    "Bash(npm test:*)",
    "Bash(pnpm:*)",
    "Bash(yarn:*)",
    "Bash(cargo check:*)",
    "Bash(cargo test:*)",
    "Bash(cargo clippy:*)",
    "Bash(go test:*)",
    "Bash(pytest:*)",
];

pub fn args(session: Option<&str>, image_dir: Option<&str>) -> Vec<String> {
    let settings = if cfg!(windows) {
        json!({ "permissions": { "allow": WINDOWS_ALLOWED } })
    } else {
        json!({ "sandbox": {
            "enabled": true,
            "autoAllowBashIfSandboxed": true,
            "allowUnsandboxedCommands": false
        } })
    };
    let mut args: Vec<String> = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        "acceptEdits",
        "--setting-sources",
        "project",
        "--strict-mcp-config",
        "--disable-slash-commands",
        "--disallowedTools",
        DENIED,
        "--settings",
    ]
    .map(String::from)
    .into();
    args.push(settings.to_string());
    if let Some(dir) = image_dir {
        args.extend(["--add-dir".into(), dir.into()]);
    }
    if let Some(session) = session {
        args.extend(["--resume".into(), session.into()]);
    }
    args
}

/// Claude Code has no image flag; it views images by path, so list them in the prompt.
pub fn with_images(prompt: String, paths: &[String]) -> String {
    if paths.is_empty() {
        return prompt;
    }
    let list = paths
        .iter()
        .map(|p| format!("- {p}"))
        .collect::<Vec<_>>()
        .join("\n");
    format!("{prompt}\n\nAttached images. View each with the Read tool:\n{list}")
}

#[derive(Default)]
pub struct Stream {
    tools: HashMap<String, Value>,
    pub result: Option<String>,
}

impl Stream {
    /// Translate one Claude line into zero or more Codex-shaped JSONL lines.
    pub fn feed(&mut self, line: &str) -> Vec<String> {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return vec![];
        };
        let mut out = vec![];
        match value["type"].as_str().unwrap_or("") {
            "system" if value["subtype"] == "init" => {
                if let Some(id) = value["session_id"].as_str() {
                    out.push(json!({ "type": "thread.started", "thread_id": id }));
                }
            }
            // Sub-agent chatter is private work; only the main conversation is shown.
            "assistant" | "user" if !value["parent_tool_use_id"].is_null() => {}
            "assistant" => {
                let message = value["message"]["id"].as_str().unwrap_or("message");
                for (index, block) in value["message"]["content"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .enumerate()
                {
                    match block["type"].as_str() {
                        Some("text") => out.push(json!({
                            "type": "item.completed",
                            "item": {
                                "id": format!("{message}-{index}"),
                                "type": "agent_message",
                                "text": block["text"].as_str().unwrap_or("")
                            }
                        })),
                        Some("tool_use") => {
                            let Some(id) = block["id"].as_str() else {
                                continue;
                            };
                            if let Some(item) = tool_item(id, &block["name"], &block["input"]) {
                                self.tools.insert(id.to_owned(), item.clone());
                                out.push(json!({ "type": "item.started", "item": item }));
                            }
                        }
                        _ => {}
                    }
                }
            }
            "user" => {
                for block in value["message"]["content"].as_array().into_iter().flatten() {
                    if block["type"] != "tool_result" {
                        continue;
                    }
                    let Some(mut item) = block["tool_use_id"]
                        .as_str()
                        .and_then(|id| self.tools.remove(id))
                    else {
                        continue;
                    };
                    let failed = block["is_error"].as_bool().unwrap_or(false);
                    item["status"] = if failed { "failed" } else { "completed" }.into();
                    if item["type"] == "command_execution" {
                        if item["quiet"] != true {
                            item["aggregated_output"] = result_text(&block["content"]).into();
                        }
                        if failed {
                            item["exit_code"] = 1.into();
                        }
                    }
                    item.as_object_mut().map(|o| o.remove("quiet"));
                    out.push(json!({ "type": "item.completed", "item": item }));
                }
            }
            "result" => {
                let text = value["result"].as_str().unwrap_or("").to_owned();
                if value["is_error"].as_bool().unwrap_or(false) {
                    let text = if text.is_empty() {
                        "Claude Code reported an error.".into()
                    } else {
                        text
                    };
                    out.push(json!({ "type": "turn.failed", "error": { "message": text } }));
                } else if !text.trim().is_empty() {
                    self.result = Some(text);
                }
            }
            _ => {}
        }
        out.iter().map(Value::to_string).collect()
    }
}

fn result_text(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter_map(|b| b["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn tool_item(id: &str, name: &Value, input: &Value) -> Option<Value> {
    let name = name.as_str()?;
    let text = |key: &str| input[key].as_str().unwrap_or("").to_owned();
    let command = |label: String, quiet: bool| {
        json!({ "id": id, "type": "command_execution", "command": label,
                "status": "in_progress", "quiet": quiet })
    };
    Some(match name {
        "Bash" => command(text("command"), false),
        "Read" => command(format!("Read {}", text("file_path")), true),
        "Grep" => command(format!("Search {}", text("pattern")), true),
        "Glob" => command(format!("Find {}", text("pattern")), true),
        "Edit" | "MultiEdit" | "Write" | "NotebookEdit" => {
            let path = [text("file_path"), text("notebook_path")]
                .into_iter()
                .find(|p| !p.is_empty())
                .unwrap_or_default();
            let kind = if name == "Write" { "add" } else { "update" };
            json!({ "id": id, "type": "file_change", "status": "in_progress",
                    "changes": [{ "kind": kind, "path": path }] })
        }
        "WebSearch" => json!({ "id": id, "type": "web_search", "query": text("query") }),
        "WebFetch" => json!({ "id": id, "type": "web_search", "query": text("url") }),
        // Planning and sub-agent bookkeeping is not repository activity.
        "TodoWrite" | "Task" | "TaskCreate" | "TaskUpdate" | "TaskGet" | "TaskList"
        | "ToolSearch" | "Skill" => return None,
        other => match other.strip_prefix("mcp__").and_then(|r| r.split_once("__")) {
            Some((server, tool)) => json!({ "id": id, "type": "mcp_tool_call",
                "server": server, "tool": tool, "status": "in_progress" }),
            None => command(other.to_owned(), true),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_a_turn_into_timeline_events() {
        let mut stream = Stream::default();
        let init = stream.feed(r#"{"type":"system","subtype":"init","session_id":"abc-123"}"#);
        assert!(init[0].contains("thread.started") && init[0].contains("abc-123"));
        let started = stream.feed(
            r#"{"type":"assistant","message":{"id":"m1","content":[{"type":"text","text":"Checking"},{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"pnpm test"}}]}}"#,
        );
        assert_eq!(started.len(), 2);
        assert!(started[0].contains("agent_message"));
        assert!(started[1].contains("item.started") && started[1].contains("pnpm test"));
        let done = stream.feed(
            r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"4 passed"}]}}"#,
        );
        assert!(done[0].contains("item.completed") && done[0].contains("4 passed"));
        assert!(!done[0].contains("quiet"));
        stream.feed(r#"{"type":"result","is_error":false,"result":"All green."}"#);
        assert_eq!(stream.result.as_deref(), Some("All green."));
    }

    #[test]
    fn failures_hidden_reads_and_subagents_are_handled() {
        let mut stream = Stream::default();
        stream.feed(
            r#"{"type":"assistant","message":{"id":"m","content":[{"type":"tool_use","id":"r","name":"Read","input":{"file_path":"/a"}}]}}"#,
        );
        let done = stream.feed(
            r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"r","content":"secret file body"}]}}"#,
        );
        assert!(!done[0].contains("secret file body"));
        assert!(stream
            .feed(r#"{"type":"assistant","parent_tool_use_id":"x","message":{"id":"s","content":[{"type":"text","text":"hi"}]}}"#)
            .is_empty());
        let failed = stream.feed(r#"{"type":"result","is_error":true,"result":"Not logged in"}"#);
        assert!(failed[0].contains("turn.failed") && failed[0].contains("Not logged in"));
        assert!(stream.result.is_none());
    }

    #[test]
    fn never_allows_publishing_and_resumes_sessions() {
        let args = args(Some("abc-123"), Some("/store"));
        assert!(args.iter().any(|a| a.contains("git push")));
        assert!(args.windows(2).any(|a| a == ["--resume", "abc-123"]));
        assert!(args.windows(2).any(|a| a == ["--add-dir", "/store"]));
        assert!(args.contains(&"--permission-mode".to_owned()));
    }
}
