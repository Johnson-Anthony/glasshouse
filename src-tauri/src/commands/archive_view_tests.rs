//! An archive as a place: where a path leads, what a listing holds, one
//! entry read into the cache, and extraction through the copy's rules.
//! Every archive is written by the test: `zipped` through the zip writer,
//! `raw_zip` byte by byte for what the writer refuses to make (names that
//! climb out, repeated names, sizes that lie, the encrypted flag).

use super::*;
use crate::commands::copy_items::tests::{answering, answering_by};
use crate::commands::copy_items::Rules;
use crate::commands::fs_ops::copy_path;
use crate::commands::testing::{put, read, s, tree, Scratch};

/// `rel` under `base` one name at a time, so the result has the platform's
/// separator throughout, as the paths the code gives back do.
fn under(base: &Path, rel: &str) -> PathBuf {
    rel.split('/').fold(base.to_path_buf(), |p, name| p.join(name))
}

/// A zip of `entries` (a name ending in `/` is a folder), deflated.
fn zipped(path: &Path, entries: &[(&str, &str)]) {
    let mut z = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
    let opts: zip::write::FileOptions<'_, '_, ()> = zip::write::FileOptions::default();
    for (name, body) in entries {
        if name.ends_with('/') {
            z.add_directory(*name, opts).unwrap();
        } else {
            z.start_file(*name, opts).unwrap();
            z.write_all(body.as_bytes()).unwrap();
        }
    }
    z.finish().unwrap();
}

/// One entry of `raw_zip`, stored (not compressed).
#[derive(Clone, Default)]
struct Raw {
    name: Vec<u8>,
    data: Vec<u8>,
    /// General purpose flags: bit 0 is "encrypted".
    flags: u16,
    /// The uncompressed size to state, when it isn't the data's.
    stated: Option<u32>,
    /// Unix mode bits, type included (0o120777 is a link).
    mode: Option<u32>,
}

fn raw(name: &str, data: &str) -> Raw {
    Raw { name: name.as_bytes().to_vec(), data: data.as_bytes().to_vec(), ..Raw::default() }
}

fn raw_link(name: &str, target: &str) -> Raw {
    Raw { mode: Some(0o120777), ..raw(name, target) }
}

