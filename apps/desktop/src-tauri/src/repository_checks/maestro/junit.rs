use super::super::model::*;
use quick_xml::{events::Event, Reader};

pub fn parse(bytes: &[u8]) -> Result<Vec<TestCase>> {
    if bytes.len() > 2 * 1024 * 1024 {
        return Err("The Maestro JUnit report is larger than 2 MB.");
    }
    let mut reader = Reader::from_reader(bytes);
    reader.config_mut().trim_text(true);
    let mut result = vec![];
    let mut current: Option<TestCase> = None;
    let mut failure = false;
    loop {
        let event = reader
            .read_event()
            .map_err(|_| "The Maestro JUnit report could not be parsed.")?;
        match event {
            Event::Start(ref e) | Event::Empty(ref e) => {
                let name = e.name();
                let name = name.as_ref();
                if name == "testcase" {
                    if current.is_some() || result.len() >= 2000 {
                        return Err("The Maestro report contains too many or nested test cases.");
                    }
                    let mut test = TestCase {
                        name: String::new(),
                        file: String::new(),
                        suite: String::new(),
                        state: "passed".into(),
                        duration_ms: None,
                        message: None,
                    };
                    for attr in e.attributes() {
                        let attr = attr.map_err(|_| "Invalid Maestro JUnit attributes.")?;
                        let value = attr
                            .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                            .map_err(|_| "Invalid Maestro JUnit text.")?;
                        match attr.key.as_ref() {
                            "name" => test.name = value.chars().take(200).collect(),
                            "classname" => test.suite = value.chars().take(500).collect(),
                            "file" => test.file = value.chars().take(500).collect(),
                            "time" => {
                                test.duration_ms = value
                                    .parse::<f64>()
                                    .ok()
                                    .filter(|v| v.is_finite() && *v >= 0.0)
                                    .map(|v| v * 1000.0)
                            }
                            "status"
                                if matches!(value.as_ref(), "FAILED" | "FAILURE" | "ERROR") =>
                            {
                                test.state = "failed".into()
                            }
                            "status"
                                if matches!(value.as_ref(), "SKIPPED" | "IGNORED" | "BLOCKED") =>
                            {
                                test.state = "skipped".into()
                            }
                            _ => {}
                        }
                    }
                    if test.name.trim().is_empty() {
                        return Err("A Maestro test case has no name.");
                    }
                    if matches!(event, Event::Empty(_)) {
                        result.push(test);
                    } else {
                        current = Some(test);
                    }
                } else if name == "failure" || name == "error" {
                    if let Some(test) = &mut current {
                        test.state = "failed".into();
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == "message" {
                                test.message = Some(
                                    attr.normalized_value(quick_xml::XmlVersion::Implicit1_0)
                                        .map_err(|_| "Invalid Maestro failure text.")?
                                        .chars()
                                        .take(8000)
                                        .collect(),
                                );
                            }
                        }
                    }
                    failure = !matches!(event, Event::Empty(_));
                } else if name == "skipped" {
                    if let Some(test) = &mut current {
                        if test.state != "failed" {
                            test.state = "skipped".into();
                        }
                    }
                }
            }
            Event::End(e) => {
                if e.name().as_ref() == "testcase" {
                    if let Some(test) = current.take() {
                        result.push(test);
                    }
                }
                if matches!(e.name().as_ref(), "failure" | "error") {
                    failure = false;
                }
            }
            Event::Text(e) if failure => {
                if let Some(test) = &mut current {
                    let raw = e.as_ref();
                    let text = quick_xml::escape::unescape(raw)
                        .map_err(|_| "Invalid Maestro failure text.")?;
                    let message = test.message.get_or_insert_with(String::new);
                    if message.len() < 8000 {
                        if !message.is_empty() {
                            message.push('\n');
                        }
                        message.extend(text.chars().take(8000 - message.len()));
                    }
                }
            }
            Event::CData(e) if failure => {
                if let Some(test) = &mut current {
                    test.message = Some(e.as_ref().chars().take(8000).collect());
                }
            }
            Event::GeneralRef(e) if failure => {
                if let Some(test) = &mut current {
                    let raw = format!("&{};", e.as_ref());
                    let value = quick_xml::escape::unescape(&raw)
                        .map_err(|_| "Invalid Maestro failure entity.")?;
                    let message = test.message.get_or_insert_with(String::new);
                    if message.len() < 8000 {
                        message.extend(value.chars().take(8000 - message.len()));
                    }
                }
            }
            Event::DocType(_) => {
                return Err("Maestro reports cannot contain document type declarations.")
            }
            Event::Eof => break,
            _ => {}
        }
    }
    if current.is_some() || result.is_empty() {
        return Err("Maestro produced no complete test cases. Review its output; no passing result was inferred.");
    }
    Ok(result)
}

pub fn bind_files(
    tests: &mut [TestCase],
    files: &[String],
    scripts: &[super::environment::Script],
) {
    for test in tests {
        if files.contains(&test.file) {
            continue;
        }
        let matching: Vec<_> = scripts
            .iter()
            .filter(|script| {
                files.contains(&script.file)
                    && (script.name == test.name
                        || script.name == test.suite
                        || std::path::Path::new(&script.file)
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .is_some_and(|name| name == test.name || name == test.suite))
            })
            .collect();
        test.file = if files.len() == 1 {
            files[0].clone()
        } else if matching.len() == 1 {
            matching[0].file.clone()
        } else {
            String::new()
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imports_passes_failures_skips_and_evidence_without_rewriting_outcomes() {
        let result = parse(br#"<testsuites><testsuite><testcase name="Happy path" time="1.25"/><testcase name="Save &amp; return"><failure message="Expected success">Focus stayed on Save</failure></testcase><testcase name="Offline"><skipped/></testcase></testsuite></testsuites>"#).unwrap();
        assert_eq!(result.len(), 3);
        assert_eq!(result[0].duration_ms, Some(1250.0));
        assert_eq!(result[1].state, "failed");
        assert_eq!(result[1].name, "Save & return");
        assert!(result[1].message.as_ref().unwrap().contains("Focus stayed"));
        assert_eq!(result[2].state, "skipped");
        assert!(parse(b"<testsuite/>").is_err());
        assert!(parse(b"<testcase name='Broken'>").is_err());
        assert!(parse(b"<!DOCTYPE testsuite><testsuite/>").is_err());
    }
}
