//! Who gets the list and when, and questions that may never be answered.

use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

fn drive(letter: &str, label: &str) -> Drive {
    Drive {
        letter: letter.into(),
        label: label.into(),
        total: 100,
        free: 40,
        fs: "ext4".into(),
        id: format!("mount:{letter}"),
        kind: "disk".into(),
        mounted: !letter.is_empty(),
        can_mount: letter.is_empty(),
        can_unmount: false,
        can_eject: false,
    }
}

#[test]
fn the_watcher_runs_only_while_a_window_is_subscribed() {
    let mut s = Subscribers::default();
    assert!(s.subscribe("main")); // the first starts it
    assert!(!s.subscribe("main-2"));
    assert!(!s.subscribe("main")); // asking twice is one subscription
    assert!(!s.unsubscribe("main"));
    assert!(!s.unsubscribe("main")); // already gone
    assert!(!s.unsubscribe("main-9")); // never there
    assert!(s.unsubscribe("main-2")); // the last stops it
    assert!(s.subscribe("main-2")); // and the next starts it again
}

#[test]
fn a_list_goes_out_only_when_it_differs_and_to_the_subscribed_windows() {
    let mut s = Subscribers::default();
    s.subscribe("main");
    s.subscribe("main-2");
    let before = vec![drive("/", "root"), drive("/run/media/ann/STICK", "STICK"), drive("", "DATA")];
    // The first list: there's nothing to compare it with, so nothing is "gone".
    assert_eq!(s.update(&before), Update { to: vec!["main".into(), "main-2".into()], gone: vec![] });
    assert_eq!(s.update(&before), Update { to: vec![], gone: vec![] });
    // Free space alone changing is a new list too.
    let mut fuller = before.clone();
    fuller[0].free = 39;
    assert_eq!(s.update(&fuller).to.len(), 2);
    // The stick goes: every window hears which mount point left.
    let after = vec![fuller[0].clone(), drive("", "DATA"), drive("", "STICK")];
    assert_eq!(s.update(&after), Update { to: vec!["main".into(), "main-2".into()], gone: vec!["/run/media/ann/STICK".into()] });
    // An unmounted volume going isn't a place a tab could be.
    assert_eq!(s.update(&after[..1]).gone, Vec::<String>::new());
    s.unsubscribe("main-2");
    assert_eq!(s.update(&before).to, vec!["main".to_string()]);
}

#[test]
fn a_new_watch_does_not_compare_with_a_list_from_before_it_stopped() {
    let mut s = Subscribers::default();
    s.subscribe("main");
    s.update(&[drive("/", "root"), drive("/mnt/x", "x")]);
    assert!(s.unsubscribe("main"));
    s.subscribe("main");
    // What went while nothing watched isn't announced as going now.
    assert_eq!(s.update(&[drive("/", "root")]), Update { to: vec!["main".into()], gone: vec![] });
}

#[test]
fn a_burst_of_kicks_is_one_new_list_and_the_thread_ends_with_its_senders() {
    let (kick, kicks) = mpsc::channel();
    let fired = Arc::new(AtomicUsize::new(0));
    let count = fired.clone();
    let thread = std::thread::spawn(move || {
        debounce(kicks, Duration::from_millis(60), Duration::from_secs(5), || {
            count.fetch_add(1, Ordering::SeqCst);
        })
    });
    for _ in 0..5 {
        kick.send(()).unwrap();
        std::thread::sleep(Duration::from_millis(10));
    }
    std::thread::sleep(Duration::from_millis(400));
    assert_eq!(fired.load(Ordering::SeqCst), 1);
    kick.send(()).unwrap();
    std::thread::sleep(Duration::from_millis(400));
    assert_eq!(fired.load(Ordering::SeqCst), 2);
    drop(kick);
    thread.join().unwrap();
}