/// A zip written field by field, so its names and sizes can be anything.
fn raw_zip(path: &Path, entries: &[Raw]) {
    let mut out = Vec::new();
    let mut central = Vec::new();
    for e in entries {
        let offset = out.len() as u32;
        let crc = crc32fast::hash(&e.data);
        let len = e.data.len() as u32;
        let stated = e.stated.unwrap_or(len);
        let made_by: u16 = if e.mode.is_some() { (3 << 8) | 30 } else { 20 };
        let sizes = |v: &mut Vec<u8>| {
            v.extend(crc.to_le_bytes());
            v.extend(len.to_le_bytes());
            v.extend(stated.to_le_bytes());
            v.extend((e.name.len() as u16).to_le_bytes());
            v.extend(0u16.to_le_bytes()); // extra
        };
        let head = |v: &mut Vec<u8>| {
            v.extend(20u16.to_le_bytes()); // version needed
            v.extend(e.flags.to_le_bytes());
            v.extend(0u16.to_le_bytes()); // stored
            v.extend(0u16.to_le_bytes()); // time
            v.extend(0x5821u16.to_le_bytes()); // date: 2024-01-01
        };
        out.extend(0x0403_4b50u32.to_le_bytes());
        head(&mut out);
        sizes(&mut out);
        out.extend(&e.name);
        out.extend(&e.data);

        central.extend(0x0201_4b50u32.to_le_bytes());
        central.extend(made_by.to_le_bytes());
        head(&mut central);
        sizes(&mut central);
        central.extend(0u16.to_le_bytes()); // comment
        central.extend(0u16.to_le_bytes()); // disk
        central.extend(0u16.to_le_bytes()); // internal attributes
        central.extend((e.mode.unwrap_or(0) << 16).to_le_bytes());
        central.extend(offset.to_le_bytes());
        central.extend(&e.name);
    }
    let start = out.len() as u32;
    out.extend(&central);
    out.extend(0x0605_4b50u32.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((central.len() as u32).to_le_bytes());
    out.extend(start.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    std::fs::write(path, out).unwrap();
}

fn list(path: &Path) -> Listing {
    list_place(&s(path), true, &Op::untracked()).unwrap()
}

fn names(l: &Listing) -> Vec<String> {
    let mut n: Vec<_> = l.entries.iter().map(|e| if e.kind == "folder" { format!("{}/", e.name) } else { e.name.clone() }).collect();
    n.sort();
    n
}

fn extract(from: &Path, to: &Path, op: &Op) -> Result<Report, AppError> {
    copy_path(&s(from), &s(to), op, Policy::default())
}

#[test]
fn a_path_through_a_zip_file_is_told_from_a_folder_by_the_disk() {
    let d = Scratch::new("av-locate");
    let zip = d.join("photos.zip");
    zipped(&zip, &[("2026/a.txt", "a")]);
    std::fs::create_dir(d.join("folder.zip")).unwrap();
    put(&d.join("folder.zip/real.txt"), "real");

    assert_eq!(locate(&zip), Some(Located { archive: zip.clone(), inner: vec![] }));
    assert_eq!(locate(&zip.join("2026/a.txt")), Some(Located { archive: zip.clone(), inner: vec!["2026".into(), "a.txt".into()] }));
    // `.` and `..` are worked out; climbing above the root isn't inside.
    assert_eq!(locate(&zip.join("2026/./x/../a.txt")).unwrap().inner, ["2026", "a.txt"]);
    assert_eq!(locate(&zip.join("2026/../..")), None);
    assert_eq!(locate_inside(&zip), None);
    // A folder with an archive's name is a folder, and so is what's in it.
    assert_eq!(locate(&d.join("folder.zip")), None);
    assert_eq!(locate(&d.join("folder.zip/real.txt")), None);
    // Nothing there, and no `.zip` name at all.
    assert_eq!(locate(&d.join("gone.zip/x")), None);
    assert_eq!(locate(d.path()), None);
    // The real folder lists as `list_dir` lists it.
    let real = list(&d.join("folder.zip"));
    assert!(real.archive.is_none());
    assert_eq!(names(&real), ["real.txt"]);
}

#[test]
fn only_a_zip_name_is_a_place() {
    assert!(is_zip_name("a.zip") && is_zip_name("A.ZIP") && is_zip_name("x.tar.zip"));
    for other in ["zip", ".zip", "report.docx", "book.epub", "app.jar", "a.apk", "a.tar.gz", "a.7z", "a.zipx", "é.zi"] {
        assert!(!is_zip_name(other), "{other}");
    }
    // A zip under another name stays a file, whatever is asked of it.
    let d = Scratch::new("av-docx");
    let docx = d.join("report.docx");
    zipped(&docx, &[("word/document.xml", "<w/>")]);
    assert_eq!(locate(&docx.join("word")), None);
    assert!(list_place(&s(&docx), true, &Op::untracked()).is_err());
    assert_eq!(place_kind(s(&docx), true), Some("file"));
}

#[test]
fn a_listing_has_the_folder_s_entries_and_the_folders_only_names_imply() {
    let d = Scratch::new("av-list");
    let zip = d.join("a.zip");
    zipped(&zip, &[("top.txt", "top"), ("docs/a.md", "# a"), ("docs/deep/b.rs", "fn b() {}"), ("empty/", ""), (".hidden", "h")]);

    let root = list(&zip);
    let info = root.archive.as_ref().unwrap();
    assert_eq!((info.file.as_str(), info.inner.as_str(), info.left_out, info.duplicates, info.encrypted), (s(&zip).as_str(), "", 0, false, 0));
    assert_eq!(names(&root), [".hidden", "docs/", "empty/", "top.txt"]);
    let top = root.entries.iter().find(|e| e.name == "top.txt").unwrap();
    assert_eq!((top.path.as_str(), top.kind.as_str(), top.size, top.ext.as_str()), (s(&zip.join("top.txt")).as_str(), "text", 3, "txt"));
    assert!(top.modified_ms > 0 && !top.is_symlink && top.git.is_none() && !top.cloud);

    // `docs` and `docs/deep` have no entry of their own.
    let docs = list(&zip.join("docs"));
    assert_eq!(docs.archive.as_ref().unwrap().inner, "docs");
    assert_eq!(names(&docs), ["a.md", "deep/"]);
    assert_eq!(docs.entries.iter().find(|e| e.name == "deep").unwrap().path, s(&under(&zip, "docs/deep")));
    assert_eq!(names(&list(&zip.join("docs/deep"))), ["b.rs"]);
    assert_eq!(names(&list(&zip.join("empty"))), [] as [&str; 0]);

    // Hidden names follow the platform: dot names on unix only.
    let shown = list_place(&s(&zip), false, &Op::untracked()).unwrap();
    assert_eq!(names(&shown).contains(&".hidden".to_string()), cfg!(windows));

    // A file isn't a folder, and what isn't there isn't.
    assert_eq!(list_place(&s(&zip.join("top.txt")), true, &Op::untracked()).unwrap_err().kind, Kind::NotAFolder);
    assert_eq!(list_place(&s(&zip.join("nope")), true, &Op::untracked()).unwrap_err().kind, Kind::NotFound);
}

#[test]
fn going_between_folders_reads_the_archive_once_until_it_changes() {
    let d = Scratch::new("av-cache");
    let zip = d.join("a.zip");
    zipped(&zip, &[("one/a.txt", "a"), ("two/b.txt", "b")]);
    let first = index_of(&zip, &Op::untracked()).unwrap();
    list(&zip.join("one"));
    list(&zip.join("two"));
    assert!(Arc::ptr_eq(&first, &index_of(&zip, &Op::untracked()).unwrap()), "the index was read again");

    // Another archive under the same name: read again, and the old rows are gone.
    zipped(&zip, &[("three/c.txt", "longer than before")]);
    assert_eq!(names(&list(&zip)), ["three/"]);
    assert!(!Arc::ptr_eq(&first, &index_of(&zip, &Op::untracked()).unwrap()));
}

#[test]
fn a_hundred_thousand_entries_list_and_navigate() {
    let d = Scratch::new("av-100k");
    let zip = d.join("big.zip");
    let mut z = zip::ZipWriter::new(std::io::BufWriter::new(std::fs::File::create(&zip).unwrap()));
    let opts: zip::write::FileOptions<'_, '_, ()> = zip::write::FileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for i in 0..100_000 {
        z.start_file(format!("dir{:03}/sub{}/file{i:06}.txt", i % 200, i % 7), opts).unwrap();
    }
    z.finish().unwrap().flush().unwrap();

    let began = std::time::Instant::now();
    let root = list(&zip);
    let first = began.elapsed();
    assert_eq!(root.entries.len(), 200);
    let began = std::time::Instant::now();
    for i in 0..200 {
        assert_eq!(list(&zip.join(format!("dir{i:03}"))).entries.len(), 7);
    }
    let folders = began.elapsed();
    let ix = index_of(&zip, &Op::untracked()).unwrap();
    assert_eq!((ix.files, ix.folders), (100_000, 200 + 200 * 7));
    eprintln!("100,000 entries: first listing {first:?}, then 200 folders in {folders:?} ({} bytes of archive)", std::fs::metadata(&zip).unwrap().len());
    // Generous: an unoptimized test build on a busy machine.
    assert!(first.as_secs() < 20, "first listing took {first:?}");
    assert!(folders.as_millis() < 2000, "200 folder listings took {folders:?}");
}

#[test]
fn listing_a_large_archive_can_be_cancelled() {
    let d = Scratch::new("av-cancel");
    let zip = d.join("a.zip");
    zipped(&zip, &[("a.txt", "a")]);
    let reg = OpRegistry::default();
    let op = reg.start_with(Some("list".into()), std::time::Duration::ZERO, |_| {});
    op.cancel();
    assert_eq!(list_place(&s(&zip), true, &op).unwrap_err().kind, Kind::Cancelled);
    // Nothing half-read was kept.
    assert_eq!(names(&list(&zip)), ["a.txt"]);
}

#[test]
fn names_that_could_lead_out_are_never_listed_or_written() {
    let d = Scratch::new("av-hostile");
    let zip = d.join("inner/evil.zip");
    std::fs::create_dir_all(zip.parent().unwrap()).unwrap();
    raw_zip(&zip, &[
        raw("ok/fine.txt", "fine"),
        raw("../climb.txt", "x"),
        raw("ok/../../climb2.txt", "x"),
        raw("/abs.txt", "x"),
        raw("\\rooted.txt", "x"),
        raw("C:\\Windows\\drive.txt", "x"),
        raw("C:relative.txt", "x"),
        Raw { name: b"nul\0byte.txt".to_vec(), data: b"x".to_vec(), ..Raw::default() },
        raw("back\\slash.txt", "kept"),
    ]);
    let root = list(&zip);
    assert_eq!(root.archive.as_ref().unwrap().left_out, 7);
    if cfg!(windows) {
        // `\` separates names there.
        assert_eq!(names(&root), ["back/", "ok/"]);
    } else {
        assert_eq!(names(&root), ["back\\slash.txt", "ok/"]);
    }
    // Asking for one by its name finds nothing.
    for path in ["../climb.txt", "climb.txt", "abs.txt", "C:relative.txt"] {
        assert!(read_entry(&s(&zip.join(path)), &Op::untracked()).is_err(), "{path}");
    }
    // Extracting everything writes only what's listed, all of it inside.
    let out = d.join("inner/out");
    std::fs::create_dir(&out).unwrap();
    for e in &root.entries {
        assert!(extract(Path::new(&e.path), &out.join(&e.name), &Op::untracked()).unwrap().done);
    }
    assert_eq!(read(&out.join("ok/fine.txt")), "fine");
    let mut outside = tree(d.path());
    outside.retain(|p| !p.starts_with("inner/out/"));
    assert_eq!(outside, ["inner/", "inner/evil.zip"]);
}

#[test]
fn backslashes_separate_names_on_windows_only() {
    let parts = |name, win| safe_parts(name, win);
    assert_eq!(parts("a\\b.txt", true), Some(vec!["a".to_string(), "b.txt".to_string()]));
    assert_eq!(parts("a\\b.txt", false), Some(vec!["a\\b.txt".to_string()]));
    assert_eq!(parts("a\\..\\b", true), None);
    assert_eq!(parts("..\\b", true), None);
    assert_eq!(parts("a//./b/", false), Some(vec!["a".to_string(), "b".to_string()]));
    for bad in ["", "/", "./", "/x", "\\x", "c:x", "Z:\\x", "a/../b", "..", "a\0b"] {
        assert_eq!(parts(bad, false), None, "{bad:?}");
        assert_eq!(parts(bad, true), None, "{bad:?}");
    }
}

#[test]
fn names_in_an_old_code_page_and_invalid_utf8_get_one_stable_name() {
    let d = Scratch::new("av-names");
    let zip = d.join("old.zip");
    raw_zip(&zip, &[
        // Code page 437: 0x82 is é. Not valid UTF-8.
        Raw { name: b"caf\x82.txt".to_vec(), data: b"coffee".to_vec(), ..Raw::default() },
        Raw { name: b"\xff\xfe.bin".to_vec(), data: b"odd".to_vec(), ..Raw::default() },
        raw("ünï.txt", "utf8"),
    ]);
    let once = names(&list(&zip));
    assert_eq!(once.len(), 3);
    assert!(once.contains(&"café.txt".to_string()) && once.contains(&"ünï.txt".to_string()), "{once:?}");
    // The same names on a second reading (another process, a Redo). Only
    // this archive's index is forgotten: the cache is shared with the tests
    // running beside this one, and clearing all of it made
    // `going_between_folders_reads_the_archive_once_until_it_changes` read
    // its archive again now and then.
    lock(&CACHE).retain(|(p, _)| p != &zip);
    assert_eq!(names(&list(&zip)), once);
    let out = d.join("out.txt");
    assert!(extract(&zip.join("café.txt"), &out, &Op::untracked()).unwrap().done);
    assert_eq!(read(&out), "coffee");
}

#[test]
fn a_repeated_name_keeps_one_entry_and_says_so() {
    let d = Scratch::new("av-dup");
    let zip = d.join("dup.zip");
    raw_zip(&zip, &[raw("a.txt", "first"), raw("a.txt", "second"), raw("d", "a file"), raw("d/under.txt", "x"), raw("plain.txt", "p")]);
    let root = list(&zip);
    assert!(root.archive.as_ref().unwrap().duplicates);
    assert_eq!(names(&root), ["a.txt", "d", "plain.txt"]);
    let out = d.join("a.txt");
    assert!(extract(&zip.join("a.txt"), &out, &Op::untracked()).unwrap().done);
    assert!(["first", "second"].contains(&read(&out).as_str()));
    // No repeats: nothing to say.
    zipped(&zip, &[("a.txt", "a")]);
    assert!(!list(&zip).archive.unwrap().duplicates);
}

#[test]
fn an_encrypted_entry_is_listed_and_says_it_needs_a_password() {
    let d = Scratch::new("av-enc");
    let zip = d.join("locked.zip");
    raw_zip(&zip, &[raw("box/open.txt", "open"), Raw { flags: 1, ..raw("box/secret.txt", "????") }]);
    assert_eq!(list(&zip).archive.unwrap().encrypted, 1);
    assert_eq!(names(&list(&zip.join("box"))), ["open.txt", "secret.txt"]);

    let err = read_entry(&s(&zip.join("box/secret.txt")), &Op::untracked()).unwrap_err();
    assert!(err.message.contains("protected with a password"), "{}", err.message);

    // In a folder it's one entry to ask about; the rest comes out.
    let (_reg, op, asked) = answering("enc", &["skip"]);
    let report = extract(&zip.join("box"), &d.join("box"), &op).unwrap();
    assert!(report.done);
    assert_eq!(report.skipped.len(), 1);
    assert_eq!(report.skipped[0].path, s(&under(&zip, "box/secret.txt")));
    let asked = lock(&asked).clone();
    assert_eq!(asked[0]["kind"], "error");
    assert_eq!(asked[0]["canFollow"], false);
    assert!(asked[0]["detail"].as_str().unwrap().contains("password"), "{}", asked[0]);
    assert_eq!(tree(&d.join("box")), ["open.txt"]);

    // Picked by itself, and with no one to ask, it's the item's own error.
    let err = extract(&zip.join("box/secret.txt"), &d.join("secret.txt"), &Op::untracked()).unwrap_err();
    assert!(err.detail.contains("password"), "{}", err.detail);
    assert!(!d.join("secret.txt").exists());
}

#[test]
fn an_entry_that_holds_more_than_it_states_is_refused() {
    let d = Scratch::new("av-lie");
    let zip = d.join("lie.zip");
    let big = "x".repeat(100_000);
    raw_zip(&zip, &[Raw { stated: Some(10), ..raw("small.txt", &big) }, raw("honest.txt", "ok")]);
    assert_eq!(list(&zip).entries.iter().find(|e| e.name == "small.txt").unwrap().size, 10);

    // The zip reader notices a stored entry itself; `write_entry`'s own
    // count is the net under it (the deflated one below).
    let lies = |detail: &str| detail.contains("larger than its declared") || detail.contains("more data than the archive says");
    let err = read_entry(&s(&zip.join("small.txt")), &Op::untracked()).unwrap_err();
    assert!(lies(&err.detail), "{}", err.detail);
    let out = d.join("small.txt");
    let err = extract(&zip.join("small.txt"), &out, &Op::untracked()).unwrap_err();
    assert!(lies(&err.detail), "{}", err.detail);
    assert!(!out.exists(), "a partial file was left");
    // Nothing of it stays in the cache either.
    assert!(read_entry(&s(&zip.join("honest.txt")), &Op::untracked()).is_ok());

    // The same through the zip writer's deflate, with the stated size
    // patched down in both headers.
    let deflated = d.join("deflate.zip");
    zipped(&deflated, &[("zeros.bin", &"\0".repeat(1 << 20))]);
    let mut bytes = std::fs::read(&deflated).unwrap();
    for (magic, at) in [(b"PK\x03\x04", 22usize), (b"PK\x01\x02", 24)] {
        let pos = bytes.windows(4).position(|w| w == magic).unwrap();
        bytes[pos + at..pos + at + 4].copy_from_slice(&100u32.to_le_bytes());
    }
    std::fs::write(&deflated, bytes).unwrap();
    assert!(read_entry(&s(&deflated.join("zeros.bin")), &Op::untracked()).is_err());
    assert!(extract(&deflated.join("zeros.bin"), &d.join("zeros.bin"), &Op::untracked()).is_err());
    assert!(!d.join("zeros.bin").exists());
}

#[test]
fn one_entry_is_copied_to_the_cache_within_the_cap() {
    let d = Scratch::new("av-read");
    let zip = d.join("a.zip");
    zipped(&zip, &[("docs/note.txt", "hello"), ("docs/other.txt", "other")]);
    let copy = read_entry(&s(&zip.join("docs/note.txt")), &Op::untracked()).unwrap();
    assert_eq!(read(&copy), "hello");
    assert_eq!(copy.file_name().unwrap(), "note.txt");
    // In the cache, never beside the archive.
    assert!(copy.starts_with(std::env::temp_dir().join("glasshouse-test-archive-open")), "{}", copy.display());
    assert_eq!(tree(d.path()), ["a.zip"]);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&copy).unwrap().permissions().mode() & 0o777, 0o400, "the copy is read-only");
        let folder = copy.parent().unwrap().parent().unwrap();
        assert_eq!(std::fs::metadata(folder).unwrap().permissions().mode() & 0o777, 0o700, "the cache folder is private");
        assert!(folder.join(".lock").is_file());
    }
    // Asked again, it's the same copy; another entry is another file.
    assert_eq!(read_entry(&s(&zip.join("docs/note.txt")), &Op::untracked()).unwrap(), copy);
    assert_ne!(read_entry(&s(&zip.join("docs/other.txt")), &Op::untracked()).unwrap(), copy);
    // A folder comes whole (a drag out).
    let folder = read_entry(&s(&zip.join("docs")), &Op::untracked()).unwrap();
    assert_eq!(tree(&folder), ["note.txt", "other.txt"]);

    // Over the cap by what it states: refused before anything is read.
    let big = d.join("big.zip");
    raw_zip(&big, &[Raw { stated: Some(300 * 1024 * 1024), ..raw("huge.bin", "tiny") }]);
    let err = read_entry(&s(&big.join("huge.bin")), &Op::untracked()).unwrap_err();
    assert_eq!(err.kind, Kind::TooLarge);
    assert!(err.message.contains("300 MB") && err.message.contains("256 MB") && err.message.contains("Extract"), "{}", err.message);
}

