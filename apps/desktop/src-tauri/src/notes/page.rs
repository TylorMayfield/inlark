//! A page is a Markdown file with a few lines about it on top, so it can be read without inlark.
use serde::Serialize;
use std::collections::BTreeSet;

pub const PAGE_LIMIT: u64 = 4 * 1024 * 1024;
const PREVIEW: usize = 180;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Page {
    pub title: String,
    pub icon: Option<String>,
    pub parent: Option<String>,
    pub order: f64,
    pub starred: bool,
    pub created: String,
    pub updated: String,
    /// When it was moved to the trash.
    pub deleted: Option<String>,
    /// Lines on top that inlark doesn't know, kept as they were written.
    pub extra: Vec<String>,
    pub body: String,
}

/// What a page points to.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Links {
    pub pages: BTreeSet<String>,
    pub files: BTreeSet<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    pub id: String,
    /// The words around the first match, or the start of the page when only its title matches.
    pub snippet: String,
}

fn value(text: &str) -> String {
    let text = text.trim();
    if text.starts_with('"') {
        if let Ok(value) = serde_json::from_str(text) {
            return value;
        }
    }
    text.strip_prefix('\'')
        .and_then(|text| text.strip_suffix('\''))
        .unwrap_or(text)
        .to_owned()
}

fn quoted(text: &str) -> String {
    serde_json::Value::from(text).to_string()
}

impl Page {
    /// Reads a file. `name` stands in for a title that isn't there, as in files from elsewhere.
    pub fn parse(text: &str, name: &str) -> Self {
        let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
        let mut page = Self::default();
        let mut titled = false;
        let head = text
            .strip_prefix("---\n")
            .and_then(|rest| match rest.strip_prefix("---\n") {
                Some(body) => Some(("", body)),
                None => rest
                    .split_once("\n---\n")
                    .or_else(|| rest.strip_suffix("\n---").map(|head| (head, ""))),
            });
        let Some((head, body)) = head else {
            page.title = name.into();
            page.body = text;
            return page;
        };
        page.body = body.strip_prefix('\n').unwrap_or(body).into();
        for line in head.lines() {
            let known = line.split_once(':').map(|(key, rest)| (key, value(rest)));
            let filled = |text: String| (!text.is_empty()).then_some(text);
            match known {
                Some(("title", text)) => {
                    page.title = text;
                    titled = true;
                }
                Some(("icon", text)) => page.icon = filled(text),
                Some(("parent", text)) => page.parent = filled(text),
                Some(("order", text)) => {
                    page.order = text
                        .parse()
                        .ok()
                        .filter(|n: &f64| n.is_finite())
                        .unwrap_or(0.0)
                }
                Some(("starred", text)) => page.starred = text == "true",
                Some(("created", text)) => page.created = text,
                Some(("updated", text)) => page.updated = text,
                Some(("deleted", text)) => page.deleted = filled(text),
                _ => page.extra.push(line.into()),
            }
        }
        if !titled {
            page.title = name.into();
        }
        page
    }

    pub fn text(&self) -> String {
        let mut text = format!("---\ntitle: {}\n", quoted(&self.title));
        if let Some(icon) = &self.icon {
            text += &format!("icon: {}\n", quoted(icon));
        }
        if let Some(parent) = &self.parent {
            text += &format!("parent: {}\n", quoted(parent));
        }
        text += &format!("order: {}\n", self.order);
        if self.starred {
            text += "starred: true\n";
        }
        text += &format!("created: {}\nupdated: {}\n", self.created, self.updated);
        if let Some(deleted) = &self.deleted {
            text += &format!("deleted: {deleted}\n");
        }
        for line in &self.extra {
            text += line;
            text.push('\n');
        }
        text + "---\n\n" + &self.body
    }

    pub fn links(&self) -> Links {
        let mut links = Links::default();
        for (at, _) in self.body.match_indices("](") {
            let rest = &self.body[at + 2..];
            let target = match rest.strip_prefix('<') {
                Some(rest) => rest.split(['>', '\n']).next(),
                None => rest.split([')', ' ', '\n']).next(),
            }
            .unwrap_or_default();
            if let Some(file) = target.strip_prefix("../files/") {
                if super::store::is_file_name(file) {
                    links.files.insert(file.into());
                }
            } else if let Some(page) = target.strip_suffix(".md") {
                let page = decoded(page);
                if super::store::is_page_id(&page) {
                    links.pages.insert(page);
                }
            }
        }
        links
    }

