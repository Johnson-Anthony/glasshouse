//! Progress and cancellation for long operations: hashing, copying, finding,
//! and git's menu commands.
//!
//! The frontend picks an op id and passes it along with the command. The
//! command does its work through an [`Op`], which sends `op-progress` events
//! to the window that started it and notices a `cancel_op` for that id.
//! Without an id the op is untracked: no events, and nothing can cancel it.
//!
//! An op can also ask its window a question and wait for the answer
//! ([`Op::ask`]): a copy that meets an entry it can't write sends `op-ask`,
//! and the page answers with `answer_op`. An untracked op can't ask, and
//! neither can one whose window has closed or loaded its page again.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{Emitter, EventTarget, Manager, State, WebviewWindow};

use crate::lock;

/// The error a cancelled op fails with; `isCancelled` in the frontend's
/// ops.ts matches it.
pub const CANCELLED: &str = "cancelled";

/// Payload of the `op-progress` event.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct OpProgress {
    pub op_id: String,
    pub done: u64,
    /// `None` when the size of the job isn't known up front (a search).
    pub total: Option<u64>,
    /// What the op is doing now, for an op that says (git's progress line).
    pub detail: Option<String>,
    /// Something to show next to the progress (a copy's "skipped 3").
    pub note: Option<Note>,
}

/// A count to show next to an op's progress. The page words it in the
/// user's locale (`noteText` in src/OpsTray.tsx): "skipped 1,204", "3 files".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Note {
    pub kind: NoteKind,
    pub count: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NoteKind {
    /// Entries a copy left out.
    Skipped,
    /// Files counted so far (Properties adding up a folder).
    Files,
}

/// Payload of the `op-ask` event: a question the op `op_id` is waiting on.
/// The page answers with `answer_op(op_id, ask_id, answer)`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct OpAsk {
    pub op_id: String,
    pub ask_id: u64,
    pub question: serde_json::Value,
}

/// At most this many events a second per op, plenty for a progress bar.
const EMIT_EVERY: Duration = Duration::from_millis(100);
/// How long a cancel that arrives before its op starts is kept for it.
const EARLY_CANCEL_TTL: Duration = Duration::from_secs(10);
const NO_TOTAL: u64 = u64::MAX;
/// How often a waiting question looks for a cancel.
const ASK_POLL: Duration = Duration::from_millis(50);

/// An op's question and its answer, shared with the registry.
#[derive(Default)]
struct Asking {
    slot: Mutex<AskSlot>,
    changed: Condvar,
}

#[derive(Default)]
struct AskSlot {
    /// The question being waited on.
    waiting: Option<u64>,
    answer: Option<(u64, String)>,
    /// The window that started the op is gone, or its page loaded again:
    /// nobody is left to answer.
    orphan: bool,
}

struct Entry {
    cancel: Arc<AtomicBool>,
    /// When a cancel created this entry with no op running under the id.
    /// `None` once an op has claimed it.
    unclaimed_since: Option<Instant>,
    /// The window the op reports to and asks.
    window: Option<String>,
    asking: Arc<Asking>,
}

impl Entry {
    fn new(unclaimed_since: Option<Instant>) -> Entry {
        Entry { cancel: Arc::default(), unclaimed_since, window: None, asking: Arc::default() }
    }
}

type Entries = Arc<Mutex<HashMap<String, Entry>>>;

/// The ops currently running, by id; managed state.
#[derive(Default)]
pub struct OpRegistry {
    entries: Entries,
}

impl OpRegistry {
    /// Track the op `id`, sending its progress to `window`, the one that
    /// started it. `None` gives an untracked op.
    pub fn start(&self, id: Option<String>, window: &WebviewWindow) -> Op {
        let app = window.app_handle().clone();
        let target = EventTarget::webview_window(window.label());
        let (ask_app, ask_target) = (app.clone(), target.clone());
        let mut op = self.start_with(id, EMIT_EVERY, move |p| {
            let _ = app.emit_to(target.clone(), "op-progress", p);
        });
        op.set_window(window.label());
        op.ask_emit = Some(Box::new(move |q| {
            let _ = ask_app.emit_to(ask_target.clone(), "op-ask", q);
        }));
        op
    }

