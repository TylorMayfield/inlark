//! Everything that adds to a project: test cases, test cycles, and runs in them.
//!
//! Nothing here is ever repeated by itself. Zephyr makes a second one when asked twice.
use super::*;
use model::{EntryStep, RawScript};
use std::hash::{DefaultHasher, Hash, Hasher};

/// The most Zephyr takes in one request, and only one request can replace them all.
const STEPS_MAX: usize = 100;
const LABELS_MAX: usize = 50;
const NAME_LIMIT: usize = 255;
const RECENT_SHOWN: usize = 500;

/// What to write in a test case. Whatever is left out stays as it is.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaseChange {
    pub name: Option<String>,
    pub objective: Option<String>,
    pub precondition: Option<String>,
    pub state: Option<u64>,
    pub priority: Option<u64>,
    /// 0 takes it out of its folder.
    pub folder: Option<u64>,
    pub labels: Option<Vec<String>>,
    pub script: Option<String>,
    pub steps: Option<Vec<StepDraft>>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct StepDraft {
    /// Where the step was before, or nothing for a new one.
    pub from: Option<usize>,
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub data: String,
    #[serde(default)]
    pub expected: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Saved {
    pub key: String,
    /// Left out when it was saved but could not be read again.
    pub detail: Option<EntryDetail>,
    /// Set when only a part was saved, with the reason.
    pub problem: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct CycleDraft {
    pub project: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub start: Option<String>,
    pub end: Option<String>,
    pub folder: Option<u64>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RunDraft {
    pub case: String,
    pub cycle: String,
    pub status: u64,
    #[serde(default)]
    pub comment: String,
    /// When it was run. Left out for just now.
    pub ended: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Form {
    Case,
    Cycle,
    Run,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Priority {
    pub id: u64,
    pub name: String,
}

/// What a project offers to choose from in one of the forms.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Options {
    pub states: Vec<Status>,
    pub priorities: Vec<Priority>,
    pub folders: Vec<Folder>,
    pub results: Vec<Status>,
}

/// A test case exactly as Zephyr has it, to change some of it and send the rest back.
pub(super) struct Written {
    pub value: Value,
    pub steps: Vec<Value>,
    pub script: Option<RawScript>,
}

impl Written {
    /// Stands for everything that can be changed here. It differs once anyone has changed any of it.
    pub fn revision(&self) -> String {
        let mut hash = DefaultHasher::new();
        for field in [
            "name",
            "objective",
            "precondition",
            "status",
            "priority",
            "folder",
            "labels",
            "owner",
            "component",
            "estimatedTime",
            "customFields",
        ] {
            steady(&self.value[field]).to_string().hash(&mut hash);
        }
        for step in &self.steps {
            steady(step).to_string().hash(&mut hash);
        }
        self.script
            .as_ref()
            .map(|script| (&script.kind, text::steady(&script.text)))
            .hash(&mut hash);
        format!("{:016x}", hash.finish())
    }

    /// The whole test case with the changes in it, or nothing when none of it changes. Zephyr
    /// empties every field that is left out.
    fn body(&self, change: &CaseChange) -> Result<Option<Value>> {
        let mut body = self.value.clone();
        let fields = body.as_object_mut().ok_or_else(http::unreadable)?;
        for read_only in ["createdOn", "links", "testScript"] {
            fields.remove(read_only);
        }
        let before = fields.clone();
        if let Some(name) = &change.name {
            if self.value["name"].as_str().map(str::trim) != Some(name.trim()) {
                fields.insert("name".into(), json!(name.trim()));
            }
        }
        for (field, text) in [
            ("objective", &change.objective),
            ("precondition", &change.precondition),
        ] {
            if let Some(html) = text
                .as_ref()
                .map(|text| rewrite(&self.value[field], text))
                .transpose()?
                .flatten()
            {
                fields.insert(field.into(), html);
            }
        }
        for (field, id) in [("status", change.state), ("priority", change.priority)] {
            if let Some(id) = id.filter(|id| self.value[field]["id"].as_u64() != Some(*id)) {
                fields.insert(field.into(), json!({ "id": id }));
            }
        }
        if let Some(folder) = change
            .folder
            .filter(|id| self.value["folder"]["id"].as_u64().unwrap_or(0) != *id)
        {
            let folder = (folder > 0).then(|| json!({ "id": folder }));
            fields.insert("folder".into(), json!(folder));
        }
        if let Some(labels) = &change.labels {
            fields.insert("labels".into(), json!(labels));
        }
        Ok((*fields != before).then_some(body))
    }

    /// The steps to send, and whether they replace the ones that are there.
    fn step_body(&self, drafts: &[StepDraft]) -> Result<Option<Value>> {
        let mut used = HashSet::new();
        let mut items = Vec::new();
        let mut untouched = true;
        for (index, draft) in drafts.iter().enumerate() {
            let Some(from) = draft.from else {
                items.push(json!({ "inline": {
                    "description": text::html(&draft.action),
                    "testData": text::html(&draft.data),
                    "expectedResult": text::html(&draft.expected),
                }}));
                continue;
            };
            let step = self
                .steps
                .get(from)
                .filter(|_| used.insert(from))
                .ok_or_else(changed_since)?;
            untouched &= index == from;
            let mut item = json!({});
            if step["testCase"].is_object() {
                item["testCase"] = step["testCase"].clone();
                if let Some(call) = item["testCase"].as_object_mut() {
                    call.remove("self");
                }
            } else {
                let mut inline = step["inline"].as_object().cloned().unwrap_or_default();
                inline.retain(|name, value| {
                    !value.is_null()
                        && [
                            "description",
                            "testData",
                            "expectedResult",
                            "customFields",
                            "reflectRef",
                        ]
                        .contains(&name.as_str())
                });
                for (field, text) in [
                    ("description", &draft.action),
                    ("testData", &draft.data),
                    ("expectedResult", &draft.expected),
                ] {
                    if let Some(html) = rewrite(&step["inline"][field], text)? {
                        untouched = false;
                        inline.insert(field.into(), if html.is_null() { json!("") } else { html });
                    }
                }
                item["inline"] = Value::Object(inline);
            }
            items.push(item);
        }
        let kept = used.len();
        // A new test case comes with one empty step, which is not worth keeping.
        let blank = self.steps.iter().all(|step| {
            let step = model::case_step(step);
            step.calls.is_none()
                && step.action.is_empty()
                && step.data.is_empty()
                && step.expected.is_empty()
        });
        let whole = untouched && kept == self.steps.len();
        if whole && items.len() == kept || blank && items.is_empty() {
            return Ok(None);
        }
        if items.is_empty() {
            return Err(Error::other("Keep at least one step."));
        }
        // Adding to the end leaves the other steps, and any files on them, alone.
        let (mode, items) = if whole && !blank {
            ("APPEND", items.split_off(kept))
        } else {
            ("OVERWRITE", items)
        };
        if items.len() > STEPS_MAX {
            return Err(Error::other(format!(
                "Zephyr takes at most {STEPS_MAX} steps at once. Change this test case in Jira."
            )));
        }
        Ok(Some(json!({ "mode": mode, "items": items })))
    }

    fn script_body(&self, text: &str) -> Result<Option<Value>> {
        let script = self.script.as_ref().ok_or_else(changed_since)?;
        if script.plain() == text.trim() {
            return Ok(None);
        }
        if script.formatted() {
            return Err(formatted());
        }
        if text.trim().is_empty() {
            return Err(Error::other("Keep some instructions in this test case."));
        }
        let body = if script.kind == "plain" {
            text::html(text)
        } else {
            text.trim().to_owned()
        };
        Ok(Some(json!({ "type": script.kind, "text": body })))
    }
}

/// The same without what changes in the address of a picture each time it is read.
fn steady(value: &Value) -> Value {
    match value {
        Value::String(html) if html.contains("<img") => json!(text::steady(html)),
        Value::Array(all) => all.iter().map(steady).collect(),
        Value::Object(fields) => Value::Object(
            fields
                .iter()
                .map(|(name, value)| (name.clone(), steady(value)))
                .collect(),
        ),
        other => other.clone(),
    }
}

/// Refuses to write back pictures whose addresses stop working.
pub(super) fn keeps_pictures(value: &Value) -> Result<()> {
    match value {
        Value::String(html) if text::expires(html) => Err(Error::other(
            "This has pictures that could be lost when it is saved from here. Change it in Jira.",
        )),
        Value::Array(all) => all.iter().try_for_each(keeps_pictures),
        Value::Object(fields) => fields.values().try_for_each(keeps_pictures),
        _ => Ok(()),
    }
}

fn changed_since() -> Error {
    Error::other(
        "This test case was changed in Zephyr while you were editing. Look it over and save again.",
    )
}

fn formatted() -> Error {
    Error::other("This text has formatting that would be lost here. Change it in Jira.")
}

/// The new text, unless it says what is already there.
fn rewrite(before: &Value, text: &str) -> Result<Option<Value>> {
    let before = text::plain(before.as_str().unwrap_or_default());
    if before.text == text::plain(&text::html(text)).text {
        return Ok(None);
    }
    if before.formatted {
        return Err(formatted());
    }
    let html = text::html(text);
    Ok(Some(if html.is_empty() {
        Value::Null
    } else {
        json!(html)
    }))
}

fn short(name: &str, what: &str) -> Result<()> {
    match name.trim().chars().count() {
        0 => Err(Error::other(format!("Give the {what} a name."))),
        1..=NAME_LIMIT => Ok(()),
        _ => Err(Error::other("This name is too long for Zephyr.")),
    }
}

fn not_too_long<'t>(texts: impl IntoIterator<Item = &'t str>) -> Result<()> {
    if texts
        .into_iter()
        .any(|text| text.chars().count() > TEXT_LIMIT)
    {
        return Err(Error::other("Some of this text is too long for Zephyr."));
    }
    Ok(())
}

impl CaseChange {
    fn check(&self) -> Result<()> {
        if let Some(name) = &self.name {
            short(name, "test case")?;
        }
        not_too_long(
            [&self.objective, &self.precondition, &self.script]
                .into_iter()
                .flatten()
                .map(String::as_str)
                .chain(
                    self.steps
                        .iter()
                        .flatten()
                        .flat_map(|step| [&*step.action, &*step.data, &*step.expected]),
                ),
        )?;
        if self
            .labels
            .as_ref()
            .is_some_and(|labels| labels.len() > LABELS_MAX)
        {
            return Err(Error::other(format!(
                "A test case can have at most {LABELS_MAX} labels."
            )));
        }
        Ok(())
    }
}

/// A time as Zephyr writes it.
fn moment(time: &str) -> Result<String> {
    DateTime::parse_from_rfc3339(time)
        .map(|time| {
            time.with_timezone(&Utc)
                .format("%Y-%m-%dT%H:%M:%SZ")
                .to_string()
        })
        .map_err(|_| Error::other("That is not a date."))
}

fn project_key(key: &str) -> Result<&str> {
    // Checked as part of a key, which has the same rules.
    entity_key(&format!("{key}-T1"), "T")
        .is_some()
        .then_some(key)
        .ok_or_else(|| Error::other("That is not a project."))
}

/// Something new that may be there already must be looked for first, not made again.
fn perhaps_made(error: Error, place: &str) -> Error {
    if error.kind == ErrorKind::Unconfirmed {
        Error::new(
            ErrorKind::Unconfirmed,
            format!("Zephyr did not confirm this, so it may have been saved. Refresh {place} and check before trying again."),
        )
    } else {
        error
    }
}

impl Client<'_> {
    fn post(&self, path: &str, body: Value) -> Result<Value> {
        let response = self.send(Request::post(path, body))?;
        response.check_write()?;
        // It is done by now, whatever the answer looks like.
        response.json().map_err(|_| http::unconfirmed())
    }

    pub(super) fn written(&self, key: &str) -> Result<Written> {
        let value = self.get(Request::get(format!("/testcases/{key}")))?;
        let path = format!("/testcases/{key}/teststeps");
        // Test cases with a script have no steps to read, which Zephyr calls an error.
        let steps = self.pages_unless(|| Request::get(path.clone()), 5, Some(422))?;
        let script = if steps.is_empty() {
            self.raw_script(key)?
        } else {
            None
        };
        Ok(Written {
            value,
            steps,
            script,
        })
    }

    pub(super) fn options(&self, project: &str, form: Form) -> Result<Options> {
        let project = project_key(project)?;
        let cache = self.project(project);
        let cache = &mut lock(&cache);
        let current = |all: &[Status]| -> Vec<Status> {
            all.iter()
                .filter(|status| !status.archived)
                .cloned()
                .collect()
        };
        let mut options = Options::default();
        match form {
            Form::Case => {
                self.around(project, &mut cache.shelf)?;
                options.states = current(&cache.shelf.states);
                options.priorities = cache
                    .shelf
                    .priorities
                    .iter()
                    .map(|(id, name)| Priority {
                        id: *id,
                        name: name.clone(),
                    })
                    .collect();
                options.folders = cache.shelf.places(project);
            }
            Form::Cycle => {
                let folders = self.pages(
                    || {
                        Request::get("/folders")
                            .query("projectKey", project)
                            .query("folderType", "TEST_CYCLE")
                    },
                    5,
                )?;
                options.folders = folders
                    .iter()
                    .filter_map(model::folder)
                    .map(|folder| folder.shown(project))
                    .collect();
            }
            Form::Run => {
                self.statuses(project, cache)?;
                options.results = current(&cache.results);
            }
        }
        Ok(options)
    }

    pub(super) fn create_case(&self, project: &str, change: &CaseChange) -> Result<Saved> {
        let project = project_key(project)?;
        change.check()?;
        let name = change.name.as_deref().unwrap_or_default();
        short(name, "test case")?;
        let empty = Written {
            value: Value::Null,
            steps: Vec::new(),
            script: None,
        };
        let steps = empty.step_body(change.steps.as_deref().unwrap_or_default())?;
        let mut body = json!({
            "projectKey": project,
            "name": name.trim(),
            "ownerId": self.me.id,
        });
        {
            let cache = self.project(project);
            let cache = &mut lock(&cache);
            self.around(project, &mut cache.shelf)?;
            let gone =
                || Error::other("A choice in this form is no longer available. Choose again.");
            if let Some(id) = change.state {
                let state = cache.shelf.states.iter().find(|state| state.id == id);
                body["statusName"] = json!(state.ok_or_else(gone)?.name);
            }
            if let Some(id) = change.priority {
                let priority = cache
                    .shelf
                    .priorities
                    .iter()
                    .find(|(known, _)| *known == id);
                body["priorityName"] = json!(priority.ok_or_else(gone)?.1);
            }
        }
        if let Some(folder) = change.folder.filter(|id| *id > 0) {
            body["folderId"] = json!(folder);
        }
        if let Some(labels) = change.labels.as_ref().filter(|labels| !labels.is_empty()) {
            body["labels"] = json!(labels);
        }
        for (field, text) in [
            ("objective", &change.objective),
            ("precondition", &change.precondition),
        ] {
            if let Some(text) = text.as_ref().filter(|text| !text.trim().is_empty()) {
                body[field] = json!(text::html(text));
            }
        }
        let made = self
            .post("/testcases", body)
            .and_then(|made| {
                made["key"]
                    .as_str()
                    .and_then(|key| case_key(key).ok())
                    .map(str::to_owned)
                    .ok_or_else(http::unconfirmed)
            })
            .map_err(|error| perhaps_made(error, "All tests"))?;
        let problem = steps.and_then(|steps| {
            let error = self.post_steps(&made, steps).err()?;
            Some(format!(
                "{made} was created, but its steps weren’t saved. {}",
                error.message
            ))
        });
        Ok(self.saved(&made, problem))
    }

    fn post_steps(&self, key: &str, steps: Value) -> Result<()> {
        self.send(Request::post(format!("/testcases/{key}/teststeps"), steps))?
            .check_write()
    }

    fn saved(&self, key: &str, problem: Option<String>) -> Saved {
        // A run shows the words of its test case, which are new now.
        lock(&self.project(project_of(key)))
            .cases
            .retain(|(case, _), _| case != key);
        Saved {
            key: key.to_owned(),
            detail: self.entry(key).ok(),
            problem,
        }
    }

    pub(super) fn save_case(
        &self,
        key: &str,
        revision: &str,
        change: &CaseChange,
    ) -> Result<Saved> {
        let key = case_key(key)?;
        change.check()?;
        let now = self.written(key)?;
        if now.revision() != revision {
            return Err(changed_since());
        }
        // Everything is worked out before the first change, so a problem leaves nothing half done.
        let about = now.body(change)?;
        let steps = match &change.steps {
            Some(_) if now.script.is_some() => return Err(changed_since()),
            Some(steps) => now.step_body(steps)?,
            None => None,
        };
        let script = match &change.script {
            Some(text) => now.script_body(text)?,
            None => None,
        };
        for body in [&about, &steps, &script].into_iter().flatten() {
            keeps_pictures(body)?;
        }
        let details = about.is_some();
        if let Some(about) = about {
            self.send(Request::put(format!("/testcases/{key}"), about))?
                .check_write()?;
        }
        let rest = match (steps, script) {
            (Some(steps), _) => self.post_steps(key, steps),
            (None, Some(script)) => self
                .send(Request::post(
                    format!("/testcases/{key}/testscript"),
                    script,
                ))
                .and_then(|response| response.check_write()),
            (None, None) => Ok(()),
        };
        let problem = match rest {
            Err(error) if details => Some(format!(
                "The details were saved, but the steps weren’t. {}",
                error.message
            )),
            Err(error) => return Err(error),
            Ok(()) => None,
        };
        Ok(self.saved(key, problem))
    }

    pub(super) fn create_cycle(&self, draft: &CycleDraft) -> Result<Cycle> {
        let project = project_key(&draft.project)?;
        short(&draft.name, "test cycle")?;
        not_too_long([&*draft.description])?;
        let start = draft.start.as_deref().map(moment).transpose()?;
        let end = draft.end.as_deref().map(moment).transpose()?;
        if matches!((&start, &end), (Some(start), Some(end)) if end < start) {
            return Err(Error::other("The cycle ends before it starts."));
        }
        let mut body = json!({
            "projectKey": project,
            "name": draft.name.trim(),
            "ownerId": self.me.id,
        });
        if !draft.description.trim().is_empty() {
            body["description"] = json!(text::html(&draft.description));
        }
        if let Some(start) = &start {
            body["plannedStartDate"] = json!(start);
        }
        if let Some(end) = &end {
            body["plannedEndDate"] = json!(end);
        }
        if let Some(folder) = draft.folder {
            body["folderId"] = json!(folder);
        }
        let (id, key) = self
            .post("/testcycles", body)
            .and_then(|made| {
                let key = made["key"]
                    .as_str()
                    .filter(|key| entity_key(key, "R").is_some());
                match (made["id"].as_u64(), key) {
                    (Some(id), Some(key)) => Ok((id, key.to_owned())),
                    _ => Err(http::unconfirmed()),
                }
            })
            .map_err(|error| perhaps_made(error, "Test cycles"))?;
        let cache = self.project(project);
        let cache = &mut lock(&cache);
        // The next refresh brings what Zephyr filled in by itself.
        let states = &cache.cycle_states;
        let cycle = RawCycle {
            id,
            key,
            name: draft.name.trim().to_owned(),
            status: first_todo(states).map(|status| status.id),
            owner: Some(self.me.id.clone()),
            start,
            end,
        };
        cache.cycles.insert(id, cycle.clone());
        Ok(self.shown_cycle(project, &cycle, cache))
    }

    /// Puts a test case in a cycle, for someone to run.
    pub(super) fn plan(&self, cycle: &str, case: &str, assign: bool) -> Result<()> {
        let project = same_project(cycle, case)?;
        let todo = {
            let cache = self.project(project);
            let cache = &mut lock(&cache);
            self.statuses(project, cache)?;
            first_todo(&cache.results).cloned()
        }
        .ok_or_else(|| {
            Error::other("This project has no result for tests that weren’t run. Add it in Jira.")
        })?;
        let mut body = json!({
            "projectKey": project,
            "testCaseKey": case,
            "testCycleKey": cycle,
            "statusName": todo.name,
            "automated": false,
        });
        if assign {
            body["assignedToId"] = json!(self.me.id);
        }
        self.send(Request::post("/testexecutions", body))
            .and_then(|response| response.check_write())
            .map_err(|error| perhaps_made(error, "the test cycle"))
    }

    /// Records a run that has happened, as a new one in its cycle.
    pub(super) fn log_run(&self, draft: &RunDraft) -> Result<TestDetail> {
        let project = same_project(&draft.cycle, &draft.case)?;
        not_too_long([&*draft.comment])?;
        let choice = self.choice(project, draft.status)?;
        if choice.outcome == Outcome::Todo {
            return Err(Error::other("Choose how the test went."));
        }
        let ended = match &draft.ended {
            Some(ended) => moment(ended)?,
            None => time(0),
        };
        if ended > time(OVERLAP) {
            return Err(Error::other("This time is still to come."));
        }
        let mut body = json!({
            "projectKey": project,
            "testCaseKey": draft.case,
            "testCycleKey": draft.cycle,
            "statusName": choice.name,
            "executedById": self.me.id,
            "assignedToId": self.me.id,
            "automated": false,
        });
        if choice.outcome != Outcome::Active {
            body["actualEndDate"] = json!(ended);
        }
        if !draft.comment.trim().is_empty() {
            body["comment"] = json!(text::html(&draft.comment));
        }
        let id = self
            .post("/testexecutions", body)
            .and_then(|made| made["id"].as_u64().ok_or_else(http::unconfirmed))
            .map_err(|error| perhaps_made(error, "Recent runs"))?;
        self.test(&id.to_string()).map_err(|_| {
            Error::new(
                ErrorKind::Unconfirmed,
                "The run was saved, but it could not be opened. Refresh Recent runs to see it.",
            )
        })
    }

    /// What was run lately, by anyone. The same reading "My tests" does.
    pub(super) fn recent(&self, projects: &[String]) -> Result<TestList> {
        let mut list = TestList {
            tests: Vec::new(),
            days: Some(RECENT_DAYS as u32),
            failed: Vec::new(),
        };
        list.failed = self.each_project(projects, &mut |project, cache| {
            self.statuses(project, cache)?;
            self.sync_cycles(project, cache)?;
            self.sync_mine(project, cache)?;
            let days = cache.mine_synced.as_ref().map_or(0, |synced| synced.days);
            list.days = list.days.map(|before| before.min(days));
            let mut runs: Vec<_> = cache.recent.values().cloned().collect();
            runs.sort_by(|a, b| (&b.ended, b.id).cmp(&(&a.ended, a.id)));
            runs.truncate(RECENT_SHOWN);
            self.names(project, cache, &runs)?;
            list.tests.extend(self.tests(&runs, cache));
            Ok(())
        })?;
        Ok(list)
    }
}

fn first_todo(all: &[Status]) -> Option<&Status> {
    all.iter()
        .find(|status| !status.archived && status.outcome == Outcome::Todo)
}

fn same_project<'k>(cycle: &'k str, case: &str) -> Result<&'k str> {
    let (project, _) =
        entity_key(cycle, "R").ok_or_else(|| Error::other("That is not a test cycle."))?;
    if project_of(case_key(case)?) != project {
        return Err(Error::other(
            "A test cycle can only have test cases of its own project.",
        ));
    }
    Ok(project)
}

/// Fields that plain text can't be written back to without losing something.
pub(super) fn locked(value: &Value, fields: &[(&str, &'static str)]) -> Vec<&'static str> {
    fields
        .iter()
        .filter(|(field, _)| text::plain(value[*field].as_str().unwrap_or_default()).formatted)
        .map(|(_, name)| *name)
        .collect()
}

pub(super) fn entry_step(value: &Value) -> EntryStep {
    EntryStep {
        locked: locked(
            &value["inline"],
            &[
                ("description", "action"),
                ("testData", "data"),
                ("expectedResult", "expected"),
            ],
        ),
        ..model::case_step(value)
    }
}
