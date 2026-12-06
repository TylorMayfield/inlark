use super::model::*;
use serde_json::Value;
pub fn test_count(value: &Value) -> usize {
    if let Some(suites) = value.get("testResults").and_then(Value::as_array) {
        return suites
            .iter()
            .filter_map(|s| s.get("assertionResults").and_then(Value::as_array))
            .map(Vec::len)
            .sum();
    }
    fn suites(value: &Value) -> usize {
        let own = value
            .get("specs")
            .and_then(Value::as_array)
            .map_or(0, |specs| {
                specs
                    .iter()
                    .filter_map(|s| s.get("tests").and_then(Value::as_array))
                    .map(Vec::len)
                    .sum::<usize>()
            });
        own + value
            .get("suites")
            .and_then(Value::as_array)
            .map_or(0, |children| children.iter().map(suites).sum::<usize>())
    }
    if value.get("suites").is_some() {
        return suites(value);
    }
    value
        .get("diagnostics")
        .and_then(Value::as_array)
        .map_or(0, Vec::len)
}
fn text(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .chars()
        .take(4000)
        .collect()
}
pub fn test_cases(value: &Value) -> Vec<TestCase> {
    let mut rows = Vec::new();
    // Jest and Vitest's JSON reporters share this shape.
    if let Some(suites) = value.get("testResults").and_then(Value::as_array) {
        for suite in suites {
            if let Some(tests) = suite.get("assertionResults").and_then(Value::as_array) {
                for test in tests.iter().take(5000 - rows.len()) {
                    let state = match test.get("status").and_then(Value::as_str) {
                        Some("passed") => "passed",
                        Some("failed") => "failed",
                        _ => "skipped",
                    };
                    let message = test
                        .get("failureMessages")
                        .and_then(Value::as_array)
                        .map(|m| {
                            m.iter()
                                .filter_map(Value::as_str)
                                .collect::<Vec<_>>()
                                .join("\n")
                                .chars()
                                .take(8000)
                                .collect()
                        });
                    rows.push(TestCase {
                        name: text(test, "fullName")
                            .trim()
                            .to_owned()
                            .if_empty(|| text(test, "title")),
                        file: text(suite, "name").replace("/workspace/", ""),
                        suite: text(suite, "name").replace("/workspace/", ""),
                        state: state.into(),
                        duration_ms: test.get("duration").and_then(Value::as_f64),
                        message,
                    });
                }
            }
        }
    }
    fn playwright(suite: &Value, rows: &mut Vec<TestCase>) {
        if rows.len() >= 5000 {
            return;
        }
        if let Some(specs) = suite.get("specs").and_then(Value::as_array) {
            for spec in specs {
                if let Some(tests) = spec.get("tests").and_then(Value::as_array) {
                    for test in tests {
                        if rows.len() >= 5000 {
                            return;
                        }
                        let last = test
                            .get("results")
                            .and_then(Value::as_array)
                            .and_then(|r| r.last());
                        let status = last
                            .and_then(|r| r.get("status"))
                            .and_then(Value::as_str)
                            .unwrap_or("skipped");
                        let expected = test
                            .get("expectedStatus")
                            .and_then(Value::as_str)
                            .unwrap_or("passed");
                        rows.push(TestCase {
                            name: text(spec, "title"),
                            file: text(spec, "file").replace("/workspace/", ""),
                            suite: text(suite, "title"),
                            state: if status == "skipped" {
                                "skipped"
                            } else if status == expected {
                                "passed"
                            } else {
                                "failed"
                            }
                            .into(),
                            duration_ms: last
                                .and_then(|v| v.get("duration"))
                                .and_then(Value::as_f64),
                            message: last
                                .and_then(|r| r.get("error"))
                                .map(|e| text(e, "message")),
                        });
                    }
                }
            }
        }
        if let Some(children) = suite.get("suites").and_then(Value::as_array) {
            for child in children {
                playwright(child, rows);
            }
        }
    }
    if let Some(suites) = value.get("suites").and_then(Value::as_array) {
        for suite in suites {
            playwright(suite, &mut rows);
        }
    }
    if rows.is_empty() {
        if let Some(diagnostics) = value.get("diagnostics").and_then(Value::as_array) {
            for item in diagnostics.iter().take(5000) {
                rows.push(TestCase {
                    name: text(item, "message"),
                    file: text(item, "filePath").if_empty(|| text(item, "file")),
                    suite: text(item, "ruleId"),
                    state: if item.get("severity").and_then(Value::as_str) == Some("error") {
                        "failed"
                    } else {
                        "skipped"
                    }
                    .into(),
                    duration_ms: None,
                    message: Some(text(item, "message")),
                });
            }
        }
    }
    rows
}
trait EmptyString {
    fn if_empty(self, fallback: impl FnOnce() -> String) -> String;
}
impl EmptyString for String {
    fn if_empty(self, fallback: impl FnOnce() -> String) -> String {
        if self.is_empty() {
            fallback()
        } else {
            self
        }
    }
}
pub fn coverage(value: &Value) -> Option<Coverage> {
    fn metric(v: &Value, key: &str) -> Option<Metric> {
        let m = v.get(key)?;
        let total = m.get("total")?.as_u64()?;
        let covered = m.get("covered")?.as_u64()?;
        if covered > total {
            return None;
        }
        Some(Metric {
            total,
            covered,
            pct: if total == 0 {
                100.0
            } else {
                covered as f64 * 100.0 / total as f64
            },
        })
    }
    fn file(name: &str, v: &Value) -> Option<FileCoverage> {
        Some(FileCoverage {
            file: name.replace("/workspace/", ""),
            lines: metric(v, "lines")?,
            statements: metric(v, "statements")?,
            functions: metric(v, "functions")?,
            branches: metric(v, "branches")?,
        })
    }
    let total = file("All files", value.get("total")?)?;
    let mut files = Vec::new();
    for (name, v) in value.as_object()? {
        if name != "total" && files.len() < 5000 {
            if let Some(row) = file(name, v) {
                files.push(row);
            }
        }
    }
    Some(Coverage { total, files })
}
