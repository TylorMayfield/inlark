//! A read-only map of an app's screens, built from source. Repository code is never executed.
mod parse;
mod probes;

use super::{model::Result, screens, snapshot};
use parse::{Facts, Target};
pub(crate) use probes::skip_taps;
pub use probes::Tap;
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io::Read,
    path::{Path, PathBuf},
    sync::Mutex,
};

const FILE_LIMIT: usize = 4_000;
const FILE_BYTES: u64 = 1024 * 1024;
const TOTAL_BYTES: u64 = 48 * 1024 * 1024;
const SCREEN_LIMIT: usize = 300;
const ITEM_LIMIT: usize = 60;
const EXTENSIONS: [&str; 4] = ["tsx", "ts", "jsx", "js"];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    file: String,
    line: u32,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    target: String,
    screen_id: Option<String>,
    #[serde(flatten)]
    at: Location,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Control {
    kind: String,
    label: String,
    test_id: Option<String>,
    identified: bool,
    risky: bool,
    #[serde(flatten)]
    at: Location,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Screen {
    id: String,
    app: String,
    framework: &'static str,
    name: String,
    route: String,
    group: String,
    presentation: &'static str,
    #[serde(flatten)]
    at: Location,
    params: Vec<String>,
    links_in: Vec<String>,
    links_out: Vec<Link>,
    controls: Vec<Control>,
    #[serde(skip)]
    test_ids: BTreeSet<String>,
    #[serde(skip)]
    edges: Vec<probes::Edge>,
    /// The first screen of its navigator.
    #[serde(skip)]
    initial: bool,
    tests: Vec<String>,
    captures: Vec<String>,
    entry: bool,
    /// `false` when the screen's component could not be located.
    resolved: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    id: String,
    title: String,
    detail: String,
    screen_id: Option<String>,
    #[serde(flatten)]
    at: Location,
}
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    scanned_at: u64,
    screens: Vec<Screen>,
    problems: Vec<Problem>,
    computed_links: usize,
    notes: Vec<String>,
}

struct Source {
    files: BTreeMap<String, PathBuf>,
    notes: Vec<String>,
    fingerprint: u64,
}

fn extension(name: &str) -> &str {
    name.rsplit_once('.').map_or("", |v| v.1)
}
fn test_file(name: &str) -> bool {
    name.contains("__tests__/")
        || name.contains("__mocks__/")
        || name.contains(".test.")
        || name.contains(".spec.")
        || name.contains(".stories.")
        || name.ends_with(".d.ts")
}
fn wanted(name: &str) -> bool {
    let file = name.rsplit('/').next().unwrap_or(name);
    file == "package.json"
        || (name.contains(".maestro/") && matches!(extension(name), "yaml" | "yml"))
        || (EXTENSIONS.contains(&extension(name)) && !test_file(name))
}

/// Versioned and ordinary unignored files, as the check runner sees them.
fn source(root: &Path) -> Result<Source> {
    let repo = git2::Repository::open(root).map_err(|_| "Open a Git checkout to scan screens.")?;
    let mut names = BTreeSet::new();
    for entry in repo
        .index()
        .map_err(|_| "Could not read repository files.")?
        .iter()
    {
        if let Ok(path) = std::str::from_utf8(&entry.path) {
            names.insert(path.to_owned());
        }
    }
    let mut options = git2::StatusOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false);
    for entry in repo
        .statuses(Some(&mut options))
        .map_err(|_| "Could not read repository files.")?
        .iter()
    {
        if let Ok(path) = entry.path() {
            names.insert(path.to_owned());
        }
    }
    let mut hasher = DefaultHasher::new();
    let mut files = BTreeMap::new();
    let mut notes = vec![];
    let (mut total, mut skipped) = (0, 0);
    for name in names {
        let vendored = name
            .split('/')
            .any(|p| matches!(p, "node_modules" | ".expo" | "Pods"));
        if vendored || !wanted(&name) {
            continue;
        }
        let Ok(metadata) = fs::symlink_metadata(root.join(&name)) else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        if metadata.len() > FILE_BYTES
            || total + metadata.len() > TOTAL_BYTES
            || files.len() >= FILE_LIMIT
        {
            skipped += 1;
            continue;
        }
        let Ok(path) = snapshot::inside(root, &name) else {
            continue;
        };
        total += metadata.len();
        (&name, metadata.len(), metadata.modified().ok()).hash(&mut hasher);
        files.insert(name, path);
    }
    if skipped > 0 {
        notes.push(format!(
            "{skipped} large or excess files were not scanned, so this map is partial."
        ));
    }
    Ok(Source {
        files,
        notes,
        fingerprint: hasher.finish(),
    })
}
fn read(path: &Path) -> Option<String> {
    let mut text = String::new();
    fs::File::open(path)
        .ok()?
        .take(FILE_BYTES)
        .read_to_string(&mut text)
        .ok()?;
    Some(text)
}

