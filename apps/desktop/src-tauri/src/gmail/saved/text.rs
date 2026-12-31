//! Turns message parts into the plain words worth searching.

/// Longest text kept for one email. What follows is nearly always quoted history or a footer.
const MAX_CHARS: usize = 40_000;
/// Longer links are tracking addresses: only the site they lead to is worth finding.
const MAX_LINK: usize = 60;

/// The words of an HTML email. Tolerates markup that was cut off part-way.
pub(super) fn from_html(html: &str) -> String {
    let mut out = String::with_capacity(html.len() / 4);
    let mut rest = html;
    while let Some(at) = rest.find('<') {
        decode_into(&rest[..at], &mut out);
        rest = &rest[at..];
        if let Some(comment) = rest.strip_prefix("<!--") {
            rest = comment.find("-->").map_or("", |end| &comment[end + 3..]);
            continue;
        }
        let name: String = rest[1..]
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '/')
            .collect::<String>()
            .to_ascii_lowercase();
        if name.is_empty() && !rest[1..].starts_with(['!', '?']) {
            // A lone "<" in the text.
            out.push('<');
            rest = &rest[1..];
            continue;
        }
        let Some(end) = tag_end(rest) else {
            rest = "";
            break;
        };
        rest = &rest[end + 1..];
        if matches!(name.as_str(), "style" | "script" | "title") {
            rest = after_closing(rest, &name);
        }
        // Words in neighbouring cells and lines must not run together. Inline tags can split a word.
        if matches!(
            name.trim_matches('/'),
            "p" | "div" | "br" | "tr" | "li" | "table" | "blockquote" | "h1" | "h2" | "h3" | "h4"
        ) {
            out.push('\n');
        } else if !matches!(
            name.trim_start_matches('/'),
            "b" | "i" | "u" | "em" | "strong" | "span" | "font" | "a" | "wbr"
        ) {
            out.push(' ');
        }
    }
    decode_into(rest, &mut out);
    tidy(&out)
}

/// Where a tag closes, ignoring ">" inside its quoted attributes.
fn tag_end(tag: &str) -> Option<usize> {
    let mut quote = None;
    for (at, byte) in tag.bytes().enumerate() {
        match (quote, byte) {
            (None, b'>') => return Some(at),
            (None, b'"' | b'\'') => quote = Some(byte),
            (Some(open), _) if open == byte => quote = None,
            _ => {}
        }
    }
    // An unbalanced quote would swallow the rest of the email.
    tag.find('>')
}

fn after_closing<'a>(rest: &'a str, name: &str) -> &'a str {
    let closing = format!("</{name}");
    let bytes = rest.as_bytes();
    (0..bytes.len().saturating_sub(closing.len() - 1))
        .find(|&at| bytes[at..at + closing.len()].eq_ignore_ascii_case(closing.as_bytes()))
        .map_or("", |at| {
            let rest = &rest[at..];
            rest.find('>').map_or("", |end| &rest[end + 1..])
        })
}

