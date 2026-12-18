//! The walk the searches make of a folder. Its own file, with nothing but
//! `ignore` and std, so its Windows half can be type-checked on Linux
//! (`#[path]` into a scratch crate; see "Toolchains" in the machine notes).

/// The walk Find in Files, Find File by Name and Find & Replace make of
/// `root`: `.gitignore` and the like are honored, and hidden entries are
/// left out as the listing hides them. Outside Windows that's a leading
/// dot (`ignore`'s own filter). On Windows it's the Hidden or System
/// attribute (`listing::attrs_hidden`); `ignore`'s filter there would also
/// leave out every dot-name, which Windows doesn't hide (`.gitignore`,
/// `.config`).
pub(in crate::commands) fn walk_from(root: impl AsRef<std::path::Path>) -> ignore::WalkBuilder {
    let mut walk = ignore::WalkBuilder::new(root);
    walk.standard_filters(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // The walk has each entry's attributes from the folder's
        // enumeration, so this opens nothing. The root is searched
        // whatever its attributes.
        walk.hidden(false).filter_entry(|e| {
            e.depth() == 0 || !e.metadata().is_ok_and(|m| crate::commands::listing::attrs_hidden(m.file_attributes()))
        });
    }
    walk
}