type Cache = Mutex<BTreeMap<PathBuf, (u64, Report)>>;
static CACHE: Cache = Mutex::new(BTreeMap::new());

pub fn scan(root: &Path) -> Result<Report> {
    let source = source(root)?;
    let cached = CACHE.lock().ok().and_then(|cache| {
        cache
            .get(root)
            .filter(|(fingerprint, _)| *fingerprint == source.fingerprint)
            .map(|(_, report)| report.clone())
    });
    let mut report = cached.unwrap_or_else(|| {
        let report = build(&source);
        if let Ok(mut cache) = CACHE.lock() {
            if cache.len() >= 16 {
                cache.clear();
            }
            cache.insert(root.to_owned(), (source.fingerprint, report.clone()));
        }
        report
    });
    captures(root, &mut report);
    Ok(report)
}

struct Package {
    root: String,
    expo: bool,
}
fn packages(source: &Source) -> Vec<Package> {
    source
        .files
        .iter()
        .filter(|(name, _)| name.rsplit('/').next() == Some("package.json"))
        .filter_map(|(name, path)| {
            let json: serde_json::Value = serde_json::from_str(&read(path)?).ok()?;
            let has = |test: &dyn Fn(&str) -> bool| {
                ["dependencies", "devDependencies"].iter().any(|section| {
                    json.get(section)
                        .and_then(|v| v.as_object())
                        .is_some_and(|o| o.keys().any(|k| test(k)))
                })
            };
            let expo = has(&|k| k == "expo-router");
            (expo || has(&|k| k.starts_with("@react-navigation/"))).then(|| Package {
                root: name.trim_end_matches("package.json").to_owned(),
                expo,
            })
        })
        .collect()
}

/// One application: its parsed files and the screens found in them.
struct App<'a> {
    root: &'a str,
    files: BTreeMap<&'a str, Facts>,
    unreadable: usize,
}
impl App<'_> {
    fn resolve(&self, from: &str, specifier: &str) -> Option<String> {
        let bases: Vec<String> = if specifier.starts_with('.') {
            let mut parts: Vec<&str> = from.split('/').collect();
            parts.pop();
            for part in specifier.split('/') {
                match part {
                    "." | "" => {}
                    ".." => {
                        parts.pop()?;
                    }
                    other => parts.push(other),
                }
            }
            vec![parts.join("/")]
        } else {
            let rest = specifier
                .strip_prefix("@/")
                .or_else(|| specifier.strip_prefix("~/"))?;
            vec![
                format!("{}{rest}", self.root),
                format!("{}src/{rest}", self.root),
            ]
        };
        bases.iter().find_map(|base| {
            let mut candidates = vec![base.clone()];
            for suffix in ["", ".native", ".ios", ".android"] {
                for extension in EXTENSIONS {
                    candidates.push(format!("{base}{suffix}.{extension}"));
                    candidates.push(format!("{base}/index{suffix}.{extension}"));
                }
            }
            candidates
                .into_iter()
                .find(|c| self.files.contains_key(c.as_str()))
        })
    }
    /// A screen's own file and the local components it imports, a few levels deep.
    /// Other screens' files are left out unless the screen itself imports one to render it.
    fn owned(&self, file: &str, screens: &BTreeSet<String>, embed: bool) -> Vec<String> {
        let mut found = vec![file.to_owned()];
        let mut start = 0;
        for _ in 0..3 {
            let end = found.len();
            for index in start..end {
                let from = found[index].clone();
                for specifier in &self.files[from.as_str()].sources {
                    if let Some(next) = self.resolve(&from, specifier) {
                        if found.len() < ITEM_LIMIT
                            && (!screens.contains(&next) || (embed && from == file))
                            && !found.contains(&next)
                        {
                            found.push(next);
                        }
                    }
                }
            }
            start = end;
        }
        found
    }
}