    /// The words of the page without the signs that format them.
    pub fn plain(&self) -> String {
        let mut plain = String::with_capacity(self.body.len());
        for line in self.body.lines() {
            let line = line.trim();
            if line.starts_with("```") || line == "&nbsp;" || line == "---" {
                continue;
            }
            let mut line = line.trim_start_matches(['#', '>', ' ']);
            if let Some(rest) = line
                .strip_prefix("- ")
                .or_else(|| line.strip_prefix("* "))
                .or_else(|| line.strip_prefix("+ "))
            {
                line = rest
                    .strip_prefix("[ ] ")
                    .or_else(|| rest.strip_prefix("[x] "))
                    .unwrap_or(rest);
            }
            let before = plain.len();
            if line.starts_with('|') {
                // The line under a table's first row only says how its columns are aligned.
                if !line.contains(|c: char| !matches!(c, '|' | '-' | ':' | ' ')) {
                    continue;
                }
                for cell in cells(line) {
                    let start = plain.len();
                    strip(&cell.replace("\\|", "|").replace("<br>", " "), &mut plain);
                    if plain.len() > start {
                        plain.push(' ');
                    }
                }
                continue;
            }
            strip(line, &mut plain);
            if plain.len() > before {
                plain.push(' ');
            }
        }
        plain.truncate(plain.trim_end().len());
        plain
    }
}

fn decoded(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let code = (bytes[at] == b'%')
            .then(|| text.get(at + 1..at + 3))
            .flatten()
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        out.push(code.unwrap_or(bytes[at]));
        at += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8(out).unwrap_or_default()
}

/// The text of each cell in a table's line. A `|` inside one has a backslash.
fn cells(line: &str) -> Vec<&str> {
    let mut cells = Vec::new();
    let mut start = 0;
    for (at, _) in line.match_indices('|') {
        if !line[..at].ends_with('\\') {
            cells.push(line[start..at].trim());
            start = at + 1;
        }
    }
    cells.push(line[start..].trim());
    cells
}

/// Leaves out emphasis and addresses. Good enough for a preview and for searching.
fn strip(line: &str, plain: &mut String) {
    let mut rest = line;
    while let Some(c) = rest.chars().next() {
        let next = &rest[c.len_utf8()..];
        match c {
            '\\' => {
                if let Some(escaped) = next.chars().next() {
                    plain.push(escaped);
                    rest = &next[escaped.len_utf8()..];
                    continue;
                }
            }
            '*' | '`' => {}
            '~' if next.starts_with('~') => {
                rest = &next[1..];
                continue;
            }
            '!' if next.starts_with('[') => {}
            '[' => {}
            ']' if next.starts_with('(') => {
                rest = next.split_once(')').map_or("", |(_, after)| after);
                continue;
            }
            _ => plain.push(c),
        }
        rest = next;
    }
}

pub fn preview(plain: &str) -> String {
    let mut text: String = plain.chars().take(PREVIEW).collect();
    if text.len() < plain.len() {
        text.push('…');
    }
    text
}

fn folded(text: &str) -> Vec<char> {
    // One character for each, so that positions stay the same.
    text.chars()
        .map(|c| c.to_lowercase().next().unwrap_or(c))
        .collect()
}

fn position(text: &[char], word: &[char]) -> Option<usize> {
    text.windows(word.len()).position(|part| part == word)
}

/// How well a page matches every word, lower being better, and what to show of it.
pub fn find(title: &str, plain: &str, query: &str) -> Option<(u8, String)> {
    let words: Vec<_> = query.split_whitespace().map(folded).collect();
    if words.is_empty() {
        return None;
    }
    let (heading, text) = (folded(title), folded(plain));
    let mut first = None;
    let mut titled = 0;
    for word in &words {
        let in_title = position(&heading, word).is_some();
        let in_text = position(&text, word);
        if !in_title && in_text.is_none() {
            return None;
        }
        titled += usize::from(in_title);
        first = first.or(in_text);
    }
    let whole = folded(query.trim());
    let rank = if heading.starts_with(&whole) {
        0
    } else if titled == words.len() {
        1
    } else if position(&text, &whole).is_some() {
        2
    } else {
        3
    };
    let snippet = match first {
        Some(at) if at > 60 => {
            let from = at - 40;
            // Starts at a whole word.
            let from = (from..at)
                .find(|&i| i == 0 || text[i - 1].is_whitespace())
                .unwrap_or(from);
            let rest: String = plain.chars().skip(from).collect();
            format!("…{}", preview(&rest))
        }
        _ => preview(plain),
    };
    Some((rank, snippet))
}
