use super::*;
use serde_json::{json, Value};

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
fn report(dir: &tempfile::TempDir) -> Value {
    serde_json::to_value(scan(dir.path()).unwrap()).unwrap()
}
fn screen<'a>(report: &'a Value, route: &str) -> &'a Value {
    report["screens"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["route"] == route)
        .unwrap_or_else(|| panic!("no screen {route}"))
}
const EXPO: &str = r#"{"dependencies":{"expo-router":"1"}}"#;

#[test]
fn maps_expo_routes_links_controls_and_coverage() {
    let dir = project(&[
        ("package.json", EXPO),
        (
            "app/_layout.tsx",
            r#"export default () => <Stack><Stack.Screen name="settings" options={{ presentation: 'modal' }} /></Stack>"#,
        ),
        ("app/(tabs)/_layout.tsx", "export default () => <Tabs />"),
        (
            "app/(tabs)/index.tsx",
            r#"import { Row } from '../../components/Row'
export default function Home() {
  return <View>
    <Row />
    <Pressable testID="open-settings" onPress={() => router.push('/settings')}><Text>Settings</Text></Pressable>
    <Pressable onPress={deleteAccount}><Text>Close account</Text></Pressable>
    <Link href="/nowhere">Broken</Link>
    <Link href="https://example.com">Web</Link>
  </View>
}"#,
        ),
        (
            "components/Row.tsx",
            "export const Row = () => <Pressable onPress={() => router.push(`/item/${id}`)} />",
        ),
        ("app/item/[id].tsx", "export default () => <TextInput />"),
        ("app/settings.tsx", "export default () => null"),
        ("app/orphan.tsx", "export default () => null"),
        (
            ".maestro/home.yaml",
            "appId: x\n---\n- tapOn:\n    id: \"open-settings\"\n- openLink: myapp://item/4\n",
        ),
        ("app/orphan.test.tsx", "not parsed ((("),
    ]);
    let report = report(&dir);
    assert_eq!(report["screens"].as_array().unwrap().len(), 4);
    let home = screen(&report, "/");
    assert_eq!(home["presentation"], "tab");
    assert_eq!(home["tests"], json!([".maestro/home.yaml"]));
    assert_eq!(home["controls"].as_array().unwrap().len(), 5);
    assert_eq!(home["controls"][0]["testId"], "open-settings");
    assert_eq!(home["controls"][1]["risky"], true);
    assert_eq!(home["controls"][1]["identified"], true);
    assert_eq!(screen(&report, "/settings")["presentation"], "modal");
    assert_eq!(screen(&report, "/settings")["linksIn"], json!([home["id"]]));
    let item = screen(&report, "/item/[id]");
    assert_eq!(item["params"], json!(["id"]));
    assert_eq!(item["linksIn"], json!([home["id"]]));
    assert_eq!(item["tests"], json!([".maestro/home.yaml"]));
    assert_eq!(screen(&report, "/orphan")["linksIn"], json!([]));
    assert_eq!(screen(&report, "/orphan")["entry"], false);
    let problems = report["problems"].as_array().unwrap();
    assert_eq!(problems.len(), 1);
    assert_eq!(problems[0]["file"], "app/(tabs)/index.tsx");
    assert_eq!(problems[0]["line"], 7);
}

