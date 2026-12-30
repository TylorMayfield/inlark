//! Zephyr keeps comments and steps as pieces of HTML. The UI only ever gets plain text.

use super::model::Picture;

/// Stands in the text where a picture is.
const PICTURE: &str = "[picture]";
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
    pub pictures: Vec<Picture>,
}

/// The tag starting at `<`: its name, whether it closes, what is said in it, and what follows it.
fn tag(rest: &str) -> Option<(String, bool, &str, &str)> {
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
            (None, '>') => return Some((name, closing, &after[..index], &after[index + 1..])),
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
    let mut pictures = Vec::new();
    let mut rest = html;
    let line = |text: &mut String| {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
    };
    while let Some(c) = rest.chars().next() {
        if c == '<' {
            if let Some((name, closing, about, after)) = tag(rest) {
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
                    "img" => {
                        // People can type the same words, so it says which of them this is.
                        pictures.push(picture(about, text.matches(PICTURE).count()));
                        text.push_str(PICTURE);
                    }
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
        pictures,
    }
}

/// The value of an attribute, from what is said in a tag.
fn attribute(about: &str, wanted: &str) -> Option<String> {
    let mut rest = about;
    loop {
        rest = rest.trim_start_matches(|c: char| c.is_whitespace() || c == '/');
        let end = rest
            .find(|c: char| c.is_whitespace() || c == '=' || c == '/')
            .unwrap_or(rest.len());
        let name = &rest[..end];
        let after = rest[end..].trim_start();
        let mut value = "";
        if let Some(given) = after.strip_prefix('=') {
            let given = given.trim_start();
            let quote = given.chars().next().filter(|c| matches!(c, '"' | '\''));
            let (start, stop) = match quote {
                Some(quote) => (1, given[1..].find(quote).map_or(given.len(), |at| at + 1)),
                None => (0, given.find(char::is_whitespace).unwrap_or(given.len())),
            };
            value = &given[start..stop];
            rest = given.get(stop + start..).unwrap_or_default();
        } else {
            rest = after;
        }
        if name.eq_ignore_ascii_case(wanted) {
            return Some(decoded(value));
        }
        if name.is_empty() {
            return None;
        }
    }
}

fn decoded(text: &str) -> String {
    let mut found = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        let (c, after) = entity(rest)
            .filter(|_| c == '&')
            .unwrap_or((c, &rest[c.len_utf8()..]));
        found.push(c);
        rest = after;
    }
    found
}

fn picture(about: &str, at: usize) -> Picture {
    let src = attribute(about, "src").unwrap_or_default();
    let size = |name: &str| {
        let value = attribute(about, name)?;
        let value = value.trim().trim_end_matches("px").parse::<f64>().ok()?;
        (1.0..=10_000.0).contains(&value).then_some(value as u32)
    };
    Picture {
        at,
        name: file_name(&src)
            .or_else(|| attribute(about, "alt").filter(|alt| !alt.trim().is_empty()))
            .unwrap_or_else(|| "Picture".into()),
        width: size("width"),
        height: size("height"),
        src,
    }
}

/// What a picture was called before Zephyr put `<id>-<time>-` in front of it.
fn file_name(src: &str) -> Option<String> {
    if src.starts_with("data:") {
        return None;
    }
    let path = src.split(['?', '#']).next()?;
    let last = path.rsplit('/').next()?;
    // The same encoding as in a form, where a plus is a space.
    let (name, _) = url::form_urlencoded::parse(last.as_bytes()).next()?;
    let marked = |(at, _): (usize, &str)| {
        let (id, time) = name[..at].rsplit_once('-')?;
        let id = !id.is_empty() && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-');
        let time = time.len() > 5 && time.bytes().all(|b| b.is_ascii_digit());
        (id && time).then(|| &name[at + 1..])
    };
    let name = name.match_indices('-').find_map(marked).unwrap_or(&name);
    // A bare number or id says nothing to anyone.
    (name.len() <= 200 && name.contains('.') && !name.chars().any(char::is_control))
        .then(|| name.to_owned())
}

/// The addresses of pictures without what a server adds anew each time, to tell real changes apart.
pub(super) fn steady(html: &str) -> String {
    let mut text = html.to_owned();
    for picture in plain(html).pictures {
        if let Some((address, _)) = picture.src.split_once('?') {
            let written = picture.src.replace('&', "&amp;");
            text = text
                .replace(&picture.src, address)
                .replace(&written, address);
        }
    }
    text
}

/// It has pictures at addresses that stop working. Writing those back would lose the pictures.
pub(super) fn expires(html: &str) -> bool {
    plain(html).pictures.iter().any(|picture| {
        picture.src.split_once('?').is_some_and(|(_, query)| {
            let query = query.to_ascii_lowercase();
            ["signature", "expires", "x-amz-", "token", "jwt"]
                .iter()
                .any(|word| query.contains(word))
        })
    })
}

pub(super) fn html(text: &str) -> String {
    text.trim()
        .replace("\r\n", "\n")
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('\n', "<br>")
}
