use super::{
    page::Page,
    s3::{Expect, Object, Put, Remote, Source},
    store::hash,
    sync::{MemoryFile, Sync},
    *,
};
use std::{
    cell::{Cell, RefCell},
    collections::BTreeMap,
    fs,
    io::Write,
    path::PathBuf,
    time::Duration,
};

struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        let folder =
            std::env::temp_dir().join(format!("inlark-notes-{}", store::random_id().unwrap()));
        fs::create_dir_all(&folder).unwrap();
        Self(folder)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A bucket in memory, with conditional writes as S3 has them.
#[derive(Default)]
struct FakeBucket {
    objects: RefCell<BTreeMap<String, (String, Vec<u8>)>>,
    writes: Cell<usize>,
    /// Runs once, right before the next page is written.
    meanwhile: RefCell<Option<Box<dyn Fn(&FakeBucket)>>>,
    offline_after: Cell<Option<usize>>,
}

impl FakeBucket {
    fn set(&self, key: &str, bytes: &[u8]) -> String {
        self.writes.set(self.writes.get() + 1);
        let etag = format!("v{}", self.writes.get());
        self.objects
            .borrow_mut()
            .insert(key.into(), (etag.clone(), bytes.to_vec()));
        etag
    }
    fn keys(&self, start: &str) -> Vec<String> {
        self.objects
            .borrow()
            .keys()
            .filter(|key| key.starts_with(start))
            .cloned()
            .collect()
    }
    fn reach(&self) -> Result<()> {
        if let Some(left) = self.offline_after.get() {
            if left == 0 {
                return Err(Error::new(ErrorKind::Network, "offline"));
            }
            self.offline_after.set(Some(left - 1));
        }
        Ok(())
    }
}

impl Remote for FakeBucket {
    fn list(&self) -> Result<Vec<Object>> {
        self.reach()?;
        Ok(self
            .objects
            .borrow()
            .iter()
            .map(|(key, (etag, _))| Object {
                key: key.clone(),
                etag: etag.clone(),
            })
            .collect())
    }
    fn get(&self, key: &str, limit: u64, into: &mut dyn Write) -> Result<String> {
        self.reach()?;
        let objects = self.objects.borrow();
        let (etag, bytes) = objects.get(key).ok_or_else(|| Error::other("missing"))?;
        assert!(bytes.len() as u64 <= limit);
        into.write_all(bytes).unwrap();
        Ok(etag.clone())
    }
    fn put(&self, key: &str, _: &str, source: Source, expect: Expect) -> Result<Put> {
        self.reach()?;
        if key.starts_with("pages/") {
            if let Some(meanwhile) = self.meanwhile.take() {
                meanwhile(self);
            }
        }
        let current = self.objects.borrow().get(key).map(|(etag, _)| etag.clone());
        let fine = match expect {
            Expect::Nothing => current.is_none(),
            Expect::Version(etag) => current.as_deref() == Some(etag),
            Expect::Anything => true,
        };
        if !fine {
            return Ok(Put::Changed);
        }
        let bytes = match source {
            Source::Bytes(bytes) => bytes.to_vec(),
            Source::File(path) => fs::read(path).unwrap(),
        };
        Ok(Put::Done(self.set(key, &bytes)))
    }
    fn delete(&self, key: &str) -> Result<()> {
        self.reach()?;
        self.objects.borrow_mut().remove(key);
        Ok(())
    }
}

struct Computer {
    store: Store,
    memory: MemoryFile,
    _folder: Folder,
}

