//! Durable repository task queue. Execution is explicit, local, and never bypasses the sandbox.
use crate::codex_hook::Provider;
use crate::repository_task_images::{self as images, Image, Input};
use crate::{
    local_process, local_tools, repository_task_claude as claude, repository_task_events as events,
};
use inlark_tauri_preview::repository_worktree::{Result, Worktrees};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    pub id: String,
    pub role: String,
    pub text: String,
    pub detail: Option<String>,
    pub state: Option<String>,
    pub created_at: i64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<Image>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Task {
    pub id: String,
    pub repository_id: String,
    pub title: String,
    pub prompt: String,
    pub path: String,
    pub branch: Option<String>,
    pub created_at: i64,
    pub state: String,
    pub result: Option<String>,
    #[serde(default)]
    pub entries: Vec<Entry>,
    #[serde(default)]
    pub session_id: Option<String>,
    /// Assistant that owns `session_id`. Absent on older tasks, which always ran in Codex.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default)]
    pub pending_prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pending_images: Vec<Image>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub active_images: Vec<Image>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub title: String,
    pub prompt: String,
}
pub struct Store {
    file: PathBuf,
    operation: Mutex<()>,
}
fn load(file: &Path) -> Result<Vec<Task>> {
    let source = match File::open(file) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(_) => return Err("Could not read project tasks."),
    };
    let mut bytes = vec![];
    source
        .take(8 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Could not read project tasks.")?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("The project task history is too large.");
    }
    let tasks: Vec<Task> = serde_json::from_slice(&bytes)
        .map_err(|_| "Project tasks could not be read. The saved file was kept.")?;
    if tasks.len() > 500 {
        return Err("The project task limit has been reached.");
    }
    Ok(tasks)
}
fn save(file: &Path, tasks: &[Task]) -> Result<()> {
    let parent = file.parent().ok_or("Could not save project tasks.")?;
    fs::create_dir_all(parent).map_err(|_| "Could not save project tasks.")?;
    let bytes = serde_json::to_vec(tasks).map_err(|_| "Could not encode project tasks.")?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("The project task history is full.");
    }
    let mut temp =
        tempfile::NamedTempFile::new_in(parent).map_err(|_| "Could not save project tasks.")?;
    temp.write_all(&bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| "Could not save project tasks.")?;
    temp.persist(file)
        .map_err(|_| "Could not save project tasks. Previous tasks were kept.")?;
    Ok(())
}
fn settle_activity(task: &mut Task, state: &str) {
    for e in &mut task.entries {
        if e.role == "activity" && e.state.as_deref() == Some("in_progress") {
            e.state = Some(state.into());
        }
    }
}
fn interrupt(task: &mut Task, message: &str) {
    events::migrate(task);
    settle_activity(task, "interrupted");
    task.entries.push(events::entry("system", message));
    task.state = "interrupted".into();
    task.result = Some(message.into());
}
impl Store {
    pub fn new(profile: PathBuf) -> Self {
        let file = profile.join("repository-tasks-v1.json");
        if let Ok(_lease) = inlark_tauri_preview::repository_worktree::execution_lock(&profile) {
            if let Ok(mut tasks) = load(&file) {
                let mut changed = false;
                for task in &mut tasks {
                    if task.state == "running" {
                        interrupt(task, "inlark closed before this task finished. Review local changes, then send a reply to continue.");
                        changed = true;
                    }
                }
                if changed {
                    let _ = save(&file, &tasks);
                }
            }
        }
        Self {
            file,
            operation: Mutex::new(()),
        }
    }
    pub fn list(&self, repository_id: &str) -> Result<Vec<Task>> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Project tasks are unavailable.")?;
        let mut tasks = load(&self.file)?;
        if tasks.iter().any(|task| task.state == "running") {
            if let Ok(_lease) = inlark_tauri_preview::repository_worktree::execution_lock(
                self.file.parent().ok_or("Could not read project tasks.")?,
            ) {
                // A worker in a previous app instance may have saved a final
                // result since our first read. Recover only the locked snapshot.
                tasks = load(&self.file)?;
                for task in &mut tasks {
                    if task.state == "running" {
                        interrupt(task, "The previous task stopped without saving a result. Review local changes, then send a reply to continue.");
                    }
                }
                save(&self.file, &tasks)?;
            }
        }
        for task in &mut tasks {
            events::migrate(task);
        }
        Ok(tasks
            .into_iter()
            .filter(|task| task.repository_id == repository_id)
            .rev()
            .collect())
    }
    pub fn create(&self, repository_id: String, draft: Draft, local: &Worktrees) -> Result<Task> {
        let title = draft.title.trim();
        let prompt = draft.prompt.trim();
        if title.is_empty() || title.len() > 160 || prompt.is_empty() || prompt.len() > 16_000 {
            return Err("Add a task title (up to 160 characters) and instructions (up to 16,000 characters).");
        }
        let status = local
            .status(&repository_id)?
            .ok_or("Open a local repository before creating a task.")?;
        let mut random = [0_u8; 16];
        getrandom::fill(&mut random).map_err(|_| "Could not create a task ID.")?;
        let mut task = Task {
            id: random.iter().map(|b| format!("{b:02x}")).collect(),
            repository_id,
            title: title.to_owned(),
            prompt: prompt.to_owned(),
            path: status.path,
            branch: status.branch,
            created_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as i64,
            state: "queued".to_owned(),
            result: None,
            entries: vec![],
            session_id: None,
            pending_prompt: None,
            pending_images: vec![],
            active_images: vec![],
            agent: None,
        };
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Project tasks are unavailable.")?;
        let mut tasks = load(&self.file)?;
        if tasks.len() >= 500 {
            return Err("The limit of 500 saved project tasks has been reached.");
        }
        events::migrate(&mut task);
        tasks.push(task.clone());
        save(&self.file, &tasks)?;
        Ok(task)
    }
    pub fn begin(
        &self,
        repository_id: &str,
        task_id: &str,
        attachments: Vec<Image>,
        local: &Worktrees,
        provider: Provider,
    ) -> Result<(Task, File)> {
        if find_agent(provider).is_none() {
            return Err(missing_agent(provider));
        }
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Project tasks are unavailable.")?;
        let mut tasks = load(&self.file)?;
        if tasks.iter().any(|task| task.state == "running") {
            return Err("Another project task is already running. Wait for it to finish.");
        }
        let task = tasks
            .iter_mut()
            .find(|task| task.id == task_id && task.repository_id == repository_id)
            .ok_or("This task is unavailable.")?;
        if task.state != "queued" {
            return Err("This task has already run. Create a new task to continue the work.");
        }
        let lease = local.reserve_task(repository_id, &task.path, task.branch.as_deref())?;
        events::migrate(task);
        images::validate(
            self.file.parent().ok_or("Could not save this image.")?,
            task_id,
            &attachments,
        )?;
        if let Some(initial) = task.entries.first_mut() {
            initial.images = attachments.clone();
        }
        task.pending_images = attachments;
        task.state = "running".to_owned();
        let result = task.clone();
        save(&self.file, &tasks)?;
        Ok((result, lease))
    }
    /// Persist a follow-up before acknowledging it. Active runs consume it at the next turn.
    pub fn reply(
        &self,
        repository_id: &str,
        id: &str,
        message: &str,
        attachments: Vec<Image>,
        local: &Worktrees,
        provider: Provider,
    ) -> Result<Option<(Task, File)>> {
        let message = message.trim();
        if (message.is_empty() && attachments.is_empty()) || message.len() > 16_000 {
            return Err("Add a message or image, with up to 16,000 characters.");
        }
        if find_agent(provider).is_none() {
            return Err(missing_agent(provider));
        }
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Project tasks are unavailable.")?;
        let mut tasks = load(&self.file)?;
        let another_running = tasks.iter().any(|t| t.state == "running" && t.id != id);
        let task = tasks
            .iter_mut()
            .find(|t| t.id == id && t.repository_id == repository_id)
            .ok_or("This task is unavailable.")?;
        if task.state == "queued" {
            return Err("Run this task before sending a follow-up.");
        }
        if another_running {
            return Err("Wait for the other task to finish before continuing this conversation.");
        }
        events::migrate(task);
        if task.entries.iter().filter(|e| e.role == "user").count() >= 100 {
            return Err("This conversation is full. Create a new task to continue.");
        }
        let running = task.state == "running";
        let root = self.file.parent().ok_or("Could not save this image.")?;
        images::validate(root, &task.id, &attachments)?;
        let mut pending_images = task.pending_images.clone();
        pending_images.extend(attachments.clone());
        images::validate(root, &task.id, &pending_images)?;
        // Validate the checkout even for a queued reply. A running worker owns the execution lease.
        let lease = if running {
            None
        } else {
            Some(local.reserve_task(repository_id, &task.path, task.branch.as_deref())?)
        };
        let message = if message.is_empty() {
            "Please review the attached images."
        } else {
            message
        };
        let pending = match &task.pending_prompt {
            Some(previous) => format!("{previous}\n\n{message}"),
            None => message.to_owned(),
        };
        if pending.len() > 16_000 {
            return Err(
                "The next turn is full. Wait for the assistant to read your queued messages.",
            );
        }
        let mut reply = events::entry("user", message);
        reply.state = Some(if running { "queued" } else { "sent" }.into());
        reply.images = attachments;
        task.entries.push(reply);
        task.pending_prompt = Some(pending);
        task.pending_images = pending_images;
        task.state = "running".into();
        if !running {
            task.result = None;
        }
        let next = task.clone();
        save(&self.file, &tasks)?;
        Ok(lease.map(|lease| (next, lease)))
    }
    pub fn attach_image(&self, repository_id: &str, id: &str, image: Input) -> Result<Image> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Project tasks are unavailable.")?;
        let tasks = load(&self.file)?;
        if !tasks
            .iter()
            .any(|t| t.id == id && t.repository_id == repository_id)
        {
            return Err("This task is unavailable.");
        }
        images::attach(
            self.file.parent().ok_or("Could not save this image.")?,
            id,
            image,
        )
    }
    pub fn image(&self, repository_id: &str, id: &str, image_id: &str) -> Result<String> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Project tasks are unavailable.")?;
        let tasks = load(&self.file)?;
        if !tasks
            .iter()
            .any(|t| t.id == id && t.repository_id == repository_id)
        {
            return Err("This task is unavailable.");
        }
        let root = self.file.parent().ok_or("This image is unavailable.")?;
        for mime in ["image/png", "image/jpeg", "image/webp", "image/gif"] {
            let image = Image {
                id: image_id.into(),
                name: String::new(),
                mime_type: mime.into(),
                bytes: 0,
                source: None,
            };
            if let Ok(data) = images::data_url(root, id, &image) {
                return Ok(data);
            }
        }
        Err("This image is no longer available.")
    }
    pub fn record(&self, id: &str, line: &str, agent: &str) -> Result<()> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Project tasks are unavailable.")?;
        let mut tasks = load(&self.file)?;
        let task = tasks
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or("This task is unavailable.")?;
        let session = task.session_id.clone();
        if events::apply(task, line) {
            if task.session_id != session {
                task.agent = Some(agent.to_owned());
            }
            // Copy referenced screenshots now so saved chat survives checkout changes.
            if let Some(root) = self.file.parent() {
                for entry in task
                    .entries
                    .iter_mut()
                    .filter(|e| e.role == "assistant" && e.images.is_empty())
                {
                    entry.images = images::from_message(root, &task.id, &task.path, &entry.text);
                }
            }
            save(&self.file, &tasks)?;
        }
        Ok(())
    }
    /// Atomically finish a turn or claim queued replies while retaining the checkout lease.
    pub fn finish_turn(&self, id: &str, outcome: Result<String>) -> Result<Option<Task>> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Project tasks are unavailable.")?;
        let mut tasks = load(&self.file)?;
        let task = tasks
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or("This task is unavailable.")?;
        let failed = outcome.is_err();
        if !failed {
            task.active_images.clear();
        }
        let (state, message) = match outcome {
            Ok(text) => ("completed", text),
            Err(error) => ("failed", error.to_owned()),
        };
        settle_activity(task, if failed { "failed" } else { "completed" });
        task.state = state.into();
        task.result = Some(message.chars().take(12_000).collect());
        if failed {
            task.entries.push(events::entry("system", &message));
        }
        let next = if !failed && task.pending_prompt.is_some() {
            task.state = "running".into();
            Some(task.clone())
        } else {
            None
        };
        save(&self.file, &tasks)?;
        Ok(next)
    }
    pub fn take_prompt(&self, id: &str) -> Result<(Option<String>, Vec<Image>)> {
        let _guard = self
            .operation
            .lock()
            .map_err(|_| "Project tasks are unavailable.")?;
        let mut tasks = load(&self.file)?;
        let task = tasks
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or("This task is unavailable.")?;
        let prompt = task.pending_prompt.take();
        // Retain the current images through failure/restart. A text-only retry reuses
        // them; choosing new images explicitly replaces the failed turn's images.
        let attachments = if task.pending_images.is_empty() {
            task.active_images.clone()
        } else {
            std::mem::take(&mut task.pending_images)
        };
        task.active_images = attachments.clone();
        if prompt.is_some() {
            for e in &mut task.entries {
                if e.state.as_deref() == Some("queued") {
                    e.state = Some("sent".into());
                }
            }
        }
        save(&self.file, &tasks)?;
        Ok((prompt, attachments))
    }
}

