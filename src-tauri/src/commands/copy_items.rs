//! What a copy or move does with an entry it can't write where it's going:
//! a link the drive can't hold, a name it can't hold, a named pipe, a file
//! that can't be read. The copy stops at that entry and asks its window
//! (`Op::ask`): skip it, skip every one of its kind, copy what a link points
//! to, or cancel. What's already copied stays.
//!
//! `fs_ops.rs` does the walking; this module holds what the answers were
//! (`Policy`), what happened (`Report`), and the deciding (`Items::decide`).
//! A copy with no one to ask (no op id, or its window gone) fails on such an
//! entry with the entry's own error, as every copy did before.
//! See `docs/decisions/2026-12-04-transfers-and-cloud-item-questions.md`.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{Action, AppError};
use crate::ops::{Op, CANCELLED};

/// Why an entry can't be copied as it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// A symbolic link that can't be made at the destination.
    Link,
    /// A name the destination's file system doesn't take.
    Name,
    /// A named pipe, a socket or a device.
    Special,
    /// Any other failure on this one entry.
    Error,
}

/// What to do with every entry of a kind from now on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Choice {
    Skip,
    /// Links only: copy what the link points to in its place.
    Follow,
}

/// What the "…all" answers have settled, per kind. The page passes it from
/// one item of a batch to the next, and keeps it for Redo.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Policy {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<Choice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<Choice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub special: Option<Choice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<Choice>,
    /// Source paths to leave out without asking, whatever their kind: what
    /// was skipped one entry at a time the first time, for Redo.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub paths: Vec<String>,
}

impl Policy {
    fn slot(&mut self, kind: Kind) -> &mut Option<Choice> {
        match kind {
            Kind::Link => &mut self.link,
            Kind::Name => &mut self.name,
            Kind::Special => &mut self.special,
            Kind::Error => &mut self.error,
        }
    }

    fn get(&self, kind: Kind) -> Option<Choice> {
        match kind {
            Kind::Link => self.link,
            Kind::Name => self.name,
            Kind::Special => self.special,
            Kind::Error => self.error,
        }
    }
}

/// An entry that was left out, by its source path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Skipped {
    pub path: String,
    pub kind: Kind,
}

/// What a copy or move did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Report {
    /// False when the item itself was skipped: nothing was made, and a
    /// move left it where it was.
    pub done: bool,
    /// The entries left out, in the order they were met. After a move they
    /// are still in the source, with the folders above them.
    pub skipped: Vec<Skipped>,
    /// Links whose target was copied in their place.
    pub followed: u32,
    /// The policy as the answers left it.
    pub policy: Policy,
}

/// What the destination's file system takes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Rules {
    /// Windows' name rules apply (`winpath::name_ok`).
    pub win_names: bool,
    /// It never holds a symbolic link, so none is tried.
    pub no_links: bool,
}

impl Rules {
    /// The rules where `dst` is about to be made. Windows: its name rules,
    /// and links are tried (they need Developer Mode or admin rights, which
    /// only the attempt can tell). Elsewhere: by the file system type of
    /// the folder `dst` goes into.
    pub fn for_dest(dst: &Path) -> Rules {
        #[cfg(windows)]
        {
            let _ = dst;
            Rules { win_names: true, no_links: false }
        }
        #[cfg(not(windows))]
        {
            let fs = dst.parent().map(super::system::fs_type_of).unwrap_or_default();
            Rules { win_names: crate::winpath::has_windows_names(&fs), no_links: crate::winpath::never_holds_links(&fs) }
        }
    }
}

/// What `Items::decide` settled for one entry.
#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    /// Leave it out; it's recorded.
    Skip,
    /// Copy this path, the link's target, in the link's place.
    Follow(PathBuf),
}

