use serde::Serialize;
use tauri::State;

use super::clamp_limit;
use crate::ops::{Op, OpRegistry};

// ---------- find in files (ripgrep-style content search) ----------

#[derive(Debug, Serialize, Clone)]
pub struct FindMatch {
    pub path: String,
    pub line_no: u32,
    pub line: String,
}

/// What a content search found, and what it left unread.
#[derive(Debug, Serialize, Default)]
pub struct FindResult {
    pub matches: Vec<FindMatch>,
    /// Files it didn't read because their contents may have to be fetched
    /// first (`cloud.rs`). Searched too when `include_cloud` is set.
    pub cloud_skipped: u32,
}

const FIND_MAX_FILE_BYTES: u64 = 1 << 20; // 1 MiB per task spec
const FIND_HARD_CAP: usize = 10_000;

#[path = "search_walk.rs"]
mod walk;
pub(super) use walk::walk_from;

/// Search the files under `root` for `query`. With `op_id` it reports files
/// searched and can be cancelled (see ops.rs); a cancelled search returns
/// "cancelled", not the matches found so far. Cloud files aren't read (a
/// search would download every one) unless `include_cloud` says so; the
/// result counts them.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn find_in_files(
    window: tauri::WebviewWindow,
    ops: State<'_, OpRegistry>,
    root: String,
    query: String,
    case_insensitive: bool,
    max_results: u32,
    op_id: Option<String>,
    include_cloud: Option<bool>,
) -> Result<FindResult, String> {
    let cloud = crate::cloud::CloudWalk::new(std::path::Path::new(&root));
    let op = ops.start(op_id, &window);
    search_contents(&root, &query, case_insensitive, max_results, &op, (!include_cloud.unwrap_or(false)).then_some(&cloud))
}

/// `skip_cloud`: leave the files it says are cloud files unread, and count
/// them.
fn search_contents(
    root: &str,
    query: &str,
    case_insensitive: bool,
    max_results: u32,
    op: &Op,
    skip_cloud: Option<&crate::cloud::CloudWalk>,
) -> Result<FindResult, String> {
    use grep_regex::RegexMatcherBuilder;
    use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, Sink, SinkMatch};
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::sync::{Arc, Mutex};

    if query.is_empty() {
        return Ok(FindResult::default());
    }
    let cap = clamp_limit(max_results as usize, 500, FIND_HARD_CAP);

    let pattern = regex::escape(query);
    let matcher = RegexMatcherBuilder::new()
        .case_insensitive(case_insensitive)
        .build(&pattern)
        .map_err(|e| format!("regex build: {}", e))?;

    let results: Arc<Mutex<Vec<FindMatch>>> = Arc::new(Mutex::new(Vec::new()));
    let done = Arc::new(AtomicBool::new(false));
    let cloud_skipped = AtomicU32::new(0);
    let cloud_skipped = &cloud_skipped;

    let walker = walk_from(root).build_parallel();

    walker.run(|| {
        let results = Arc::clone(&results);
        let done = Arc::clone(&done);
        let matcher = matcher.clone();
        Box::new(move |entry| {
            use ignore::WalkState;
            if done.load(Ordering::Relaxed) || op.cancelled() {
                return WalkState::Quit;
            }
            let entry = match entry {
                Ok(e) => e,
                Err(_) => return WalkState::Continue,
            };
            // Only search regular files.
            let is_file = entry.file_type().map(|ft| ft.is_file()).unwrap_or(false);
            if !is_file {
                return WalkState::Continue;
            }
            // Skip files > 1 MiB.
            if let Ok(meta) = entry.metadata() {
                if meta.len() > FIND_MAX_FILE_BYTES {
                    return WalkState::Continue;
                }
                // And files whose contents would have to be fetched: known
                // from the entry's metadata and its mount, not from reading.
                if skip_cloud.is_some_and(|c| c.is_cloud(entry.path(), &meta)) {
                    cloud_skipped.fetch_add(1, Ordering::Relaxed);
                    return WalkState::Continue;
                }
            }
            let path = entry.path().to_path_buf();

            struct CollectSink<'a> {
                path: String,
                out: &'a Arc<Mutex<Vec<FindMatch>>>,
                cap: usize,
                done: &'a Arc<AtomicBool>,
            }
            impl<'a> Sink for CollectSink<'a> {
                type Error = std::io::Error;
                fn matched(
                    &mut self,
                    _searcher: &Searcher,
                    mat: &SinkMatch<'_>,
                ) -> Result<bool, Self::Error> {
                    let line_no = mat.line_number().unwrap_or(0) as u32;
                    let bytes = mat.bytes();
                    let line = String::from_utf8_lossy(bytes)
                        .trim_end_matches(['\n', '\r'])
                        .to_string();
                    let mut guard = crate::lock(self.out);
                    if guard.len() >= self.cap {
                        self.done.store(true, Ordering::Relaxed);
                        return Ok(false);
                    }
                    guard.push(FindMatch {
                        path: self.path.clone(),
                        line_no,
                        line,
                    });
                    if guard.len() >= self.cap {
                        self.done.store(true, Ordering::Relaxed);
                        return Ok(false);
                    }
                    Ok(true)
                }
            }

            let mut searcher = SearcherBuilder::new()
                .binary_detection(BinaryDetection::quit(b'\x00'))
                .line_number(true)
                .build();
            let sink = CollectSink {
                path: path.to_string_lossy().to_string(),
                out: &results,
                cap,
                done: &done,
            };
            let _ = searcher.search_path(&matcher, &path, sink);
            op.advance(1);

            if done.load(Ordering::Relaxed) {
                WalkState::Quit
            } else {
                WalkState::Continue
            }
        })
    });

    let mut out = match Arc::try_unwrap(results) {
        Ok(m) => m.into_inner().unwrap_or_default(),
        Err(arc) => {
            let guard = arc.lock().map_err(|e| e.to_string())?;
            guard.clone()
        }
    };
    if out.len() > cap {
        out.truncate(cap);
    }
    op.check()?;
    Ok(FindResult { matches: out, cloud_skipped: cloud_skipped.load(Ordering::Relaxed) })
}

