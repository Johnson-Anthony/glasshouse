# transfers-and-cloud: which files are "cloud files", and what leaves them unread

Date: 2026-12-04. Task 42 of `docs/plans/active/survey-3.md`. Code: `src-tauri/src/cloud.rs` (the rules), `commands/listing.rs` (`FileEntry::cloud`), `commands/search.rs`, `commands/replace.rs`, `chooser.rs`, `src/cloud.ts` (the wording), `src/components.tsx` (`CloudMark`), `src/preview/FilePreview.tsx` (the preview that waits), `src/App.tsx` (the note in Find in Files), `src/findReplace.ts`.

## Context
A file in OneDrive's folder on Windows, or on an rclone or GNOME Online Accounts mount on Linux, can be a name with nothing behind it yet. Reading it makes the system fetch it: seconds to minutes, on whatever connection is there, or an error offline. The app read such files without being asked: selecting one previewed it, and Find in Files read every file under the folder, which downloads a whole drive.

## Decisions

**One flag, `FileEntry.cloud`: reading this entry's contents may fetch them.** It's set by the listing, the search by name and the file chooser's search. It's left out of the JSON when false. A file's contents are never read to decide, and no file is opened for it.

**Windows knows per file.** The flag is `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS (0x400000) | FILE_ATTRIBUTE_RECALL_ON_OPEN (0x40000) | FILE_ATTRIBUTE_OFFLINE (0x1000)`, any of the three, from the attributes the folder enumeration already returns (`cloud::attrs_cloud`, a pure function tested on every platform). OneDrive's online-only files have the first; the second is a placeholder that even opening would fetch; the third is the older marker that some sync providers and archive storage still set. A file that's downloaded, or kept on the device ("Always keep on this device", `PINNED`), has none of them. A folder can have them too and is then marked, since that's what Windows says about it.

**Linux knows per mount, and says only that.** A FUSE mount of a cloud drive looks like any folder. Whether one file is already in the mounting program's cache is that program's business (rclone's VFS cache, onedriver's), and there's no common call to ask. Asking each program its own way would be a call per file, which is what this flag exists to avoid. So a file is marked when it is on a cloud mount, read from `/proc/self/mountinfo` once per listing or walk, with the parser the devices list uses (`devices/mounts.rs`):
- These file system types are cloud drives whole: `fuse.rclone`, `fuse.onedriver`, `fuse.google-drive-ocamlfuse`, `fuse.s3fs`, `fuse.gcsfuse`. An rclone mount of something nearby (an SFTP remote on the LAN) is marked too: the type doesn't say what's behind it, and not reading is the safe side.
- GVfs is one mount (`fuse.gvfsd-fuse`, at `/run/user/<uid>/gvfs`) holding a folder per location, named `<backend>:<details>`. **Not all of it is cloud.** Marked: `google-drive`, `onedrive`, `dav`, `davs` (how Nextcloud, ownCloud and other hosted drives are reached). Not marked: `smb-share`, `sftp`, `ftp`, `nfs`, `mtp`, `gphoto2`, `afc`, `afp-volume`, and `dav+sd` / `davs+sd` (WebDAV servers found on the local network). Those are machines and devices next to the user: reading them is what the app has always done on a kernel `cifs` or `nfs` mount, which stay unmarked as well. Slow, sometimes, but there's no download to speak of and nothing metered. A backend GVfs adds later is unmarked until it's put on the list.
- The deepest mount that holds a path decides, so a USB stick mounted inside a cloud folder isn't cloud, and of two mounts on one point the later line is the one on top.
- Folders aren't marked on Linux: listing one downloads nothing. A symlink is marked by where it leads (one `canonicalize`, only for links, only when some cloud mount exists).
- With no cloud mount at all, which is nearly everyone, a listing does nothing more than read `/proc/self/mountinfo`.

**The words are true to what each platform knows.** Windows: "not downloaded". Linux: "on a cloud mount; may need downloading". The same split runs through the preview's note and the search's count (`src/cloud.ts`).

**The mark is in the row's name.** `CloudMark` is a `role="img"` span with the words as its `aria-label` and `title`, inside the name cell after the link mark, in the list, the card modes and Miller columns. A screen reader reads it as part of the row: "report.odt, on a cloud mount; may need downloading". It's markup on rows that have the flag, so other rows don't change, and `FilePane.a11y.dom.test.tsx`'s re-render count is as it was.

**What leaves a cloud file unread, unless the user asks for that file:**
- **Preview** (the inspector and Quick Look): shows the words and a "show preview" button in place of the content. Asking is remembered for that file while the app runs, so Quick Look after the inspector doesn't ask again. Every kind of preview goes through it (text, image, PDF, audio, hex). A folder's preview lists it, as before.
- **Find in Files**: such files aren't read; the panel says how many, with "search them too", which runs the search again with them.
- **Find & Replace**: such files are counted in the confirm text and left alone. There's no "replace in them too": it would download every file and upload each one it changes, which the user can do deliberately by making the folder available offline first.
- **Search by name** reads no contents; its results carry the flag.

**What still reads them, because the user asked for those files:** Open, Copy, Move, Compress, a drag out, and a hash (hashes are only computed for files the user picked).

## For other tasks
- **Folder size (task 25, not started).** Sizes come from metadata, so adding them up downloads nothing; a cloud file's size is its full size, not what's on the disk. On Windows, count `cloud` entries separately if "size on disk" is ever shown. Don't open files, and on a Linux cloud mount expect each `stat` to be a network call: walk with a cancel, and consider not starting it without being asked.
- **Thumbnails (task 51).** Never make a thumbnail of an entry with `cloud` set unless the user asked for that file's preview (`cloudAsked` in `FilePreview.tsx`): a folder of photos would download whole. Show the kind's icon with the cloud mark. In Rust, a walk asks `CloudWalk::is_cloud`; a listing's entries already have the flag.

## Not built or run here
- All of this on Windows: `attrs_cloud` is tested with the attribute values Windows documents and `attrib` shows, and `cloud.rs` passes `cargo clippy --target x86_64-pc-windows-msvc -D warnings` in a scratch crate (lib and tests). No OneDrive folder was listed. Hand checks W20 in `docs/testing/windows.md`.
- Real cloud mounts on Linux: the rules were tested against mount tables written by hand (`cloud.rs` tests) and real files under a folder the test calls an rclone mount. No rclone, onedriver or Online Accounts mount was used. Hand checks L20 in `docs/testing/linux.md`.

## Known limits
- Linux can't tell a cached file from one that isn't, so every file on a cloud mount asks before its preview.
- Not detected on Linux: davfs2 (its type is plain `fuse`, with the URL in the device column, which isn't looked at) and any FUSE client not on the list. Sync clients that keep real files in an ordinary folder (Dropbox, Nextcloud's default) need nothing: the files are there.
- A WebDAV server on the LAN that was added by its address shows as `dav:` and is marked.
- On Windows a symlink to a cloud file isn't marked: the attributes are the link's own.
- Git still reads what it reads: a repository on a cloud mount gets its status column, and the inspector's git details for a selected file may read that file.
- The mount table is read when a folder is listed; a drive mounted afterwards shows its marks at the next refresh.