    /// `start` with the event sink and rate limit given, for tests.
    pub(crate) fn start_with(
        &self,
        id: Option<String>,
        every: Duration,
        emit: impl Fn(OpProgress) + Send + Sync + 'static,
    ) -> Op {
        let Some(id) = id else {
            return Op::untracked();
        };
        let mut entries = lock(&self.entries);
        // Cancels for ops that never started (or had already finished).
        entries.retain(|_, e| e.unclaimed_since.is_none_or(|t| t.elapsed() < EARLY_CANCEL_TTL));
        let entry = entries.entry(id.clone()).or_insert_with(|| Entry::new(None));
        entry.unclaimed_since = None;
        let cancel = Arc::clone(&entry.cancel);
        let asking = Arc::clone(&entry.asking);
        drop(entries);
        Op {
            id: Some(id),
            cancel,
            emit: Some(Box::new(emit)),
            ask_emit: None,
            asking,
            next_ask: AtomicU64::new(0),
            every,
            done: AtomicU64::new(0),
            total: AtomicU64::new(NO_TOTAL),
            detail: Mutex::new(None),
            note: Mutex::new(None),
            last_emit: Mutex::new(None),
            entries: Some(Arc::clone(&self.entries)),
        }
    }

    /// Cancel the op `id`. One that hasn't started yet is cancelled as soon
    /// as it does (the frontend can't know when the command begins).
    pub fn cancel(&self, id: &str) {
        let mut entries = lock(&self.entries);
        let entry = entries.entry(id.to_string()).or_insert_with(|| Entry::new(Some(Instant::now())));
        entry.cancel.store(true, Ordering::SeqCst);
        entry.asking.changed.notify_all();
    }

    /// The page's answer to question `ask_id` of op `id`. One for a question
    /// that isn't being waited on (answered twice, or the op has ended) is
    /// dropped.
    pub fn answer(&self, id: &str, ask_id: u64, answer: String) {
        let Some(asking) = lock(&self.entries).get(id).map(|e| Arc::clone(&e.asking)) else {
            return;
        };
        let mut slot = lock(&asking.slot);
        if slot.waiting == Some(ask_id) {
            slot.answer = Some((ask_id, answer));
            asking.changed.notify_all();
        }
    }

    /// `window` has closed, or its page is loading again: its ops have no
    /// one to ask any more. One waiting on an answer is cancelled (it would
    /// wait for ever); the others run on and fail at their next question
    /// as an op that can't ask does. Returns how many were waiting.
    pub fn orphan_window(&self, window: &str) -> usize {
        let mut waiting = 0;
        let entries = lock(&self.entries);
        let of_window = || entries.values().filter(|e| e.window.as_deref() == Some(window));
        // Every op of the window first, then the wake-ups: whoever is woken
        // finds all of them already unable to ask.
        for entry in of_window() {
            lock(&entry.asking.slot).orphan = true;
        }
        for entry in of_window() {
            let slot = lock(&entry.asking.slot);
            if slot.waiting.is_some() {
                waiting += 1;
                entry.cancel.store(true, Ordering::SeqCst);
                entry.asking.changed.notify_all();
            }
        }
        waiting
    }
}

/// Stop the op `op_id` at its next check; it then fails with "cancelled".
#[tauri::command]
pub fn cancel_op(ops: State<'_, OpRegistry>, op_id: String) {
    ops.cancel(&op_id);
}

/// The page's answer to an `op-ask` question (`Op::ask`).
#[tauri::command]
pub fn answer_op(ops: State<'_, OpRegistry>, op_id: String, ask_id: u64, answer: String) {
    ops.answer(&op_id, ask_id, answer);
}