// ---------- find file by name ----------

/// Walk `root` recursively via ignore::WalkBuilder honoring .gitignore/hidden,
/// and return up to `max_results` paths whose filename contains `pattern`
/// (case-insensitive substring match). Empty pattern → empty result.
/// With `op_id` it reports entries looked at and can be cancelled.
#[tauri::command(async)]
pub fn find_file_by_name(
    window: tauri::WebviewWindow,
    ops: State<'_, OpRegistry>,
    root: String,
    pattern: String,
    max_results: u32,
    op_id: Option<String>,
) -> Result<Vec<String>, String> {
    search_names(&root, &pattern, max_results, &ops.start(op_id, &window))
}

fn search_names(root: &str, pattern: &str, max_results: u32, op: &Op) -> Result<Vec<String>, String> {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};

    if pattern.is_empty() {
        return Ok(Vec::new());
    }
    let cap = clamp_limit(max_results as usize, 500, FIND_HARD_CAP);
    // Inside an archive the names come from its index.
    if let Some(found) = super::archive_view::search_names(root, pattern, cap, op) {
        return found;
    }
    let needle = pattern.to_ascii_lowercase();

    let results: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let done = Arc::new(AtomicBool::new(false));

    let walker = walk_from(root).build_parallel();
    walker.run(|| {
        let results = Arc::clone(&results);
        let done = Arc::clone(&done);
        let needle = needle.clone();
        Box::new(move |entry| {
            use ignore::WalkState;
            if done.load(Ordering::Relaxed) || op.cancelled() {
                return WalkState::Quit;
            }
            let entry = match entry {
                Ok(e) => e,
                Err(_) => return WalkState::Continue,
            };
            op.advance(1);
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if !name.contains(&needle) {
                return WalkState::Continue;
            }
            let path_str = entry.path().to_string_lossy().to_string();
            let mut guard = match results.lock() {
                Ok(g) => g,
                Err(_) => return WalkState::Continue,
            };
            if guard.len() >= cap {
                done.store(true, Ordering::Relaxed);
                return WalkState::Quit;
            }
            guard.push(path_str);
            if guard.len() >= cap {
                done.store(true, Ordering::Relaxed);
                return WalkState::Quit;
            }
            WalkState::Continue
        })
    });

    let out = Arc::try_unwrap(results)
        .map(|m| m.into_inner().unwrap_or_default())
        .unwrap_or_else(|arc| arc.lock().map(|g| g.clone()).unwrap_or_default());
    op.check()?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::testing::{put, s, Scratch};
    use crate::ops::testing::{events, recorded};
    use crate::ops::{OpRegistry, CANCELLED};
    use std::time::Duration;

    fn three_files(name: &str) -> Scratch {
        let d = Scratch::new(name);
        put(&d.join("a.txt"), "needle here");
        put(&d.join("b.txt"), "nothing");
        put(&d.join("sub/c.txt"), "a needle too");
        d
    }

    #[test]
    fn searches_report_what_they_looked_at() {
        let d = three_files("find-progress");
        let (_reg, op, seen) = recorded("f1");
        let found = search_contents(&s(d.path()), "needle", false, 0, &op, None).unwrap();
        assert_eq!((found.matches.len(), found.cloud_skipped), (2, 0));
        // One event per file searched; no total for a search.
        let seen = events(&seen);
        assert_eq!(seen.iter().map(|p| p.done).max(), Some(3));
        assert!(seen.iter().all(|p| p.total.is_none()));

        let (_reg, op, seen) = recorded("f2");
        assert_eq!(search_names(&s(d.path()), "C.TXT", 0, &op).unwrap().len(), 1);
        // The root, a.txt, b.txt, sub and sub/c.txt.
        assert_eq!(events(&seen).iter().map(|p| p.done).max(), Some(5));
    }

    /// A search doesn't read files on a cloud mount (it would download
    /// each one): it counts them, and reads them when asked to.
    #[cfg(unix)]
    #[test]
    fn a_search_leaves_cloud_files_unread_and_counts_them() {
        use crate::cloud::{CloudMounts, CloudWalk};
        let d = three_files("find-cloud");
        put(&d.join("sub/d.txt"), "no match");
        let real = std::fs::canonicalize(d.path()).unwrap();
        let sub = s(&real.join("sub"));
        let cloud = CloudWalk::with_mounts(d.path(), CloudMounts::from_points([(sub.as_str(), "fuse.rclone")]));
        let found = search_contents(&s(d.path()), "needle", false, 0, &Op::untracked(), Some(&cloud)).unwrap();
        assert_eq!(found.matches.iter().map(|m| m.path.clone()).collect::<Vec<_>>(), [s(&d.join("a.txt"))]);
        // Both files there, whether or not they'd have matched.
        assert_eq!(found.cloud_skipped, 2);
        // "Search them too".
        let all = search_contents(&s(d.path()), "needle", false, 0, &Op::untracked(), None).unwrap();
        assert_eq!((all.matches.len(), all.cloud_skipped), (2, 0));
    }

    /// The searches leave out what the listing hides: a leading dot outside
    /// Windows; on Windows the Hidden or System attribute, and a dot-name
    /// is a plain name. Find & Replace walks the same way (`walk_from`).
    #[test]
    fn searches_leave_out_what_the_listing_hides() {
        let d = Scratch::new("find-hidden");
        put(&d.join(".config/needle.txt"), "needle");
        put(&d.join("plain/needle.txt"), "needle");
        put(&d.join("secret/needle.txt"), "needle");
        #[cfg(windows)]
        {
            let hide = std::process::Command::new("attrib").arg("+h").arg(d.join("secret")).status().unwrap();
            assert!(hide.success());
        }
        #[cfg(not(windows))]
        std::fs::rename(d.join("secret"), d.join(".secret")).unwrap();
        let want: Vec<String> = if cfg!(windows) { vec![".config", "plain"] } else { vec!["plain"] }
            .into_iter()
            .map(|dir| s(&d.join(dir).join("needle.txt")))
            .collect();

        let mut names = search_names(&s(d.path()), "needle", 0, &Op::untracked()).unwrap();
        names.sort();
        assert_eq!(names, want);
        let mut found: Vec<String> =
            search_contents(&s(d.path()), "needle", false, 0, &Op::untracked(), None).unwrap().matches.into_iter().map(|m| m.path).collect();
        found.sort();
        assert_eq!(found, want);
        // A hidden root is searched all the same.
        #[cfg(windows)]
        let root = d.join("secret");
        #[cfg(not(windows))]
        let root = d.join(".secret");
        assert_eq!(search_names(&s(&root), "needle", 0, &Op::untracked()).unwrap().len(), 1);
    }

    #[test]
    fn a_cancelled_search_returns_cancelled_not_partial_results() {
        let d = three_files("find-cancel");
        let reg = OpRegistry::default();
        reg.cancel("f3");
        let op = reg.start_with(Some("f3".into()), Duration::ZERO, |_| {});
        let err = search_contents(&s(d.path()), "needle", false, 0, &op, None).unwrap_err();
        assert_eq!(err, CANCELLED);
        reg.cancel("f4");
        let op = reg.start_with(Some("f4".into()), Duration::ZERO, |_| {});
        assert_eq!(search_names(&s(d.path()), "txt", 0, &op), Err(CANCELLED.to_string()));
    }
}
