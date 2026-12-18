use serde::Serialize;
use std::path::{Path, PathBuf};
use super::file_info::system_time_to_ms;
use super::git::scan_repo_statuses;
use crate::error::{Action, AppError};

#[derive(Debug, Serialize)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub kind: String,   // folder | text | code | img | archive | exec | bin
    pub size: u64,
    pub modified_ms: i64,
    pub hidden: bool,
    pub ext: String,
    pub is_symlink: bool,
    /// True when the on-disk path isn't valid UTF-8, i.e. `name`/`path` are
    /// lossy renderings (U+FFFD substitutions) that cannot address the real
    /// file — the frontend blocks mutating ops on such entries.
    pub lossy: bool,
    /// Per-row git status relative to the repo containing the listing dir.
    /// One of: "M" (modified), "A" (added/new), "D" (deleted), "U" (conflicted),
    /// "?" (untracked); see `git_status_code`. `None` for clean, ignored or
    /// outside-repo.
    pub git: Option<String>,
    /// Reading the contents may fetch them from somewhere else (`cloud.rs`):
    /// on Windows a file that isn't on this PC, on Linux a file on a cloud
    /// mount. Left out of the JSON when false.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub cloud: bool,
}

#[tauri::command]
pub fn home_dir() -> Option<String> {
    home_dir_path().map(|p| p.to_string_lossy().into_owned())
}

pub(crate) fn home_dir_path() -> Option<PathBuf> {
    home_from(|k| std::env::var(k).ok()).map(PathBuf::from)
}

/// Windows reads USERPROFILE first; HOME there is only set by unix-style
/// tools and may point elsewhere. Unix trusts HOME alone, since under WSL a
/// USERPROFILE forwarded via WSLENV is a Windows path. Empty means unset.
fn home_from(get: impl Fn(&str) -> Option<String>) -> Option<String> {
    #[cfg(windows)]
    const VARS: &[&str] = &["USERPROFILE", "HOME"];
    #[cfg(not(windows))]
    const VARS: &[&str] = &["HOME"];
    VARS.iter().filter_map(|k| get(k)).find(|v| !v.is_empty())
}

pub(super) fn kind_from_ext(ext: &str, is_dir: bool) -> &'static str {
    if is_dir {
        return "folder";
    }
    match ext.to_ascii_lowercase().as_str() {
        "md" | "txt" | "log" | "env" | "gitignore" | "ini" | "toml" | "cfg" => "text",
        "rs" | "py" | "js" | "ts" | "tsx" | "jsx" | "json" | "yaml" | "yml" | "go" | "c" | "cpp"
        | "h" | "hpp" | "java" | "cs" | "html" | "css" | "scss" | "sh" | "ps1" => "code",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "ico" => "img",
        "zip" | "tar" | "gz" | "zst" | "7z" | "rar" | "xz" | "bz2" => "archive",
        "exe" | "bat" | "cmd" | "msi" => "exec",
        _ => "bin",
    }
}

