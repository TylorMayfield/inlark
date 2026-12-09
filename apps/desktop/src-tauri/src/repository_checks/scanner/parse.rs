//! Facts about one source file, read from its syntax tree. Nothing is executed.
use oxc_allocator::Allocator;
use oxc_ast::ast::*;
use oxc_ast_visit::{walk, Visit};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, PartialEq)]
pub enum Target {
    Literal(String),
    /// A template with unknown parts, written as `*`.
    Pattern(String),
    Computed,
}
#[derive(Clone)]
pub struct Link {
    pub target: Target,
    /// Written for Expo Router rather than React Navigation.
    pub router: bool,
    pub line: u32,
}
#[derive(Clone)]
pub struct Control {
    pub kind: String,
    pub label: String,
    pub test_id: Option<String>,
    pub identified: bool,
    pub risky: bool,
    pub line: u32,
    /// Text a test can match on screen, when written literally.
    pub text: Option<String>,
    /// The handler's name when it is passed in, such as `onSettings`.
    pub handler: Option<String>,
    pub opens: Vec<Target>,
}
#[derive(Clone)]
pub struct Declaration {
    pub navigator: String,
    pub name: Option<String>,
    pub component: Option<String>,
    pub modal: bool,
    pub line: u32,
}
/// What a handler expression does: navigate, or call a named function.
#[derive(Clone, Default)]
pub struct Handler {
    pub opens: Vec<Target>,
    pub calls: Option<String>,
}

#[derive(Default)]
pub struct Facts {
    pub imports: BTreeMap<String, String>,
    pub sources: Vec<String>,
    pub links: Vec<Link>,
    pub controls: Vec<Control>,
    pub declarations: Vec<Declaration>,
    /// Navigator variable to `Stack`, `Tabs`, or `Drawer`.
    pub navigators: BTreeMap<String, &'static str>,
    /// Local functions and the screens they navigate to.
    pub functions: BTreeMap<String, Vec<Target>>,
    /// `onX={…navigate…}` passed to a component: prop name to destinations.
    pub props: Vec<(String, Handler)>,
    /// Every literal testID, including those on containers.
    pub test_ids: BTreeSet<String>,
    /// Short strings, which may name an initial route chosen at runtime.
    pub strings: BTreeSet<String>,
    pub initial_routes: Vec<Target>,
    /// A static configuration with entries that cannot be listed.
    pub partial_navigator: bool,
    /// The first navigator element rendered here, used for Expo layouts.
    pub layout: Option<&'static str>,
}

/// `None` when the file cannot be parsed completely.
pub fn facts(name: &str, source: &str) -> Option<Facts> {
    let allocator = Allocator::default();
    // React Native projects commonly put JSX in .js files.
    let kind = if name.ends_with(".ts") {
        SourceType::ts()
    } else if name.ends_with(".tsx") {
        SourceType::tsx()
    } else {
        SourceType::jsx()
    };
    let parsed = Parser::new(&allocator, source, kind).parse();
    if !parsed.diagnostics.is_empty() {
        return None;
    }
    let mut collector = Collector {
        facts: Facts::default(),
        lines: source
            .bytes()
            .enumerate()
            .filter_map(|(i, b)| (b == b'\n').then_some(i as u32))
            .collect(),
        source,
    };
    collector.visit_program(&parsed.program);
    Some(collector.facts)
}

/// Literal navigation inside one expression or function body.
#[derive(Default)]
struct Navigation(Vec<Target>);
impl<'a> Visit<'a> for Navigation {
    fn visit_call_expression(&mut self, node: &CallExpression<'a>) {
        if let Expression::StaticMemberExpression(member) = &node.callee {
            let object = match &member.object {
                Expression::Identifier(v) => v.name.as_str(),
                _ => "",
            };
            if matches!(object, "router" | "navigation" | "navigationRef")
                && matches!(
                    member.property.name.as_str(),
                    "push" | "replace" | "navigate"
                )
            {
                if let Some(first) = node.arguments.first().and_then(|a| a.as_expression()) {
                    self.0.push(literal(first));
                }
            }
        }
        walk::walk_call_expression(self, node);
    }
}
fn handled_by(expression: &Expression) -> Handler {
    if let Expression::Identifier(name) = expression {
        return Handler {
            opens: vec![],
            calls: Some(name.name.to_string()),
        };
    }
    let mut navigation = Navigation::default();
    navigation.visit_expression(expression);
    Handler {
        opens: navigation.0,
        calls: None,
    }
}

