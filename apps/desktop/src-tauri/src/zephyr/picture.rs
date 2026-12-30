//! Loads the pictures inside Zephyr's texts, where that is allowed.
//!
//! Pictures that are pasted into a text are kept on a server of their own, which is said to accept
//! only the browser session of someone signed in to Jira. No key opens those, so the UI then names
//! the picture and leads to Jira. Whoever wrote the text also chose the address, so a key only
//! goes to the server it is for, and addresses anywhere else are not asked at all.
use super::*;
use base64::engine::general_purpose::STANDARD;

const PICTURE_LIMIT: usize = 20 * 1024 * 1024;
/// Where Zephyr keeps files. These are asked without a key.
const STORES: [&str; 3] = [".cloudfront.net", ".amazonaws.com", ".smartbear.com"];

fn elsewhere() -> Error {
    Error::other("Zephyr only shows this picture in Jira.")
}

fn number(text: &str) -> bool {
    !text.is_empty() && text.len() <= 20 && text.bytes().all(|b| b.is_ascii_digit())
}

/// The id in the addresses Jira has for a file, such as `/secure/attachment/12/login.png`.
fn jira_file(url: &url::Url) -> Option<&str> {
    let parts: Vec<_> = url.path_segments()?.collect();
    let id = match parts.as_slice() {
        ["secure", "attachment" | "thumbnail", id, ..] => id,
        ["rest", "api", _, "attachment", "content" | "thumbnail", id] => id,
        _ => return None,
    };
    number(id).then_some(id)
}

/// The path of a file in Zephyr's API, such as `/testcases/SHOP-T1/attachments/12`.
fn zephyr_file<'u>(url: &'u url::Url, region: Region) -> Option<&'u str> {
    let base = url::Url::parse(region.base()).ok()?;
    let path = url.path().strip_prefix(base.path())?;
    let mut end = path.rsplit('/');
    let known = url.host_str() == base.host_str()
        && end.next().is_some_and(number)
        && end.next() == Some("attachments")
        && !path.contains('%');
    known.then_some(path)
}

impl Client<'_> {
    pub(super) fn picture(&self, src: &str) -> Result<Vec<u8>> {
        let bytes = self.picture_from(src)?;
        if bytes.len() > PICTURE_LIMIT {
            return Err(Error::other("This picture is too large to show here."));
        }
        Ok(bytes)
    }

    fn picture_from(&self, src: &str) -> Result<Vec<u8>> {
        if let Some(data) = src.strip_prefix("data:image/") {
            let (_, data) = data.split_once(";base64,").ok_or_else(elsewhere)?;
            let data: String = data.chars().filter(|c| !c.is_whitespace()).collect();
            return STANDARD.decode(data).map_err(|_| elsewhere());
        }
        let site = url::Url::parse(&format!("https://{}/", self.connection.site))
            .map_err(|_| elsewhere())?;
        let url = site.join(src).map_err(|_| elsewhere())?;
        if url.scheme() != "https" || url.port().is_some() || !url.username().is_empty() {
            return Err(elsewhere());
        }
        if url.host_str() == site.host_str() {
            return self.jira.picture(jira_file(&url).ok_or_else(elsewhere)?);
        }
        let response = if let Some(path) = zephyr_file(&url, self.connection.region) {
            self.send(Request::get(path))?
        } else if url
            .host_str()
            .is_some_and(|host| STORES.iter().any(|store| host.ends_with(store)))
        {
            self.http.open(&url)?
        } else {
            return Err(elsewhere());
        };
        match response.status {
            200 => Ok(response.body),
            500.. => Err(Error::new(
                ErrorKind::Network,
                "Zephyr couldn’t send this picture. Try again.",
            )),
            _ => Err(elsewhere()),
        }
    }
}
