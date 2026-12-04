//! Copies and moves that meet an entry they can't write where it's going:
//! what's asked, what's skipped, what stays, and what Undo puts back.
//! The destination's rules are given (`Items::with_rules`), so no FAT drive
//! is needed; the cross-device moves use /dev/shm, as `fs_ops_tests.rs` does.

use super::*;
use crate::commands::copy_items::tests::{answering, answering_by};
use crate::commands::copy_items::{Choice, Rules, Skipped};
use crate::commands::testing::{mkfifo, put, read, s, tree, without_blocking, Scratch};
use std::os::unix::fs::symlink;

/// A FAT drive: Windows' names, and no links.
const FAT: Rules = Rules { win_names: true, no_links: true };

fn copy_with(from: &Path, to: &Path, op: &Op, policy: Policy, rules: Rules) -> Result<Report, AppError> {
    let mut items = Items::with_rules(op, Action::Copy, to, policy, rules);
    let done = copy_as(Action::Copy, &s(from), &s(to), &mut items)?;
    Ok(items.report(done))
}

/// A folder with a file, a subfolder, a link, a name FAT can't hold, and a
/// named pipe.
fn mixed_tree(d: &Scratch) -> PathBuf {
    let src = d.join("src");
    put(&src.join("ok.txt"), "ok");
    put(&src.join("sub/deep.txt"), "deep");
    put(&src.join("sub/bad:name.txt"), "bad");
    symlink("ok.txt", src.join("link")).unwrap();
    mkfifo(&src.join("pipe"));
    src
}

fn skipped(report: &Report) -> Vec<(String, ItemKind)> {
    let mut out: Vec<_> = report.skipped.iter().map(|Skipped { path, kind }| (path.clone(), *kind)).collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

fn is_link(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_symlink())
}

#[test]
fn a_folder_copy_asks_per_entry_and_keeps_what_it_copied() {
    let d = Scratch::new("items-ask");
    let src = mixed_tree(&d);
    let dst = d.join("dst");
    // The order entries come in isn't fixed, so the answers go by kind.
    let (_reg, op, asked) = answering_by("ask1", |q| {
        match q["kind"].as_str().unwrap() {
            "link" => "follow",
            "name" => "skip",
            "special" => "skip-all",
            other => panic!("unexpected question about {other}"),
        }
        .to_string()
    });
    let (from, to) = (src.clone(), dst.clone());
    let report = without_blocking(move || copy_with(&from, &to, &op, Policy::default(), FAT)).unwrap();

    // The link became a file with what it pointed to; the rest is there.
    assert_eq!(tree(&dst), ["link", "ok.txt", "sub/", "sub/deep.txt"]);
    assert!(!is_link(&dst.join("link")));
    assert_eq!(read(&dst.join("link")), "ok");
    assert!(report.done);
    assert_eq!(report.followed, 1);
    assert_eq!(
        skipped(&report),
        [(s(&src.join("pipe")), ItemKind::Special), (s(&src.join("sub/bad:name.txt")), ItemKind::Name)]
    );
    // Only the "all" answer is remembered.
    assert_eq!(report.policy, Policy { special: Some(Choice::Skip), ..Policy::default() });

    let asked = crate::lock(&asked).clone();
    assert_eq!(asked.len(), 3);
    let link = asked.iter().find(|q| q["kind"] == "link").unwrap();
    assert_eq!(link["path"], s(&src.join("link")));
    assert_eq!(link["to"], s(&dst.join("link")));
    assert_eq!(link["canFollow"], true);
    assert_eq!(link["noLinks"], true);
    assert_eq!(link["action"], "copy");
    let name = asked.iter().find(|q| q["kind"] == "name").unwrap();
    assert_eq!(name["path"], s(&src.join("sub/bad:name.txt")));
    assert_eq!(name["canFollow"], false);
    // The source is untouched.
    assert_eq!(tree(&src), ["link", "ok.txt", "pipe", "sub/", "sub/bad:name.txt", "sub/deep.txt"]);
}

#[test]
fn cancel_at_a_question_removes_the_copy() {
    let d = Scratch::new("items-cancel");
    let src = mixed_tree(&d);
    let dst = d.join("dst");
    let (_reg, op, asked) = answering("ask2", &["skip", "cancel"]);
    let (from, to) = (src.clone(), dst.clone());
    let err = without_blocking(move || copy_with(&from, &to, &op, Policy::default(), FAT)).unwrap_err();
    assert_eq!(err, AppError::cancelled());
    assert_eq!(crate::lock(&asked).len(), 2);
    assert!(std::fs::symlink_metadata(&dst).is_err(), "the cancelled copy was left behind");
}