pub(super) fn canonicalize_soft(p: impl AsRef<Path>) -> PathBuf {
    let p = p.as_ref();
    dunce::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

/// The entry for `path`, whose own (not followed) metadata is `link_meta`.
/// Hidden-ness belongs to a link itself, but kind/size/mtime describe what
/// it points at, so a linked folder opens like a folder. A dangling link
/// keeps its own.
fn entry_from(raw_path: PathBuf, name: String, link_meta: std::fs::Metadata) -> FileEntry {
    let target = if link_meta.file_type().is_symlink() { std::fs::metadata(&raw_path).ok() } else { None };
    entry_with(raw_path, name, link_meta, target)
}

/// `entry_from` with a link's target already read (`target`, None when it
/// can't be: a dangling link).
fn entry_with(raw_path: PathBuf, name: String, link_meta: std::fs::Metadata, target: Option<std::fs::Metadata>) -> FileEntry {
    let hidden = is_hidden(&name, &link_meta);
    let is_symlink = link_meta.file_type().is_symlink();
    let meta = if is_symlink { target.unwrap_or(link_meta) } else { link_meta };
    let is_dir = meta.is_dir();
    let ext = raw_path
        .extension()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let size = if is_dir { 0 } else { meta.len() };
    let modified_ms = meta.modified().ok().and_then(system_time_to_ms).unwrap_or(0);
    let lossy = raw_path.to_str().is_none();
    FileEntry {
        name,
        path: raw_path.to_string_lossy().to_string(),
        kind: kind_from_ext(&ext, is_dir).to_string(),
        size,
        modified_ms,
        hidden,
        ext,
        is_symlink,
        lossy,
        git: None,
        cloud: false,
    }
}

/// One path's entry, as `list_dir` would list it (no git label); None when
/// nothing is there. `cloud` is the walk that found it.
pub(crate) fn entry_at(path: &Path, cloud: &crate::cloud::CloudWalk) -> Option<FileEntry> {
    let link_meta = std::fs::symlink_metadata(path).ok()?;
    let name = path.file_name()?.to_string_lossy().to_string();
    let cloud = cloud.is_cloud(path, &link_meta);
    let mut entry = entry_from(path.to_path_buf(), name, link_meta);
    entry.cloud = cloud;
    Some(entry)
}

/// The folder a listing reads and joins its entries' names to: the path as
/// it was asked for. On Windows that's its plain form (`winpath`).
fn listing_base(path: &str) -> PathBuf {
    #[cfg(windows)]
    let path = crate::winpath::listing_base(path);
    PathBuf::from(path)
}

/// The entries of `path`, each with its path under `path` as it was asked
/// for: a folder reached through a link, a mapped or subst drive or a
/// junction lists its entries there, not under what it resolves to, so the
/// breadcrumb, the tree and saved paths stay where the user went. Only the
/// git labels need the resolved folder.
#[tauri::command(async)]
pub fn list_dir(path: String, show_hidden: bool) -> Result<Vec<FileEntry>, AppError> {
    let p = listing_base(&path);
    let mut out = Vec::new();
    let rd = std::fs::read_dir(&p).map_err(|e| AppError::io(Action::Open, &p, &e))?;
    let real = canonicalize_soft(&p);
    // Cloud files are marked from what the enumeration already gives
    // (Windows: each entry's attributes) or from the folder's mount
    // (Linux: asked once here). No entry is opened for it.
    #[cfg(target_os = "linux")]
    let (mounts, points) = {
        let table = std::fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
        (crate::cloud::CloudMounts::from_mountinfo(&table), MountPoints::from_mountinfo(&table))
    };
    #[cfg(not(target_os = "linux"))]
    let mounts = crate::cloud::CloudMounts::current();
    let folder_cloud = mounts.holds(&real);
    // Entries that may be on a file system that doesn't answer: read last,
    // on threads, with a deadline (`slow_entries`).
    #[cfg(target_os = "linux")]
    let mut slow = Vec::new();
    for entry in rd.flatten() {
        #[cfg(target_os = "linux")]
        if let Some(is_symlink) = points.may_hang(&real, &entry) {
            slow.push(Slow { path: entry.path(), name: entry.file_name().to_string_lossy().into_owned(), is_symlink });
            continue;
        }
        // DirEntry::metadata doesn't follow links.
        let link_meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let name = entry.file_name().to_string_lossy().to_string();
        if !show_hidden && is_hidden(&name, &link_meta) {
            continue;
        }
        let entry_path = entry.path();
        let cloud = mounts.entry_is_cloud(folder_cloud, &entry_path, &link_meta);
        let mut fe = entry_from(entry_path, name, link_meta);
        fe.cloud = cloud;
        out.push(fe);
    }
    #[cfg(target_os = "linux")]
    {
        slow.retain(|s| show_hidden || !name_hidden(&s.name));
        out.extend(slow_entries(slow, MOUNT_WITHIN, read_metas, |path, link_meta| mounts.entry_is_cloud(folder_cloud, path, link_meta)));
    }
    // Compute per-row git status by opening the repo containing this dir, if
    // any, and building an absolute-path -> status-char map. Cheap on
    // normally-sized repos (single-digit ms for <1k files). If anything
    // fails (no repo, corrupt, permissions), fall through with all `git`
    // fields left None — we just don't show the column.
    if let Some(git_map) = scan_repo_statuses(&real) {
        for fe in out.iter_mut() {
            // The scan's keys are under the canonical folder, so each entry
            // is looked up by its name there. Canonicalizing the entry's own
            // path would resolve a symlink to its target and give the link
            // its target's label.
            if let Some(flag) = git_map.get(&real.join(&fe.name)) {
                fe.git = Some(flag.clone());
            }
        }
    }
    // Folders first, then by name ignoring ASCII case: a fixed order for the
    // rows a selection indexes, not the order shown. The page sorts what it
    // shows with the locale's collator (src/locale.ts `compareNames`), the
    // one source of that order. Each key is built once, not twice per
    // comparison, and the sort is stable.
    out.sort_by_cached_key(|e| (e.kind != "folder", e.name.to_ascii_lowercase()));
    Ok(out)
}

/// What `path` is now: "folder" or "file", following links (a dangling
/// link is a "file"), or `None` when nothing is there. One stat, for the
/// sidebar tree to check a row before it opens it.
#[tauri::command(async)]
pub fn path_kind(path: String) -> Option<&'static str> {
    let p = Path::new(&path);
    match std::fs::metadata(p) {
        Ok(m) if m.is_dir() => Some("folder"),
        Ok(_) => Some("file"),
        Err(_) => std::fs::symlink_metadata(p).ok().map(|_| "file"),
    }
}

