//! A search as the window describes it, and the same search for SQLite.
use rusqlite::types::Value;
use serde::Deserialize;

const MAX_TERMS: usize = 40;
const MAX_SENDERS: usize = 500;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Field {
    Any,
    From,
    To,
    Subject,
    Body,
    File,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Term {
    field: Field,
    text: String,
    /// Quoted, so the last word must match whole.
    #[serde(default)]
    exact: bool,
}

/// Emails that have one of these, or with `not`, none of them.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Clause {
    any: Vec<Term>,
    #[serde(default)]
    not: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Search {
    #[serde(default)]
    all: Vec<Clause>,
    /// Seconds since 1970.
    after: Option<i64>,
    before: Option<i64>,
    attachment: Option<bool>,
    read: Option<bool>,
    starred: Option<bool>,
    important: Option<bool>,
    /// Leaves out automated mail, except from conversations the user wrote in and these senders.
    people: Option<Vec<String>>,
}

pub(super) struct Compiled {
    /// The FTS5 expression, when the search has words to look for.
    pub words: Option<String>,
    /// Conditions on `mail`, each starting with AND.
    pub filter: String,
    pub values: Vec<Value>,
}

fn term(term: &Term) -> Option<String> {
    // Only letters and digits are indexed. Without any, SQLite would match nothing or everything.
    if !term.text.chars().any(char::is_alphanumeric) {
        return None;
    }
    let text: String = term
        .text
        .chars()
        .map(|c| if c.is_control() || c == '"' { ' ' } else { c })
        .collect();
    let text = text.trim();
    let column = match term.field {
        Field::Any => "",
        Field::From => "sender : ",
        Field::To => "recipients : ",
        Field::Subject => "subject : ",
        Field::Body => "body : ",
        Field::File => "files : ",
    };
    // Half the index begins with any one letter, so a single one only means itself, as in "plan b".
    let last = text
        .rsplit(|c: char| !c.is_alphanumeric())
        .next()
        .unwrap_or("");
    let single = last.len() == 1;
    // Punctuation splits words in the index, and the quotes keep the pieces in order.
    let prefix = if term.exact || single || last.is_empty() {
        ""
    } else {
        " *"
    };
    Some(format!("({column}\"{}\"{prefix})", text))
}

pub(super) fn compile(search: &Search) -> super::Result<Compiled> {
    if search
        .all
        .iter()
        .map(|clause| clause.any.len())
        .sum::<usize>()
        > MAX_TERMS
        || search
            .people
            .as_ref()
            .is_some_and(|people| people.len() > MAX_SENDERS)
    {
        return Err("That search is too long.");
    }
    let mut wanted = Vec::new();
    let mut unwanted = Vec::new();
    for clause in &search.all {
        let terms: Vec<_> = clause.any.iter().filter_map(term).collect();
        if !terms.is_empty() {
            let side = if clause.not {
                &mut unwanted
            } else {
                &mut wanted
            };
            side.push(format!("({})", terms.join(" OR ")));
        }
    }
    let mut filter = String::new();
    let mut values = Vec::new();
    let mut and = |condition: &str, value: Option<Value>| {
        filter.push_str(" AND ");
        filter.push_str(condition);
        values.extend(value);
    };
    let unwanted = unwanted.join(" OR ");
    let words = match (wanted.is_empty(), unwanted.is_empty()) {
        (true, true) => None,
        (false, true) => Some(wanted.join(" AND ")),
        (false, false) => Some(format!("({}) NOT ({unwanted})", wanted.join(" AND "))),
        (true, false) => {
            and(
                "mail.id NOT IN (SELECT rowid FROM words WHERE words MATCH ?)",
                Some(unwanted.into()),
            );
            None
        }
    };
    if let Some(after) = search.after {
        and("mail.id >= ?", Some(super::store::first_id(after).into()));
    }
    if let Some(before) = search.before {
        and("mail.id < ?", Some(super::store::first_id(before).into()));
    }
    for (wanted, column) in [
        (search.attachment, "attachment"),
        (search.read, "seen"),
        (search.starred, "starred"),
        (search.important, "important"),
    ] {
        if let Some(wanted) = wanted {
            and(
                &format!("mail.{column} = ?"),
                Some(i64::from(wanted).into()),
            );
        }
    }
    if let Some(people) = &search.people {
        let marks = vec!["?"; people.len()].join(",");
        filter.push_str(&format!(
            " AND (mail.automated = 0 OR mail.sender IN ({marks}) OR EXISTS \
             (SELECT 1 FROM mail AS own WHERE own.thread = mail.thread AND own.sent = 1))"
        ));
        values.extend(
            people
                .iter()
                .map(|sender| Value::from(sender.to_lowercase())),
        );
    }
    Ok(Compiled {
        words,
        filter,
        values,
    })
}