/// Undo and Redo, and any caller without an op: nothing can be asked, so
/// an entry the policy doesn't cover fails the copy, which removes itself.
#[test]
fn with_no_one_to_ask_the_copy_fails_unless_the_policy_covers_it() {
    let d = Scratch::new("items-noask");
    let src = d.join("src");
    put(&src.join("ok.txt"), "ok");
    put(&src.join("a?b.txt"), "x");
    symlink("ok.txt", src.join("link")).unwrap();
    let dst = d.join("dst");

    let err = copy_with(&src, &dst, &Op::untracked(), Policy::default(), FAT).unwrap_err();
    assert!(
        err.path == Some(s(&src.join("a?b.txt"))) || err.detail.contains("can't hold links"),
        "{err:?}"
    );
    assert!(std::fs::symlink_metadata(&dst).is_err());

    // What Redo passes: the choices made the first time.
    let policy = Policy { link: Some(Choice::Follow), name: Some(Choice::Skip), ..Policy::default() };
    let report = copy_with(&src, &dst, &Op::untracked(), policy.clone(), FAT).unwrap();
    assert_eq!(tree(&dst), ["link", "ok.txt"]);
    assert_eq!((report.followed, report.skipped.len()), (1, 1));
    assert_eq!(report.policy, policy);

    // Entries skipped one at a time are passed by path: this link is
    // left out though links are followed, and the name needs no rule.
    let exact = d.join("exact");
    let policy = Policy {
        link: Some(Choice::Follow),
        paths: vec![s(&src.join("link")), s(&src.join("a?b.txt"))],
        ..Policy::default()
    };
    let report = copy_with(&src, &exact, &Op::untracked(), policy, FAT).unwrap();
    assert_eq!(tree(&exact), ["ok.txt"]);
    assert_eq!((report.followed, report.skipped.len()), (0, 2));

    // On a drive that takes everything, the same tree copies as it is.
    let plain = d.join("plain");
    let report = copy_with(&src, &plain, &Op::untracked(), Policy::default(), Rules::default()).unwrap();
    assert_eq!(tree(&plain), ["a?b.txt", "link", "ok.txt"]);
    assert!(is_link(&plain.join("link")));
    assert_eq!(report, Report { done: true, ..Report::default() });
}

#[test]
fn the_item_itself_is_asked_about_its_name_and_its_being_a_link() {
    let d = Scratch::new("items-top");
    put(&d.join("target.txt"), "t");
    symlink("target.txt", d.join("link")).unwrap();
    put(&d.join("what?.txt"), "w");
    std::fs::create_dir(d.join("out")).unwrap();

    // A link: skipped, nothing is made and the report says so.
    let (_reg, op, _) = answering("top1", &["skip"]);
    let (from, to) = (d.join("link"), d.join("out/link"));
    let report = without_blocking(move || copy_with(&from, &to, &op, Policy::default(), FAT)).unwrap();
    assert!(!report.done);
    assert_eq!(skipped(&report), [(s(&d.join("link")), ItemKind::Link)]);
    assert!(tree(&d.join("out")).is_empty());

    // Followed: a file with the target's content.
    let (_reg, op, _) = answering("top2", &["follow-all"]);
    let (from, to) = (d.join("link"), d.join("out/link"));
    let report = without_blocking(move || copy_with(&from, &to, &op, Policy::default(), FAT)).unwrap();
    assert!(report.done && report.skipped.is_empty());
    assert_eq!(report.policy.link, Some(Choice::Follow));
    assert_eq!(read(&d.join("out/link")), "t");
    assert!(!is_link(&d.join("out/link")));

    // A name: only Skip (or Cancel) makes sense.
    let (_reg, op, asked) = answering("top3", &["follow", "skip-all"]);
    for _ in 0..2 {
        let (from, to, op) = (d.join("what?.txt"), d.join("out/what?.txt"), &op);
        let res = copy_with(&from, &to, op, Policy::default(), FAT);
        match res {
            // "follow" is no answer for a name: the name's own error.
            Err(e) => assert_eq!(e.kind, Kind::BadName, "{e:?}"),
            Ok(report) => {
                assert!(!report.done);
                assert_eq!(report.policy.name, Some(Choice::Skip));
            }
        }
    }
    assert_eq!(crate::lock(&asked).len(), 2);
    assert_eq!(tree(&d.join("out")), ["link"]);

    // A taken name is still "already exists", asked about by nobody.
    let (_reg, op, asked) = answering("top4", &[]);
    let err = copy_with(&d.join("target.txt"), &d.join("out/link"), &op, Policy::default(), FAT).unwrap_err();
    assert_eq!(err.kind, Kind::Exists);
    assert!(crate::lock(&asked).is_empty());
}

