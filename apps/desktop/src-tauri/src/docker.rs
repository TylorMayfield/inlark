//! Deliberate Docker operations. No shell commands, arbitrary exec, or destructive cleanup.
use crate::{
    local_process::{invoke_with_environment, Output, Workspace},
    local_tools::{find_tool, Tool},
};
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub ports: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    installed: bool,
    connected: bool,
    context: Option<String>,
    server_version: Option<String>,
    message: Option<&'static str>,
    can_open_desktop: bool,
    containers: Vec<Container>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ContainerAction {
    Start,
    Stop,
    Restart,
}

fn run(args: &[&str], seconds: u64) -> Result<Output, &'static str> {
    let path =
        find_tool(Tool::Docker).ok_or("Install Docker in Developer tools settings first.")?;
    let workspace = Workspace::new()?;
    invoke_with_environment(
        &path,
        args,
        "",
        &workspace.0,
        Duration::from_secs(seconds),
        &["DOCKER_CONTEXT", "DOCKER_CONFIG", "SSH_AUTH_SOCK"],
    )
}

fn valid_id(id: &str) -> bool {
    id.len() == 64 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn in_context(context: &str, args: &[&str], seconds: u64) -> Result<Output, &'static str> {
    in_context_using(&run, context, args, seconds)
}

fn in_context_using(
    invoke: &impl Fn(&[&str], u64) -> Result<Output, &'static str>,
    context: &str,
    args: &[&str],
    seconds: u64,
) -> Result<Output, &'static str> {
    if context.is_empty()
        || context.len() > 200
        || context.starts_with('-')
        || !context
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.+-".contains(&c))
    {
        return Err("Refresh Docker to select a valid context.");
    }
    let mut fixed = vec!["--context", context];
    fixed.extend(args);
    invoke(&fixed, seconds)
}

fn parse_containers(output: &str) -> Result<Vec<Container>, &'static str> {
    output.lines().filter(|line| !line.trim().is_empty()).take(1_001).map(|line| {
        let value: serde_json::Value = serde_json::from_str(line).map_err(|_| "Docker returned an unreadable container list.")?;
        let field = |key| value[key].as_str().map(str::to_owned).ok_or("Docker returned incomplete container information.");
        let id = field("ID")?;
        if !valid_id(&id) { return Err("Docker returned an invalid container identifier."); }
        Ok(Container { id, name: field("Names")?, image: field("Image")?, state: field("State")?, status: field("Status")?, ports: field("Ports")? })
    }).collect::<Result<Vec<_>, _>>().and_then(|containers| if containers.len() > 1_000 { Err("This Docker context has more than 1,000 containers. Use Docker Desktop to manage this context.") } else { Ok(containers) })
}

pub fn overview() -> Result<Overview, &'static str> {
    overview_using(
        find_tool(Tool::Docker).is_some(),
        desktop_path().is_some(),
        &run,
    )
}

fn overview_using(
    installed: bool,
    can_open_desktop: bool,
    invoke: &impl Fn(&[&str], u64) -> Result<Output, &'static str>,
) -> Result<Overview, &'static str> {
    let mut result = Overview {
        installed,
        connected: false,
        context: None,
        server_version: None,
        message: None,
        can_open_desktop,
        containers: Vec::new(),
    };
    if !installed {
        result.message = Some("Install Docker to see and manage your containers here.");
        return Ok(result);
    }
    let context = invoke(&["context", "show"], 5)?;
    if context.success {
        result.context = context
            .stdout
            .lines()
            .next()
            .filter(|s| s.len() <= 200)
            .map(str::to_owned);
    }
    let context = result
        .context
        .as_deref()
        .ok_or("Couldn’t identify your Docker context. Check Docker and refresh.")?;
    let server = in_context_using(
        invoke,
        context,
        &["version", "--format", "{{.Server.Version}}"],
        8,
    );
    match server {
        Ok(server) if server.success => {
            result.server_version = server
                .stdout
                .lines()
                .next()
                .filter(|s| s.len() < 100)
                .map(str::to_owned);
        }
        _ => {
            result.message = Some("Can’t reach Docker. Start Docker Desktop or your Docker service, and check that your account has permission to connect.");
            return Ok(result);
        }
    }
    let list = in_context_using(
        invoke,
        context,
        &[
            "container",
            "ls",
            "--all",
            "--no-trunc",
            "--format",
            "{{json .}}",
        ],
        10,
    )?;
    if !list.success {
        return Err("Couldn’t read your containers. Check Docker and refresh.");
    }
    result.containers = parse_containers(&list.stdout)?;
    result.connected = true;
    Ok(result)
}

