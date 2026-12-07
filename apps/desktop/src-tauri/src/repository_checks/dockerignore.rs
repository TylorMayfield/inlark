use super::{model::*, snapshot};
use std::{fs, io::Read, path::Path};

pub struct Rules {
    rules: Vec<(Pattern, bool)>,
    pub file: String,
}
impl Rules {
    pub fn load(root: &Path, dockerfile: &str) -> Result<Self> {
        let specific = format!("{dockerfile}.dockerignore");
        let file = if root
            .join(&specific)
            .try_exists()
            .map_err(|_| "Could not inspect Docker exclusions.")?
        {
            specific
        } else {
            ".dockerignore".into()
        };
        let mut text = String::new();
        if root
            .join(&file)
            .try_exists()
            .map_err(|_| "Could not inspect Docker exclusions.")?
        {
            fs::File::open(snapshot::inside(root, &file)?)
                .and_then(|f| f.take(1024 * 1024 + 1).read_to_string(&mut text))
                .map_err(|_| "Could not read Docker exclusions.")?;
            if text.len() > 1024 * 1024 {
                return Err("The Docker ignore file exceeds the 1 MB limit.");
            }
        }
        let mut rules = Vec::new();
        for line in text.trim_start_matches('\u{feff}').lines() {
            if line.starts_with('#') {
                continue;
            }
            let line = line.trim();
            let (pattern, include) = line
                .strip_prefix('!')
                .map_or((line, false), |p| (p.trim(), true));
            // Docker's Windows CLI treats backslashes as separators, not escapes.
            #[cfg(windows)]
            let pattern = pattern.replace('\\', "/");
            #[cfg(windows)]
            let pattern = pattern.as_str();
            let mut parts = Vec::new();
            for part in pattern.split('/') {
                match part {
                    "" | "." => {}
                    ".." => {
                        if parts.last().is_some_and(|p| *p != "..") {
                            parts.pop();
                        } else if !pattern.starts_with('/') {
                            parts.push("..");
                        }
                    }
                    _ => parts.push(part),
                }
            }
            let pattern = parts.join("/");
            if pattern.is_empty() {
                continue;
            }
            let pattern = Pattern::new(&pattern).map_err(|_| {
                "A Docker ignore pattern is unsupported. Check the Docker ignore file."
            })?;
            rules.push((pattern, include));
        }
        Ok(Self { rules, file })
    }
    pub fn excludes(&self, path: &str) -> bool {
        let mut excluded = false;
        for (pattern, include) in &self.rules {
            // Match the path and its parents; later exceptions override exclusions.
            let mut candidate = Some(path);
            while let Some(value) = candidate {
                if pattern.matches(value) {
                    excluded = !include;
                    break;
                }
                candidate = value.rsplit_once('/').map(|(parent, _)| parent);
            }
        }
        excluded
    }
}

// Docker's patternmatcher distinguishes literal prefixes/suffixes from regex globs.
// Keep these semantics rather than using shell globs (notably **foo and [^x]).
enum Pattern {
    Exact(String),
    Prefix(String),
    Suffix(String),
    Regex(regex::Regex),
}
impl Pattern {
    fn new(pattern: &str) -> std::result::Result<Self, ()> {
        let mut chars = pattern.chars().peekable();
        let mut expression = String::from("(?s)^");
        // 0 exact, 1 prefix, 2 suffix, 3 regex; mirrors Docker's compile modes.
        let mut mode = 0;
        let mut index = 0;
        while let Some(ch) = chars.next() {
            match ch {
                '*' if chars.peek() == Some(&'*') => {
                    chars.next();
                    if chars.peek() == Some(&'/') {
                        chars.next();
                    }
                    if chars.peek().is_none() {
                        if mode == 0 {
                            mode = 1;
                        } else {
                            expression.push_str(".*");
                            mode = 3;
                        }
                    } else {
                        expression.push_str("(?:.*/)?");
                        mode = 3;
                    }
                    if index == 0 {
                        mode = 2;
                    }
                }
                '*' => {
                    expression.push_str("[^/]*");
                    mode = 3;
                }
                '?' => {
                    expression.push_str("[^/]");
                    mode = 3;
                }
                '\\' => {
                    let next = chars.next().ok_or(())?;
                    expression.push_str(&regex::escape(&next.to_string()));
                    mode = 3;
                }
                '[' => {
                    expression.push('[');
                    if chars.peek() == Some(&'^') {
                        expression.push('^');
                        chars.next();
                    }
                    let mut count = 0;
                    loop {
                        let next = chars.next().ok_or(())?;
                        if next == ']' {
                            if count == 0 {
                                return Err(());
                            }
                            expression.push(']');
                            break;
                        }
                        match next {
                            '\\' => {
                                let escaped = chars.next().ok_or(())?;
                                if matches!(escaped, '-' | '&' | '~') {
                                    expression.push('\\');
                                    expression.push(escaped);
                                } else {
                                    expression.push_str(&regex::escape(&escaped.to_string()));
                                }
                            }
                            // Rust regex supports set operations that Go's matcher treats literally.
                            '[' | '&' | '~' => {
                                expression.push('\\');
                                expression.push(next);
                            }
                            _ => expression.push(next),
                        }
                        count += 1;
                    }
                    mode = 3;
                }
                _ => expression.push_str(&regex::escape(&ch.to_string())),
            }
            index += 1;
        }
        Ok(match mode {
            0 => Self::Exact(pattern.into()),
            1 => Self::Prefix(pattern[..pattern.len() - 2].into()),
            2 => Self::Suffix(pattern[2..].into()),
            _ => {
                expression.push('$');
                Self::Regex(regex::Regex::new(&expression).map_err(|_| ())?)
            }
        })
    }
    fn matches(&self, path: &str) -> bool {
        match self {
            Self::Exact(value) => path == value,
            Self::Prefix(value) => path.starts_with(value),
            Self::Suffix(value) => {
                path.ends_with(value) || value.strip_prefix('/').is_some_and(|s| path == s)
            }
            Self::Regex(pattern) => pattern.is_match(path),
        }
    }
}