/// One copy or move's running state: the rules of where it's going, the
/// policy, and what it has skipped and followed so far.
pub struct Items<'a> {
    pub op: &'a Op,
    pub rules: Rules,
    action: Action,
    policy: Policy,
    skipped: Vec<(PathBuf, Kind)>,
    followed: u32,
    kept: Vec<PathBuf>,
    left_behind: Option<std::io::Error>,
    /// The folders being copied right now, outermost first, links resolved:
    /// a link to any of them can't be followed (it would never end).
    open: Vec<PathBuf>,
    /// Where the copy is being made, links resolved: a link to a folder that
    /// holds it can't be followed either.
    dst_root: PathBuf,
    /// `Policy::paths`, for looking up.
    skip_paths: std::collections::HashSet<PathBuf>,
}

impl<'a> Items<'a> {
    pub fn new(op: &'a Op, action: Action, dst: &Path, policy: Policy) -> Self {
        Items::with_rules(op, action, dst, policy, Rules::for_dest(dst))
    }

    /// `new` with the destination's rules given, for tests: no FAT drive is
    /// needed to see what a copy onto one does.
    pub fn with_rules(op: &'a Op, action: Action, dst: &Path, policy: Policy, rules: Rules) -> Self {
        let dst_root = match (dst.parent().map(std::fs::canonicalize), dst.file_name()) {
            (Some(Ok(dir)), Some(name)) => dir.join(name),
            _ => dst.to_path_buf(),
        };
        Items {
            op,
            rules,
            action,
            skip_paths: policy.paths.iter().map(PathBuf::from).collect(),
            policy,
            skipped: Vec::new(),
            followed: 0,
            kept: Vec::new(),
            left_behind: None,
            open: Vec::new(),
            dst_root,
        }
    }

    /// The report, for a copy whose top item was made (`done`) or skipped.
    pub fn report(&self, done: bool) -> Report {
        Report {
            done,
            skipped: self
                .skipped
                .iter()
                .map(|(path, kind)| Skipped { path: path.to_string_lossy().into_owned(), kind: *kind })
                .collect(),
            followed: self.followed,
            policy: self.policy.clone(),
        }
    }

    pub fn skipped_count(&self) -> usize {
        self.skipped.len()
    }

    /// The link `src` was followed, but not all of what it points to was
    /// copied: a move must not delete it.
    pub fn keep_in_source(&mut self, src: &Path) {
        self.kept.push(src.to_path_buf());
    }

    /// What a move leaves in the source: the entries left out, and the
    /// links kept (`keep_in_source`).
    pub fn staying(&self) -> std::collections::HashSet<PathBuf> {
        self.skipped.iter().map(|(p, _)| p.clone()).chain(self.kept.iter().cloned()).collect()
    }

    /// A folder copy that stopped has removed what it made, or failed to
    /// (`removed`). The outermost folder's result is the one that counts.
    pub fn cleaned_up(&mut self, removed: std::io::Result<()>) {
        self.left_behind = removed.err();
    }

    /// Why the half-made copy is still there, if it is.
    pub fn take_left_behind(&mut self) -> Option<std::io::Error> {
        self.left_behind.take()
    }

