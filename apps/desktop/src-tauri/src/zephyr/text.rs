//! Zephyr keeps comments and steps as pieces of HTML. The UI only ever gets plain text.

/// Tags that only break or wrap lines, so writing plain text back loses nothing.
const PLAIN: &[&str] = &["br", "p", "div", "span"];
const KNOWN: &[&str] = &[
    "a",
    "b",
    "blockquote",
    "code",
    "del",
    "em",
    "font",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "i",
    "img",
    "li",
    "ol",
    "pre",
    "s",
    "script",
    "strike",
    "strong",
    "style",
    "sub",
    "sup",
    "table",
    "tbody",
    "td",
    "th",
    "thead",
    "tr",
    "u",
    "ul",
];

pub(super) struct Text {
    pub text: String,
    /// It has formatting or pictures that plain text can't keep.
    pub formatted: bool,
}

/// The tag starting at `<`: its name, whether it closes, and what follows it.
fn tag(rest: &str) -> Option<(String, bool, &str)> {
    let inner = rest.strip_prefix('<')?;
    let (inner, closing) = match inner.strip_prefix('/') {
        Some(inner) => (inner, true),
        None => (inner, false),
    };
    let length = inner
        .find(|c: char| !c.is_ascii_alphanumeric())
        .unwrap_or(inner.len());
    let name = inner[..length].to_ascii_lowercase();
    // Test steps are full of things like <username>, which are words and not tags.
    if !PLAIN.contains(&name.as_str()) && !KNOWN.contains(&name.as_str()) {
        return None;
    }
    let after = &inner[length..];
    if !after.starts_with(['>', '/', ' ', '\n', '\t', '\r']) {
        return None;
    }
    let mut quote = None;
    for (index, c) in after.char_indices() {
        match (quote, c) {
            (None, '>') => return Some((name, closing, &after[index + 1..])),
            (None, '"' | '\'') => quote = Some(c),
            (Some(open), _) if open == c => quote = None,
            _ => {}
        }
    }
    None
}

fn entity(rest: &str) -> Option<(char, &str)> {
    let end = rest.char_indices().take(12).find(|(_, c)| *c == ';')?.0;
    let name = &rest[1..end];
    let decoded = match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => ' ',
        _ => {
            let number = name.strip_prefix('#')?;
            let code = match number.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => number.parse().ok()?,
            };
            match char::from_u32(code)? {
                '\u{a0}' => ' ',
                c if c.is_control() && c != '\n' && c != '\t' => return None,
                c => c,
            }
        }
    };
    Some((decoded, &rest[end + 1..]))
}

pub(super) fn plain(html: &str) -> Text {
    let mut text = String::with_capacity(html.len());
    let mut formatted = false;
    let mut rest = html;
    let line = |text: &mut String| {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
    };
    while let Some(c) = rest.chars().next() {
        if c == '<' {
            if let Some((name, closing, after)) = tag(rest) {
                formatted |= !PLAIN.contains(&name.as_str());
                rest = after;
                match name.as_str() {
                    "br" => text.push('\n'),
                    "script" | "style" if !closing => {
                        let close = format!("</{name}");
                        rest = after
                            .to_ascii_lowercase()
                            .find(&close)
                            .map_or("", |at| &after[at..]);
                    }
                    "li" if !closing => {
                        line(&mut text);
                        text.push_str("• ");
                    }
                    "td" | "th" if closing => text.push('\t'),
                    "img" => text.push_str("[picture]"),
                    "p" | "div" | "li" | "ul" | "ol" | "tr" | "table" | "blockquote" | "pre"
                    | "hr" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => line(&mut text),
                    _ => {}
                }
                continue;
            }
        } else if c == '&' {
            if let Some((decoded, after)) = entity(rest) {
                text.push(decoded);
                rest = after;
                continue;
            }
        }
        text.push(c);
        rest = &rest[c.len_utf8()..];
    }
    let lines: Vec<_> = text.lines().map(str::trim_end).collect();
    let mut text = String::with_capacity(text.len());
    let mut blank = 0;
    for line in lines {
        blank = if line.is_empty() { blank + 1 } else { 0 };
        if blank < 2 {
            text.push_str(line);
            text.push('\n');
        }
    }
    Text {
        text: text.trim().to_owned(),
        formatted,
    }
}

pub(super) fn html(text: &str) -> String {
    text.trim()
        .replace("\r\n", "\n")
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('\n', "<br>")
}
