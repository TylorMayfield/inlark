//! Probe flows generated from the screen map. They open screens and nothing else:
//! no flagged control is tapped, and the files exist only in the private snapshot.
use super::{environment, runner, Request};
use crate::repository_checks::{model::*, scanner, snapshot, Store};
use inlark_tauri_preview::repository_worktree::Worktrees;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, VecDeque},
    path::Path,
    sync::Arc,
};

const DIRECTORY: &str = ".maestro/inlark-probes";
const LIMIT: usize = 20;
/// Long and non-Latin text, without anything a template engine would evaluate.
const STRESS: &str = "Zoë 東京 مرحبا 'quoted' <tag> & 0000000000000000000000000000000000000000";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Options {
    /// An existing flow that brings a fresh install to the starting screen.
    pub setup: Option<String>,
    pub start_screen: Option<String>,
}
/// Everything else is decided here: device, offline, and the time limit.
pub type ProbeRequest = Options;
#[derive(Serialize)]
pub struct Probe {
    pub file: String,
    pub title: String,
    pub steps: Vec<String>,
    #[serde(skip)]
    pub yaml: String,
}
#[derive(Serialize)]
pub struct Skipped {
    screen: String,
    reason: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub app_id: String,
    start_screen: Option<String>,
    screens: Vec<(String, String)>,
    setups: Vec<String>,
    pub probes: Vec<Probe>,
    skipped: Vec<Skipped>,
}

fn app_config(root: &Path) -> Value {
    snapshot::bounded_json(root, "app.json", 1024 * 1024)
        .map(|v| v.get("expo").cloned().unwrap_or(v))
        .unwrap_or_default()
}
fn app_id(root: &Path) -> Result<String> {
    let mut ids: Vec<String> = environment::scripts(root)?
        .into_iter()
        .filter_map(|s| s.app_id)
        .filter(|id| !id.contains("${"))
        .collect();
    ids.sort();
    ids.dedup();
    let configured = app_config(root)["android"]["package"]
        .as_str()
        .map(str::to_owned);
    let id = match (configured, ids.as_slice()) {
        (Some(id), _) => id,
        (None, [id]) => id.clone(),
        _ => return Err("Probe runs need the Android app ID. Add android.package to app.json, or a Maestro flow with one appId."),
    };
    if id.len() > 200
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._".contains(&c))
    {
        return Err("The Android app ID is not valid.");
    }
    Ok(id)
}
/// Maestro matches text as a regular expression and evaluates `${…}`.
fn selector(tap: &scanner::Tap) -> Option<Value> {
    let (key, value) = match tap {
        scanner::Tap::Id(id) => ("id", id),
        scanner::Tap::Text(text) => ("text", text),
    };
    (!value.contains("${")).then(|| json!({ key: regex::escape(value) }))
}