/// `path` with its links resolved (a symlink or junction; on Windows also a
/// mapped or `subst` drive), or as it came when it can't be. Listings keep
/// the path they were asked for, so two tabs can show one folder under two
/// paths; the page compares these to tell (`transfer.ts`). Never shown.
#[tauri::command(async)]
pub fn real_path(path: String) -> String {
    canonicalize_soft(&path).to_string_lossy().into_owned()
}

/// Hidden on Windows is the Hidden or System attribute, as in Explorer: a
/// leading dot means nothing there (`.gitignore`, `.config` are plain names).
#[cfg(windows)]
fn is_hidden(_name: &str, meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    attrs_hidden(meta.file_attributes())
}

/// Windows file attributes that hide an entry: Hidden or System. The
/// searches' walks hide the same (`search::walk_from`).
#[cfg_attr(not(windows), allow(dead_code))]
pub(super) fn attrs_hidden(attrs: u32) -> bool {
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    const FILE_ATTRIBUTE_SYSTEM: u32 = 0x4;
    attrs & (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM) != 0
}

#[cfg(not(windows))]
fn is_hidden(name: &str, _meta: &std::fs::Metadata) -> bool {
    name_hidden(name)
}

/// Hidden outside Windows: a leading dot, nothing else.
#[cfg(not(windows))]
fn name_hidden(name: &str) -> bool {
    name.starts_with('.')
}

#[cfg(target_os = "linux")]
use slow_mounts::{read_metas, slow_entries, MountPoints, Slow, MOUNT_WITHIN};

/// Mount points that may not answer (Linux). A network share whose server
/// stopped answering holds every stat that reaches it, for minutes, and a
/// stat of a mount point (or through a link into one) reaches it. A listing
/// reads such entries last, each on a thread, and waits for them at most
/// `MOUNT_WITHIN`; a row that doesn't answer by then is listed without its
/// details: a folder, size 0, no date.
#[cfg(target_os = "linux")]
mod slow_mounts {
    use super::{entry_with, name_hidden, FileEntry};
    use std::collections::{BTreeSet, HashMap};
    use std::fs::Metadata;
    use std::path::{Component, Path, PathBuf};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// How long a listing waits for its entries on other mounts.
    pub(super) const MOUNT_WITHIN: Duration = Duration::from_millis(300);

    /// The mount points, read once per listing.
    #[derive(Debug, Default)]
    pub(super) struct MountPoints {
        pub(super) points: Vec<PathBuf>,
    }

    impl MountPoints {
        /// From the text of `/proc/self/mountinfo` (`devices/mounts.rs` parses it).
        pub(super) fn from_mountinfo(text: &str) -> Self {
            let points = crate::devices::mounts::parse_mountinfo(text).into_iter().map(|m| PathBuf::from(m.point)).collect();
            MountPoints { points }
        }

        pub(super) fn is_point(&self, path: &Path) -> bool {
            self.points.iter().any(|p| p == path)
        }