fn execution_prompt(task: &Task, followup: Option<String>) -> String {
    let instructions = "Work only in this repository. Follow its AGENTS.md instructions. The checkout may already contain uncommitted changes; preserve existing work and build on it where relevant to this task. Do not commit, push, publish, deploy, send messages, or create pull requests. Leave changes on disk for review. Run relevant checks and explain the outcome and any incomplete work in your final response. Ask the user when you need clarification; they can reply in this task. When sharing images or screenshots, save them inside this repository and include Markdown image links to their absolute paths so inlark can display them.";
    if let Some(message) = followup {
        if task.session_id.is_some() {
            format!("{instructions}\n\n{message}")
        } else {
            let history = task
                .entries
                .iter()
                .filter(|e| e.role == "user" || e.role == "assistant")
                .map(|e| format!("{}: {}", e.role, e.text))
                .collect::<Vec<_>>()
                .join("\n\n");
            format!("{instructions}\nContinue this saved task: {}\n\n{history}\n\nNew follow-up:\n{message}", task.title)
        }
    } else {
        format!("{instructions}\nTask: {}\n\n{}", task.title, task.prompt)
    }
}
fn execution_args<'a>(task: &'a Task, image_paths: &'a [String]) -> Vec<&'a str> {
    let mut args = vec![
        "--strict-config",
        "-a",
        "never",
        "--disable",
        "hooks",
        "--disable",
        "plugins",
        "--disable",
        "apps",
        "-c",
        "mcp_servers={}",
        "-c",
        "shell_environment_policy.inherit=\"all\"",
        "-c",
        "sandbox_workspace_write.network_access=true",
        "-c",
        "sandbox_mode=\"workspace-write\"",
        "exec",
        "--ignore-user-config",
        "--json",
    ];
    if let Some(session) = &task.session_id {
        args.push("resume");
        for path in image_paths {
            args.extend(["--image", path.as_str()]);
        }
        args.extend([session.as_str(), "-"]);
    } else {
        args.extend(["--sandbox", "workspace-write", "--color", "never"]);
        for path in image_paths {
            args.extend(["--image", path.as_str()]);
        }
        args.push("-");
    }
    args
}
fn agent_name(provider: Provider) -> &'static str {
    match provider {
        Provider::Codex => "codex",
        Provider::Claude => "claude",
    }
}
fn find_agent(provider: Provider) -> Option<PathBuf> {
    match provider {
        Provider::Codex => local_tools::find_tool(local_tools::Tool::Codex),
        Provider::Claude => local_tools::find_program("claude"),
    }
}
fn missing_agent(provider: Provider) -> &'static str {
    match provider {
        Provider::Codex => "Install Codex in Settings → Tools before running this task.",
        Provider::Claude => {
            "Claude Code was not found. Install it from claude.com/claude-code, run claude once to sign in, then try again."
        }
    }
}
pub fn execute(
    task: &Task,
    local: &Worktrees,
    lease: &File,
    store: &Store,
    provider: Provider,
) -> Result<String> {
    let path = local.project_path(&task.repository_id)?;
    if path != Path::new(&task.path) {
        return Err("The repository folder changed. No task was run.");
    }
    let program = find_agent(provider).ok_or(missing_agent(provider))?;
    let name = agent_name(provider);
    let (followup, attachments) = store.take_prompt(&task.id)?;
    let root = store.file.parent().ok_or("This image is unavailable.")?;
    images::validate(root, &task.id, &attachments)?;
    let image_paths: Vec<String> = attachments
        .iter()
        .map(|image| images::path(root, &task.id, image).map(|p| p.to_string_lossy().into_owned()))
        .collect::<Result<_>>()?;
    // A session belongs to one assistant. After switching, continue from the saved history.
    let mut effective = task.clone();
    if effective.agent.as_deref().unwrap_or("codex") != name {
        effective.session_id = None;
    }
    let prompt = execution_prompt(&effective, followup);
    let mut final_message = None;
    let mut stream = claude::Stream::default();
    let mut handle = |line: &str| -> Result<()> {
        let lines = if provider == Provider::Claude {
            stream.feed(line)
        } else {
            vec![line.to_owned()]
        };
        for line in lines {
            store.record(&task.id, &line, name)?;
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) {
                if value["type"] == "item.completed" && value["item"]["type"] == "agent_message" {
                    final_message = value["item"]["text"].as_str().map(str::to_owned);
                }
            }
        }
        Ok(())
    };
    let output = if provider == Provider::Claude {
        let dir = root.to_string_lossy().into_owned();
        let owned = claude::args(
            effective.session_id.as_deref(),
            (!image_paths.is_empty()).then_some(dir.as_str()),
        );
        let args: Vec<&str> = owned.iter().map(String::as_str).collect();
        let prompt = claude::with_images(prompt, &image_paths);
        local_process::invoke_leased_streamed(
            &program,
            &args,
            &prompt,
            &path,
            Duration::from_secs(15 * 60),
            lease,
            &mut handle,
        )?
    } else {
        let args = execution_args(&effective, &image_paths);
        local_process::invoke_leased_streamed(
            &program,
            &args,
            &prompt,
            &path,
            Duration::from_secs(15 * 60),
            lease,
            &mut handle,
        )?
    };
    if !output.success {
        return Err(match provider {
            Provider::Codex => "Codex could not finish this turn. Review the activity, check its sign-in in Settings, and send a reply to try again.",
            Provider::Claude => "Claude could not finish this turn. Review the activity, make sure Claude Code is signed in (run claude in a terminal), and send a reply to try again.",
        });
    }
    if provider == Provider::Claude {
        final_message = stream.result.take().or(final_message);
    }
    final_message.filter(|s| !s.trim().is_empty()).ok_or(
        "The assistant finished without a reply. Review local changes, then send a follow-up to continue.",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn persists_tasks_and_recovers_interrupted_execution() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("repository-tasks-v1.json");
        let task = Task {
            id: "test".into(),
            repository_id: "123".into(),
            title: "Review".into(),
            prompt: "Review the repository".into(),
            path: "/work/repo".into(),
            branch: Some("main".into()),
            created_at: 1,
            state: "running".into(),
            result: None,
            entries: vec![],
            session_id: None,
            pending_prompt: None,
            pending_images: vec![],
            active_images: vec![],
            agent: None,
        };
        save(&file, &[task]).unwrap();
        let store = Store::new(root.path().to_owned());
        let tasks = store.list("123").unwrap();
        assert_eq!(tasks[0].state, "interrupted");
        assert!(tasks[0]
            .result
            .as_ref()
            .unwrap()
            .contains("Review local changes"));
        assert!(store.list("other").unwrap().is_empty());
    }
}