pub fn plan(root: &Path, options: &Options) -> Result<Plan> {
    let app_id = app_id(root)?;
    let report = scanner::scan(root)?;
    let screens = report.probe_screens();
    if screens.is_empty() {
        return Err("No screens were mapped at the root of this repository.");
    }
    let mut setups = vec![];
    collect_setups(root, ".maestro", 0, &mut setups);
    if let Some(setup) = &options.setup {
        if !setups.contains(setup) {
            return Err("The setup flow is no longer available.");
        }
    }
    let start = options
        .start_screen
        .as_ref()
        .and_then(|id| screens.iter().position(|s| &s.id == id))
        .or_else(|| {
            screens
                .iter()
                .position(|s| s.route == "/" || s.name == "Home")
        })
        .or_else(|| screens.iter().position(|s| s.initial))
        .unwrap_or(0);
    let scheme = app_config(root)["scheme"]
        .as_str()
        .filter(|s| {
            s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"+-.".contains(&c))
        })
        .map(str::to_owned);

    // Shortest tap path from the starting screen.
    let mut paths: BTreeMap<usize, Vec<Value>> = BTreeMap::from([(start, vec![])]);
    let mut labels: BTreeMap<usize, Vec<String>> = BTreeMap::from([(start, vec![])]);
    let mut queue = VecDeque::from([start]);
    while let Some(from) = queue.pop_front() {
        for edge in &screens[from].edges {
            let Some(to) = screens.iter().position(|s| s.id == edge.to) else {
                continue;
            };
            let Some(select) = selector(&edge.tap) else {
                continue;
            };
            if paths.contains_key(&to) || paths[&from].len() >= 4 {
                continue;
            }
            let mut path = paths[&from].clone();
            path.push(json!({ "tapOn": select }));
            let mut label = labels[&from].clone();
            label.push(match &edge.tap {
                scanner::Tap::Id(v) | scanner::Tap::Text(v) => format!("Tap “{v}”"),
            });
            paths.insert(to, path);
            labels.insert(to, label);
            queue.push_back(to);
        }
    }

    // Fresh installs usually open on onboarding. Without a chosen flow, tap the
    // skip-like buttons the code contains until the starting screen shows.
    let skips = scanner::skip_taps(&screens);
    let start_marker = screens[start]
        .marker
        .clone()
        .and_then(|id| selector(&scanner::Tap::Id(id)));
    let begin = || match &options.setup {
        Some(setup) => (
            json!({ "runFlow": format!("../{}", setup.trim_start_matches(".maestro/")) }),
            format!("Run {setup}"),
        ),
        None => (
            json!({ "launchApp": { "clearState": true, "permissions": { "all": "deny" } } }),
            "Launch a fresh install, permissions denied".into(),
        ),
    };
    let onboarding = match (&options.setup, &start_marker) {
        (None, Some(marker)) if !skips.is_empty() => {
            let taps: Vec<Value> = skips
                .iter()
                .filter_map(selector)
                .map(|mut select| {
                    select["optional"] = json!(true);
                    json!({ "tapOn": select })
                })
                .collect();
            Some((
                json!({ "repeat": { "times": 4, "commands": [
                    "waitForAnimationToEnd",
                    { "runFlow": { "when": { "notVisible": marker }, "commands": taps } }
                ] } }),
                "Get past first-run screens if they appear".to_string(),
            ))
        }
        _ => None,
    };
    let flow = |number: usize, title: String, mut commands: Vec<Value>, mut steps: Vec<String>| {
        let (command, step) = begin();
        commands.insert(0, command);
        steps.insert(0, step);
        if let Some((command, step)) = onboarding.clone() {
            commands.insert(1, command);
            steps.insert(1, step);
        }
        let yaml = std::iter::once(format!(
            "appId: {}\nname: {}\n---",
            json!(app_id),
            json!(title)
        ))
        .chain(commands.iter().map(|c| format!("- {c}")))
        .collect::<Vec<_>>()
        .join("\n")
            + "\n";
        Probe {
            file: format!("{DIRECTORY}/{number:02}.yaml"),
            title,
            steps,
            yaml,
        }
    };

    let mut probes = vec![flow(
        0,
        "Launch and relaunch".into(),
        vec![
            json!("waitForAnimationToEnd"),
            json!({ "takeScreenshot": "launch" }),
            json!("stopApp"),
            json!("launchApp"),
            json!("waitForAnimationToEnd"),
        ],
        vec![
            "Take a screenshot".into(),
            "Close and reopen the app".into(),
        ],
    )];
    let mut skipped = vec![];
    for (index, screen) in screens.iter().enumerate() {
        let link = scheme
            .as_ref()
            .filter(|_| screen.expo && screen.params.is_empty())
            .map(|scheme| format!("{scheme}://{}", screen.route.trim_start_matches('/')))
            .filter(|link| !link.contains("${"));
        let (mut commands, mut steps) = if let Some(link) = link {
            (
                vec![json!({ "openLink": link })],
                vec![format!("Open {link}")],
            )
        } else if let Some(path) = paths.get(&index) {
            (path.clone(), labels[&index].clone())
        } else {
            skipped.push(Skipped {
                screen: screen.name.clone(),
                reason: if screen.params.is_empty() {
                    "No safe tap path with a stable ID or visible text leads here.".into()
                } else {
                    "It needs parameters and no safe tap path leads here.".into()
                },
            });
            continue;
        };
        if probes.len() >= LIMIT {
            skipped.push(Skipped {
                screen: screen.name.clone(),
                reason: format!("A run is limited to {LIMIT} probes."),
            });
            continue;
        }
        if let Some(select) = screen
            .marker
            .clone()
            .and_then(|id| selector(&scanner::Tap::Id(id)))
        {
            commands.push(json!({ "extendedWaitUntil": { "visible": select, "timeout": 15000 } }));
            steps.push("Confirm the screen is shown".into());
        }
        commands.extend([
            json!("waitForAnimationToEnd"),
            json!({ "takeScreenshot": format!("screen-{index}") }),
        ]);
        steps.push("Take a screenshot".into());
        for input in screen.inputs.iter().take(3) {
            let Some(select) = selector(&scanner::Tap::Id(input.clone())) else {
                continue;
            };
            commands.extend([
                // A conditional input may not be on screen.
                json!({ "runFlow": { "when": { "visible": select }, "commands": [
                    { "tapOn": select }, { "inputText": STRESS }, "hideKeyboard"
                ] } }),
            ]);
            steps.push(format!("Type long, non-Latin text into “{input}”"));
        }
        commands.extend([
            json!({ "setOrientation": "LANDSCAPE_LEFT" }),
            json!("waitForAnimationToEnd"),
            json!({ "setOrientation": "PORTRAIT" }),
            json!("back"),
        ]);
        steps.push("Rotate, rotate back, then go back".into());
        probes.push(flow(
            probes.len(),
            format!("Probe {}", screen.name),
            commands,
            steps,
        ));
    }
    Ok(Plan {
        app_id,
        start_screen: Some(screens[start].id.clone()),
        screens: screens
            .iter()
            .map(|s| (s.id.clone(), s.name.clone()))
            .collect(),
        setups,
        probes,
        skipped,
    })
}

