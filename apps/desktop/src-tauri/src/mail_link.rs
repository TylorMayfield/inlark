use url::Url;

pub fn validated_web_url(raw: &str) -> Option<Url> {
    if raw.len() > 8192
        || raw.bytes().any(|c| c <= b' ' || c == 127 || c == b'\\')
        || !(raw
            .get(..8)
            .is_some_and(|s| s.eq_ignore_ascii_case("https://"))
            || raw
                .get(..7)
                .is_some_and(|s| s.eq_ignore_ascii_case("http://")))
    {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    (matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none())
    .then_some(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_absolute_ordinary_web_urls_are_allowed() {
        assert!(validated_web_url("https://example.test/news?one=two#section").is_some());
        assert!(validated_web_url("HTTP://example.test").is_some());
        for invalid in [
            "//example.test/start",
            "https:example.test",
            "https://user:secret@example.test/",
            "https://example.test/a\n",
            "https://\\example.test",
            "file:///tmp/file",
            "mailto:somebody@example.test",
            "javascript:void(0)",
            "data:text/plain,hello",
        ] {
            assert!(validated_web_url(invalid).is_none(), "{invalid}");
        }
    }
}
