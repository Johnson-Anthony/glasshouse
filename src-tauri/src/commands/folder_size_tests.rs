//! The folder-size walk: what it counts, what it leaves out and says so,
//! and that it stops on a cancel.

use super::*;
use crate::commands::testing::{put, s, Scratch};
use crate::error::Kind;
use crate::ops::testing::{cancels_at_first_event, events, recorded};
use std::io::Write;

fn walk(paths: &[&Path], cloud: bool) -> FolderSize {
    let paths: Vec<String> = paths.iter().map(|p| s(p)).collect();
    measure_all(&paths, cloud, &Op::untracked(), &CloudMounts::default()).unwrap()
}

/// A folder tree: 3 files (5 + 10 + 20 bytes) in 2 folders under the root.
fn sample(d: &Scratch) -> PathBuf {
    let root = d.join("root");
    put(&root.join("a.txt"), "hello");
    put(&root.join("sub/b.txt"), "0123456789");
    put(&root.join("sub/deeper/c.txt"), "01234567890123456789");
    root
}

#[test]
fn adds_up_the_files_and_counts_the_folders_under_the_root() {
    let d = Scratch::new("fsize-basic");
    let root = sample(&d);
    let m = walk(&[&root], false);
    assert_eq!((m.files, m.folders, m.bytes), (3, 2, 35));
    assert_eq!((m.links, m.unreadable, m.cloud_left, m.other_drives), (0, 0, 0, 0));
    if cfg!(unix) {
        assert!(m.on_disk.is_some_and(|n| n > 0), "{m:?}");
    } else {
        assert_eq!(m.on_disk, None);
    }
}

#[test]
fn several_paths_add_up_and_a_file_counts_as_itself() {
    let d = Scratch::new("fsize-many");
    let root = sample(&d);
    put(&d.join("loose.bin"), "1234567");
    let m = walk(&[&root, &d.join("loose.bin")], false);
    assert_eq!((m.files, m.folders, m.bytes), (4, 2, 42));
}

#[test]
fn an_empty_folder_is_nothing_and_a_missing_one_is_an_error() {
    let d = Scratch::new("fsize-empty");
    std::fs::create_dir_all(d.join("empty")).unwrap();
    let m = walk(&[&d.join("empty")], false);
    assert_eq!((m.files, m.folders, m.bytes), (0, 0, 0));
    let e = measure_all(&[s(&d.join("gone"))], false, &Op::untracked(), &CloudMounts::default()).unwrap_err();
    assert_eq!(e.kind, Kind::NotFound);
}

#[cfg(unix)]
#[test]
fn links_are_counted_not_followed() {
    let d = Scratch::new("fsize-links");
    let root = sample(&d);
    let outside = d.join("outside");
    put(&outside.join("big.bin"), &"x".repeat(1000));
    std::os::unix::fs::symlink(&outside, root.join("to-folder")).unwrap();
    std::os::unix::fs::symlink(outside.join("big.bin"), root.join("to-file")).unwrap();
    let m = walk(&[&root], false);
    assert_eq!((m.files, m.folders, m.bytes, m.links), (3, 2, 35, 2));
}

#[cfg(unix)]
#[test]
fn a_root_that_is_a_link_to_a_folder_is_followed() {
    let d = Scratch::new("fsize-root-link");
    let root = sample(&d);
    let link = d.join("link");
    std::os::unix::fs::symlink(&root, &link).unwrap();
    let m = walk(&[&link], false);
    assert_eq!((m.files, m.bytes), (3, 35));
}

#[cfg(unix)]
#[test]
fn a_file_with_hard_links_adds_its_bytes_once() {
    let d = Scratch::new("fsize-hard");
    let root = d.join("root");
    put(&root.join("one.bin"), &"y".repeat(100));
    std::fs::hard_link(root.join("one.bin"), root.join("two.bin")).unwrap();
    std::fs::create_dir_all(root.join("sub")).unwrap();
    std::fs::hard_link(root.join("one.bin"), root.join("sub/three.bin")).unwrap();
    let m = walk(&[&root], false);
    assert_eq!((m.files, m.bytes), (3, 100));
    // Across the paths of one call too.
    let m = walk(&[&root.join("one.bin"), &root.join("two.bin")], false);
    assert_eq!((m.files, m.bytes), (2, 100));
}