struct Collector<'s> {
    facts: Facts,
    lines: Vec<u32>,
    source: &'s str,
}

fn navigator_kind(factory: &str) -> Option<&'static str> {
    if !factory.starts_with("create") || !factory.ends_with("Navigator") {
        None
    } else if factory.contains("Tab") {
        Some("Tabs")
    } else if factory.contains("Drawer") {
        Some("Drawer")
    } else {
        Some("Stack")
    }
}
fn literal(expression: &Expression) -> Target {
    match expression.without_parentheses() {
        Expression::StringLiteral(value) => value
            .value
            .as_str()
            .map_or(Target::Computed, |v| Target::Literal(v.into())),
        Expression::TemplateLiteral(template) => {
            let text = template
                .quasis
                .iter()
                .map(|q| q.value.raw.as_str())
                .collect::<Vec<_>>()
                .join("*");
            if template.expressions.is_empty() {
                Target::Literal(text)
            } else {
                Target::Pattern(text)
            }
        }
        Expression::ObjectExpression(object) => property(object, "pathname")
            .or_else(|| property(object, "name"))
            .map_or(Target::Computed, literal),
        Expression::TSAsExpression(value) => literal(&value.expression),
        Expression::TSSatisfiesExpression(value) => literal(&value.expression),
        _ => Target::Computed,
    }
}
fn property<'b, 'a>(object: &'b ObjectExpression<'a>, name: &str) -> Option<&'b Expression<'a>> {
    object.properties.iter().find_map(|item| match item {
        ObjectPropertyKind::ObjectProperty(p)
            if p.key
                .static_name()
                .is_some_and(|n| n.as_str() == Some(name)) =>
        {
            Some(&p.value)
        }
        _ => None,
    })
}
fn element_name(name: &JSXElementName) -> String {
    match name {
        JSXElementName::Identifier(v) => v.name.to_string(),
        JSXElementName::IdentifierReference(v) => v.name.to_string(),
        JSXElementName::MemberExpression(v) => {
            let object = match &v.object {
                JSXMemberExpressionObject::IdentifierReference(o) => o.name.to_string(),
                _ => String::new(),
            };
            format!("{object}.{}", v.property.name)
        }
        _ => String::new(),
    }
}
fn attribute<'b, 'a>(
    element: &'b JSXOpeningElement<'a>,
    name: &str,
) -> Option<&'b JSXAttribute<'a>> {
    element.attributes.iter().find_map(|item| match item {
        JSXAttributeItem::Attribute(a) => match &a.name {
            JSXAttributeName::Identifier(id) if id.name == name => Some(&**a),
            _ => None,
        },
        _ => None,
    })
}
fn expression<'b, 'a>(attribute: &'b JSXAttribute<'a>) -> Option<&'b Expression<'a>> {
    match &attribute.value {
        Some(JSXAttributeValue::ExpressionContainer(container)) => {
            container.expression.as_expression()
        }
        _ => None,
    }
}
fn value(element: &JSXOpeningElement, name: &str) -> Option<Target> {
    let attribute = attribute(element, name)?;
    Some(match &attribute.value {
        Some(JSXAttributeValue::StringLiteral(v)) => v
            .value
            .as_str()
            .map_or(Target::Computed, |v| Target::Literal(v.into())),
        _ => expression(attribute).map_or(Target::Computed, literal),
    })
}
fn text(element: &JSXOpeningElement, name: &str) -> Option<String> {
    match value(element, name)? {
        Target::Literal(v) => Some(v),
        _ => None,
    }
}
fn child_text(children: &[JSXChild], out: &mut String, depth: u8) {
    for child in children {
        if out.len() > 80 {
            return;
        }
        match child {
            JSXChild::Text(value) => {
                for word in value.value.as_str().split_whitespace() {
                    if !out.is_empty() {
                        out.push(' ');
                    }
                    out.push_str(word);
                }
            }
            JSXChild::Element(element) if depth < 4 => {
                child_text(&element.children, out, depth + 1)
            }
            _ => {}
        }
    }
}
/// `t('settings.save')` or `i18n.t('settings.save')`: the key names the control.
fn translation(expression: &Expression) -> Option<String> {
    let Expression::CallExpression(call) = expression else {
        return None;
    };
    let name = match &call.callee {
        Expression::Identifier(v) => v.name.as_str(),
        Expression::StaticMemberExpression(v) => v.property.name.as_str(),
        _ => return None,
    };
    match call.arguments.first()?.as_expression()? {
        Expression::StringLiteral(v) if name == "t" => v.value.as_str().map(str::to_owned),
        _ => None,
    }
}
fn child_key(children: &[JSXChild], depth: u8) -> Option<String> {
    children.iter().find_map(|child| match child {
        JSXChild::ExpressionContainer(v) => v.expression.as_expression().and_then(translation),
        JSXChild::Element(v) if depth < 4 => child_key(&v.children, depth + 1),
        _ => None,
    })
}
/// Whether something is rendered that may be read as the control's text.
fn has_text(children: &[JSXChild], depth: u8) -> bool {
    children.iter().any(|child| match child {
        JSXChild::Text(v) => !v.value.as_str().trim().is_empty(),
        JSXChild::ExpressionContainer(v) => v.expression.as_expression().is_some(),
        JSXChild::Element(v) => {
            // Icons draw glyphs, not words.
            let name = element_name(&v.opening_element.name);
            !name.contains("Icon") && depth < 4 && has_text(&v.children, depth + 1)
        }
        _ => false,
    })
}
fn risky(words: &str) -> bool {
    let mut split = String::new();
    let mut lower = false;
    for c in words.chars() {
        if c.is_uppercase() && lower {
            split.push(' ');
        }
        lower = c.is_lowercase();
        split.extend(if c.is_alphanumeric() {
            c.to_lowercase().collect::<Vec<_>>()
        } else {
            vec![' ']
        });
    }
    let words: Vec<&str> = split.split_whitespace().collect();
    words.iter().any(|w| {
        matches!(
            *w,
            "delete"
                | "remove"
                | "destroy"
                | "erase"
                | "reset"
                | "wipe"
                | "pay"
                | "purchase"
                | "buy"
                | "checkout"
                | "subscribe"
                | "unsubscribe"
                | "send"
                | "publish"
                | "logout"
                | "signout"
        )
    }) || words
        .windows(2)
        .any(|w| matches!(w, ["log" | "sign", "out"]))
}