#[test]
fn only_the_cache_folders_of_processes_that_are_gone_are_swept() {
    let d = Scratch::new("av-sweep");
    let root = d.join("archive-open");
    // A running glasshouse's folder: it holds its lock.
    let live = new_cache_dir(&root).unwrap();
    put(&live.path.join("0/opened.txt"), "in use by an app");
    // One whose process is gone: the lock file is there, unlocked.
    let dead = root.join("99999-0");
    put(&dead.join(".lock"), "");
    put(&dead.join("3/left.txt"), "left behind");
    // A new one with no lock file yet is left alone.
    let fresh = root.join("12345-0");
    put(&fresh.join("0/x.txt"), "x");

    sweep(&root);
    assert!(live.path.join("0/opened.txt").is_file(), "a live process's cache was removed");
    assert!(!dead.exists(), "a dead process's cache stayed");
    assert!(fresh.exists());
}

#[cfg(unix)]
#[test]
fn links_are_made_last_and_only_inside_what_is_extracted() {
    let d = Scratch::new("av-links");
    let zip = d.join("links.zip");
    raw_zip(&zip, &[
        raw("pkg/real.txt", "real"),
        raw_link("pkg/in", "real.txt"),
        raw_link("pkg/sub/up", "../real.txt"),
        raw_link("pkg/out", "../../outside.txt"),
        raw_link("pkg/abs", "/etc/passwd"),
        raw_link("pkg/sneaky", "sub/../../x"),
    ]);
    put(&d.join("outside.txt"), "secret");
    let l = list(&zip.join("pkg"));
    assert!(l.entries.iter().find(|e| e.name == "in").unwrap().is_symlink);

    // Three links lead out: each is asked about, with nothing to copy in its place.
    let (_reg, op, asked) = answering("links", &["skip", "skip-all"]);
    let dst = d.join("out/pkg");
    std::fs::create_dir(d.join("out")).unwrap();
    let report = extract(&zip.join("pkg"), &dst, &op).unwrap();
    assert!(report.done);
    let asked = lock(&asked).clone();
    assert_eq!(asked.len(), 2, "{asked:?}");
    assert!(asked.iter().all(|q| q["kind"] == "link" && q["canFollow"] == false));
    assert!(asked[0]["detail"].as_str().unwrap().contains("outside the archive"), "{}", asked[0]);
    assert_eq!(report.skipped.len(), 3);
    assert_eq!(std::fs::read_link(dst.join("in")).unwrap(), Path::new("real.txt"));
    assert_eq!(read(&dst.join("sub/up")), "real");
    for gone in ["out", "abs", "sneaky"] {
        assert!(std::fs::symlink_metadata(dst.join(gone)).is_err(), "{gone} was made");
    }

    // With no one to ask the extraction fails on the link and leaves nothing.
    let err = extract(&zip.join("pkg"), &d.join("out/again"), &Op::untracked()).unwrap_err();
    assert!(err.detail.contains("outside the archive"), "{}", err.detail);
    assert!(!d.join("out/again").exists());

    // A link picked by itself points out of where it lands: asked, then not made.
    let (_reg, op, asked) = answering("link1", &["skip"]);
    let report = extract(&zip.join("pkg/out"), &d.join("out/lone"), &op).unwrap();
    assert!(!report.done);
    assert_eq!(lock(&asked).len(), 1);
    assert!(std::fs::symlink_metadata(d.join("out/lone")).is_err());
    // A link's own contents can't be read as a file.
    assert!(read_entry(&s(&zip.join("pkg/in")), &Op::untracked()).is_err());
}