impl Computer {
    fn new() -> Self {
        let folder = Folder::new();
        Self {
            store: Store::new(folder.0.clone()),
            memory: MemoryFile(folder.0.join("sync.json")),
            _folder: folder,
        }
    }
    fn try_sync(&self, bucket: &FakeBucket) -> Result<Outcome> {
        Sync {
            store: &self.store,
            remote: bucket,
            file: &self.memory,
            target: "bucket".into(),
            stopped: &|| false,
            progress: &|_| {},
        }
        .run()
    }
    fn sync(&self, bucket: &FakeBucket) -> Outcome {
        self.try_sync(bucket).unwrap()
    }
    fn add(&self, title: &str, body: &str) -> String {
        self.store
            .create(NewPage {
                title: title.into(),
                body: body.into(),
                ..NewPage::default()
            })
            .unwrap()
            .id
    }
    fn write(&self, id: &str, body: &str) -> SavedPage {
        let open = self.store.read(id).unwrap();
        self.store
            .save(
                id,
                &open.rev,
                PageChange {
                    title: open.page.title,
                    icon: None,
                    body: body.into(),
                },
            )
            .unwrap()
    }
    fn body(&self, id: &str) -> String {
        self.store.read(id).unwrap().body
    }
    fn page(&self, id: &str) -> PageInfo {
        self.store.read(id).unwrap().page
    }
    fn file(&self, name: &str, bytes: &[u8]) -> String {
        let id = self.store.begin(name, bytes.len() as u64).unwrap();
        for part in bytes.chunks(3) {
            self.store.append(&id, part).unwrap();
        }
        self.store.finish(&id).unwrap().file
    }
    /// Everything a person would see, whatever the order.
    fn all(&self) -> BTreeMap<String, String> {
        self.store.hashes().unwrap()
    }
}

fn synced() -> (Computer, Computer, FakeBucket, String) {
    let (one, two, bucket) = (Computer::new(), Computer::new(), FakeBucket::default());
    let id = one.add("Plan", "first");
    one.sync(&bucket);
    two.sync(&bucket);
    (one, two, bucket, id)
}

#[test]
fn a_page_survives_being_written_and_read() {
    let page = Page {
        title: "A \"plan\": é\nnew line".into(),
        icon: Some("🚀".into()),
        parent: Some("abc".into()),
        order: 1536.25,
        starred: true,
        created: "2026-01-01T00:00:00Z".into(),
        updated: "2026-01-02T00:00:00Z".into(),
        deleted: Some("2026-01-03T00:00:00Z".into()),
        extra: vec!["tags: [a, b]".into(), "  - nested".into()],
        body: "\n---\ntitle: not this\n---\n\nText\n".into(),
    };
    assert_eq!(Page::parse(&page.text(), "x"), page);
    let empty = Page::default();
    assert_eq!(Page::parse(&empty.text(), "x"), empty);
}

#[test]
fn reads_markdown_from_elsewhere() {
    let page = Page::parse("# Hello\r\nworld", "From Obsidian");
    assert_eq!(
        (page.title.as_str(), page.body.as_str()),
        ("From Obsidian", "# Hello\nworld")
    );
    let page = Page::parse("---\naliases:\n  - x\n---\nBody", "Note");
    assert_eq!((page.title.as_str(), page.body.as_str()), ("Note", "Body"));
    assert_eq!(page.extra, ["aliases:", "  - x"]);
    // A line at the top is not the start of anything.
    assert_eq!(Page::parse("---\nBody", "Note").body, "---\nBody");
}

#[test]
fn finds_links_files_and_words() {
    let file = format!("{}.png", "a".repeat(40));
    let page = Page {
        body: format!(
            "# Big *plan*\n\n- [ ] See [the \\[draft\\]](b2.md) and [x](my%20page.md)\n\n![cat](../files/{file} \"640\")\n\n\
             [web](https://example.com/a.md) [out](../../x.md) ![bad](../files/../../secret.png)\n\n&nbsp;\n\n`code`"
        ),
        ..Page::default()
    };
    let links = page.links();
    assert_eq!(
        links.pages.into_iter().collect::<Vec<_>>(),
        ["b2", "my page"]
    );
    assert_eq!(links.files.into_iter().collect::<Vec<_>>(), [file]);
    assert_eq!(
        page.plain(),
        "Big plan See the [draft] and x cat web out bad code"
    );
}