impl Collector<'_> {
    fn line(&self, offset: u32) -> u32 {
        self.lines.partition_point(|end| *end < offset) as u32 + 1
    }
    fn link(&mut self, target: Target, router: bool, offset: u32) {
        let line = self.line(offset);
        self.facts.links.push(Link {
            target,
            router,
            line,
        });
    }
    fn control(&mut self, element: &JSXElement) {
        let opening = &element.opening_element;
        let name = element_name(&opening.name);
        let handler = ["onPress", "onLongPress", "onChangeText", "onValueChange"]
            .iter()
            .find_map(|n| attribute(opening, n));
        let input = name.ends_with("TextInput") || attribute(opening, "onChangeText").is_some();
        let known = matches!(
            name.as_str(),
            "Pressable"
                | "TouchableOpacity"
                | "TouchableHighlight"
                | "TouchableWithoutFeedback"
                | "Button"
                | "IconButton"
                | "Switch"
        );
        if !(input || known || handler.is_some() || name == "Link") {
            return;
        }
        let ids = ["testID", "accessibilityLabel", "aria-label"];
        let spread = opening
            .attributes
            .iter()
            .any(|a| matches!(a, JSXAttributeItem::SpreadAttribute(_)));
        let mut visible = String::new();
        child_text(&element.children, &mut visible, 0);
        let label = [
            "accessibilityLabel",
            "aria-label",
            "title",
            "label",
            "placeholder",
        ]
        .iter()
        .find_map(|n| {
            text(opening, n).or_else(|| {
                attribute(opening, n)
                    .and_then(expression)
                    .and_then(translation)
            })
        })
        .or_else(|| (!visible.is_empty()).then_some(visible))
        .or_else(|| child_key(&element.children, 0))
        .or_else(|| text(opening, "testID"))
        .unwrap_or_default();
        let handled = handler.and_then(expression).map_or("", |e| {
            let span = e.span();
            self.source
                .get(span.start as usize..span.end as usize)
                .unwrap_or("")
        });
        let action = handler
            .and_then(expression)
            .map(handled_by)
            .unwrap_or_default();
        let mut opens = action.opens;
        if name == "Link" {
            opens.extend(value(opening, "href"));
        }
        let mut words = String::new();
        child_text(&element.children, &mut words, 0);
        let on_screen = ["accessibilityLabel", "aria-label", "title"]
            .iter()
            .find_map(|n| text(opening, n))
            .or_else(|| (!words.is_empty() && words.len() <= 60).then_some(words));
        self.facts.controls.push(Control {
            text: on_screen,
            handler: action.calls,
            opens,
            kind: if input { "input" } else { "button" }.into(),
            risky: !input && (risky(&label) || risky(handled)),
            label: label.chars().take(80).collect(),
            test_id: text(opening, "testID"),
            // A custom component may label itself internally; only primitives can be judged.
            identified: !(known || name == "TextInput")
                || spread
                || ids
                    .iter()
                    .chain(&["title", "label", "placeholder"])
                    .any(|n| attribute(opening, n).is_some())
                || has_text(&element.children, 0),
            line: self.line(opening.span.start),
        });
    }
}

