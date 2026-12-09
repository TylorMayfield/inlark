//! What a probe run needs: which controls open which screens, and safe inputs.
use super::{parse::Target, App, Report};

#[derive(Clone)]
pub enum Tap {
    Id(String),
    Text(String),
}
#[derive(Clone)]
pub struct Edge {
    pub tap: Tap,
    pub to: String,
}
pub struct ProbeScreen {
    pub id: String,
    pub name: String,
    pub route: String,
    pub params: Vec<String>,
    pub expo: bool,
    pub initial: bool,
    pub edges: Vec<Edge>,
    pub inputs: Vec<String>,
    /// Unflagged buttons: (testID, visible text).
    pub buttons: Vec<(Option<String>, Option<String>)>,
    /// A `<name>-screen` ID, when the screen declares one to prove arrival.
    pub marker: Option<String>,
}

/// Buttons that normally dismiss a first-run screen, never anything flagged.
pub(crate) fn skip_taps(screens: &[ProbeScreen]) -> Vec<Tap> {
    let words = [
        "skip",
        "continue",
        "next",
        "got it",
        "not now",
        "later",
        "get started",
        "dismiss",
    ];
    let mut taps: Vec<(bool, Tap)> = vec![];
    for screen in screens {
        let intro = ["onboarding", "welcome", "intro", "tutorial", "tour"]
            .iter()
            .any(|word| screen.name.to_lowercase().contains(word));
        for (id, text) in &screen.buttons {
            let hit = |value: &str| {
                let value = value.to_lowercase();
                words.iter().any(|word| value.contains(word))
            };
            let tap = match (id, text) {
                (Some(id), _) if hit(id) => Tap::Id(id.clone()),
                // Translation keys such as `onboarding.continue` are not on screen.
                (_, Some(text))
                    if hit(text)
                        && text.chars().count() <= 30
                        && !(text.contains('.') && !text.contains(' ')) =>
                {
                    Tap::Text(text.clone())
                }
                _ => continue,
            };
            if !taps.iter().any(|(_, t)| t.same(&tap)) {
                taps.push((intro, tap));
            }
        }
    }
    taps.sort_by_key(|(intro, tap)| (!matches!(tap, Tap::Id(_)), !intro));
    taps.into_iter().map(|(_, tap)| tap).take(4).collect()
}
impl Tap {
    fn same(&self, other: &Tap) -> bool {
        match (self, other) {
            (Tap::Id(a), Tap::Id(b)) | (Tap::Text(a), Tap::Text(b)) => a == b,
            _ => false,
        }
    }
}

/// Controls that navigate, directly or through a handler passed down as a prop.
/// Flagged controls and those without a stable selector are never used.
pub(super) fn edges(
    app: &App,
    files: &[String],
    find: impl Fn(&Target) -> Option<String>,
) -> Vec<Edge> {
    let facts: Vec<_> = files.iter().map(|f| &app.files[f.as_str()]).collect();
    let function = |name: &str| -> Vec<Target> {
        facts
            .iter()
            .filter_map(|f| f.functions.get(name))
            .flatten()
            .cloned()
            .collect()
    };
    let mut edges = vec![];
    for file in &facts {
        for control in file
            .controls
            .iter()
            .filter(|c| !c.risky && c.kind == "button")
        {
            let Some(tap) = control
                .test_id
                .clone()
                .map(Tap::Id)
                .or_else(|| control.text.clone().map(Tap::Text))
            else {
                continue;
            };
            let mut targets = control.opens.clone();
            if let Some(name) = &control.handler {
                targets.extend(function(name));
                for (prop, action) in facts.iter().flat_map(|f| &f.props) {
                    if prop == name {
                        targets.extend(action.opens.iter().cloned());
                        targets.extend(action.calls.as_deref().map(function).unwrap_or_default());
                    }
                }
            }
            // A handler that can go to several places is not a predictable step.
            let mut to: Vec<String> = targets.iter().filter_map(&find).collect();
            to.sort();
            to.dedup();
            if let [to] = to.as_slice() {
                edges.push(Edge {
                    tap,
                    to: to.clone(),
                });
            }
        }
    }
    edges
}

impl Report {
    /// Screens of the app at the repository root, the one the Android runner builds.
    pub(crate) fn probe_screens(&self) -> Vec<ProbeScreen> {
        self.screens
            .iter()
            .filter(|s| s.app.is_empty())
            .map(|s| ProbeScreen {
                marker: s
                    .test_ids
                    .iter()
                    .find(|id| {
                        let plain = |v: &str| v.replace(['-', '_', ' '], "").to_lowercase();
                        plain(id) == plain(&s.name) + "screen"
                    })
                    .cloned(),
                id: s.id.clone(),
                name: s.name.clone(),
                route: s.route.clone(),
                params: s.params.clone(),
                expo: s.framework == "Expo Router",
                initial: s.initial,
                edges: s.edges.clone(),
                buttons: s
                    .controls
                    .iter()
                    .filter(|c| c.kind == "button" && !c.risky)
                    .map(|c| {
                        (
                            c.test_id.clone(),
                            Some(c.label.clone()).filter(|l| !l.is_empty()),
                        )
                    })
                    .collect(),
                inputs: s
                    .controls
                    .iter()
                    .filter(|c| c.kind == "input")
                    .filter_map(|c| c.test_id.clone())
                    .collect(),
            })
            .collect()
    }
}