#[test]
fn a_drive_with_windows_names_and_no_links_asks_as_a_copy_does() {
    let d = Scratch::new("av-fat");
    let zip = d.join("mixed.zip");
    raw_zip(&zip, &[raw("m/ok.txt", "ok"), raw("m/bad:name.txt", "bad"), raw("m/trailing.", "dot"), raw_link("m/link", "ok.txt")]);
    let fat = Rules { win_names: true, no_links: true };
    let (_reg, op, asked) = answering_by("fat", |q| if q["kind"] == "name" { "skip-all" } else { "skip" }.to_string());
    let (from, to) = (s(&zip.join("m")), s(&d.join("m")));
    let mut items = Items::with_rules(&op, Action::Copy, Path::new(&to), Policy::default(), fat);
    let at = locate_inside(Path::new(&from)).unwrap();
    assert!(extract_as(&from, &at, &to, &mut items).unwrap());
    let report = items.report(true);
    let asked = lock(&asked).clone();
    let kinds: Vec<_> = asked.iter().map(|q| q["kind"].as_str().unwrap().to_string()).collect();
    assert_eq!(kinds, ["name", "link"], "one question per kind after skip-all");
    assert_eq!(asked[1]["noLinks"], true);
    assert_eq!(report.skipped.len(), 3);
    assert_eq!(tree(&d.join("m")), ["ok.txt"]);

    // Redo passes the skipped entries by path and is asked nothing.
    let (_reg, op, asked) = answering("redo", &[]);
    let policy = Policy { paths: report.skipped.iter().map(|k| k.path.clone()).collect(), ..Policy::default() };
    let to = s(&d.join("m2"));
    let mut items = Items::with_rules(&op, Action::Copy, Path::new(&to), policy, fat);
    assert!(extract_as(&from, &at, &to, &mut items).unwrap());
    assert!(lock(&asked).is_empty());
    assert_eq!(tree(&d.join("m2")), ["ok.txt"]);
}