struct Draft {
    screen: Screen,
    /// Route segments, including Expo groups.
    segments: Vec<String>,
}

fn title(value: &str) -> String {
    let cleaned: String = value
        .trim_matches(|c| matches!(c, '(' | ')' | '[' | ']' | '.'))
        .replace(['-', '_'], " ");
    let mut chars = cleaned.chars();
    chars
        .next()
        .map(|c| c.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}
fn group_segment(value: &str) -> bool {
    value.starts_with('(') && value.ends_with(')')
}
fn blank(app: &str, framework: &'static str, key: &str, file: &str, line: u32) -> Screen {
    Screen {
        id: format!("{app}#{key}"),
        app: app.trim_end_matches('/').into(),
        framework,
        name: String::new(),
        route: String::new(),
        group: String::new(),
        presentation: "screen",
        at: Location {
            file: file.into(),
            line,
        },
        params: vec![],
        links_in: vec![],
        links_out: vec![],
        controls: vec![],
        test_ids: BTreeSet::new(),
        edges: vec![],
        initial: false,
        tests: vec![],
        captures: vec![],
        entry: false,
        resolved: true,
    }
}

fn expo_screens(app: &App) -> Vec<Draft> {
    let Some(base) = ["app/", "src/app/"]
        .iter()
        .map(|dir| format!("{}{dir}", app.root))
        .find(|dir| app.files.keys().any(|f| f.starts_with(dir.as_str())))
    else {
        return vec![];
    };
    let mut layouts: BTreeMap<String, &Facts> = BTreeMap::new();
    for (file, facts) in &app.files {
        if let Some(rest) = file.strip_prefix(base.as_str()) {
            let (dir, name) = rest.rsplit_once('/').unwrap_or(("", rest));
            if name.split('.').next() == Some("_layout") {
                layouts.insert(dir.to_owned(), facts);
            }
        }
    }
    let mut seen = BTreeSet::new();
    let mut drafts = vec![];
    for file in app.files.keys() {
        let Some(rest) = file.strip_prefix(base.as_str()) else {
            continue;
        };
        let mut stem = rest.rsplit_once('.').map_or(rest, |v| v.0);
        for platform in [".ios", ".android", ".native", ".web"] {
            stem = stem.strip_suffix(platform).unwrap_or(stem);
        }
        let parts: Vec<&str> = stem.split('/').collect();
        let last = *parts.last().unwrap_or(&"");
        if last == "_layout"
            || last.starts_with('+')
            || stem.ends_with("+api")
            || parts.iter().any(|p| p.starts_with('_'))
            || !seen.insert(stem.to_owned())
        {
            continue;
        }
        let segments: Vec<String> = parts
            .iter()
            .filter(|p| **p != "index")
            .map(|p| p.to_string())
            .collect();
        let mut screen = blank(app.root, "Expo Router", stem, file, 1);
        screen.route = format!(
            "/{}",
            segments
                .iter()
                .filter(|s| !group_segment(s))
                .cloned()
                .collect::<Vec<_>>()
                .join("/")
        );
        screen.params = segments
            .iter()
            .filter(|s| s.starts_with('['))
            .map(|s| s.trim_matches(['[', ']', '.']).to_owned())
            .collect();
        screen.name = segments
            .iter()
            .rev()
            .find(|s| !group_segment(s) && !s.starts_with('['))
            .map(|s| title(s))
            .unwrap_or_else(|| "Home".into());
        if let Some(param) = segments.last().filter(|s| s.starts_with('[')) {
            screen.name = format!("{} · {}", screen.name, param);
        }
        let mut dirs = parts[..parts.len() - 1].to_vec();
        loop {
            let dir = dirs.join("/");
            if let Some(layout) = layouts.get(&dir) {
                let kind = layout.layout.unwrap_or("Layout");
                let own = dirs
                    .iter()
                    .rev()
                    .map(|d| title(d))
                    .find(|d| !d.is_empty() && d != kind);
                screen.group = own.map_or_else(|| kind.into(), |own| format!("{own} · {kind}"));
                let child = stem
                    .strip_prefix(&dir)
                    .unwrap_or(stem)
                    .trim_start_matches('/');
                if layout.declarations.iter().any(|d| {
                    d.modal
                        && d.name
                            .as_deref()
                            .is_some_and(|n| n == child || format!("{n}/index") == child)
                }) {
                    screen.presentation = "modal";
                } else if matches!(kind, "Tabs" | "Drawer")
                    && (!child.contains('/') || child.ends_with("/index"))
                {
                    screen.presentation = if kind == "Tabs" { "tab" } else { "drawer" };
                }
                break;
            }
            if dirs.pop().is_none() {
                screen.group = "App".into();
                break;
            }
        }
        screen.entry = screen.route == "/" || matches!(screen.presentation, "tab" | "drawer");
        drafts.push(Draft { screen, segments });
    }
    drafts
}

fn navigation_screens(app: &App) -> (Vec<Draft>, bool) {
    let mut drafts: Vec<Draft> = vec![];
    let mut complete = true;
    let mut first = BTreeSet::new();
    complete &= !app.files.values().any(|f| f.partial_navigator);
    for (file, facts) in &app.files {
        for declaration in &facts.declarations {
            let navigator = &declaration.navigator;
            // `<Group.Screen>` from another library is not a navigator.
            let known = facts.navigators.get(navigator).copied().or_else(|| {
                app.files
                    .values()
                    .find_map(|f| f.navigators.get(navigator).copied())
            });
            let Some(kind) = known else {
                complete = false;
                continue;
            };
            let Some(name) = &declaration.name else {
                complete = false;
                continue;
            };
            let initial = first.insert((*file, navigator.clone()));
            if drafts.iter().any(|d| &d.screen.name == name) {
                continue;
            }
            let component = declaration.component.as_ref().and_then(|component| {
                facts
                    .imports
                    .get(component)
                    .and_then(|specifier| app.resolve(file, specifier))
            });
            // A component from elsewhere may be a navigator with screens of its own.
            if component.is_none()
                && declaration
                    .component
                    .as_ref()
                    .is_some_and(|c| facts.imports.contains_key(c))
            {
                complete = false;
            }
            let mut screen = blank(
                app.root,
                "React Navigation",
                name,
                component.as_deref().unwrap_or(file),
                if component.is_some() {
                    1
                } else {
                    declaration.line
                },
            );
            screen.resolved = component.is_some();
            screen.name = name.clone();
            screen.route = name.clone();
            screen.group = format!("{navigator} · {kind}");
            screen.presentation = match kind {
                _ if declaration.modal => "modal",
                "Tabs" => "tab",
                "Drawer" => "drawer",
                _ => "screen",
            };
            screen.initial = initial;
            screen.entry = initial || matches!(kind, "Tabs" | "Drawer");
            drafts.push(Draft {
                screen,
                segments: vec![],
            });
        }
    }
    (drafts, complete)
}

fn segments(value: &str) -> Vec<&str> {
    value
        .split(['?', '#'])
        .next()
        .unwrap_or_default()
        .split('/')
        .filter(|s| !s.is_empty() && !group_segment(s) && *s != "index")
        .collect()
}
/// Higher is a closer match.
fn route_score(route: &[String], target: &[&str]) -> Option<usize> {
    let route: Vec<&String> = route.iter().filter(|s| !group_segment(s)).collect();
    let mut score = 0;
    for (index, part) in route.iter().enumerate() {
        if part.starts_with("[[...") {
            return Some(score);
        }
        if part.starts_with("[...") {
            return (target.len() > index).then_some(score);
        }
        let value = target.get(index)?;
        if part.as_str() == *value {
            score += 2;
        } else if part.starts_with('[') || value.contains('*') {
            score += 1;
        } else {
            return None;
        }
    }
    (route.len() == target.len()).then_some(score)
}

/// Expo hrefs that are absolute paths in this app. Relative and external links are left alone.
fn local_path(target: &str) -> bool {
    target.starts_with('/') && !target.starts_with("//")
}

fn assemble(app: &App, expo: bool, report: &mut Report) {
    let (mut drafts, complete) = if expo {
        (expo_screens(app), true)
    } else {
        navigation_screens(app)
    };
    drafts.truncate(SCREEN_LIMIT.saturating_sub(report.screens.len()));
    let screen_files: BTreeSet<String> = drafts
        .iter()
        .filter(|d| d.screen.resolved)
        .map(|d| d.screen.at.file.clone())
        .collect();
    let files = |embed| -> Vec<Vec<String>> {
        drafts
            .iter()
            .map(|d| {
                if d.screen.resolved {
                    app.owned(&d.screen.at.file, &screen_files, embed)
                } else {
                    vec![]
                }
            })
            .collect()
    };
    // Rendering another screen shares its controls, but its test IDs still identify the original.
    let (owned, direct) = (files(true), files(false));
    let find = |target: &str| -> Option<usize> {
        if !expo {
            return drafts.iter().position(|d| d.screen.name == target);
        }
        if !local_path(target) {
            return None;
        }
        let wanted = segments(target);
        let groups: Vec<&str> = target.split('/').filter(|s| group_segment(s)).collect();
        drafts
            .iter()
            .enumerate()
            .filter_map(|(index, d)| {
                let named = groups
                    .iter()
                    .filter(|g| d.segments.iter().any(|s| s == *g))
                    .count();
                route_score(&d.segments, &wanted).map(|score| ((score, named), index))
            })
            .max_by_key(|v| v.0)
            .map(|v| v.1)
    };
    // A missing route is only certain when every route is known.
    let certain = complete && app.unreadable == 0 && drafts.len() < SCREEN_LIMIT;
    let mut links: BTreeMap<usize, Vec<Link>> = BTreeMap::new();
    let mut reached = BTreeMap::<usize, BTreeSet<String>>::new();
    for (file, facts) in &app.files {
        let owners: Vec<usize> = (0..drafts.len())
            .filter(|i| owned[*i].iter().any(|f| f == file))
            .collect();
        for link in &facts.links {
            // `router` belongs to Expo Router, `navigation` to React Navigation.
            if link.router != expo {
                continue;
            }
            let (text, literal) = match &link.target {
                Target::Literal(v) => (v, true),
                Target::Pattern(v) => (v, false),
                Target::Computed => {
                    report.computed_links += 1;
                    continue;
                }
            };
            let to = find(text);
            let at = Location {
                file: (*file).into(),
                line: link.line,
            };
            if let Some(to) = to {
                let from = reached.entry(to).or_default();
                if owners.is_empty() {
                    from.insert(String::new());
                }
                from.extend(
                    owners
                        .iter()
                        .filter(|o| **o != to)
                        .map(|o| drafts[*o].screen.id.clone()),
                );
            } else if literal && certain && !drafts.is_empty() {
                let missing = if expo {
                    let wanted = segments(text);
                    local_path(text)
                        && !wanted.is_empty()
                        // Built-in routes and static files.
                        && !wanted[0].starts_with('_')
                        && !wanted.last().is_some_and(|s| s.contains('.'))
                        // A folder with nested routes opens its navigator.
                        && !drafts.iter().any(|d| {
                            let route: Vec<&str> = d.segments.iter().map(String::as_str)
                                .filter(|s| !group_segment(s)).collect();
                            route.starts_with(&wanted)
                        })
                        && !app.files.keys().any(|f| f.contains("+api"))
                } else {
                    true
                };
                let id = format!("missing-route:{file}:{}:{text}", link.line);
                if missing && !report.problems.iter().any(|p| p.id == id) {
                    report.problems.push(Problem {
                        id,
                        title: format!("Navigation to a missing screen: {text}"),
                        detail: format!(
                            "{file}:{} navigates to “{text}”, but no {} matches it.",
                            link.line,
                            if expo {
                                "route file"
                            } else {
                                "navigator screen"
                            }
                        ),
                        screen_id: owners.first().map(|o| drafts[*o].screen.id.clone()),
                        at: at.clone(),
                    });
                }
            }
            for owner in &owners {
                let list = links.entry(*owner).or_default();
                if list.len() < ITEM_LIMIT && !list.iter().any(|l| &l.target == text) {
                    list.push(Link {
                        target: text.clone(),
                        screen_id: to.map(|t| drafts[t].screen.id.clone()),
                        at: at.clone(),
                    });
                }
            }
        }
    }
    let chosen_at_runtime = app.files.values().any(|f| {
        f.initial_routes
            .iter()
            .any(|r| !matches!(r, Target::Literal(_)))
    });
    let edges: Vec<Vec<probes::Edge>> = (0..drafts.len())
        .map(|index| {
            probes::edges(app, &owned[index], |target| match target {
                Target::Literal(v) | Target::Pattern(v) => {
                    find(v).map(|to| drafts[to].screen.id.clone())
                }
                Target::Computed => None,
            })
        })
        .collect();
    for (index, draft) in drafts.iter_mut().enumerate() {
        if !expo {
            let name = draft.screen.name.as_str();
            draft.screen.entry |= app.files.values().any(|f| {
                f.initial_routes
                    .contains(&Target::Literal(name.to_owned()))
                    // A computed initial route may be any screen the code names elsewhere.
                    || (chosen_at_runtime
                        && f.strings.contains(name)
                        && !f.declarations.iter().any(|d| d.name.as_deref() == Some(name)))
            });
        }
        draft.screen.test_ids = direct[index]
            .iter()
            .flat_map(|f| app.files[f.as_str()].test_ids.iter().cloned())
            .collect();
        draft.screen.links_out = links.remove(&index).unwrap_or_default();
        if let Some(from) = reached.remove(&index) {
            // An empty origin is a link from a layout, hook, or other shared code.
            draft.screen.entry |= from.contains("");
            draft.screen.links_in = from.into_iter().filter(|f| !f.is_empty()).collect();
        }
        // A design system's internals are not controls of every screen that imports it.
        for file in owned[index]
            .iter()
            .filter(|f| !f.split('/').any(|part| part == "ui"))
        {
            for control in &app.files[file.as_str()].controls {
                if draft.screen.controls.len() >= ITEM_LIMIT {
                    break;
                }
                draft.screen.controls.push(Control {
                    kind: control.kind.clone(),
                    label: control.label.clone(),
                    test_id: control.test_id.clone(),
                    identified: control.identified,
                    risky: control.risky,
                    at: Location {
                        file: file.clone(),
                        line: control.line,
                    },
                });
            }
        }
    }
    for (draft, edges) in drafts.iter_mut().zip(edges) {
        draft.screen.edges = edges;
    }
    report.screens.extend(drafts.into_iter().map(|d| d.screen));
}

fn yaml_value<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let value = line
        .trim_start()
        .trim_start_matches("- ")
        .strip_prefix(key)?
        .strip_prefix(':')?
        .trim()
        .trim_matches(['"', '\'']);
    (!value.is_empty()).then_some(value)
}