/// A running op: its cancel flag and progress. Shared by reference across
/// threads (the parallel search walkers), so everything here is atomic.
pub struct Op {
    id: Option<String>,
    cancel: Arc<AtomicBool>,
    emit: Option<Box<dyn Fn(OpProgress) + Send + Sync>>,
    /// Sends a question to the op's window; `None` for an op that can't ask.
    ask_emit: Option<Box<dyn Fn(OpAsk) + Send + Sync>>,
    asking: Arc<Asking>,
    next_ask: AtomicU64,
    every: Duration,
    done: AtomicU64,
    total: AtomicU64,
    detail: Mutex<Option<String>>,
    note: Mutex<Option<Note>>,
    last_emit: Mutex<Option<Instant>>,
    entries: Option<Entries>,
}

impl Op {
    /// For a caller that passed no id, or an internal use: never cancelled,
    /// sends nothing, asks nothing.
    pub fn untracked() -> Op {
        Op {
            id: None,
            cancel: Arc::default(),
            emit: None,
            ask_emit: None,
            asking: Arc::default(),
            next_ask: AtomicU64::new(0),
            every: EMIT_EVERY,
            done: AtomicU64::new(0),
            total: AtomicU64::new(NO_TOTAL),
            detail: Mutex::new(None),
            note: Mutex::new(None),
            last_emit: Mutex::new(None),
            entries: None,
        }
    }

    /// Note the window this op belongs to, so its closing reaches the op.
    fn set_window(&mut self, label: &str) {
        if let (Some(entries), Some(id)) = (&self.entries, &self.id) {
            if let Some(entry) = lock(entries).get_mut(id) {
                entry.window = Some(label.to_string());
            }
        }
    }

    /// `ask` with the question sink given, for tests.
    #[cfg(test)]
    pub(crate) fn asking_with(mut self, ask: impl Fn(OpAsk) + Send + Sync + 'static) -> Op {
        self.ask_emit = Some(Box::new(ask));
        self
    }

    /// Whether `ask` can reach anyone: a tracked op whose window is there.
    pub fn can_ask(&self) -> bool {
        self.id.is_some() && self.ask_emit.is_some() && !lock(&self.asking.slot).orphan
    }

    /// Send `question` to the op's window and wait for its answer. `None`
    /// when there's no one to ask (`can_ask`), or the op is cancelled while
    /// it waits; the caller tells the two apart with `cancelled()`. The
    /// wait has no time limit: the user may be away.
    pub fn ask(&self, question: serde_json::Value) -> Option<String> {
        let (Some(id), Some(emit)) = (&self.id, &self.ask_emit) else {
            return None;
        };
        let ask_id = self.next_ask.fetch_add(1, Ordering::SeqCst) + 1;
        {
            let mut slot = lock(&self.asking.slot);
            if slot.orphan || self.cancelled() {
                return None;
            }
            slot.waiting = Some(ask_id);
            slot.answer = None;
        }
        emit(OpAsk { op_id: id.clone(), ask_id, question });
        let mut slot = lock(&self.asking.slot);
        loop {
            if let Some((_, answer)) = slot.answer.take_if(|(n, _)| *n == ask_id) {
                slot.waiting = None;
                return Some(answer);
            }
            if self.cancelled() {
                slot.waiting = None;
                return None;
            }
            slot = self
                .asking
                .changed
                .wait_timeout(slot, ASK_POLL)
                .map(|(guard, _)| guard)
                .unwrap_or_else(|poisoned| poisoned.into_inner().0);
        }
    }

    pub fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    /// `Err("cancelled")` once the op is cancelled.
    pub fn check(&self) -> Result<(), String> {
        if self.cancelled() {
            Err(CANCELLED.to_string())
        } else {
            Ok(())
        }
    }

    /// `check` for io code. Not `ErrorKind::Interrupted`: std's io loops
    /// retry that.
    pub fn check_io(&self) -> std::io::Result<()> {
        if self.cancelled() {
            Err(std::io::Error::other(CANCELLED))
        } else {
            Ok(())
        }
    }

