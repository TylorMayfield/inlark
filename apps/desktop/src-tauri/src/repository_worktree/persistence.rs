use super::{Checkout, Result};
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{Read, Write},
    path::Path,
};

const MAX_BYTES: u64 = 1024 * 1024;

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Registry {
    checkouts: Vec<Checkout>,
}

pub(super) fn load(file: &Path) -> Result<Vec<Checkout>> {
    let file = match File::open(file) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(_) => return Err("Could not read local repository locations."),
    };
    let mut bytes = vec![];
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Could not read local repository locations.")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("The local repository directory is too large.");
    }
    let registry: Registry = serde_json::from_slice(&bytes)
        .map_err(|_| "The local repository directory could not be read. It was left unchanged.")?;
    let mut ids = std::collections::HashSet::new();
    if registry.checkouts.len() > 100
        || registry.checkouts.iter().any(|checkout| {
            !checkout.repository.valid()
                || !checkout.path.is_absolute()
                || !checkout.git_directory.is_absolute()
                || !ids.insert(&checkout.repository.id)
        })
    {
        return Err("The local repository directory contains invalid data. It was left unchanged.");
    }
    Ok(registry.checkouts)
}

pub(super) fn put(file: &Path, checkout: Checkout) -> Result<()> {
    let mut checkouts = load(file)?;
    checkouts.retain(|item| item.repository.id != checkout.repository.id);
    if checkouts.len() >= 100 {
        return Err("The limit of 100 local repositories has been reached.");
    }
    checkouts.push(checkout);
    let bytes = serde_json::to_vec(&Registry { checkouts })
        .map_err(|_| "Could not encode local repository locations.")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("The local repository directory is too large.");
    }
    let parent = file
        .parent()
        .ok_or("Could not save the repository location.")?;
    std::fs::create_dir_all(parent).map_err(|_| "Could not save the repository location.")?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|_| "Could not save the repository location.")?;
    temp.write_all(&bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| "Could not save the repository location.")?;
    temp.persist(file)
        .map_err(|_| "Could not save the repository location. Previous locations were kept.")?;
    Ok(())
}
