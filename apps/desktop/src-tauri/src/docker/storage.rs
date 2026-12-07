//! Inventory and explicitly selected removals. Never force, prune, or delete attached volumes.
use super::{in_context_using, run, valid_id};
use crate::local_process::Output;
use serde::{Deserialize, Serialize};

// Request only the fields needed here; container commands and volume labels can contain secrets.
const INVENTORY: &str = concat!(
    r#"{"images":[{{range $i, $v := .Images}}{{if $i}},{{end}}{"id":{{json $v.ID}},"repository":{{json $v.Repository}},"tag":{{json $v.Tag}},"size":{{json $v.Size}},"references":{{json $v.Containers}}}{{end}}],"volumes":["#,
    r#"{{range $i, $v := .Volumes}}{{if $i}},{{end}}{"name":{{json $v.Name}},"driver":{{json $v.Driver}},"size":{{json $v.Size}},"references":{{json $v.Links}}}{{end}}]}"#,
);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    id: String,
    name: String,
    size: String,
    containers: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Volume {
    name: String,
    driver: String,
    size: String,
    containers: Option<u64>,
}

#[derive(Debug, Serialize)]
pub struct Resources {
    images: Vec<Image>,
    volumes: Vec<Volume>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ResourceKind {
    Container,
    Image,
    Volume,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    kind: ResourceKind,
    id: String,
}

#[derive(Serialize)]
pub struct Failure {
    target: Target,
    message: &'static str,
}

#[derive(Serialize)]
pub struct RemovalResult {
    removed: Vec<Target>,
    failed: Vec<Failure>,
}

fn valid_volume(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 255
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
}

fn valid_target(target: &Target) -> bool {
    match target.kind {
        ResourceKind::Container => valid_id(&target.id),
        ResourceKind::Image => target.id.strip_prefix("sha256:").is_some_and(valid_id),
        ResourceKind::Volume => valid_volume(&target.id),
    }
}

pub fn resources(context: &str) -> Result<Resources, &'static str> {
    let output = in_context_using(
        &run,
        context,
        &["system", "df", "--verbose", "--format", INVENTORY],
        45,
    )?;
    if !output.success {
        return Err("Couldn’t read Docker storage. Refresh to try again.");
    }
    parse_resources(&output.stdout)
}

fn parse_resources(output: &str) -> Result<Resources, &'static str> {
    #[derive(Deserialize)]
    struct RawImage {
        id: String,
        repository: String,
        tag: String,
        size: String,
        references: String,
    }
    #[derive(Deserialize)]
    struct RawVolume {
        name: String,
        driver: String,
        size: String,
        references: String,
    }
    #[derive(Deserialize)]
    struct Raw {
        images: Vec<RawImage>,
        volumes: Vec<RawVolume>,
    }
    let raw: Raw = serde_json::from_str(output)
        .map_err(|_| "Docker returned unreadable storage information. Refresh to try again.")?;
    if raw.images.len() + raw.volumes.len() > 1_000 {
        return Err("This context has more than 1,000 images and volumes. Manage storage in Docker Desktop.");
    }
    let mut images = Vec::new();
    for item in raw.images {
        if !item.id.strip_prefix("sha256:").is_some_and(valid_id) {
            return Err("Docker returned an invalid image identifier.");
        }
        images.push(Image {
            id: item.id,
            name: if item.repository == "<none>" {
                "Untagged image".to_owned()
            } else {
                format!("{}:{}", item.repository, item.tag)
            },
            size: item.size,
            containers: item.references.parse().ok(),
        });
    }
    let mut volumes = Vec::new();
    for item in raw.volumes {
        if !valid_volume(&item.name) {
            return Err("Docker returned an invalid volume name.");
        }
        volumes.push(Volume {
            name: item.name,
            driver: item.driver,
            size: item.size,
            containers: item.references.parse().ok(),
        });
    }
    Ok(Resources { images, volumes })
}

pub fn remove(context: &str, targets: Vec<Target>) -> Result<RemovalResult, &'static str> {
    remove_using(&run, context, targets)
}