#[test]
fn a_followed_folder_link_is_copied_and_one_that_loops_is_skipped() {
    let d = Scratch::new("items-follow-dir");
    let src = d.join("src");
    put(&src.join("data/x.txt"), "x");
    put(&d.join("outside/o.txt"), "o");
    symlink("data", src.join("dir-link")).unwrap();
    symlink("../outside", src.join("out-link")).unwrap();
    symlink(".", src.join("loop")).unwrap();
    symlink("..", src.join("data/up")).unwrap();
    symlink("nowhere", src.join("broken")).unwrap();
    let dst = d.join("dst");

    let policy = Policy { link: Some(Choice::Follow), ..Policy::default() };
    let report = copy_with(&src, &dst, &Op::untracked(), policy, FAT).unwrap();
    // `data/up` is met twice: in `data`, and in `data` again through
    // `dir-link`. Each time it leads back to a folder being copied.
    assert_eq!(
        tree(&dst),
        ["data/", "data/x.txt", "dir-link/", "dir-link/x.txt", "out-link/", "out-link/o.txt"]
    );
    assert_eq!(report.followed, 2);
    let real = std::fs::canonicalize(&src).unwrap();
    let mut expect = vec![
        (s(&src.join("broken")), ItemKind::Link),
        (s(&src.join("data/up")), ItemKind::Link),
        (s(&src.join("loop")), ItemKind::Link),
        // Through the followed link the path is the real one.
        (s(&real.join("data/up")), ItemKind::Link),
    ];
    expect.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(skipped(&report), expect);
}

/// A file that can't be read is one entry to settle, not the end of the
/// copy. (Root reads anything, so this needs an ordinary user.)
#[test]
fn an_unreadable_file_is_asked_about_and_the_rest_is_copied() {
    use std::os::unix::fs::PermissionsExt;
    let d = Scratch::new("items-unreadable");
    let src = d.join("src");
    put(&src.join("ok.txt"), "ok");
    put(&src.join("secret.txt"), "s");
    put(&src.join("locked/in.txt"), "i");
    std::fs::set_permissions(src.join("secret.txt"), std::fs::Permissions::from_mode(0o000)).unwrap();
    std::fs::set_permissions(src.join("locked"), std::fs::Permissions::from_mode(0o000)).unwrap();
    let unlock = || {
        let _ = std::fs::set_permissions(src.join("locked"), std::fs::Permissions::from_mode(0o755));
    };
    if std::fs::read(src.join("secret.txt")).is_ok() {
        eprintln!("skipped: running as a user that reads anything");
        unlock();
        return;
    }
    let dst = d.join("dst");
    let (_reg, op, asked) = answering("unreadable", &["skip-all"]);
    let (from, to) = (src.clone(), dst.clone());
    let report = without_blocking(move || copy_with(&from, &to, &op, Policy::default(), Rules::default()));
    unlock();
    let report = report.unwrap();
    assert_eq!(tree(&dst), ["ok.txt"]);
    assert_eq!(
        skipped(&report),
        [(s(&src.join("locked")), ItemKind::Error), (s(&src.join("secret.txt")), ItemKind::Error)]
    );
    let asked = crate::lock(&asked).clone();
    assert_eq!(asked.len(), 1, "skip all covers the second");
    assert!(asked[0]["message"].as_str().unwrap().ends_with("because you don't have permission."), "{}", asked[0]);
}

/// /dev/shm on another device than the temp dir, or None (the test then
/// skips itself, as the other cross-device tests do).
fn other_device(d: &Scratch, name: &str) -> Option<PathBuf> {
    use std::os::unix::fs::MetadataExt;
    let shm = Path::new("/dev/shm");
    match (std::fs::metadata(shm), std::fs::metadata(d.path())) {
        (Ok(a), Ok(b)) if a.dev() != b.dev() => {}
        _ => {
            eprintln!("skipped: no /dev/shm on another device than the temp dir");
            return None;
        }
    }
    let other = shm.join(format!("glasshouse-test-{}-{}", std::process::id(), name));
    let _ = remove_created_tree(&other);
    std::fs::create_dir(&other).unwrap();
    Some(other)
}