#[cfg(unix)]
#[test]
fn an_unreadable_folder_is_counted_as_left_out() {
    use std::os::unix::fs::PermissionsExt;
    // root reads everything, so there's nothing to see.
    if unsafe { libc::geteuid() } == 0 {
        return;
    }
    let d = Scratch::new("fsize-unreadable");
    let root = sample(&d);
    put(&root.join("locked/secret.bin"), &"z".repeat(50));
    std::fs::set_permissions(root.join("locked"), std::fs::Permissions::from_mode(0o000)).unwrap();
    let m = walk(&[&root], false);
    std::fs::set_permissions(root.join("locked"), std::fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!((m.files, m.bytes, m.unreadable), (3, 35, 1));
    // The folder itself is still one of the folders.
    assert_eq!(m.folders, 3);
}

#[cfg(target_os = "linux")]
#[test]
fn other_file_systems_inside_are_not_entered() {
    // /dev holds /dev/pts and /dev/shm, mounts of their own.
    let m = walk(&[Path::new("/dev")], false);
    assert!(m.other_drives >= 1, "{m:?}");
}

#[cfg(unix)]
#[test]
fn a_folder_on_a_cloud_mount_is_left_alone_unless_asked() {
    let d = Scratch::new("fsize-cloud");
    let root = sample(&d);
    let real = std::fs::canonicalize(&root).unwrap();
    let cloud_sub = real.join("sub");
    let mounts = CloudMounts::from_points([(cloud_sub.to_str().unwrap(), "fuse.rclone")]);
    let paths = [s(&root)];
    // The folder inside is left out and counted as such.
    let m = measure_all(&paths, false, &Op::untracked(), &mounts).unwrap();
    assert_eq!((m.files, m.folders, m.bytes, m.cloud_left), (1, 0, 5, 1));
    // A root on one isn't walked at all.
    let m = measure_all(&[s(&root.join("sub"))], false, &Op::untracked(), &mounts).unwrap();
    assert_eq!((m.files, m.bytes, m.cloud_left), (0, 0, 1));
    // Asked for, it's walked like any folder.
    let m = measure_all(&paths, true, &Op::untracked(), &mounts).unwrap();
    assert_eq!((m.files, m.folders, m.bytes, m.cloud_left), (3, 2, 35, 0));
}

#[test]
fn reports_bytes_so_far_with_the_file_count_as_its_note() {
    let d = Scratch::new("fsize-progress");
    let root = sample(&d);
    let (_reg, op, ev) = recorded("fsize-1");
    let m = measure_all(&[s(&root)], false, &op, &CloudMounts::default()).unwrap();
    assert_eq!(m.bytes, 35);
    let ev = events(&ev);
    let last = ev.last().expect("progress events");
    assert_eq!(last.done, 35);
    assert_eq!(last.total, None);
    assert_eq!(last.note, Some(crate::ops::Note { kind: crate::ops::NoteKind::Files, count: 3 }));
}

#[test]
fn stops_on_a_cancel() {
    let d = Scratch::new("fsize-cancel");
    let root = d.join("root");
    for i in 0..50 {
        put(&root.join(format!("d{}/f.txt", i % 5)).with_file_name(format!("f{i}.txt")), "abc");
    }
    let (_reg, op, _ev) = cancels_at_first_event("fsize-2");
    let e = measure_all(&[s(&root)], false, &op, &CloudMounts::default()).unwrap_err();
    assert_eq!(e.kind, Kind::Cancelled);
}

/// A zip of `entries` (a name ending in `/` is a folder).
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

#[test]
fn inside_a_zip_the_index_says() {
    let d = Scratch::new("fsize-zip");
    let zip = d.join("photos.zip");
    zipped(&zip, &[("top.txt", "12345"), ("docs/", ""), ("docs/a.txt", "abc"), ("docs/deep/b.txt", "abcdefg")]);
    let m = walk(&[&zip.join("docs")], false);
    assert_eq!((m.files, m.folders, m.bytes, m.on_disk), (2, 1, 10, None));
    let m = walk(&[&zip], false);
    assert_eq!((m.files, m.folders, m.bytes), (3, 2, 15));
    let m = walk(&[&zip.join("top.txt")], false);
    assert_eq!((m.files, m.folders, m.bytes), (1, 0, 5));
    let e = measure_all(&[s(&zip.join("nope"))], false, &Op::untracked(), &CloudMounts::default()).unwrap_err();
    assert_eq!(e.kind, Kind::NotFound);
}

#[cfg(unix)]
#[test]
fn a_zip_on_a_cloud_mount_is_not_read_unless_asked() {
    let d = Scratch::new("fsize-zip-cloud");
    let zip = d.join("photos.zip");
    zipped(&zip, &[("a.txt", "abc")]);
    let real = std::fs::canonicalize(d.path()).unwrap();
    let mounts = CloudMounts::from_points([(real.to_str().unwrap(), "fuse.rclone")]);
    let m = measure_all(&[s(&zip)], false, &Op::untracked(), &mounts).unwrap();
    assert_eq!((m.files, m.cloud_left), (0, 1));
    let m = measure_all(&[s(&zip)], true, &Op::untracked(), &mounts).unwrap();
    assert_eq!((m.files, m.bytes), (1, 3));
}