    /// `dir` (a source folder) is being copied from here until `leave_dir`.
    pub fn enter_dir(&mut self, dir: &Path) {
        self.open.push(std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf()));
    }

    pub fn leave_dir(&mut self) {
        self.open.pop();
    }

    /// Where the link `src` leads, if copying that in its place can end:
    /// the target exists, isn't a folder being copied right now (or one
    /// above it), and doesn't hold the copy being made.
    pub fn followable(&self, src: &Path) -> Option<PathBuf> {
        let target = std::fs::canonicalize(src).ok()?;
        let loops = self.open.iter().any(|dir| dir.starts_with(&target)) || self.dst_root.starts_with(&target);
        (!loops).then_some(target)
    }

    /// `src` can't be written to `dst` as it is, because of `why`. Settle
    /// it: by the policy, or by asking. `Err` stops the copy: with
    /// "cancelled" when the user says so, with `why` itself when there's no
    /// one to ask. `can_follow` is `followable(src)` for a link.
    pub fn decide(
        &mut self,
        kind: Kind,
        src: &Path,
        dst: &Path,
        why: std::io::Error,
        can_follow: Option<PathBuf>,
    ) -> std::io::Result<Verdict> {
        let choice = match self.policy.get(kind) {
            _ if self.skip_paths.contains(src) => Choice::Skip,
            Some(c) => c,
            None => match self.ask(kind, src, dst, &why, can_follow.is_some()) {
                Some(c) => c,
                None if self.op.cancelled() => return Err(std::io::Error::other(CANCELLED)),
                None => return Err(why),
            },
        };
        match (choice, can_follow) {
            (Choice::Follow, Some(target)) => {
                self.followed += 1;
                Ok(Verdict::Follow(target))
            }
            // "All targets" meets a link that leads nowhere, or back here.
            _ => {
                self.skipped.push((src.to_path_buf(), kind));
                self.op.set_note(crate::ops::NoteKind::Skipped, self.skipped.len() as u64);
                Ok(Verdict::Skip)
            }
        }
    }

    /// Ask the op's window about one entry. `None`: no one to ask, an
    /// answer that isn't one, or the op was cancelled (the Cancel answer
    /// cancels it too, so everything downstream sees a cancelled op).
    fn ask(&mut self, kind: Kind, src: &Path, dst: &Path, why: &std::io::Error, can_follow: bool) -> Option<Choice> {
        if !self.op.can_ask() {
            return None;
        }
        let question = serde_json::json!({
            "kind": kind,
            "action": if self.action == Action::Move { "move" } else { "copy" },
            "path": src.to_string_lossy(),
            "to": dst.to_string_lossy(),
            // The sentence for the user, and the raw error under it.
            "message": AppError::io(self.action, src, why).message,
            "detail": why.to_string(),
            "canFollow": can_follow,
            // The drive takes no links at all (FAT), so none was tried.
            "noLinks": kind == Kind::Link && self.rules.no_links,
            "skipped": self.skipped.len(),
        });
        let (choice, all) = match self.op.ask(question)?.as_str() {
            "skip" => (Choice::Skip, false),
            "skip-all" => (Choice::Skip, true),
            "follow" if can_follow => (Choice::Follow, false),
            "follow-all" if kind == Kind::Link => (Choice::Follow, true),
            "cancel" => {
                self.op.cancel();
                return None;
            }
            _ => return None,
        };
        if all {
            *self.policy.slot(kind) = Some(choice);
        }
        Some(choice)
    }
}

/// An error that ends the whole copy, whatever the policy: it isn't about
/// one entry. A cancel, a full or read-only disk.
pub fn stops_the_copy(e: &std::io::Error) -> bool {
    use std::io::ErrorKind as K;
    matches!(e.kind(), K::StorageFull | K::QuotaExceeded | K::ReadOnlyFilesystem) || is_cancel(e)
}