#[test]
fn a_copy_from_an_archive_never_replaces_and_cleans_up_when_cancelled() {
    let d = Scratch::new("av-copy");
    let zip = d.join("a.zip");
    zipped(&zip, &[("pkg/a.txt", "a"), ("pkg/deep/b.txt", "b"), ("top.txt", "top")]);
    // A taken name is the copy's own "already exists".
    put(&d.join("top.txt"), "mine");
    let err = extract(&zip.join("top.txt"), &d.join("top.txt"), &Op::untracked()).unwrap_err();
    assert_eq!(err.kind, Kind::Exists);
    assert_eq!(read(&d.join("top.txt")), "mine");
    std::fs::create_dir(d.join("pkg")).unwrap();
    assert_eq!(extract(&zip.join("pkg"), &d.join("pkg"), &Op::untracked()).unwrap_err().kind, Kind::Exists);

    let report = extract(&zip.join("pkg"), &d.join("copy"), &Op::untracked()).unwrap();
    assert!(report.done && report.skipped.is_empty() && report.followed == 0);
    assert_eq!(tree(&d.join("copy")), ["a.txt", "deep/", "deep/b.txt"]);

    let reg = OpRegistry::default();
    let op = reg.start_with(Some("x".into()), std::time::Duration::ZERO, |_| {});
    // Warm the index first, so the cancel is met by the extraction.
    index_of(&zip, &Op::untracked()).unwrap();
    op.cancel();
    assert_eq!(extract(&zip.join("pkg"), &d.join("cancelled"), &op).unwrap_err().kind, Kind::Cancelled);
    assert!(!d.join("cancelled").exists());

    // An entry that's gone from the archive says so.
    assert!(extract(&zip.join("pkg/nope.txt"), &d.join("nope.txt"), &Op::untracked()).unwrap_err().message.contains("isn't in the archive"));
}