#[test]
fn searches_titles_first_and_shows_where_the_words_are() {
    let computer = Computer::new();
    let long = format!("{} The Löwe sleeps tonight", "filler ".repeat(40));
    let text = computer.add("Animals", &long);
    let title = computer.add("Löwe", "nothing");
    let gone = computer.add("Löwe in the trash", "");
    computer.store.trash(&gone).unwrap();
    let found = computer.store.search("LÖWE").unwrap();
    assert_eq!(
        found.iter().map(|m| &m.id).collect::<Vec<_>>(),
        [&title, &text]
    );
    assert!(found[1].snippet.starts_with("…filler") && found[1].snippet.contains("The Löwe"));
    assert_eq!(computer.store.search("animals tonight").unwrap().len(), 1);
    assert!(computer.store.search("animals tiger").unwrap().is_empty());
    assert!(computer.store.search("  ").unwrap().is_empty());
}

#[test]
fn keeps_pages_in_order_and_out_of_loops() {
    let computer = Computer::new();
    let store = &computer.store;
    let [a, b, c] = ["a", "b", "c"].map(|title| computer.add(title, ""));
    let order = |parent: Option<&str>| {
        let mut pages: Vec<_> = store
            .list()
            .unwrap()
            .into_iter()
            .filter(|page| page.parent.as_deref() == parent)
            .collect();
        pages.sort_by(|a, b| a.order.total_cmp(&b.order));
        pages.into_iter().map(|page| page.title).collect::<String>()
    };
    assert_eq!(order(None), "abc");
    store.arrange(&c, None, Some(&a)).unwrap();
    assert_eq!(order(None), "cab");
    // Again and again in the same gap, until there is no number left between the two.
    for turn in 0..130 {
        let moved = if turn % 2 == 0 { &b } else { &c };
        store.arrange(moved, None, Some(&a)).unwrap();
        assert!(order(None).ends_with('a'), "{turn}");
    }
    store.arrange(&b, Some(&a), None).unwrap();
    store.arrange(&c, Some(&b), None).unwrap();
    assert!(store.arrange(&a, Some(&c), None).is_err());
    assert!(store.arrange(&a, Some(&a), None).is_err());
    assert_eq!(
        (order(None), order(Some(&a)), order(Some(&b))),
        ("a".into(), "b".into(), "c".into())
    );
}

#[test]
fn trash_takes_and_brings_back_what_is_inside() {
    let computer = Computer::new();
    let store = &computer.store;
    let [top, middle, low] = ["top", "middle", "low"].map(|title| computer.add(title, ""));
    store.arrange(&middle, Some(&top), None).unwrap();
    store.arrange(&low, Some(&middle), None).unwrap();
    assert!(store.remove(&top).is_err());
    store.trash(&low).unwrap();
    let mut page = Page::parse(&String::from_utf8(store.bytes(&low).unwrap()).unwrap(), "");
    page.deleted = Some("2026-01-01T00:00:00Z".into());
    let before = store.hashes().unwrap()[&low].clone();
    assert!(store
        .replace(&low, Some(&before), page.text().as_bytes())
        .unwrap());
    store.trash(&top).unwrap();
    store.restore(&top).unwrap();
    assert!(computer.page(&middle).deleted.is_none());
    assert!(
        computer.page(&low).deleted.is_some(),
        "it was in the trash before"
    );
    store.trash(&top).unwrap();
    // On its own, a page comes back to the top level.
    store.restore(&middle).unwrap();
    assert_eq!(computer.page(&middle).parent, None);
    store.remove(&top).unwrap();
    assert!(store.read(&top).is_err() && store.read(&middle).is_ok());
}