/// The move a user must be able to trust: what's skipped stays where it
/// was, with the folders above it; everything else is at the destination
/// and gone from the source; and `move_back` (Undo) puts it all back.
#[test]
fn a_move_across_devices_leaves_what_it_skips_and_move_back_undoes_it() {
    let d = Scratch::new("items-move");
    let Some(other) = other_device(&d, "items-move") else { return };
    let src = d.join("tree");
    put(&src.join("a.txt"), "a");
    put(&src.join("sub/b.txt"), "b");
    put(&src.join("sub/inner/c.txt"), "c");
    mkfifo(&src.join("sub/pipe"));
    symlink("a.txt", src.join("link")).unwrap();
    let dst = other.join("tree");

    let (_reg, op, asked) = answering("move1", &["skip"]);
    let (from, to) = (s(&src), s(&dst));
    let report = without_blocking(move || move_path(&from, &to, &op, Policy::default())).unwrap();
    assert!(report.done);
    assert_eq!(skipped(&report), [(s(&src.join("sub/pipe")), ItemKind::Special)]);
    assert_eq!(crate::lock(&asked)[0]["action"], "move");
    assert_eq!(tree(&dst), ["a.txt", "link", "sub/", "sub/b.txt", "sub/inner/", "sub/inner/c.txt"]);
    assert!(is_link(&dst.join("link")));
    // Exactly the pipe and the folder above it are left.
    assert_eq!(tree(&src), ["sub/", "sub/pipe"]);

    // Something in the way: nothing moves back.
    put(&src.join("sub/b.txt"), "newer");
    let err = move_back(s(&dst), s(&src)).unwrap_err();
    assert_eq!(err.kind, Kind::Exists);
    assert_eq!(err.path, Some(s(&src.join("sub/b.txt"))));
    assert_eq!(tree(&dst).len(), 6);
    assert_eq!(read(&src.join("sub/b.txt")), "newer");
    std::fs::remove_file(src.join("sub/b.txt")).unwrap();

    move_back(s(&dst), s(&src)).unwrap();
    assert!(std::fs::symlink_metadata(&dst).is_err(), "the moved folder is still there");
    assert_eq!(
        tree(&src),
        ["a.txt", "link", "sub/", "sub/b.txt", "sub/inner/", "sub/inner/c.txt", "sub/pipe"]
    );
    assert_eq!(read(&src.join("sub/inner/c.txt")), "c");
    assert!(is_link(&src.join("link")));

    // With the folder it came from gone, it's a plain move back.
    let (from, to) = (s(&src), s(&dst));
    let (_reg, op, _) = answering("move2", &["skip-all"]);
    without_blocking(move || move_path(&from, &to, &op, Policy::default())).unwrap();
    std::fs::remove_file(src.join("sub/pipe")).unwrap();
    std::fs::remove_dir_all(&src).unwrap();
    move_back(s(&dst), s(&src)).unwrap();
    assert_eq!(tree(&src), ["a.txt", "link", "sub/", "sub/b.txt", "sub/inner/", "sub/inner/c.txt"]);
    let _ = remove_created_tree(&other);
}

/// Cancel during a cross-device move: the copy is removed and the source
/// is all still there.
#[test]
fn a_cancelled_move_across_devices_leaves_the_source_whole() {
    let d = Scratch::new("items-move-cancel");
    let Some(other) = other_device(&d, "items-move-cancel") else { return };
    let src = d.join("tree");
    put(&src.join("a.txt"), "a");
    mkfifo(&src.join("pipe"));
    let dst = other.join("tree");
    let (_reg, op, _) = answering("move3", &["cancel"]);
    let (from, to) = (s(&src), s(&dst));
    let err = without_blocking(move || move_path(&from, &to, &op, Policy::default())).unwrap_err();
    assert_eq!(err, AppError::cancelled());
    assert!(std::fs::symlink_metadata(&dst).is_err());
    assert_eq!(tree(&src), ["a.txt", "pipe"]);
    let _ = remove_created_tree(&other);
}

/// A copy to a drive that can't store a mode still succeeds: the mode is
/// kept where it can be, and its failure isn't the copy's.
#[test]
fn a_copy_is_made_with_the_sources_mode() {
    use std::os::unix::fs::PermissionsExt;
    let d = Scratch::new("items-mode");
    put(&d.join("private.txt"), "p");
    std::fs::set_permissions(d.join("private.txt"), std::fs::Permissions::from_mode(0o600)).unwrap();
    put(&d.join("ro.txt"), "r");
    std::fs::set_permissions(d.join("ro.txt"), std::fs::Permissions::from_mode(0o444)).unwrap();
    for name in ["private.txt", "ro.txt"] {
        let to = d.join(format!("copy-{name}"));
        copy_with(&d.join(name), &to, &Op::untracked(), Policy::default(), Rules::default()).unwrap();
        let (a, b) = (std::fs::metadata(d.join(name)).unwrap(), std::fs::metadata(&to).unwrap());
        assert_eq!(a.permissions().mode() & 0o7777, b.permissions().mode() & 0o7777, "{name}");
        assert_eq!(read(&to), read(&d.join(name)));
    }
}