/// A test refers to a screen when it opens its route or uses an ID found on no other screen.
fn coverage(source: &Source, report: &mut Report) {
    let mut ids: BTreeMap<String, BTreeSet<usize>> = BTreeMap::new();
    for (index, screen) in report.screens.iter().enumerate() {
        for id in &screen.test_ids {
            ids.entry(id.clone()).or_default().insert(index);
        }
    }
    for (name, path) in &source.files {
        if !name.contains(".maestro/") {
            continue;
        }
        let Some(text) = read(path) else { continue };
        let app = &name[..name.find(".maestro/").unwrap_or(0)];
        let mut found = BTreeSet::new();
        for line in text.lines() {
            // Also the inline form: `tapOn: { id: "save" }`.
            let inline = line
                .split_once("{ id:")
                .map(|(_, v)| v.split('}').next().unwrap_or_default().trim())
                .map(|v| v.trim_matches(['"', '\'']));
            if let Some(owners) = yaml_value(line, "id").or(inline).and_then(|id| ids.get(id)) {
                if owners.len() == 1 {
                    found.extend(owners.iter().copied());
                }
            }
            let link = yaml_value(line, "openLink").or_else(|| yaml_value(line, "link"));
            if let Some((_, rest)) = link.and_then(|l| l.split_once("://")) {
                // Custom schemes put the first segment where a host would be.
                let rest = rest.split_once("/--/").map_or(rest, |v| v.1);
                let wanted = segments(rest);
                for (index, screen) in report.screens.iter().enumerate() {
                    let route: Vec<String> = segments(&screen.route)
                        .iter()
                        .map(|s| s.to_string())
                        .collect();
                    if !wanted.is_empty() && route_score(&route, &wanted).is_some() {
                        found.insert(index);
                    }
                }
            }
        }
        for index in found {
            let screen = &mut report.screens[index];
            // Tests at the repository root may cover any app in it.
            if app.is_empty() || app.trim_end_matches('/') == screen.app {
                screen.tests.push(name.clone());
            }
        }
    }
}