#[test]
fn saving_never_writes_over_a_version_it_has_not_seen() {
    let computer = Computer::new();
    let id = computer.add("Plan", "one");
    let open = computer.store.read(&id).unwrap();
    computer.write(&id, "two");
    let change = |body: &str| PageChange {
        title: "Plan".into(),
        icon: None,
        body: body.into(),
    };
    let saved = computer.store.save(&id, &open.rev, change("mine")).unwrap();
    assert!(saved.copied && saved.page.id != id);
    assert_eq!(saved.page.title, "Plan (your version)");
    assert_eq!(
        (computer.body(&id), computer.body(&saved.page.id)),
        ("two".into(), "mine".into())
    );
    // A star or a move elsewhere is no reason for a second page.
    let open = computer.store.read(&id).unwrap();
    computer.store.star(&id, true).unwrap();
    let saved = computer
        .store
        .save(&id, &open.rev, change("three"))
        .unwrap();
    assert!(!saved.copied && saved.page.starred);
    // Deleted for good on another computer while it was being written.
    computer.store.trash(&id).unwrap();
    computer.store.remove(&id).unwrap();
    let saved = computer
        .store
        .save(&id, &saved.rev, change("four"))
        .unwrap();
    assert!(saved.copied);
    assert_eq!(computer.body(&saved.page.id), "four");
}

#[test]
fn files_are_named_by_what_is_in_them() {
    let computer = Computer::new();
    let name = computer.file("My cat.PNG", b"a picture");
    assert_eq!(name, format!("{}.png", &hash(b"a picture")[..40]));
    assert_eq!(computer.file("other.png", b"a picture"), name);
    assert_eq!(computer.store.file_bytes(&name).unwrap(), b"a picture");
    assert!(computer.store.begin("run.sh", 1).is_err());
    assert!(computer.store.begin("film.mp4", u64::MAX).is_err());
    for bad in ["../sync.json", "x.png", "/etc/passwd"] {
        assert!(computer.store.file_path(bad).is_err());
    }
    let id = computer.store.begin("film.mp4", 9).unwrap();
    computer.store.cancel(&id);
    assert!(computer.store.append(&id, b"x").is_err());
    assert_eq!(
        fs::read_dir(computer.store.root().join("incoming"))
            .unwrap()
            .count(),
        0
    );
}

#[test]
fn two_computers_end_up_the_same() {
    let (one, two, bucket, id) = synced();
    assert_eq!(two.body(&id), "first");
    two.write(&id, "second");
    let other = two.add("Other", "x");
    two.sync(&bucket);
    let outcome = one.sync(&bucket);
    assert!(outcome.received && outcome.copies.is_empty() && outcome.finished.is_some());
    assert_eq!(one.body(&id), "second");
    one.store.trash(&other).unwrap();
    one.sync(&bucket);
    one.store.remove(&other).unwrap();
    two.sync(&bucket);
    assert!(two.page(&other).deleted.is_some());
    one.sync(&bucket);
    two.sync(&bucket);
    assert!(two.store.read(&other).is_err());
    assert_eq!(one.all(), two.all());
    let writes = bucket.writes.get();
    assert!(!one.sync(&bucket).received && !two.sync(&bucket).received);
    assert_eq!(bucket.writes.get(), writes, "nothing to do writes nothing");
}

#[test]
fn both_versions_stay_when_a_page_changed_in_two_places() {
    let (one, two, bucket, id) = synced();
    one.write(&id, "from one");
    two.write(&id, "from two");
    one.sync(&bucket);
    let outcome = two.sync(&bucket);
    let copy = &outcome.copies[0];
    assert_eq!(copy.id, id);
    assert_eq!(
        (two.body(&id), two.body(&copy.copy)),
        ("from one".into(), "from two".into())
    );
    assert_eq!(two.page(&copy.copy).title, "Plan (your version)");
    one.sync(&bucket);
    assert_eq!(one.all(), two.all());
    assert_eq!(one.all().len(), 2);
    // The same change in both places is not a conflict.
    one.write(&id, "same");
    let bytes = one.store.bytes(&id).unwrap();
    let before = two.all()[&id].clone();
    two.store.replace(&id, Some(&before), &bytes).unwrap();
    one.sync(&bucket);
    assert!(two.sync(&bucket).copies.is_empty());
    assert_eq!(two.all().len(), 2);
}