#[test]
fn maps_react_navigation_and_stays_quiet_when_routes_are_unknown() {
    let app = |extra: &str| {
        project(&[
            (
                "mobile/package.json",
                r#"{"dependencies":{"@react-navigation/native":"1"}}"#,
            ),
            (
                "mobile/src/App.js",
                &format!(
                    r#"import Home from './Home'
const Stack = createNativeStackNavigator()
export default () => <Stack.Navigator>
  <Stack.Screen name="Home" component={{Home}} />
  <Stack.Screen name="Details" component={{Missing}} />
  {extra}
</Stack.Navigator>"#
                ),
            ),
            (
                "mobile/src/Home.js",
                "export default ({navigation}) => <Button title='Go' onPress={() => { navigation.navigate('Details'); navigation.navigate('Gone'); history.push('x') }} />",
            ),
        ])
    };
    let dir = app("");
    let known = report(&dir);
    assert_eq!(screen(&known, "Home")["entry"], true);
    assert_eq!(screen(&known, "Home")["file"], "mobile/src/Home.js");
    assert_eq!(screen(&known, "Details")["resolved"], false);
    assert_eq!(
        screen(&known, "Details")["linksIn"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(known["problems"].as_array().unwrap().len(), 1);
    // A screen named at runtime could be the one that looks missing.
    let dynamic = app("<Stack.Screen name={name} component={Home} />");
    assert_eq!(report(&dynamic)["problems"], json!([]));
}

#[test]
fn unsupported_and_unparsable_projects_make_no_claims() {
    let web = project(&[("package.json", r#"{"dependencies":{"react":"1"}}"#)]);
    assert_eq!(report(&web)["screens"], json!([]));
    let broken = project(&[
        ("package.json", EXPO),
        (
            "app/index.tsx",
            "export default () => <Link href='/gone'>x</Link>",
        ),
        ("app/bad.tsx", "export default ((( "),
    ]);
    let report = report(&broken);
    assert_eq!(report["problems"], json!([]));
    assert_eq!(report["notes"].as_array().unwrap().len(), 1);
}

#[test]
fn rescans_after_a_file_changes() {
    let dir = project(&[
        ("package.json", EXPO),
        ("app/index.tsx", "export default () => null"),
    ]);
    assert_eq!(report(&dir)["screens"].as_array().unwrap().len(), 1);
    fs::write(dir.path().join("app/two.tsx"), "export default () => null").unwrap();
    assert_eq!(report(&dir)["screens"].as_array().unwrap().len(), 2);
}

#[test]
fn does_not_report_routes_that_may_exist() {
    let expo = project(&[
        ("package.json", EXPO),
        (
            "app/index.tsx",
            "export default () => <><Link href='/build/1'/><Link href='/coverage'/><Link href='/_sitemap'/><Link href='/terms.pdf'/></>",
        ),
        ("app/build/[id].tsx", "export default () => null"),
        ("app/coverage/index.tsx", "export default () => null"),
    ]);
    assert_eq!(report(&expo)["problems"], json!([]));
    let package = r#"{"dependencies":{"@react-navigation/native":"1"}}"#;
    let go = "export const go = (navigation) => navigation.navigate('Elsewhere')";
    for app in [
        "import Tab from './tabs'\nconst S = createStackNavigator()\nexport default () => <><S.Screen name='A' component={X}/><Tab.Screen name='Elsewhere' component={X}/></>",
        "import Auth from '@org/auth'\nconst S = createStackNavigator()\nexport default () => <S.Screen name='A' component={Auth}/>",
        "const S = createStackNavigator({ screens: { A: X, ...shared } })",
        "const S = createStackNavigator({ screens: { A: X }, groups: {} })",
    ] {
        let dir = project(&[("package.json", package), ("App.tsx", app), ("go.ts", go)]);
        assert_eq!(report(&dir)["problems"], json!([]), "{app}");
    }
}
#[test]
fn follows_resets_runtime_initial_routes_embedded_screens_and_container_ids() {
    let dir = project(&[
        (
            "package.json",
            r#"{"dependencies":{"@react-navigation/native":"1"}}"#,
        ),
        (
            "App.tsx",
            "import Home from './Home'\nimport Intro from './Intro'\nimport Legal from './Legal'\nconst S = createStackNavigator()\nexport default ({first}) => <S.Navigator initialRouteName={first}><S.Screen name='Home' component={Home}/><S.Screen name='Intro' component={Intro}/><S.Screen name='Legal' component={Legal}/></S.Navigator>",
        ),
        ("first.ts", "export const first = (done) => done ? 'Home' : 'Intro'"),
        ("Home.tsx", "export default () => <View testID='home'><Button title='Go' onPress={go}/></View>"),
        (
            "Intro.tsx",
            "import Home from './Home'\nexport default ({navigation}) => <Home onDone={() => navigation.reset({ index: 0, routes: [{ name: 'Home' }] })}/>",
        ),
        ("Legal.tsx", "export default () => null"),
        (".maestro/a.yaml", "- assertVisible: { id: \"home\" }\n"),
    ]);
    let report = report(&dir);
    let intro = screen(&report, "Intro");
    assert_eq!(intro["entry"], true);
    assert_eq!(intro["controls"].as_array().unwrap().len(), 1);
    assert_eq!(screen(&report, "Home")["linksIn"], json!([intro["id"]]));
    assert_eq!(screen(&report, "Home")["tests"], json!([".maestro/a.yaml"]));
    assert_eq!(intro["tests"], json!([]));
    assert_eq!(screen(&report, "Legal")["entry"], false);
}

#[test]
fn labels_controls_by_translation_and_flags_only_wordless_ones() {
    let dir = project(&[
        ("package.json", EXPO),
        (
            "app/index.tsx",
            "import { Kit } from '../ui'\nexport default () => <><Button onPress={go}>{i18n.t('victory.deleteSave')}</Button><Pressable onPress={go}><Icon name='x' /></Pressable></>",
        ),
        ("ui/index.tsx", "export const Kit = () => <Pressable onPress={close} />"),
    ]);
    let report = report(&dir);
    let controls = screen(&report, "/")["controls"].as_array().unwrap();
    assert_eq!(controls.len(), 2);
    assert_eq!(controls[0]["label"], "victory.deleteSave");
    assert_eq!(controls[0]["identified"], true);
    assert_eq!(controls[0]["risky"], true);
    assert_eq!(controls[1]["identified"], false);
}