#[test]
fn nothing_writes_through_an_archive_path() {
    let d = Scratch::new("av-ro");
    let zip = d.join("a.zip");
    zipped(&zip, &[("docs/a.txt", "a")]);
    let before = std::fs::read(&zip).unwrap();
    let inside = zip.join("docs/new.txt");
    // The OS refuses each; the sentence says why.
    let e = std::fs::write(&inside, "x").unwrap_err();
    let err = AppError::io(Action::Create, &inside, &e);
    assert_eq!(err.kind, Kind::ReadOnly);
    assert_eq!(err.message, "Couldn't create “new.txt” because it's inside the archive “a.zip”, and archives are read-only.");
    let e = std::fs::create_dir(zip.join("folder")).unwrap_err();
    assert!(AppError::io(Action::Create, zip.join("folder"), &e).message.contains("archives are read-only"));
    let e = std::fs::remove_file(zip.join("docs/a.txt")).unwrap_err();
    assert!(AppError::io(Action::Delete, zip.join("docs/a.txt"), &e).message.contains("archives are read-only"));
    let e = std::fs::rename(zip.join("docs/a.txt"), zip.join("docs/b.txt")).unwrap_err();
    assert!(AppError::io(Action::Rename, zip.join("docs/a.txt"), &e).message.contains("archives are read-only"));
    // A copy into one, and a move out of one.
    put(&d.join("x.txt"), "x");
    let err = copy_path(&s(&d.join("x.txt")), &s(&zip.join("docs/x.txt")), &Op::untracked(), Policy::default()).unwrap_err();
    assert!(err.message.contains("archives are read-only"), "{}", err.message);
    assert_eq!(std::fs::read(&zip).unwrap(), before);
    // Reading something that isn't there keeps its own sentence.
    let e: std::io::Error = std::io::ErrorKind::NotFound.into();
    assert!(!AppError::io(Action::Open, zip.join("docs/nope"), &e).message.contains("read-only"));
    assert!(!AppError::io(Action::Create, d.join("plain/new.txt"), &e).message.contains("archive"));
}