    /// Cancel this op from inside it (the user answered Cancel to one of
    /// its questions), so every check from here on sees a cancelled op.
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    pub fn set_total(&self, total: u64) {
        self.total.store(total, Ordering::SeqCst);
        self.report();
    }

    /// The job turned out `n` units bigger than its total said (a link
    /// whose target is copied in its place). For an op whose total one
    /// thread sets, as a copy's is.
    pub fn grow_total(&self, n: u64) {
        let total = self.total.load(Ordering::SeqCst);
        if total != NO_TOTAL {
            self.total.store(total.saturating_add(n), Ordering::SeqCst);
        }
    }

    /// Count `n` more units done (bytes, or files searched).
    pub fn advance(&self, n: u64) {
        self.done.fetch_add(n, Ordering::SeqCst);
        self.report();
    }

    /// Say what the op is doing now, with its `(done, total)` if that step
    /// has a size. A step without one leaves the bar indeterminate.
    pub fn set_step(&self, detail: &str, progress: Option<(u64, u64)>) {
        let (done, total) = progress.unwrap_or((0, NO_TOTAL));
        self.done.store(done, Ordering::SeqCst);
        self.total.store(total, Ordering::SeqCst);
        *lock(&self.detail) = Some(detail.to_string());
        self.report();
    }

    /// A count to show next to the progress from now on ("skipped 3"). It
    /// goes out with the next progress event.
    pub fn set_note(&self, kind: NoteKind, count: u64) {
        *lock(&self.note) = Some(Note { kind, count });
        *lock(&self.last_emit) = None;
        self.report();
    }

    fn report(&self) {
        let (Some(id), Some(emit)) = (&self.id, &self.emit) else {
            return;
        };
        {
            let mut last = lock(&self.last_emit);
            if last.is_some_and(|t| t.elapsed() < self.every) {
                return;
            }
            *last = Some(Instant::now());
        }
        let total = self.total.load(Ordering::SeqCst);
        emit(OpProgress {
            op_id: id.clone(),
            done: self.done.load(Ordering::SeqCst),
            total: (total != NO_TOTAL).then_some(total),
            detail: lock(&self.detail).clone(),
            note: *lock(&self.note),
        });
    }
}

impl Drop for Op {
    fn drop(&mut self) {
        if let (Some(entries), Some(id)) = (&self.entries, &self.id) {
            lock(entries).remove(id);
        }
    }
}

/// Test helpers: an event sink that records, and one that cancels.
#[cfg(test)]
pub(crate) mod testing {
    use super::*;

    pub(crate) type Events = Arc<Mutex<Vec<OpProgress>>>;

    /// A registry, plus an op `id` on it whose every event is recorded.
    pub(crate) fn recorded(id: &str) -> (Arc<OpRegistry>, Op, Events) {
        let reg = Arc::new(OpRegistry::default());
        let events = Events::default();
        let sink = Arc::clone(&events);
        let op = reg.start_with(Some(id.into()), Duration::ZERO, move |p| lock(&sink).push(p));
        (reg, op, events)
    }

    /// An op `id` that cancels itself at its first progress event, i.e. once
    /// some of the work is done. Returns the events it saw.
    pub(crate) fn cancels_at_first_event(id: &str) -> (Arc<OpRegistry>, Op, Events) {
        let reg = Arc::new(OpRegistry::default());
        let events = Events::default();
        let (sink, canceller, cid) = (Arc::clone(&events), Arc::clone(&reg), id.to_string());
        let op = reg.start_with(Some(id.into()), Duration::ZERO, move |p| {
            lock(&sink).push(p);
            canceller.cancel(&cid);
        });
        (reg, op, events)
    }