#[test]
fn writing_wins_over_the_trash() {
    let (one, two, bucket, id) = synced();
    one.store.trash(&id).unwrap();
    one.sync(&bucket);
    two.write(&id, "still needed");
    let copy = two.sync(&bucket).copies[0].copy.clone();
    assert!(two.page(&id).deleted.is_some());
    assert!(two.page(&copy).deleted.is_none());
    assert_eq!(two.body(&copy), "still needed");
}

#[test]
fn a_write_in_between_is_noticed() {
    let (one, _two, bucket, id) = synced();
    one.write(&id, "mine");
    let key = format!("pages/{id}.md");
    *bucket.meanwhile.borrow_mut() = Some(Box::new(move |bucket| {
        bucket.set(&key, b"---\ntitle: Plan\n---\n\ntheirs");
    }));
    let outcome = one.sync(&bucket);
    assert_eq!(outcome.copies.len(), 1);
    assert_eq!(
        (one.body(&id), one.body(&outcome.copies[0].copy)),
        ("theirs".into(), "mine".into())
    );
    assert_eq!(bucket.keys("pages/").len(), 2, "the copy went up as well");
}

#[test]
fn an_emptied_bucket_is_filled_again_and_missing_pages_go_to_the_trash() {
    let (one, two, bucket, id) = synced();
    bucket.objects.borrow_mut().clear();
    one.sync(&bucket);
    assert!(one.page(&id).deleted.is_none());
    assert_eq!(bucket.keys("pages/").len(), 1);
    two.sync(&bucket);
    assert!(two.page(&id).deleted.is_none());
    // Only the page is gone, as when someone tidies up in the bucket by hand.
    bucket
        .objects
        .borrow_mut()
        .remove(&format!("pages/{id}.md"));
    one.sync(&bucket);
    assert!(one.page(&id).deleted.is_some());
    assert_eq!(one.body(&id), "first");
}

#[test]
fn another_bucket_gets_everything_and_deletes_nothing() {
    let (one, _two, _bucket, id) = synced();
    let other = FakeBucket::default();
    other.set("pages/theirs.md", b"---\ntitle: Theirs\n---\n\nx");
    other.set("pages/../../evil.md", b"x");
    other.set("pages/Case.md", b"x");
    other.set("pages/case.md", b"y");
    let sync = Sync {
        target: "other".into(),
        store: &one.store,
        remote: &other,
        file: &one.memory,
        stopped: &|| false,
        progress: &|_| {},
    };
    let outcome = sync.run().unwrap();
    assert!(outcome.problem.unwrap().contains("capital letters"));
    assert_eq!(one.all().len(), 2);
    assert_eq!(one.body("theirs"), "x");
    assert!(other
        .objects
        .borrow()
        .contains_key(&format!("pages/{id}.md")));
}

#[test]
fn files_travel_with_their_pages_and_leave_much_later() {
    let (one, two, bucket, id) = synced();
    let file = one.file("cat.png", b"meow");
    let unused = one.file("dog.png", b"woof");
    one.write(&id, &format!("![cat](../files/{file})"));
    one.sync(&bucket);
    assert_eq!(bucket.keys("files/"), [format!("files/{file}")]);
    two.sync(&bucket);
    assert_eq!(two.store.file_bytes(&file).unwrap(), b"meow");
    assert!(one.store.file_bytes(&unused).is_ok());

    one.write(&id, "no cat");
    one.sync(&bucket);
    assert_eq!(bucket.keys("files/").len(), 1);
    let mut memory = one.memory.read();
    memory.age_unused(Duration::from_secs(31 * 24 * 60 * 60));
    one.memory.save(&memory);
    one.sync(&bucket);
    assert!(bucket.keys("files/").is_empty());
    assert!(one.store.file_bytes(&file).is_err() && one.store.file_bytes(&unused).is_err());

    // Someone who still uses it brings it back.
    two.write(&id, &format!("again ![cat](../files/{file})"));
    two.sync(&bucket);
    assert_eq!(bucket.keys("files/").len(), 1);
    // What is not what its name says never gets in.
    let bad = format!("{}.png", "0".repeat(40));
    bucket.set(&format!("files/{bad}"), b"damaged");
    two.write(&id, &format!("![x](../files/{bad})"));
    assert!(two.sync(&bucket).problem.unwrap().contains("damaged"));
    assert!(two.store.file_bytes(&bad).is_err());
}