fn remove_using(
    invoke: &impl Fn(&[&str], u64) -> Result<Output, &'static str>,
    context: &str,
    targets: Vec<Target>,
) -> Result<RemovalResult, &'static str> {
    if targets.is_empty() || targets.len() > 2_000 || targets.iter().any(|t| !valid_target(t)) {
        return Err("Choose valid Docker items and try again.");
    }
    let mut result = RemovalResult {
        removed: Vec::new(),
        failed: Vec::new(),
    };
    for target in targets {
        let kind = match target.kind {
            ResourceKind::Container => "container",
            ResourceKind::Image => "image",
            ResourceKind::Volume => "volume",
        };
        // Docker checks current use at deletion time. No --force and no container --volumes.
        match in_context_using(invoke, context, &[kind, "rm", &target.id], 30) {
            Ok(out) if out.success => result.removed.push(target),
            outcome => {
                let message = match outcome {
                    Err(_) => "Deletion couldn’t be confirmed. Refresh to check this item.",
                    _ => match target.kind {
                        ResourceKind::Container => "Docker kept this container. Stop it before deleting, then refresh.",
                        ResourceKind::Image => "Docker kept this image. It may be referenced by a container or have multiple tags. Check it in Docker, then refresh.",
                        ResourceKind::Volume => "Docker kept this volume. It may still be attached to a container. Refresh before trying again.",
                    },
                };
                result.failed.push(Failure { target, message });
            }
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_usage_is_not_treated_as_unused() {
        let data = format!(
            r#"{{"images":[{{"id":"sha256:{}","repository":"node","tag":"24","size":"1GB","references":"N/A"}}],"volumes":[{{"name":"db-data","driver":"local","size":"2GB","references":"0"}}]}}"#,
            "a".repeat(64)
        );
        let result = parse_resources(&data).unwrap();
        assert_eq!(result.images[0].containers, None);
        assert_eq!(result.volumes[0].containers, Some(0));
        assert!(parse_resources(&data[..data.len() - 1]).is_err());
    }

    #[test]
    fn validates_all_targets_before_starting_any_removal() {
        let never = |_: &[&str], _: u64| -> Result<Output, &'static str> { panic!("must not run") };
        for id in ["--all", "../data", "$(whoami)", "", "db data"] {
            assert!(remove_using(
                &never,
                "local",
                vec![Target {
                    kind: ResourceKind::Volume,
                    id: id.into()
                }]
            )
            .is_err());
        }
        assert!(remove_using(
            &never,
            "local",
            vec![
                Target {
                    kind: ResourceKind::Container,
                    id: "a".repeat(64)
                },
                Target {
                    kind: ResourceKind::Image,
                    id: "--force".into()
                },
            ]
        )
        .is_err());
    }

    #[test]
    fn supports_the_combined_container_and_storage_inventory_limit() {
        let fake = |_: &[&str], _: u64| {
            Ok(Output {
                success: true,
                stdout: String::new(),
                stderr: String::new(),
            })
        };
        let targets = (0..2_000)
            .map(|index| Target {
                kind: ResourceKind::Volume,
                id: format!("volume-{index}"),
            })
            .collect();
        assert_eq!(
            remove_using(&fake, "local", targets).unwrap().removed.len(),
            2_000
        );
        let targets = (0..2_001)
            .map(|index| Target {
                kind: ResourceKind::Volume,
                id: format!("volume-{index}"),
            })
            .collect();
        let never = |_: &[&str], _: u64| -> Result<Output, &'static str> { panic!("must not run") };
        assert!(remove_using(&never, "local", targets).is_err());
    }

    #[test]
    fn pins_explicit_removals_and_reports_partial_failures_without_force_or_prune() {
        let calls = std::cell::RefCell::new(Vec::new());
        let fake = |args: &[&str], _: u64| {
            calls.borrow_mut().push(args.join(" "));
            Ok(Output {
                success: args[2] != "volume",
                stdout: String::new(),
                stderr: String::new(),
            })
        };
        let result = remove_using(
            &fake,
            "colima",
            vec![
                Target {
                    kind: ResourceKind::Container,
                    id: "a".repeat(64),
                },
                Target {
                    kind: ResourceKind::Image,
                    id: format!("sha256:{}", "b".repeat(64)),
                },
                Target {
                    kind: ResourceKind::Volume,
                    id: "database".into(),
                },
            ],
        )
        .unwrap();
        assert_eq!(result.removed.len(), 2);
        assert_eq!(result.failed.len(), 1);
        assert!(calls
            .borrow()
            .iter()
            .all(|c| c.starts_with("--context colima ")
                && !c.contains("force")
                && !c.contains("prune")
                && !c.contains("--volumes")));
        assert!(calls.borrow()[2].ends_with("volume rm database"));
    }
}
