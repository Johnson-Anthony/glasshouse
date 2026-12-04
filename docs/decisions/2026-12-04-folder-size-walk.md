# A folder's size: what the walk counts, and when it runs

Task 25 (folder-size), 2026-12-04. Properties showed "—" for a folder's size, and nothing in the app could add one up.

## Decision
- **One backend command, `folder_size(paths, cloud, op_id)`** (`commands/folder_size.rs`), run as an op: the tray shows the bytes counted so far with the file count as its note ("1,204 files"), and Cancel stops it.
- **Metadata only.** The walk reads folders and each entry's own metadata, which the enumeration gives without opening anything: `DirEntry::metadata` is an lstat on Unix and the find data on Windows. No file is opened, so a cloud file is never downloaded by it.
- **The headline is the files' own sizes added up** (what the Size column shows, and what Nautilus, Dolphin and Explorer put first), with a file that has several hard links counted once on Unix, by device and inode. The space on disk (Unix: allocated blocks) is a second line in Properties. Windows gives no allocation size in the enumeration, and asking per file would be a call per file, so it shows no "on disk" line; for the same reason hard links there count per name, as Explorer counts them.
- **No link is followed.** Symbolic links, and junctions on Windows (which include mounted-volume folders), are counted as links. The folder asked about is followed if it is a link: the person asked for that folder.
- **The root's file system only (Unix).** A mount inside isn't entered and is counted as "other drive", as `du -x` does. Without this, Properties on `/` would walk `/proc`, and on home would walk an rclone mount inside it over the network.
- **Cloud folders wait to be asked.** With `cloud` false (every automatic count), a folder whose reading may go over the network isn't walked and is counted in `cloud_left`: Linux, a folder on a cloud mount (`CloudMounts::holds` on its real path, no call made); Windows, a folder with the recall or offline attributes, whose listing may have to be downloaded. A folder asked about that is itself one shows "on a cloud mount; counting it reads each folder over the network" (Windows: "not downloaded; …") with a "count" button; one with cloud folders inside shows "count cloud folders too". On Windows the listing already marks a cloud folder (`FileEntry.cloud`), so the page doesn't even call.
- **Inside a zip, the archive's index says** (`archive_view::index_of` and its `measure`), never a stat of an inner path. A zip on a cloud place that hasn't been opened isn't read unasked.
- **What was left out is always said**, with counts: unreadable items, other drives, cloud folders, so a total isn't taken for complete when it isn't.
- **When it runs:** Properties counts a folder as it opens and stops the count when it closes (or moves to another entry). The Inspector counts only on its "count" button: it follows the selection, and a walk per folder passed while arrowing would be waste.

## Considered
- **Parallel walkers** (as Find in Files): faster on SSDs, but the first count of a big folder is bound by the disk, and a single walk is simpler to cancel and to keep within the root's file system. Can come later if a big folder is too slow.
- **Counting on Windows with `GetCompressedFileSizeW` or the file id** (for "on disk" and hard links): a call per file, which on a network share is a round trip per file. Left out.
- **A "Folder Size" menu command for several selected folders:** the backend takes several paths already; a menu item, its wiring and its result dialog are left for later. Properties and the Inspector are the places a size is looked for.
- **Automatic counts in the file list's Size column** (as Dolphin can): a walk per folder shown is the cost this decision avoids.