fn collect_setups(root: &Path, directory: &str, depth: u8, found: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(root.join(directory)) else {
        return;
    };
    let mut entries: Vec<_> = entries.flatten().take(200).collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = format!("{directory}/{}", entry.file_name().to_string_lossy());
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() && depth < 3 && name != DIRECTORY {
            collect_setups(root, &name, depth + 1, found);
        } else if kind.is_file() && environment::flow_file(&name) && found.len() < 100 {
            found.push(name);
        }
    }
}

pub fn start(
    store: Arc<Store>,
    local: Arc<Worktrees>,
    repository: String,
    request: ProbeRequest,
) -> Result<Run> {
    let root = local.project_path(&repository)?;
    let device = environment::environment(&root)?
        .devices
        .into_iter()
        .find(|device| super::headless::managed(&device.id))
        .ok_or(
            "Install an Android system image in Android Studio to get a throwaway test device.",
        )?;
    let plan = plan(&root, &request)?;
    let run = Request {
        flow_id: None,
        files: plan.probes.iter().map(|p| p.file.clone()).collect(),
        device_id: device.id,
        // Time to run one probe, within what the runner allows.
        timeout_seconds: (plan.probes.len() as u64 * 90).clamp(300, 1800),
    };
    runner::start_probes(
        store,
        local,
        repository,
        run,
        runner::Probes {
            app_id: plan.app_id,
            // Always offline: the device is verified offline or nothing is probed.
            offline: true,
            files: plan.probes.into_iter().map(|p| (p.file, p.yaml)).collect(),
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn project(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        git2::Repository::init(dir.path()).unwrap();
        for (name, text) in files {
            let path = dir.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        dir
    }

    #[test]
    fn taps_only_safe_navigation_and_follows_handlers_passed_as_props() {
        let dir = project(&[
            (
                "package.json",
                r#"{"dependencies":{"@react-navigation/native":"1"}}"#,
            ),
            ("app.json", r#"{"expo":{"android":{"package":"com.example.app"}}}"#),
            (
                "App.tsx",
                "import Home from './Home'\nimport A from './A'\nimport B from './B'\nimport C from './C'\nconst S = createStackNavigator()\nexport default () => <S.Navigator><S.Screen name='Home' component={Home}/><S.Screen name='Settings' component={A}/><S.Screen name='Stats' component={B}/><S.Screen name='Wipe' component={C}/></S.Navigator>",
            ),
            (
                "Home.tsx",
                "import Header from './Header'\nexport default ({navigation}) => { const openStats = () => navigation.navigate('Stats'); return <><Header onSettings={() => navigation.navigate('Settings')}/><Pressable testID='stats.btn' onPress={openStats}/><Button title='Delete all' onPress={() => navigation.navigate('Wipe')}/></> }",
            ),
            (
                "Header.tsx",
                "export default ({onSettings}) => <Pressable accessibilityLabel='Open settings' onPress={onSettings}/>",
            ),
            ("A.tsx", "export default () => <TextInput testID='name' />"),
            ("B.tsx", "export default () => <View testID='stats-screen'/>"),
            ("C.tsx", "export default () => null"),
            (".maestro/subflows/skip.yaml", "appId: com.example.app\n---\n- launchApp\n"),
        ]);
        let plan = plan(
            dir.path(),
            &Options {
                setup: Some(".maestro/subflows/skip.yaml".into()),
                start_screen: None,
            },
        )
        .unwrap();
        let all: String = plan.probes.iter().map(|p| p.yaml.as_str()).collect();
        assert_eq!(plan.probes.len(), 4);
        assert!(all.contains(r#"- {"tapOn":{"id":"stats\\.btn"}}"#), "{all}");
        assert!(all.contains(r#"- {"tapOn":{"text":"Open settings"}}"#));
        assert!(all.contains(r#"- {"runFlow":"../subflows/skip.yaml"}"#));
        assert!(all.contains("inputText"));
        assert!(
            all.contains(r#""visible":{"id":"stats\-screen"}"#)
                || all.contains("extendedWaitUntil")
        );
        assert!(!all.contains("Delete all"));
        assert!(plan.skipped.iter().any(|s| s.screen == "Wipe"));
        assert!(plan.probes.iter().all(|p| environment::flow_file(&p.file)));
        assert!(super::plan(
            dir.path(),
            &Options {
                setup: Some("../escape.yaml".into()),
                start_screen: None
            }
        )
        .is_err());
    }

    #[test]
    fn gets_past_onboarding_by_itself_and_never_taps_a_flagged_control() {
        let dir = project(&[
            ("package.json", r#"{"dependencies":{"@react-navigation/native":"1"}}"#),
            ("app.json", r#"{"expo":{"android":{"package":"com.example.app"}}}"#),
            (
                "App.tsx",
                "import Home from './Home'\nimport Intro from './Intro'\nconst S = createStackNavigator()\nexport default () => <S.Navigator><S.Screen name='Onboarding' component={Intro}/><S.Screen name='Home' component={Home}/></S.Navigator>",
            ),
            ("Home.tsx", "export default () => <View testID='home-screen'/>"),
            (
                "Intro.tsx",
                "export default ({navigation}) => <><Pressable testID='btn-skip-tutorial' onPress={() => navigation.navigate('Home')}/><Pressable testID='skip-and-delete-all' onPress={() => navigation.navigate('Home')}/></>",
            ),
        ]);
        let plan = plan(
            dir.path(),
            &Options {
                setup: None,
                start_screen: None,
            },
        )
        .unwrap();
        let yaml = &plan.probes[0].yaml;
        assert!(
            yaml.contains(r#""notVisible":{"id":"home\\-screen"}"#),
            "{yaml}"
        );
        assert!(
            yaml.contains(r#"{"tapOn":{"id":"btn\\-skip\\-tutorial","optional":true}}"#),
            "{yaml}"
        );
        assert!(!yaml.contains("skip\\-and"), "{yaml}");
        assert!(plan.probes[0].steps.iter().any(|s| s.contains("first-run")));
    }
}