        /// The deepest mount point holding `path`.
        fn mount_of(&self, path: &Path) -> Option<&Path> {
            self.points.iter().filter(|p| path.starts_with(p)).max_by_key(|p| p.as_os_str().len()).map(PathBuf::as_path)
        }

        /// Whether a link in `folder` (links resolved) whose text is `to`
        /// leads onto another mount than the folder's. Read from the text
        /// alone: `..` is taken as written, and links further along aren't
        /// followed.
        pub(super) fn leads_away(&self, folder: &Path, to: &Path) -> bool {
            self.mount_of(&lexical(&folder.join(to))) != self.mount_of(folder)
        }

        /// Whether reading `entry` of `folder` (links resolved) may reach
        /// another file system: a mount point, or a link that leads onto
        /// another mount. `Some(is_symlink)` when it may. Nothing here
        /// stats anything past the folder.
        pub(super) fn may_hang(&self, folder: &Path, entry: &std::fs::DirEntry) -> Option<bool> {
            let at = folder.join(entry.file_name());
            if self.is_point(&at) {
                return Some(false);
            }
            // The type comes with the name on the file systems Linux uses
            // for folders; reading a link's text doesn't touch its target.
            let link = entry.file_type().is_ok_and(|t| t.is_symlink());
            (link && std::fs::read_link(&at).is_ok_and(|to| self.leads_away(folder, &to))).then_some(true)
        }
    }

    /// `path` with `.` and `..` taken out as written.
    fn lexical(path: &Path) -> PathBuf {
        let mut out = PathBuf::new();
        for c in path.components() {
            match c {
                Component::CurDir => {}
                Component::ParentDir => {
                    out.pop();
                }
                other => out.push(other),
            }
        }
        out
    }

    /// An entry put off until the rest of the folder is read.
    pub(super) struct Slow {
        pub(super) path: PathBuf,
        pub(super) name: String,
        pub(super) is_symlink: bool,
    }

    /// An entry's own metadata and, for a link, its target's.
    pub(super) type Metas = (Metadata, Option<Metadata>);

    /// What a listing reads of an entry; None when it's gone.
    pub(super) fn read_metas(path: &Path) -> Option<Metas> {
        let link = std::fs::symlink_metadata(path).ok()?;
        let target = if link.file_type().is_symlink() { std::fs::metadata(path).ok() } else { None };
        Some((link, target))
    }