#[test]
fn kicks_that_never_stop_still_get_a_list_out() {
    let (kick, kicks) = mpsc::channel();
    let fired = Arc::new(AtomicUsize::new(0));
    let count = fired.clone();
    let thread = std::thread::spawn(move || {
        debounce(kicks, Duration::from_millis(80), Duration::from_millis(200), || {
            count.fetch_add(1, Ordering::SeqCst);
        })
    });
    // A kick every 20 ms for 700 ms: never 80 ms of quiet.
    for _ in 0..35 {
        kick.send(()).unwrap();
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(fired.load(Ordering::SeqCst) >= 2, "fired {} times", fired.load(Ordering::SeqCst));
    drop(kick);
    thread.join().unwrap();
}

type Question = Box<dyn FnOnce() -> u32 + Send>;

#[test]
fn an_unanswered_question_does_not_hold_up_the_rest_and_is_not_asked_twice() {
    let asked = Arc::new(AtomicUsize::new(0));
    let (release, held) = mpsc::channel::<()>();
    let stuck = {
        let asked = asked.clone();
        Box::new(move || {
            asked.fetch_add(1, Ordering::SeqCst);
            // A dead share's statvfs: no answer until the server is back.
            let _ = held.recv();
            7u32
        }) as Question
    };
    let began = Instant::now();
    let got = answers(vec![("test:stuck".to_string(), stuck), ("test:quick".to_string(), Box::new(|| 1u32) as Question)], Duration::from_millis(300));
    assert!(began.elapsed() < Duration::from_secs(3));
    assert_eq!(got.get("test:quick"), Some(&1));
    assert!(!got.contains_key("test:stuck"));

    // While it's still out, the same question isn't asked again, so a list
    // read every few seconds doesn't leave a thread behind each time.
    let again = {
        let asked = asked.clone();
        Box::new(move || {
            asked.fetch_add(1, Ordering::SeqCst);
            8u32
        }) as Question
    };
    let began = Instant::now();
    let got = answers(vec![("test:stuck".to_string(), again)], Duration::from_millis(300));
    assert!(got.is_empty());
    assert!(began.elapsed() < Duration::from_millis(250), "nothing was asked, so there's nothing to wait for");
    assert_eq!(asked.load(Ordering::SeqCst), 1);

    // Once it answers, it can be asked again.
    release.send(()).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while lock(&WAITING).contains("test:stuck") {
        assert!(Instant::now() < deadline, "the stuck question never returned");
        std::thread::sleep(Duration::from_millis(10));
    }
    let got = answers(vec![("test:stuck".to_string(), Box::new(|| 9u32) as Question)], Duration::from_secs(5));
    assert_eq!(got.get("test:stuck"), Some(&9));
}

#[test]
fn a_refusal_names_who_is_in_the_way() {
    let names = |n: &[&str]| by_whom(&n.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    assert_eq!(names(&[]), "because a program has files open on it. Close them and try again.");
    assert_eq!(names(&["vlc"]), "because vlc is using it. Close it and try again.");
    assert_eq!(names(&["bash", "vlc"]), "because bash and vlc are using it. Close them and try again.");
    assert_eq!(names(&["bash", "vlc", "mpv"]), "because bash, vlc and mpv are using it. Close them and try again.");
}

#[cfg(target_os = "linux")]
#[test]
fn this_machines_list_has_the_root_and_comes_back_promptly() {
    let began = Instant::now();
    let rows = list();
    // udisks2's answer and every mount's free space have deadlines.
    assert!(began.elapsed() < Duration::from_secs(8), "took {:?}", began.elapsed());
    let root = rows.iter().find(|r| r.letter == "/").expect("the root shows");
    assert!(root.mounted && !root.can_unmount && !root.can_eject && !root.can_mount);
    assert!(rows.iter().all(|r| r.mounted != r.letter.is_empty()));
    assert!(rows.iter().all(|r| !r.letter.starts_with("/proc") && !r.letter.starts_with("/sys") && !r.letter.starts_with("/snap")));
}

/// Mount, Unmount and Eject against udisks2 itself, on a scratch loop
/// device, never on a real drive:
///
/// ```text
/// truncate -s 8M /tmp/gh.img && mkfs.vfat -n GHTEST /tmp/gh.img
/// udisksctl loop-setup --no-user-interaction -f /tmp/gh.img     # "… as /dev/loop0"
/// GLASSHOUSE_TEST_LOOP=loop0 cargo test -- --ignored a_scratch_loop_device
/// udisksctl loop-delete --no-user-interaction -b /dev/loop0
/// ```
#[cfg(target_os = "linux")]
#[test]
#[ignore = "needs a scratch loop device set up through udisksctl (see the comment)"]
fn a_scratch_loop_device_mounts_refuses_while_in_use_and_unmounts() {
    let name = std::env::var("GLASSHOUSE_TEST_LOOP").expect("GLASSHOUSE_TEST_LOOP names the loop device, e.g. loop0");
    assert!(name.starts_with("loop") && name[4..].chars().all(|c| c.is_ascii_digit()), "only a loop device: {name}");
    let id = format!("{}{name}", udisks::BLOCKS);
    let row = |rows: &[Drive]| rows.iter().find(|r| r.id == id).cloned();

    // Listed, not mounted, and listing it mounted nothing.
    let before = row(&list()).expect("the loop device's volume is listed");
    assert!(!before.mounted && before.can_mount && !before.can_unmount && !before.can_eject, "{before:?}");
    assert_eq!(before.label, "GHTEST");
    assert!(!row(&list()).unwrap().mounted);

    let point = ops::mount(&id).expect("it mounts");
    assert!(std::path::Path::new(&point).is_dir(), "{point}");
    // Mounting what's mounted says where it is.
    assert_eq!(ops::mount(&id).expect("already mounted is not an error"), point);
    let mounted = row(&list()).expect("still listed");
    assert!(mounted.mounted && mounted.can_unmount && !mounted.can_mount, "{mounted:?}");
    assert_eq!(mounted.letter, point);
    assert!(mounted.total > 0, "a mount that answers has a size: {mounted:?}");

    // A file open on it: the refusal says so, and names this program.
    let held = std::fs::File::create(std::path::Path::new(&point).join("held.txt")).expect("a file on it");
    let refused = ops::unmount(&id).expect_err("in use");
    assert_eq!(refused.kind, ErrorKind::InUse, "{refused:?}");
    assert!(refused.message.starts_with("Couldn't unmount “GHTEST” because "), "{}", refused.message);
    assert!(refused.message.contains("is using it") || refused.message.contains("are using it"), "{}", refused.message);
    assert!(row(&list()).unwrap().mounted);
    drop(held);

    // A loop device isn't a drive to eject.
    let no = ops::eject(&id).expect_err("not ejectable");
    assert!(no.message.contains("isn't a drive that can be ejected"), "{}", no.message);

    assert_eq!(ops::unmount(&id).expect("it unmounts"), vec![point.clone()]);
    assert!(!row(&list()).expect("listed again as not mounted").mounted);
    // Unmounting what isn't mounted is not an error either.
    assert_eq!(ops::unmount(&id).expect("not mounted is fine"), Vec::<String>::new());
}
