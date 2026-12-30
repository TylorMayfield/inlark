//! Every test case of a project, with its folder and how it last went.
use super::*;
use model::{LibraryCase, RawFolder, RawScript};

const FOLDER_PAGES: usize = 5;
const RUN_PAGES: usize = 2;
const RUNS_SHOWN: usize = 20;

/// What a project's test cases are made of, kept between refreshes.
#[derive(Default)]
pub(super) struct Shelf {
    pub cases: HashMap<u64, LibraryCase>,
    synced: Option<Synced>,
    /// There are more test cases than were read.
    more: bool,
    folders: HashMap<u64, RawFolder>,
    pub states: Vec<Status>,
    pub priorities: Vec<(u64, String)>,
    /// When the folders, states and priorities were read.
    around_at: Option<Instant>,
}

impl Shelf {
    pub fn places(&self, project: &str) -> Vec<Folder> {
        self.folders
            .values()
            .map(|folder| folder.shown(project))
            .collect()
    }
}

impl Client<'_> {
    pub(super) fn sync_cases(&self, project: &str, cache: &mut ProjectCache) -> Result<()> {
        let shelf = &mut cache.shelf;
        let whole = self.changes(
            "/testcases/nextgen",
            project,
            &mut shelf.cases,
            &mut shelf.synced,
            |value| model::library_case(value).map(|case| (case.id, case)),
        )?;
        if let Some(whole) = whole {
            shelf.more = !whole;
        }
        for case in shelf.cases.values() {
            cache.names.insert(case.key.clone(), case.name.clone());
        }
        Ok(())
    }

    /// Folders, states and priorities change rarely, so they are only read again after a while, or
    /// when a test case is in a folder that isn't known yet.
    pub(super) fn around(&self, project: &str, shelf: &mut Shelf) -> Result<()> {
        let unknown = shelf
            .cases
            .values()
            .filter_map(|case| case.folder)
            .any(|folder| !shelf.folders.contains_key(&folder));
        let fresh = |time| shelf.around_at.is_some_and(|at| at.elapsed() < time);
        if fresh(STATUSES_FOR) && (!unknown || fresh(CASES_FOR)) {
            return Ok(());
        }
        let folders = self.pages(
            || {
                Request::get("/folders")
                    .query("projectKey", project)
                    .query("folderType", "TEST_CASE")
            },
            FOLDER_PAGES,
        )?;
        let states = self.pages(
            || {
                Request::get("/statuses")
                    .query("projectKey", project)
                    .query("statusType", "TEST_CASE")
            },
            2,
        )?;
        let priorities = self.pages(
            || Request::get("/priorities").query("projectKey", project),
            2,
        )?;
        shelf.folders = folders
            .iter()
            .filter_map(model::folder)
            .map(|folder| (folder.id, folder))
            .collect();
        shelf.states = states.iter().filter_map(model::status).collect();
        shelf.priorities = priorities
            .iter()
            .filter_map(|value| Some((value["id"].as_u64()?, value["name"].as_str()?.to_owned())))
            .collect();
        shelf.around_at = Some(Instant::now());
        Ok(())
    }

    pub(super) fn library(&self, projects: &[String]) -> Result<Library> {
        let mut library = Library::default();
        library.failed = self.each_project(projects, &mut |project, cache| {
            self.statuses(project, cache)?;
            self.sync_cases(project, cache)?;
            self.around(project, &mut cache.shelf)?;
            // The same reading "My tests" does, which also tells how every test last went.
            self.sync_mine(project, cache)?;
            let days = cache.mine_synced.as_ref().map_or(0, |synced| synced.days);
            library.days = Some(library.days.map_or(days, |before| before.min(days)));
            if cache.shelf.more {
                library.more.push(project.to_owned());
            }
            library.folders.extend(cache.shelf.places(project));
            library
                .cases
                .extend(self.entries(project, cache.shelf.cases.values(), cache));
            Ok(())
        })?;
        Ok(library)
    }

    fn entries<'c>(
        &self,
        project: &str,
        cases: impl Iterator<Item = &'c LibraryCase> + Clone,
        cache: &ProjectCache,
    ) -> Vec<Entry> {
        let people = self.people(cases.clone().filter_map(|case| case.owner.clone()));
        let shelf = &cache.shelf;
        cases
            .map(|case| {
                let last = cache.latest.get(&case.key);
                Entry {
                    key: case.key.clone(),
                    name: case.name.clone(),
                    project: project.to_owned(),
                    folder: case.folder.filter(|id| shelf.folders.contains_key(id)),
                    state: case.state.and_then(|id| {
                        let state = shelf.states.iter().find(|state| state.id == id)?;
                        Some(state.name.clone())
                    }),
                    priority: case.priority.and_then(|id| {
                        let (_, name) = shelf.priorities.iter().find(|(known, _)| *known == id)?;
                        Some(name.clone())
                    }),
                    labels: case.labels.clone(),
                    owner: case.owner.as_ref().map(|id| named(&people, id)),
                    last: last.map(|last| status(&cache.results, last.status)),
                    last_at: last.and_then(|last| last.ended.clone()),
                }
            })
            .collect()
    }

    /// A test case on its own: what it says, and its newest runs.
    pub(super) fn entry(&self, key: &str) -> Result<EntryDetail> {
        let key = case_key(key)?;
        let project = project_of(key);
        let written = self.written(key)?;
        let about = model::library_case(&written.value).ok_or_else(http::unreadable)?;
        let case = model::case(&written.value).ok_or_else(http::unreadable)?;
        let mut locked = write::locked(
            &written.value,
            &[("objective", "objective"), ("precondition", "precondition")],
        );
        if written.script.as_ref().is_some_and(RawScript::formatted) {
            locked.push("script");
        }
        let mut pictures = case.pictures;
        if let Some(found) = written.script.as_ref().map(RawScript::pictures) {
            if !found.is_empty() {
                pictures.insert("script", found);
            }
        }
        let mut runs = Runs::new();
        self.walk(
            || {
                Request::get("/testexecutions/nextgen")
                    .query("testCase", key)
                    .query("onlyLastExecutions", true)
            },
            RUN_PAGES,
            |value| {
                if let Some(run) = model::execution(value) {
                    keep_newest(&mut runs, run, |_| true);
                }
            },
        )?;
        let mut runs: Vec<_> = runs.into_values().collect();
        runs.sort_by_key(|run| std::cmp::Reverse(run.id));
        let more_runs = runs.len() > RUNS_SHOWN;
        runs.truncate(RUNS_SHOWN);
        let tickets = self.jira.tickets_by_id(&case.issues).unwrap_or_default();

        let cache = self.project(project);
        let cache = &mut lock(&cache);
        self.statuses(project, cache)?;
        if runs
            .iter()
            .filter_map(|run| run.cycle)
            .any(|cycle| !cache.cycles.contains_key(&cycle))
        {
            self.sync_cycles(project, cache)?;
        }
        cache.names.insert(key.to_owned(), case.name.clone());
        if cache.shelf.synced.is_some() {
            cache.shelf.cases.insert(about.id, about.clone());
        }
        self.around(project, &mut cache.shelf)?;
        let entry = self
            .entries(project, std::iter::once(&about), cache)
            .pop()
            .ok_or_else(http::unreadable)?;
        Ok(EntryDetail {
            entry,
            objective: case.objective,
            precondition: case.precondition,
            script: written.script.as_ref().map(RawScript::plain),
            steps: written.steps.iter().map(write::entry_step).collect(),
            revision: written.revision(),
            state_id: about.state,
            priority_id: about.priority,
            pictures,
            locked,
            hidden_tickets: case.issues.len().saturating_sub(tickets.len()),
            tickets,
            runs: self.tests(&runs, cache),
            more_runs,
            url: page(&self.connection.site, project, &format!("testCase/{key}")),
        })
    }
}