#[test]
fn an_archive_inside_an_archive_is_a_file() {
    let d = Scratch::new("av-nested");
    let inner = d.join("inner.zip");
    zipped(&inner, &[("deep.txt", "deep")]);
    let outer = d.join("outer.zip");
    let mut z = zip::ZipWriter::new(std::fs::File::create(&outer).unwrap());
    let opts: zip::write::FileOptions<'_, '_, ()> = zip::write::FileOptions::default();
    z.start_file("box/inner.zip", opts).unwrap();
    z.write_all(&std::fs::read(&inner).unwrap()).unwrap();
    z.finish().unwrap();

    let row = list(&outer.join("box")).entries.remove(0);
    assert_eq!((row.name.as_str(), row.kind.as_str()), ("inner.zip", "archive"));
    let at = locate(&outer.join("box/inner.zip/deep.txt")).unwrap();
    assert_eq!((at.archive, at.inner.len()), (outer.clone(), 3));
    assert_eq!(place_kind(s(&outer.join("box/inner.zip")), true), Some("file"));
    assert_eq!(place_kind(s(&outer.join("box/inner.zip/deep.txt")), true), None);
    assert!(list_place(&s(&outer.join("box/inner.zip")), true, &Op::untracked()).is_err());
    // Extracted, it's an archive like any other.
    let out = d.join("out.zip");
    assert!(extract(&outer.join("box/inner.zip"), &out, &Op::untracked()).unwrap().done);
    assert_eq!(names(&list(&out)), ["deep.txt"]);
}

#[test]
fn place_kind_measure_and_the_name_search_go_by_the_index() {
    let d = Scratch::new("av-kind");
    let zip = d.join("a.zip");
    zipped(&zip, &[("docs/Readme.md", "12345"), ("docs/deep/readme-old.md", "123"), ("top.txt", "1")]);
    assert_eq!(place_kind(s(&zip), false), Some("folder"));
    assert_eq!(place_kind(s(&zip.join("docs")), false), Some("folder"));
    assert_eq!(place_kind(s(&zip.join("docs/Readme.md")), false), Some("file"));
    assert_eq!(place_kind(s(&zip.join("docs/nope")), false), None);
    assert_eq!(place_kind(s(d.path()), false), Some("folder"));
    assert_eq!(place_kind(s(&d.join("nope")), false), None);

    assert_eq!(entry_is_dir(&zip.join("docs")), Some(true));
    assert_eq!(entry_is_dir(&zip.join("top.txt")), Some(false));
    assert_eq!(entry_is_dir(&zip.join("nope")), None);
    assert_eq!(entry_is_dir(&zip), None);
    assert_eq!(entry_is_dir(d.path()), None);

    let all = archive_measure(vec![s(&zip)]).unwrap();
    assert_eq!(all, Measure { files: 3, folders: 2, bytes: 9 });
    let some = archive_measure(vec![s(&zip.join("docs/deep")), s(&zip.join("top.txt")), s(&d.join("not-in-one.txt"))]).unwrap();
    assert_eq!(some, Measure { files: 2, folders: 1, bytes: 4 });

    let mut found = search_names(&s(&zip), "readme", 50, &Op::untracked()).unwrap().unwrap();
    found.sort();
    assert_eq!(found, [s(&under(&zip, "docs/Readme.md")), s(&under(&zip, "docs/deep/readme-old.md"))]);
    assert_eq!(search_names(&s(&zip.join("docs/deep")), "readme", 50, &Op::untracked()).unwrap().unwrap().len(), 1);
    assert_eq!(search_names(&s(&zip), "e", 1, &Op::untracked()).unwrap().unwrap().len(), 1);
    assert!(search_names(&s(d.path()), "readme", 50, &Op::untracked()).is_none());
}