pub fn action(context: &str, id: &str, action: ContainerAction) -> Result<(), &'static str> {
    if !valid_id(id) {
        return Err("Choose a valid container and try again.");
    }
    let args = match action {
        ContainerAction::Start => vec!["container", "start", id],
        ContainerAction::Stop => vec!["container", "stop", "--time", "10", id],
        ContainerAction::Restart => vec!["container", "restart", "--time", "10", id],
    };
    let out = in_context(context, &args, 25)?;
    if out.success {
        Ok(())
    } else {
        Err("Docker couldn’t complete the action. Refresh to check the container’s current state, then try again.")
    }
}

pub fn logs(context: &str, id: &str) -> Result<String, &'static str> {
    if !valid_id(id) {
        return Err("Choose a valid container to view its logs.");
    }
    let out = in_context(
        context,
        &["container", "logs", "--tail", "200", "--timestamps", id],
        10,
    )?;
    if !out.success {
        return Err("Logs aren’t available for this container. Its logging driver may not support reading logs.");
    }
    // Docker sends the container's stderr on the CLI's stderr; both are useful logs.
    let text = format!(
        "{}{}{}",
        out.stdout,
        if !out.stdout.is_empty() && !out.stderr.is_empty() {
            "\n"
        } else {
            ""
        },
        out.stderr
    );
    let mut bounded: String = text.chars().take(100_000).collect();
    if text.chars().count() > 100_000 {
        bounded.push_str("\n…Log output truncated at 100,000 characters.");
    }
    Ok(bounded)
}

fn desktop_path() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let path = std::path::PathBuf::from("/Applications/Docker.app");
        if path.is_dir() {
            return Some(path);
        }
    }
    #[cfg(windows)]
    if let Some(programs) = std::env::var_os("ProgramFiles") {
        let path = std::path::PathBuf::from(programs).join("Docker/Docker/Docker Desktop.exe");
        if path.is_file() {
            return Some(path);
        }
    }
    None
}

pub fn open_desktop() -> Result<(), &'static str> {
    let path = desktop_path()
        .ok_or("Open Docker Desktop or start your Docker service, then refresh here.")?;
    open::that_detached(path).map_err(|_| "Could not open Docker Desktop.")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_names_flags_and_shell_text_as_container_ids() {
        for id in ["--all", "test", "abc; rm", "$(whoami)", "", &"g".repeat(64)] {
            assert!(!valid_id(id));
        }
        assert!(valid_id(&"a".repeat(64)));
        assert!(action("default", "--all", ContainerAction::Stop).is_err());
        assert!(logs("default", "--help").is_err());
        assert!(in_context("--help", &[], 1).is_err());
    }
    #[test]
    fn binds_listing_to_the_context_captured_before_reading_the_daemon() {
        let calls = std::cell::RefCell::new(Vec::new());
        let fake = |args: &[&str], _: u64| {
            calls
                .borrow_mut()
                .push(args.iter().map(|v| v.to_string()).collect::<Vec<_>>());
            let stdout = if args == ["context", "show"] {
                "dev+vm\n".to_owned()
            } else if args.get(2) == Some(&"version") {
                "29.0.1\n".to_owned()
            } else {
                format!(
                    r#"{{"ID":"{}","Names":"worker","Image":"node:24","State":"exited","Status":"Exited (0)","Ports":""}}"#,
                    "a".repeat(64)
                )
            };
            Ok(Output {
                success: true,
                stdout,
                stderr: String::new(),
            })
        };
        let result = overview_using(true, true, &fake).unwrap();
        assert!(result.connected);
        assert_eq!(result.context.as_deref(), Some("dev+vm"));
        assert_eq!(result.containers[0].state, "exited");
        let calls = calls.borrow();
        assert_eq!(calls.len(), 3);
        for call in &calls[1..] {
            assert_eq!(&call[..2], ["--context", "dev+vm"]);
        }
    }

    #[test]
    fn an_offline_daemon_is_not_reported_as_an_empty_running_engine() {
        let fake = |args: &[&str], _: u64| {
            Ok(Output {
                success: args == ["context", "show"],
                stdout: "default\n".into(),
                stderr: String::new(),
            })
        };
        let result = overview_using(true, true, &fake).unwrap();
        assert!(!result.connected);
        assert!(result.message.unwrap().contains("Can’t reach Docker"));
    }

    #[test]
    fn parses_all_states_without_dropping_stopped_containers() {
        let id = "a".repeat(64);
        let output = format!(
            r#"{{"ID":"{id}","Names":"inlark-db","Image":"postgres:17","State":"exited","Status":"Exited (0)","Ports":""}}"#
        );
        let parsed = parse_containers(&output).unwrap();
        assert_eq!(parsed[0].state, "exited");
        assert_eq!(parsed[0].name, "inlark-db");
        assert!(parse_containers(r#"{"ID":"short"}"#).is_err());
        assert!(parse_containers("not JSON").is_err());
    }
}