#[test]
fn a_lost_connection_anywhere_loses_nothing() {
    for after in 0..14 {
        let (one, two, bucket, id) = synced();
        one.write(&id, "one");
        one.add("New", "n");
        let file = one.file("a.pdf", b"pdf");
        one.add("File", &format!("![a](../files/{file})"));
        two.write(&id, "two");
        two.sync(&bucket);
        bucket.offline_after.set(Some(after));
        let _ = one.try_sync(&bucket);
        bucket.offline_after.set(None);
        one.sync(&bucket);
        two.sync(&bucket);
        one.sync(&bucket);
        assert_eq!(one.all(), two.all(), "after {after}");
        assert_eq!(one.all().len(), 4, "after {after}");
        let bodies: Vec<_> = one.all().keys().map(|id| one.body(id)).collect();
        for text in ["one", "two", "n"] {
            assert_eq!(
                bodies.iter().filter(|body| *body == text).count(),
                1,
                "{text} after {after}"
            );
        }
        assert!(two.store.file_bytes(&file).is_ok());
    }
}

/// Many small steps in an order nobody would think of. Whatever was typed last must still be
/// somewhere, and all computers must agree.
#[test]
fn nothing_typed_is_ever_lost() {
    let mut seed = 7u64;
    let mut next = |below: usize| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) as usize % below
    };
    for _ in 0..6 {
        let bucket = FakeBucket::default();
        let computers = [Computer::new(), Computer::new(), Computer::new()];
        // The last text of each page on each computer that no one has replaced after seeing it.
        let mut typed = 0;
        let mut live: Vec<String> = Vec::new();
        for _ in 0..40 {
            let computer = &computers[next(3)];
            let ids: Vec<_> = computer.all().into_keys().collect();
            match next(6) {
                0 | 1 => {
                    computer.sync(&bucket);
                }
                2 => {
                    typed += 1;
                    computer.add("Page", &format!("text {typed}."));
                    live.push(format!("text {typed}."));
                }
                3 | 4 if !ids.is_empty() => {
                    let id = &ids[next(ids.len())];
                    // Only ever adds, so every text must be found in some page at the end.
                    typed += 1;
                    let body = format!("{} text {typed}.", computer.body(id));
                    computer.write(id, &body);
                    live.push(format!("text {typed}."));
                }
                5 if !ids.is_empty() => {
                    let id = &ids[next(ids.len())];
                    if computer.page(id).deleted.is_some() {
                        computer.store.restore(id).unwrap();
                    } else {
                        computer.store.trash(id).unwrap();
                    }
                }
                _ => {}
            }
        }
        for _ in 0..3 {
            for computer in &computers {
                computer.sync(&bucket);
            }
        }
        let all = computers[0].all();
        assert_eq!(all, computers[1].all());
        assert_eq!(all, computers[2].all());
        let bodies: Vec<_> = all.keys().map(|id| computers[0].body(id)).collect();
        for text in &live {
            assert!(
                bodies.iter().any(|body| body.contains(text)),
                "{text} is gone"
            );
        }
    }
}

#[test]
fn previews_tables_without_their_lines() {
    let page = Page {
        body: "| Item | *Cost* |\n| :-- | --: |\n| Tent<br>big | 5 \\| 6 |\n|  | [map](b2.md) |\n\n- a | b\n"
            .into(),
        ..Page::default()
    };
    assert_eq!(page.plain(), "Item Cost Tent big 5 | 6 map a | b");
    assert!(page.links().pages.contains("b2"));
}