/// `e` is `Op::check_io`'s error.
pub fn is_cancel(e: &std::io::Error) -> bool {
    e.kind() == std::io::ErrorKind::Other && e.get_ref().is_some_and(|inner| inner.to_string() == CANCELLED)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::ops::{OpAsk, OpRegistry};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    pub(crate) type Asked = Arc<Mutex<Vec<serde_json::Value>>>;

    /// An op whose every question is answered by `answer`, from another
    /// thread as the page would, and the questions it was asked.
    pub(crate) fn answering_by(
        id: &str,
        answer: impl Fn(&serde_json::Value) -> String + Send + Sync + 'static,
    ) -> (Arc<OpRegistry>, Op, Asked) {
        let reg = Arc::new(OpRegistry::default());
        let asked = Asked::default();
        let (reg2, sink) = (Arc::clone(&reg), Arc::clone(&asked));
        let op = reg.start_with(Some(id.into()), Duration::ZERO, |_| {}).asking_with(move |q: OpAsk| {
            crate::lock(&sink).push(q.question.clone());
            let answer = answer(&q.question);
            let reg = Arc::clone(&reg2);
            std::thread::spawn(move || reg.answer(&q.op_id, q.ask_id, answer));
        });
        (reg, op, asked)
    }

    /// `answering_by`, with `answers` given out in order, then "cancel".
    pub(crate) fn answering(id: &str, answers: &[&str]) -> (Arc<OpRegistry>, Op, Asked) {
        let queue = Mutex::new(answers.iter().map(|a| a.to_string()).collect::<Vec<_>>());
        answering_by(id, move |_| {
            let mut left = crate::lock(&queue);
            if left.is_empty() { "cancel".to_string() } else { left.remove(0) }
        })
    }

    fn denied() -> std::io::Error {
        std::io::Error::from(std::io::ErrorKind::PermissionDenied)
    }

    #[test]
    fn a_policy_serializes_only_what_was_settled() {
        let p = Policy { link: Some(Choice::Follow), name: Some(Choice::Skip), ..Policy::default() };
        assert_eq!(serde_json::to_string(&p).unwrap(), r#"{"link":"follow","name":"skip"}"#);
        assert_eq!(serde_json::from_str::<Policy>(r#"{"link":"follow","name":"skip"}"#).unwrap(), p);
        assert_eq!(serde_json::from_str::<Policy>("{}").unwrap(), Policy::default());
    }

    #[test]
    fn an_answer_for_one_entry_asks_again_and_an_all_answer_doesnt() {
        let (_reg, op, asked) = answering("d1", &["skip", "skip-all"]);
        let mut items = Items::with_rules(&op, Action::Copy, Path::new("/dst/x"), Policy::default(), Rules::default());
        let (a, b, c) = (Path::new("/src/a"), Path::new("/src/b"), Path::new("/src/c"));
        for src in [a, b, c] {
            assert_eq!(items.decide(Kind::Error, src, Path::new("/dst/x/e"), denied(), None).unwrap(), Verdict::Skip);
        }
        // The third was settled by "skip all"; another kind still asks.
        assert_eq!(crate::lock(&asked).len(), 2);
        let report = items.report(true);
        assert_eq!(report.skipped.len(), 3);
        assert_eq!(report.policy, Policy { error: Some(Choice::Skip), ..Policy::default() });
        let q = crate::lock(&asked)[1].clone();
        assert_eq!(q["kind"], "error");
        assert_eq!(q["action"], "copy");
        assert_eq!(q["path"], "/src/b");
        assert_eq!(q["message"], "Couldn't copy “b” because you don't have permission.");
        assert_eq!(q["canFollow"], false);
        assert_eq!(q["skipped"], 1);
    }

    #[test]
    fn cancel_stops_the_copy_as_a_cancelled_op() {
        let (_reg, op, _) = answering("d2", &["cancel"]);
        let mut items = Items::with_rules(&op, Action::Move, Path::new("/dst/x"), Policy::default(), Rules::default());
        let err = items.decide(Kind::Name, Path::new("/src/a:b"), Path::new("/dst/x/a:b"), denied(), None).unwrap_err();
        assert!(is_cancel(&err) && stops_the_copy(&err));
        assert!(op.cancelled());
    }

    #[test]
    fn with_no_one_to_ask_the_entrys_own_error_stops_the_copy() {
        let op = Op::untracked();
        let mut items = Items::with_rules(&op, Action::Copy, Path::new("/dst/x"), Policy::default(), Rules::default());
        let err = items.decide(Kind::Link, Path::new("/src/l"), Path::new("/dst/x/l"), denied(), None).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::PermissionDenied);
        // A policy settles it without anyone, which is how Redo runs.
        let policy = Policy { link: Some(Choice::Skip), ..Policy::default() };
        let mut items = Items::with_rules(&op, Action::Copy, Path::new("/dst/x"), policy, Rules::default());
        assert_eq!(items.decide(Kind::Link, Path::new("/src/l"), Path::new("/dst/x/l"), denied(), None).unwrap(), Verdict::Skip);
        // An answer that isn't one is no answer.
        let (_reg, op, _) = answering("d3", &["", "follow"]);
        let mut items = Items::with_rules(&op, Action::Copy, Path::new("/dst/x"), Policy::default(), Rules::default());
        for _ in 0..2 {
            // "follow" for a link that can't be followed isn't an answer either.
            let err = items.decide(Kind::Link, Path::new("/src/l"), Path::new("/dst/x/l"), denied(), None).unwrap_err();
            assert_eq!(err.kind(), std::io::ErrorKind::PermissionDenied);
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_is_followable_unless_it_loops_or_leads_nowhere() {
        use crate::commands::testing::{put, Scratch};
        use std::os::unix::fs::symlink;
        let d = Scratch::new("followable");
        put(&d.join("src/sub/f.txt"), "f");
        put(&d.join("out/o.txt"), "o");
        std::fs::create_dir(d.join("dst")).unwrap();
        symlink("sub/f.txt", d.join("src/file")).unwrap();
        symlink("../out", d.join("src/outside")).unwrap();
        symlink(".", d.join("src/self")).unwrap();
        symlink("..", d.join("src/sub/up")).unwrap();
        symlink("gone", d.join("src/broken")).unwrap();
        symlink("../dst", d.join("src/into-dst")).unwrap();
        symlink("..", d.join("src/above-dst")).unwrap();

        let op = Op::untracked();
        let mut items = Items::with_rules(&op, Action::Copy, &d.join("dst/src"), Policy::default(), Rules::default());
        items.enter_dir(&d.join("src"));
        let real = std::fs::canonicalize(d.path()).unwrap();
        assert_eq!(items.followable(&d.join("src/file")), Some(real.join("src/sub/f.txt")));
        assert_eq!(items.followable(&d.join("src/outside")), Some(real.join("out")));
        assert_eq!(items.followable(&d.join("src/self")), None);
        assert_eq!(items.followable(&d.join("src/broken")), None);
        // The folder the copy is being made in, and one above it.
        assert_eq!(items.followable(&d.join("src/into-dst")), None);
        assert_eq!(items.followable(&d.join("src/above-dst")), None);
        items.enter_dir(&d.join("src/sub"));
        assert_eq!(items.followable(&d.join("src/sub/up")), None);
        items.leave_dir();
        // A sibling that isn't open is fine once `sub` is left.
        symlink("sub", d.join("src/sibling")).unwrap();
        assert_eq!(items.followable(&d.join("src/sibling")), Some(real.join("src/sub")));

        // "All targets" skips the ones that can't be followed, and says so.
        let policy = Policy { link: Some(Choice::Follow), ..Policy::default() };
        let mut items = Items::with_rules(&op, Action::Copy, &d.join("dst/src"), policy, Rules::default());
        let broken = d.join("src/broken");
        assert_eq!(items.decide(Kind::Link, &broken, &d.join("dst/src/broken"), denied(), None).unwrap(), Verdict::Skip);
        let file = d.join("src/file");
        let target = items.followable(&file);
        assert_eq!(
            items.decide(Kind::Link, &file, &d.join("dst/src/file"), denied(), target).unwrap(),
            Verdict::Follow(real.join("src/sub/f.txt"))
        );
        let report = items.report(true);
        assert_eq!((report.skipped.len(), report.followed), (1, 1));
    }

    #[test]
    fn only_a_cancel_or_a_disk_wide_error_stops_the_copy() {
        use std::io::ErrorKind as K;
        assert!(stops_the_copy(&std::io::Error::other(CANCELLED)));
        assert!(stops_the_copy(&std::io::Error::from(K::StorageFull)));
        assert!(stops_the_copy(&std::io::Error::from(K::ReadOnlyFilesystem)));
        assert!(!stops_the_copy(&std::io::Error::from(K::PermissionDenied)));
        assert!(!stops_the_copy(&std::io::Error::other("something else")));
        assert!(!is_cancel(&std::io::Error::from(K::StorageFull)));
    }
}