    /// `stat` of each path, each on a thread of its own; a path that hasn't
    /// answered within `within` is left out. Never waits longer than
    /// `within`. A path still being asked from an earlier listing isn't
    /// asked again (`devices::answers`), so a dead mount doesn't gather a
    /// stuck thread per listing.
    pub(super) fn stat_within<T: Send + 'static>(paths: &[PathBuf], within: Duration, stat: impl Fn(&Path) -> T + Send + Sync + 'static) -> HashMap<PathBuf, T> {
        let key = |p: &Path| format!("listing:{}", p.display());
        let stat = Arc::new(stat);
        let questions = paths
            .iter()
            .map(|p| {
                let (p, stat) = (p.clone(), stat.clone());
                (key(&p), Box::new(move || stat(&p)) as Box<dyn FnOnce() -> T + Send>)
            })
            .collect();
        let mut found = crate::devices::answers(questions, within);
        paths.iter().filter_map(|p| found.remove(&key(p)).map(|v| (p.clone(), v))).collect()
    }

    /// The mount points that didn't answer, logged once until they do.
    static UNANSWERED: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

    /// The rows of the entries put off, read through `stat` within
    /// `within`. `cloud` marks a row that answered (`CloudMounts::entry_is_cloud`).
    pub(super) fn slow_entries(
        slow: Vec<Slow>,
        within: Duration,
        stat: impl Fn(&Path) -> Option<Metas> + Send + Sync + 'static,
        cloud: impl Fn(&Path, &Metadata) -> bool,
    ) -> Vec<FileEntry> {
        if slow.is_empty() {
            return Vec::new();
        }
        let paths: Vec<PathBuf> = slow.iter().map(|s| s.path.clone()).collect();
        let mut found = stat_within(&paths, within, stat);
        let mut out = Vec::new();
        for s in slow {
            match found.remove(&s.path) {
                Some(Some((link_meta, target))) => {
                    crate::lock(&UNANSWERED).remove(&s.path);
                    let is_cloud = cloud(&s.path, &link_meta);
                    let mut fe = entry_with(s.path, s.name, link_meta, target);
                    fe.cloud = is_cloud;
                    out.push(fe);
                }
                // Gone meanwhile, or not readable: left out, as in the rest
                // of the folder.
                Some(None) => {}
                None => {
                    if crate::lock(&UNANSWERED).insert(s.path.clone()) {
                        log::warn!("list_dir: {} didn't answer within {} ms; listed without its details", s.path.display(), within.as_millis());
                    }
                    out.push(without_details(s));
                }
            }
        }
        out
    }

    /// The row of an entry that didn't answer: a folder, as a mount point
    /// is, with no size or date.
    fn without_details(s: Slow) -> FileEntry {
        FileEntry {
            hidden: name_hidden(&s.name),
            ext: s.path.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default(),
            lossy: s.path.to_str().is_none(),
            path: s.path.to_string_lossy().into_owned(),
            name: s.name,
            kind: "folder".to_string(),
            size: 0,
            modified_ms: 0,
            is_symlink: s.is_symlink,
            git: None,
            cloud: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use crate::commands::testing::{test_repo, commit_all};
    #[cfg_attr(windows, allow(unused_imports))]
    use crate::commands::testing::{temp_dir, s};

    #[test]
    fn kind_from_ext_dir_wins_over_ext() {
        assert_eq!(kind_from_ext("rs", true), "folder");
        assert_eq!(kind_from_ext("", true), "folder");
    }

    #[test]
    fn kind_from_ext_maps_common_types() {
        assert_eq!(kind_from_ext("md", false), "text");
        assert_eq!(kind_from_ext("rs", false), "code");
        assert_eq!(kind_from_ext("PNG", false), "img"); // case-insensitive
        assert_eq!(kind_from_ext("tar", false), "archive");
        assert_eq!(kind_from_ext("exe", false), "exec");
        assert_eq!(kind_from_ext("blob", false), "bin");
        assert_eq!(kind_from_ext("", false), "bin");
    }

    #[test]
    fn list_dir_git_labels_scan_only_the_listed_folder() {
        let (dir, repo) = test_repo("gitscope");
        let weird = "we[ir]d";
        for sub in ["sub/inner/!bang", weird] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
        }
        let files = [
            "root.txt",
            "sub/a.txt",
            "sub/b.txt",
            "sub/inner/c.txt",
            "sub/inner/!bang/z.txt",
            "we[ir]d/w.txt",
        ];
        for f in files {
            std::fs::write(dir.join(f), "v1").unwrap();
        }
        commit_all(&repo, "init");
        for f in files.iter().filter(|f| **f != "sub/b.txt") {
            std::fs::write(dir.join(f), "v2").unwrap();
        }
        std::fs::write(dir.join("sub/new.txt"), "new").unwrap();

        let labels = |rel: &str| -> HashMap<String, Option<String>> {
            list_dir(dir.join(rel).to_string_lossy().into_owned(), true)
                .unwrap()
                .into_iter()
                .map(|e| (e.name, e.git))
                .collect()
        };
        let code = |c: &str| Some(c.to_string());
        let root = labels("");
        assert_eq!(root["root.txt"], code("M"));
        assert_eq!(root["sub"], None);
        let sub = labels("sub");
        assert_eq!(sub["a.txt"], code("M"));
        assert_eq!(sub["b.txt"], None);
        assert_eq!(sub["new.txt"], code("?"));
        assert_eq!(sub["inner"], None);
        assert_eq!(labels("sub/inner")["c.txt"], code("M"));
        // A `!` past the first character is literal, so this scan is scoped.
        assert_eq!(labels("sub/inner/!bang")["z.txt"], code("M"));
        // `[` makes the path a pattern to libgit2, so this one scans the whole
        // repo; the label must still be right.
        assert_eq!(labels(weird)["w.txt"], code("M"));

        // The scan for `sub` saw nothing outside it.
        let sub_dir = dunce::canonicalize(dir.join("sub")).unwrap();
        let scanned = scan_repo_statuses(&sub_dir).unwrap();
        assert_eq!(scanned.len(), 4, "{:?}", scanned);
        assert!(scanned.keys().all(|p| p.starts_with(&sub_dir)), "{:?}", scanned);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A symlink row's git label is the link's own status, never its
    /// target's, and a target never inherits a link's status.
    #[cfg(unix)]
    #[test]
    fn list_dir_git_labels_belong_to_the_link_not_its_target() {
        use std::os::unix::fs::symlink;
        let (dir, repo) = test_repo("gitlinks");
        std::fs::write(dir.join("target.txt"), "v1").unwrap();
        std::fs::write(dir.join("target2.txt"), "v1").unwrap();
        symlink("target.txt", dir.join("link.txt")).unwrap();
        // Committed while dangling; `fresh/` only appears afterwards.
        symlink("fresh", dir.join("dirlink")).unwrap();
        commit_all(&repo, "init");
        std::fs::write(dir.join("target.txt"), "v2").unwrap();
        symlink("target2.txt", dir.join("newlink")).unwrap();
        std::fs::create_dir(dir.join("fresh")).unwrap();
        std::fs::write(dir.join("fresh/f.txt"), "new").unwrap();

        let labels: HashMap<String, Option<String>> = list_dir(s(&dir), true)
            .unwrap()
            .into_iter()
            .map(|e| (e.name, e.git))
            .collect();
        let code = |c: &str| Some(c.to_string());
        assert_eq!(labels["target.txt"], code("M"));
        assert_eq!(labels["link.txt"], None, "clean link to a modified file");
        assert_eq!(labels["newlink"], code("?"));
        assert_eq!(labels["target2.txt"], None, "clean target of an untracked link");
        assert_eq!(labels["fresh"], code("?"));
        assert_eq!(labels["dirlink"], None, "clean link to an untracked folder");

        // Listing the repo through a symlinked path gives the same labels.
        let alias = dir.with_file_name(format!("{}-alias", dir.file_name().unwrap().to_string_lossy()));
        let _ = std::fs::remove_file(&alias);
        symlink(&dir, &alias).unwrap();
        let via_alias: HashMap<String, Option<String>> = list_dir(s(&alias), true)
            .unwrap()
            .into_iter()
            .map(|e| (e.name, e.git))
            .collect();
        assert_eq!(via_alias, labels);
        let _ = std::fs::remove_file(&alias);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn list_dir_follows_links_for_kind_but_marks_them() {
        let dir = temp_dir("listlinks");
        std::fs::create_dir(dir.join("real")).unwrap();
        std::fs::write(dir.join("f.txt"), "hello").unwrap();
        std::os::unix::fs::symlink("real", dir.join("dirlink")).unwrap();
        std::os::unix::fs::symlink("f.txt", dir.join("filelink")).unwrap();
        std::os::unix::fs::symlink("missing", dir.join("broken")).unwrap();

        let entries = list_dir(s(&dir), true).unwrap();
        let get = |n: &str| entries.iter().find(|e| e.name == n).unwrap();
        assert_eq!(get("dirlink").kind, "folder");
        assert!(get("dirlink").is_symlink);
        assert_ne!(get("filelink").kind, "folder");
        assert_eq!(get("filelink").size, 5); // the target's size, not the link's
        assert!(get("filelink").is_symlink);
        assert_ne!(get("broken").kind, "folder");
        assert!(get("broken").is_symlink);
        assert!(!get("real").is_symlink);
        // Linked folders sort with the folders.
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(&names[..2], ["dirlink", "real"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(not(windows))]
    #[test]
    fn home_from_uses_home_only_on_unix() {
        let env = |pairs: &'static [(&'static str, &'static str)]| {
            move |k: &str| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string())
        };
        let both = env(&[("USERPROFILE", "C:\\Users\\me"), ("HOME", "/home/me")]);
        assert_eq!(home_from(both).as_deref(), Some("/home/me"));
        assert_eq!(home_from(env(&[("USERPROFILE", "C:\\Users\\me")])), None);
        assert_eq!(home_from(env(&[("HOME", "")])), None);
    }
}

#[cfg(test)]
#[path = "listing_tests.rs"]
mod listing_tests;