    pub(crate) fn events(e: &Events) -> Vec<OpProgress> {
        lock(e).clone()
    }
}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;

    #[test]
    fn progress_is_sent_at_most_once_per_interval() {
        let reg = OpRegistry::default();
        let sent = Events::default();
        let sink = Arc::clone(&sent);
        let op = reg.start_with(Some("slow".into()), Duration::from_secs(3600), move |p| {
            lock(&sink).push(p)
        });
        op.set_total(10);
        op.advance(1);
        op.advance(1);
        // Only the first report goes out within the hour.
        assert_eq!(
            events(&sent),
            vec![OpProgress { op_id: "slow".into(), done: 0, total: Some(10), detail: None, note: None }]
        );

        let (_reg, op, sent) = recorded("fast");
        op.advance(3);
        op.advance(4);
        let got: Vec<_> = events(&sent).iter().map(|p| (p.done, p.total)).collect();
        assert_eq!(got, vec![(3, None), (7, None)]);
    }

    #[test]
    fn a_step_sets_the_detail_and_replaces_the_count() {
        let (_reg, op, sent) = recorded("steps");
        op.set_step("Receiving objects:  40% (4/10)", Some((4, 10)));
        op.set_step("Resolving deltas", None);
        let got: Vec<_> = events(&sent).into_iter().map(|p| (p.done, p.total, p.detail)).collect();
        assert_eq!(
            got,
            vec![
                (4, Some(10), Some("Receiving objects:  40% (4/10)".to_string())),
                (0, None, Some("Resolving deltas".to_string())),
            ]
        );
    }

    #[test]
    fn cancel_reaches_a_running_op_and_drop_unregisters() {
        let (reg, op, _) = recorded("run");
        assert_eq!(op.check(), Ok(()));
        reg.cancel("run");
        assert!(op.cancelled());
        assert_eq!(op.check(), Err(CANCELLED.to_string()));
        assert_eq!(op.check_io().unwrap_err().to_string(), CANCELLED);
        drop(op);
        assert!(lock(&reg.entries).is_empty());
    }

    #[test]
    fn a_cancel_that_comes_first_stops_the_op_when_it_starts() {
        let reg = OpRegistry::default();
        reg.cancel("early");
        let op = reg.start_with(Some("early".into()), Duration::ZERO, |_| {});
        assert!(op.cancelled());
        // Other ids are unaffected.
        assert!(!reg.start_with(Some("other".into()), Duration::ZERO, |_| {}).cancelled());
    }

    #[test]
    fn an_unclaimed_cancel_expires() {
        let reg = OpRegistry::default();
        reg.cancel("gone");
        lock(&reg.entries).get_mut("gone").unwrap().unclaimed_since =
            Instant::now().checked_sub(EARLY_CANCEL_TTL + Duration::from_secs(1));
        // Any start sweeps it, so a later op reusing the id isn't cancelled.
        drop(reg.start_with(Some("next".into()), Duration::ZERO, |_| {}));
        assert!(lock(&reg.entries).is_empty());
        assert!(!reg.start_with(Some("gone".into()), Duration::ZERO, |_| {}).cancelled());
    }

    /// An op on `reg` that records its questions; `answer` gets each one
    /// on another thread, as the page would.
    fn asking_op(
        reg: &Arc<OpRegistry>,
        id: &str,
        answer: impl Fn(&OpRegistry, &OpAsk) + Send + Sync + 'static,
    ) -> (Op, Arc<Mutex<Vec<OpAsk>>>) {
        let asked = Arc::new(Mutex::new(Vec::new()));
        let (sink, reg2) = (Arc::clone(&asked), Arc::clone(reg));
        let answer = Arc::new(answer);
        let op = reg.start_with(Some(id.into()), Duration::ZERO, |_| {}).asking_with(move |q| {
            lock(&sink).push(q.clone());
            let (reg, answer) = (Arc::clone(&reg2), Arc::clone(&answer));
            std::thread::spawn(move || answer(&reg, &q));
        });
        (op, asked)
    }

    #[test]
    fn a_question_waits_for_its_own_answer() {
        let reg = Arc::new(OpRegistry::default());
        let (op, asked) = asking_op(&reg, "q1", |reg, q| {
            // An answer to another question, or another op, is not this one's.
            reg.answer(&q.op_id, q.ask_id + 7, "wrong".into());
            reg.answer("someone-else", q.ask_id, "wrong".into());
            reg.answer(&q.op_id, q.ask_id, format!("answer {}", q.ask_id));
        });
        assert!(op.can_ask());
        assert_eq!(op.ask(serde_json::json!({ "kind": "link" })).as_deref(), Some("answer 1"));
        assert_eq!(op.ask(serde_json::json!({ "kind": "name" })).as_deref(), Some("answer 2"));
        let asked = lock(&asked).clone();
        assert_eq!(asked.len(), 2);
        assert_eq!(asked[0], OpAsk { op_id: "q1".into(), ask_id: 1, question: serde_json::json!({ "kind": "link" }) });
        // A late answer to a question already answered changes nothing.
        reg.answer("q1", 2, "late".into());
        assert!(lock(&op.asking.slot).answer.is_none());
    }

    #[test]
    fn a_cancel_ends_the_wait_for_an_answer() {
        let reg = Arc::new(OpRegistry::default());
        let (op, _) = asking_op(&reg, "q2", |reg, q| reg.cancel(&q.op_id));
        assert_eq!(op.ask(serde_json::json!({})), None);
        assert!(op.cancelled());
        // Once cancelled it doesn't ask again.
        assert_eq!(op.ask(serde_json::json!({})), None);
    }

    #[test]
    fn a_window_that_goes_cancels_its_waiting_ops_and_silences_the_rest() {
        let reg = Arc::new(OpRegistry::default());
        let (mut waiting, _) = asking_op(&reg, "w1", |reg, _| {
            reg.orphan_window("main");
        });
        waiting.set_window("main");
        let (mut running, asked) = asking_op(&reg, "w2", |_, _| {});
        running.set_window("main");
        let (mut other, _) = asking_op(&reg, "w3", |reg, q| reg.answer(&q.op_id, q.ask_id, "skip".into()));
        other.set_window("main-2");

        assert_eq!(waiting.ask(serde_json::json!({})), None);
        assert!(waiting.cancelled());
        // The one that wasn't waiting runs on, and can't ask any more.
        assert!(!running.cancelled());
        assert!(!running.can_ask());
        assert_eq!(running.ask(serde_json::json!({})), None);
        assert!(lock(&asked).is_empty());
        // Another window's op is untouched.
        assert_eq!(other.ask(serde_json::json!({})).as_deref(), Some("skip"));
    }

    #[test]
    fn an_untracked_op_cant_ask() {
        let op = Op::untracked().asking_with(|_| panic!("untracked ops ask nothing"));
        assert!(!op.can_ask());
        assert_eq!(op.ask(serde_json::json!({})), None);
        assert!(!op.cancelled());
    }

    #[test]
    fn a_note_goes_out_with_the_progress() {
        let (_reg, op, sent) = recorded("note");
        op.set_total(10);
        op.set_note(NoteKind::Skipped, 2);
        op.advance(4);
        let got: Vec<_> = events(&sent).into_iter().map(|p| (p.done, p.note)).collect();
        let note = Some(Note { kind: NoteKind::Skipped, count: 2 });
        assert_eq!(got, vec![(0, None), (0, note), (4, note)]);
    }

    /// The page reads the note as `{ kind, count }` (src/opStore.ts `OpNote`).
    #[test]
    fn a_note_goes_to_the_page_as_a_kind_and_a_count() {
        let note = |kind, count| serde_json::to_value(Note { kind, count }).unwrap();
        assert_eq!(note(NoteKind::Skipped, 1204), serde_json::json!({ "kind": "skipped", "count": 1204 }));
        assert_eq!(note(NoteKind::Files, 3), serde_json::json!({ "kind": "files", "count": 3 }));
    }

    #[test]
    fn an_untracked_op_is_never_cancelled_and_sends_nothing() {
        let reg = OpRegistry::default();
        let op = reg.start_with(None, Duration::ZERO, |_| panic!("untracked ops send nothing"));
        op.set_total(5);
        op.advance(5);
        reg.cancel("anything");
        assert!(!op.cancelled());
        assert_eq!(op.check(), Ok(()));
    }
}
