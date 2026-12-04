# archive-open: a zip is a read-only place, spelled as a path

Date: 2026-12-04. Task 55 of `docs/plans/active/survey-3.md`. Code: `src-tauri/src/commands/archive_view.rs` (locating, the index, listing), `src/archivePlace.ts` (what the page decides), `src/state.ts` (`TabState.archive`), `src/handlers/archiveGate.ts`, `src/chooser/main.tsx`.

## Context
Double-clicking a zip opened the desktop's archive manager. The owner wanted it to open in glasshouse, as Explorer and Dolphin do.

## Decisions

**A path inside an archive is the archive's path with the entry's path joined on** (`/home/u/photos.zip/2026-08/a.jpg`, `C:\Users\u\photos.zip\2026-08\a.jpg`). The archive's root as a place is the archive file's own path. The other choices were a scheme (`zip:///home/u/photos.zip!/2026-08`) or a marker inside the path (`photos.zip!/`). Both would need every helper that carries a path (`parentPath`, `basename`, `joinPath`, the breadcrumb, history, the session, recents, pins) to learn the marker. People also read, type and paste paths, and `…/photos.zip/2026-08/` is what they'd expect.

**The file system tells an archive path from a folder, not the text.** A regular file can't have children, so `<file>/<more>` names nothing on disk. `locate` stats each prefix whose name ends in `.zip`, shortest first; the first that's a regular file is the archive. A folder named `x.zip` stays a folder. Nothing can write through such a path, because the OS refuses it; `AppError::io` turns that into "… is inside the archive “x.zip”, which is read-only."

**Only `.zip`, by extension.** `.docx`, `.xlsx`, `.odt`, `.epub`, `.jar` and `.apk` are zips inside but belong to their own apps, and keep opening with them. tar and 7z archives aren't places in this pass: listing them means running a tool and reading the whole archive. Enter on one offers Extract Here, Extract To… or the default app, and says why.

**An archive inside an archive is a file.** Opening it offers Extract To… with the reason; it isn't browsed in place.

**A tab learns it's inside an archive from its listing** (`archive_list` returns `archive: {file, inner, leftOut, duplicates, encrypted}`), and the page remembers the archives it has seen (`knownArchiveOf`). The page asks the backend only about paths with a `.zip` name in them (`mayBeArchivePath`), so other folders cost nothing extra.

**What needs a real folder gets the one holding the archive**: the watcher (its report re-lists; the index is rebuilt only when the file's size or time changed), the terminal drawer, Open in Terminal. Up from the archive's root opens that folder with the archive selected. An archive that goes away, or stops being readable, while a tab is inside it sends the tab to that folder with a message.

**Session restore, pins, typed paths, recents and launch paths** ask `place_kind`, which says "folder" for a zip and a folder inside one. `path_kind` itself is unchanged.

**The file chooser never treats an archive as a place** (`noArchivePlaces()` in `src/chooser/main.tsx`): what an app is given has to be a real path. Its tabs list with `list_dir` only.

**The setting** `openArchives` (Preferences → files → "open archives": in glasshouse / with the default app), "in glasshouse" by default, saved settings without it included. It changes Enter and double-click only. Open With → Default App, and the Open With list (which still has the desktop's archive manager), are unchanged in both settings.