impl<'a> Visit<'a> for Collector<'_> {
    fn visit_import_declaration(&mut self, node: &ImportDeclaration<'a>) {
        let Some(source) = node.source.value.as_str() else {
            return;
        };
        if node.import_kind.is_type() {
            return;
        }
        self.facts.sources.push(source.into());
        for item in node.specifiers.iter().flatten() {
            self.facts
                .imports
                .insert(item.local().name.to_string(), source.into());
        }
    }
    fn visit_string_literal(&mut self, node: &StringLiteral<'a>) {
        if let Some(value) = node.value.as_str().filter(|v| v.len() <= 60) {
            self.facts.strings.insert(value.into());
        }
    }
    fn visit_function(&mut self, node: &Function<'a>, flags: oxc_syntax::scope::ScopeFlags) {
        if let (Some(id), Some(body)) = (&node.id, &node.body) {
            let mut navigation = Navigation::default();
            navigation.visit_function_body(body);
            if !navigation.0.is_empty() {
                self.facts
                    .functions
                    .insert(id.name.to_string(), navigation.0);
            }
        }
        walk::walk_function(self, node, flags);
    }
    fn visit_variable_declarator(&mut self, node: &VariableDeclarator<'a>) {
        if let (Some(id), Some(init)) = (node.id.get_binding_identifier(), &node.init) {
            // Functions and useCallback wrappers, not components that merely contain them.
            let function = match init {
                Expression::ArrowFunctionExpression(_) => {
                    id.name.chars().next().is_some_and(char::is_lowercase)
                }
                Expression::CallExpression(call) => call
                    .callee
                    .get_identifier_reference()
                    .is_some_and(|c| c.name == "useCallback"),
                _ => false,
            };
            if function {
                let mut navigation = Navigation::default();
                navigation.visit_expression(init);
                if !navigation.0.is_empty() {
                    self.facts
                        .functions
                        .insert(id.name.to_string(), navigation.0);
                }
            }
        }
        if let (Some(id), Some(Expression::CallExpression(call))) =
            (node.id.get_binding_identifier(), &node.init)
        {
            if let Some(kind) = call
                .callee
                .get_identifier_reference()
                .and_then(|c| navigator_kind(&c.name))
            {
                self.facts.navigators.insert(id.name.to_string(), kind);
                // Static configuration: createXNavigator({ screens: { Home: HomeScreen } })
                let first = call.arguments.first().and_then(|a| a.as_expression());
                if let Some(Expression::ObjectExpression(config)) = first {
                    if let Some(initial) = property(config, "initialRouteName") {
                        self.facts.initial_routes.push(literal(initial));
                    }
                }
                self.facts.partial_navigator |=
                    first.is_some_and(|a| !matches!(a, Expression::ObjectExpression(_)));
                if let Some(Expression::ObjectExpression(config)) = first {
                    let listed = property(config, "screens");
                    self.facts.partial_navigator |= property(config, "groups").is_some()
                        || listed.is_some_and(|s| match s {
                            Expression::ObjectExpression(o) => o
                                .properties
                                .iter()
                                .any(|p| matches!(p, ObjectPropertyKind::SpreadProperty(_))),
                            _ => true,
                        })
                        || config
                            .properties
                            .iter()
                            .any(|p| matches!(p, ObjectPropertyKind::SpreadProperty(_)));
                    if let Some(Expression::ObjectExpression(screens)) = property(config, "screens")
                    {
                        for item in &screens.properties {
                            let ObjectPropertyKind::ObjectProperty(p) = item else {
                                continue;
                            };
                            let component = match &p.value {
                                Expression::Identifier(v) => Some(v.name.to_string()),
                                Expression::ObjectExpression(o) => property(o, "screen")
                                    .and_then(|e| e.get_identifier_reference())
                                    .map(|v| v.name.to_string()),
                                _ => None,
                            };
                            let line = self.line(p.span.start);
                            self.facts.declarations.push(Declaration {
                                navigator: id.name.to_string(),
                                name: p
                                    .key
                                    .static_name()
                                    .and_then(|n| n.as_str().map(str::to_owned)),
                                component,
                                modal: false,
                                line,
                            });
                        }
                    }
                }
            }
        }
        walk::walk_variable_declarator(self, node);
    }
    fn visit_call_expression(&mut self, node: &CallExpression<'a>) {
        if let Expression::StaticMemberExpression(member) = &node.callee {
            let object = match &member.object {
                Expression::Identifier(v) => v.name.as_str(),
                Expression::StaticMemberExpression(v) => v.property.name.as_str(),
                _ => "",
            };
            let method = member.property.name.as_str();
            // navigation.reset({ routes: [{ name: 'Home' }] })
            if matches!(object, "navigation" | "navigationRef") && method == "reset" {
                if let Some(Expression::ObjectExpression(state)) =
                    node.arguments.first().and_then(|a| a.as_expression())
                {
                    if let Some(Expression::ArrayExpression(routes)) = property(state, "routes") {
                        for route in routes.elements.iter().filter_map(|e| e.as_expression()) {
                            self.link(literal(route), false, node.span.start);
                        }
                    }
                }
            }
            if matches!(object, "router" | "navigation" | "navigationRef")
                && matches!(method, "push" | "replace" | "navigate")
            {
                if let Some(first) = node.arguments.first() {
                    let target = first.as_expression().map_or(Target::Computed, literal);
                    self.link(target, object == "router", node.span.start);
                }
            }
        }
        walk::walk_call_expression(self, node);
    }
    fn visit_jsx_element(&mut self, node: &JSXElement<'a>) {
        let opening = &node.opening_element;
        let name = element_name(&opening.name);
        if self.facts.layout.is_none() {
            self.facts.layout = match name.split('.').next().unwrap_or_default() {
                "Stack" => Some("Stack"),
                "Tabs" | "NativeTabs" => Some("Tabs"),
                "Drawer" => Some("Drawer"),
                _ => None,
            };
        }
        if let Some(id) = text(opening, "testID") {
            self.facts.test_ids.insert(id);
        }
        if name.ends_with(".Navigator") {
            if let Some(initial) = value(opening, "initialRouteName") {
                self.facts.initial_routes.push(initial);
            }
        }
        if matches!(name.as_str(), "Link" | "Redirect") {
            if let Some(target) = value(opening, "href") {
                self.link(target, true, opening.span.start);
            }
        }
        if let Some(navigator) = name.strip_suffix(".Screen") {
            let modal = attribute(opening, "options")
                .and_then(expression)
                .and_then(|e| match e {
                    Expression::ObjectExpression(o) => property(o, "presentation"),
                    _ => None,
                })
                .map(literal)
                .is_some_and(|v| matches!(v, Target::Literal(v) if v.to_lowercase().contains("modal") || v == "formSheet"));
            let component = attribute(opening, "component")
                .and_then(expression)
                .and_then(|e| e.get_identifier_reference())
                .map(|v| v.name.to_string());
            let line = self.line(opening.span.start);
            self.facts.declarations.push(Declaration {
                navigator: navigator.into(),
                name: text(opening, "name"),
                component,
                modal,
                line,
            });
        }
        for item in &opening.attributes {
            let JSXAttributeItem::Attribute(a) = item else {
                continue;
            };
            let JSXAttributeName::Identifier(prop) = &a.name else {
                continue;
            };
            if prop.name.starts_with("on") {
                if let Some(action) = expression(a).map(handled_by) {
                    if !action.opens.is_empty() || action.calls.is_some() {
                        self.facts.props.push((prop.name.to_string(), action));
                    }
                }
            }
        }
        self.control(node);
        walk::walk_jsx_element(self, node);
    }
}