#[cfg(test)]
mod conversation_tests {
    use super::*;
    fn task() -> Task {
        Task {
            id: "task".into(),
            repository_id: "repo".into(),
            title: "Fix focus".into(),
            prompt: "Keep keyboard focus".into(),
            path: "/repo".into(),
            branch: Some("main".into()),
            created_at: 1,
            state: "running".into(),
            result: None,
            entries: vec![],
            session_id: None,
            pending_prompt: None,
            pending_images: vec![],
            active_images: vec![],
            agent: None,
        }
    }
    #[test]
    fn migrates_old_saved_tasks_without_losing_summary() {
        let mut old: Task = serde_json::from_str(r#"{"id":"old","repositoryId":"repo","title":"Review","prompt":"Check tests","path":"/repo","branch":"main","createdAt":1,"state":"completed","result":"All good"}"#).unwrap();
        events::migrate(&mut old);
        events::migrate(&mut old);
        assert_eq!(old.entries.len(), 2);
        assert_eq!(old.entries[0].text, "Check tests");
        assert_eq!(old.entries[1].text, "All good");
    }
    #[test]
    fn captures_tools_live_and_keeps_resumed_item_ids_separate() {
        let mut task = task();
        events::migrate(&mut task);
        assert!(events::apply(
            &mut task,
            r#"{"type":"thread.started","thread_id":"abc-123"}"#
        ));
        assert_eq!(task.session_id.as_deref(), Some("abc-123"));
        events::apply(
            &mut task,
            r#"{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"pnpm test","status":"in_progress"}}"#,
        );
        events::apply(
            &mut task,
            r#"{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"pnpm test","status":"completed","aggregated_output":"4 passed"}}"#,
        );
        assert_eq!(task.entries.len(), 2);
        assert_eq!(task.entries[1].detail.as_deref(), Some("4 passed"));
        let mut queued = events::entry("user", "Check light mode too");
        queued.state = Some("queued".into());
        task.entries.push(queued);
        events::apply(
            &mut task,
            r#"{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"pnpm test","status":"completed","aggregated_output":"5 passed"}}"#,
        );
        assert_eq!(task.entries.len(), 3); // Queued input must not move the current turn's item IDs.
        task.entries[2].state = Some("sent".into());
        events::apply(
            &mut task,
            r#"{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"Light mode looks good."}}"#,
        );
        assert_eq!(task.entries.len(), 4);
        assert!(!events::apply(
            &mut task,
            r#"{"type":"item.completed","item":{"id":"private","type":"reasoning","text":"private"}}"#
        ));
        assert!(!events::apply(&mut task, "invalid"));
    }
    #[test]
    fn queued_followups_are_claimed_atomically_and_saved_across_restarts() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::new(root.path().into());
        let mut task = task();
        events::migrate(&mut task);
        task.pending_prompt = Some("Also check dark mode".into());
        let mut queued = events::entry("user", "Also check dark mode");
        queued.state = Some("queued".into());
        task.entries.push(queued);
        save(&store.file, &[task]).unwrap();
        let next = store
            .finish_turn("task", Ok("First turn finished".into()))
            .unwrap()
            .unwrap();
        assert_eq!(next.state, "running");
        assert_eq!(
            store.take_prompt("task").unwrap().0.as_deref(),
            Some("Also check dark mode")
        );
        assert!(store.take_prompt("task").unwrap().0.is_none());
        let saved = load(&store.file).unwrap();
        assert_eq!(saved[0].entries[1].state.as_deref(), Some("sent"));
        assert!(store
            .finish_turn("task", Ok("Done".into()))
            .unwrap()
            .is_none());
        assert_eq!(
            Store::new(root.path().into()).list("repo").unwrap()[0].state,
            "completed"
        );
    }
    #[test]
    fn failed_turn_preserves_queued_replies_for_explicit_retry() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::new(root.path().into());
        let mut task = task();
        task.pending_prompt = Some("Retry this".into());
        save(&store.file, &[task]).unwrap();
        assert!(store
            .finish_turn("task", Err("Connection interrupted"))
            .unwrap()
            .is_none());
        let saved = load(&store.file).unwrap();
        assert_eq!(saved[0].state, "failed");
        assert_eq!(saved[0].pending_prompt.as_deref(), Some("Retry this"));
    }
    #[test]
    fn reply_arriving_after_begin_snapshot_is_included_in_first_prompt() {
        let mut snapshot = task();
        events::migrate(&mut snapshot);
        let prompt = execution_prompt(&snapshot, Some("New detail arriving after begin".into()));
        assert!(prompt.contains("Keep keyboard focus"));
        assert!(prompt.contains("New detail arriving after begin"));
    }
    #[test]
    fn image_inputs_survive_failed_execution_and_are_cleared_on_success() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::new(root.path().into());
        let mut task = task();
        task.id = "abc123".into();
        let image = images::save(
            root.path(),
            &task.id,
            "shot.png",
            b"\x89PNG\r\n\x1a\nfixture",
        )
        .unwrap();
        task.pending_prompt = Some("Look at this".into());
        task.pending_images = vec![image.clone()];
        save(&store.file, &[task]).unwrap();
        let input = store.take_prompt("abc123").unwrap();
        assert_eq!(input.0.as_deref(), Some("Look at this"));
        assert_eq!(input.1[0].id, image.id);
        store
            .finish_turn("abc123", Err("CLI startup failed"))
            .unwrap();
        let reopened = Store::new(root.path().into());
        assert_eq!(reopened.take_prompt("abc123").unwrap().1[0].id, image.id);
        reopened
            .finish_turn("abc123", Ok("Image reviewed".into()))
            .unwrap();
        assert!(reopened.take_prompt("abc123").unwrap().1.is_empty());
    }
    #[test]
    fn image_flags_are_passed_to_first_and_resumed_turns() {
        let mut task = task();
        let images = vec![
            "/private/shot one.png".into(),
            "/private/shot two.png".into(),
        ];
        let args = execution_args(&task, &images);
        assert!(args
            .windows(2)
            .any(|a| a == ["--image", "/private/shot one.png"]));
        assert_eq!(args.last(), Some(&"-"));
        task.session_id = Some("abc-123".into());
        let args = execution_args(&task, &images);
        let index = args.iter().position(|s| *s == "resume").unwrap();
        assert_eq!(
            &args[index..],
            [
                "resume",
                "--image",
                "/private/shot one.png",
                "--image",
                "/private/shot two.png",
                "abc-123",
                "-"
            ]
        );
    }
    #[test]
    fn interruption_is_visible_and_settles_live_tool_activity() {
        let mut task = task();
        events::migrate(&mut task);
        events::apply(
            &mut task,
            r#"{"type":"item.started","item":{"id":"cmd","type":"command_execution","command":"pnpm test","status":"in_progress"}}"#,
        );
        interrupt(&mut task, "Review local changes before continuing.");
        assert_eq!(task.entries[1].state.as_deref(), Some("interrupted"));
        assert_eq!(task.entries[2].role, "system");
        assert!(task.entries[2].text.contains("Review local changes"));
    }
}