#[test]
fn the_summary_names_the_type_from_the_content_and_what_is_inside() {
    let d = Scratch::new("av-summary");
    let zip = d.join("a.zip");
    let many: Vec<(String, &str)> = (0..15).map(|i| (format!("f{i:02}.txt"), "x")).collect();
    let mut entries: Vec<(&str, &str)> = many.iter().map(|(n, b)| (n.as_str(), *b)).collect();
    entries.insert(0, ("docs/a.md", "abc"));
    zipped(&zip, &entries);
    let sum = archive_summary(s(&zip)).unwrap();
    assert_eq!((sum.mime, sum.listed, sum.files, sum.folders, sum.size), (Some("application/zip"), true, 16, 1, 18));
    assert_eq!(sum.first.len(), 12);
    assert_eq!((sum.first[0].as_str(), sum.first[1].as_str(), sum.more), ("docs/", "f00.txt", 4));

    // Other archives are named by their first bytes, and not looked into.
    put(&d.join("a.tar.gz"), "");
    std::fs::write(d.join("a.tar.gz"), [0x1f, 0x8b, 8, 0, 0, 0, 0, 0]).unwrap();
    let gz = archive_summary(s(&d.join("a.tar.gz"))).unwrap();
    assert_eq!((gz.mime, gz.listed), (Some("application/gzip"), false));
    // A zip by name that isn't one says so instead of listing.
    put(&d.join("fake.zip"), "not a zip at all");
    assert_eq!(archive_summary(s(&d.join("fake.zip"))).unwrap().mime, None);
    assert!(list_place(&s(&d.join("fake.zip")), true, &Op::untracked()).unwrap_err().message.contains("isn't a zip archive"));
    assert_eq!(sniff_mime(b"7z\xBC\xAF\x27\x1C\0\0"), Some("application/x-7z-compressed"));
    assert_eq!(sniff_mime(b"\x28\xB5\x2F\xFD\0"), Some("application/zstd"));
    assert_eq!(sniff_mime(b""), None);
}

#[test]
fn an_index_past_the_limits_is_refused_in_words() {
    let d = Scratch::new("av-limits");
    let zip = d.join("many.zip");
    let entries: Vec<Raw> = (0..12).map(|i| raw(&format!("f{i}.txt"), "x")).collect();
    raw_zip(&zip, &entries);
    let err = index_with(&zip, &Op::untracked(), 10, INDEX_READ_CAP).err().unwrap();
    assert_eq!(err.kind, Kind::TooLarge);
    assert!(err.message.contains("too many entries") && err.message.contains("Extract"), "{}", err.message);
    assert!(err.detail.contains("12 entries"), "{}", err.detail);
    // The reading itself is capped: a small budget stops it partway.
    let long = d.join("long.zip");
    let entries: Vec<Raw> = (0..40).map(|i| raw(&format!("{}{i}.txt", "n".repeat(2000)), "")).collect();
    raw_zip(&long, &entries);
    let err = index_with(&long, &Op::untracked(), MAX_ENTRIES, 16 * 1024).err().unwrap();
    assert_eq!(err.kind, Kind::TooLarge);
    assert!(index_with(&long, &Op::untracked(), MAX_ENTRIES, INDEX_READ_CAP).is_ok());
}

#[test]
fn a_zip64_archive_lists_and_extracts() {
    let d = Scratch::new("av-zip64");
    let zip = d.join("z64.zip");
    let mut z = zip::ZipWriter::new(std::fs::File::create(&zip).unwrap());
    let opts: zip::write::FileOptions<'_, '_, ()> = zip::write::FileOptions::default().large_file(true);
    z.start_file("big/one.txt", opts).unwrap();
    z.write_all(b"zip64 entry").unwrap();
    z.finish().unwrap();
    assert_eq!(names(&list(&zip.join("big"))), ["one.txt"]);
    assert!(extract(&zip.join("big/one.txt"), &d.join("one.txt"), &Op::untracked()).unwrap().done);
    assert_eq!(read(&d.join("one.txt")), "zip64 entry");
}