fn decode_into(text: &str, out: &mut String) {
    // Line breaks in the source are only spaces. Tags decide where lines end.
    let plain = |text: &str, out: &mut String| {
        out.extend(
            text.chars()
                .map(|c| if c.is_whitespace() { ' ' } else { c }),
        );
    };
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        plain(&rest[..at], out);
        rest = &rest[at..];
        let entity = rest[1..]
            .bytes()
            .take(10)
            .position(|byte| byte == b';')
            .and_then(|end| Some((entity(&rest[1..end + 1])?, end + 2)));
        match entity {
            Some((character, length)) => {
                out.push(character);
                rest = &rest[length..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    plain(rest, out);
}

fn entity(name: &str) -> Option<char> {
    if let Some(number) = name.strip_prefix('#') {
        let code = match number.strip_prefix(['x', 'X']) {
            Some(hex) => u32::from_str_radix(hex, 16).ok()?,
            None => number.parse().ok()?,
        };
        return char::from_u32(code);
    }
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" | "ensp" | "emsp" | "thinsp" => ' ',
        "zwnj" | "zwj" | "shy" => '\u{200B}',
        "rsquo" => '’',
        "lsquo" => '‘',
        "rdquo" => '”',
        "ldquo" => '“',
        "ndash" => '–',
        "mdash" => '—',
        "hellip" => '…',
        "bull" => '•',
        "middot" => '·',
        "copy" => '©',
        "reg" => '®',
        "trade" => '™',
        "euro" => '€',
        "pound" => '£',
        "aacute" => 'á',
        "agrave" => 'à',
        "auml" => 'ä',
        "ccedil" => 'ç',
        "eacute" => 'é',
        "egrave" => 'è',
        "iacute" => 'í',
        "ntilde" => 'ñ',
        "oacute" => 'ó',
        "ouml" => 'ö',
        "szlig" => 'ß',
        "uacute" => 'ú',
        "uuml" => 'ü',
        _ => return None,
    })
}

/// Readable text without invisible padding, runs of space or long tracking links.
pub(super) fn tidy(text: &str) -> String {
    let visible: String = text
        .chars()
        .filter(|c| {
            !matches!(*c, '\u{AD}' | '\u{34F}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}'
                | '\u{2060}'..='\u{206F}' | '\u{FEFF}')
        })
        .collect();
    let mut out = String::with_capacity(visible.len().min(MAX_CHARS));
    let mut length = 0;
    for line in visible.lines() {
        let mut between = '\n';
        for word in line.split(|c: char| c.is_whitespace() || c.is_control()) {
            let word = shortened(word);
            if word.is_empty() || (word.len() > 3 && word.bytes().all(|b| b"-_=*~.#".contains(&b)))
            {
                continue;
            }
            let room = MAX_CHARS - length;
            if room < 2 {
                return out;
            }
            if !out.is_empty() {
                out.push(between);
                length += 1;
            }
            between = ' ';
            for character in word.chars().take(room - 1) {
                out.push(character);
                length += 1;
            }
        }
    }
    out
}

fn shortened(word: &str) -> &str {
    let Some(at) = word.find("http://").or_else(|| word.find("https://")) else {
        return word;
    };
    if word.len() - at <= MAX_LINK {
        return word;
    }
    let host = at + word[at..].find("//").map_or(0, |slashes| slashes + 2);
    let end = word[host..]
        .find(['/', '?', '#'])
        .map_or(word.len(), |end| host + end);
    &word[..end]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn html_becomes_its_words() {
        assert_eq!(
            from_html(
                "<html><head><title>Ignore</title><STYLE>a > b {color:red}</style></head><body>\
                 <!-- hidden > --><p title=\"a>b\">Caf&eacute; &amp; b<b>ar</b></p><td>One</td><td>Two</td>\
                 <br>5 < 6 &#8364;20&nbsp;&zwnj;&unknown; R&D</body>"
            ),
            "Café & bar\nOne Two\n5 < 6 €20 &unknown; R&D"
        );
    }

    #[test]
    fn cut_off_html_keeps_what_came_before() {
        assert_eq!(from_html("<p>Hello</p><a href=\"https://exam"), "Hello");
        assert_eq!(from_html("Hi<style>body{"), "Hi");
        assert_eq!(from_html("Hi<!-- never closed"), "Hi");
        assert_eq!(from_html("é&"), "é&");
    }

    #[test]
    fn tracking_links_rules_and_padding_are_dropped() {
        let link = format!("https://shop.example/c/{}", "x".repeat(200));
        assert_eq!(
            tidy(&format!(
                "Track ({link})\n\n-----------\n\u{200C}\u{34F} your   parcel https://a.example/b"
            )),
            "Track (https://shop.example\nyour parcel https://a.example/b"
        );
        assert!(tidy(&"word ".repeat(20_000)).chars().count() <= MAX_CHARS);
    }
}