/// Read on every scan: the capture manifest is often ignored by Git.
fn captures(root: &Path, report: &mut Report) {
    if let Ok(gallery) = screens::list(root) {
        for capture in serde_json::to_value(&gallery)
            .ok()
            .and_then(|v| v.get("screens").cloned())
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default()
        {
            let (Some(id), Some(route)) = (capture["id"].as_str(), capture["route"].as_str())
            else {
                continue;
            };
            for screen in report.screens.iter_mut().filter(|s| s.route == route) {
                screen.captures.push(id.to_owned());
            }
        }
    }
}

fn build(source: &Source) -> Report {
    let mut report = Report {
        scanned_at: super::model::now(),
        notes: source.notes.clone(),
        ..Report::default()
    };
    let packages = packages(source);
    for package in &packages {
        let mut app = App {
            root: &package.root,
            files: BTreeMap::new(),
            unreadable: 0,
        };
        for (name, path) in &source.files {
            let nested = packages.iter().any(|other| {
                other.root.len() > package.root.len() && name.starts_with(&other.root)
            });
            if !name.starts_with(&package.root) || nested || !EXTENSIONS.contains(&extension(name))
            {
                continue;
            }
            match read(path).and_then(|text| parse::facts(name, &text)) {
                Some(facts) => {
                    app.files.insert(name, facts);
                }
                None => app.unreadable += 1,
            }
        }
        if app.unreadable > 0 {
            report.notes.push(format!(
                "{} source files could not be parsed. Missing-screen checks are off for this app.",
                app.unreadable
            ));
        }
        // Skipped files may declare routes, so absence cannot be proven.
        if !source.notes.is_empty() {
            app.unreadable += 1;
        }
        assemble(&app, package.expo, &mut report);
    }
    if report.screens.len() >= SCREEN_LIMIT {
        report
            .notes
            .push(format!("Only the first {SCREEN_LIMIT} screens are shown."));
    }
    report.problems.truncate(100);
    coverage(source, &mut report);
    report
}

#[cfg(test)]
mod tests;
