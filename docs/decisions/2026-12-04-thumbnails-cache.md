# Thumbnails: the cache, privacy and what's never read

Task 51. Code: `src-tauri/src/commands/thumbnail.rs` (the cache), `src/thumbs.ts` (memory).

## Our own cache, not the freedesktop one
The freedesktop thumbnail spec's shared cache (`~/.cache/thumbnails`) is keyed by the MD5 of a file URI and stores PNGs with metadata chunks that other apps write too. Reading it would mean trusting PNGs other programs wrote. Writing it would mean following that spec's details (the `Thumb::MTime` checks, the `fail/` folder per program, permissions) so other apps can use them. The task asked for the spec's ideas in a cache of our own. So:
- **Where:** `<cache>/io.github.johnson-anthony.glasshouse/thumbnails/`, which is `~/.cache/…` on Linux (`$XDG_CACHE_HOME`) and `%LOCALAPPDATA%\…` on Windows. The folder is mode 0700 on Unix.
- **Key:** SHA-256 of the path as the page names it, the file's size and its modified time in nanoseconds (for an entry inside a zip: the path through the archive, the entry's size and the archive file's size and time). A changed file gets a new key, and the old entry ages out.
- **Files:** `<2 hex>/<64 hex>`, holding a JPEG (opaque pictures, quality 85) or a PNG (any see-through pixel), at most 256 px a side, usually 10–40 KB. An empty file means "no thumbnail" (broken, too large, a format left out), the spec's `fail/` idea, so a broken file isn't decoded again until it changes. Written through a temp file and a rename.
- **Size:** at each start, off the main thread, it's trimmed to 300 MB, oldest first, down to three quarters of that. 300 MB holds roughly ten thousand thumbnails.
- **Preferences → files → thumbnails** shows the cache's size and folder, and "clear thumbnail cache" empties it. The README's "Your data" section names the folder.

## Private tabs
A private tab ("New Private Tab") reads the cache, so pictures a normal tab has seen show at once, but writes nothing: no thumbnails, no "no thumbnail" marks, no decoding markers. The page passes `save: false` for a pane whose tab is private (`FilePane`'s `privateTab`, through a React context to each `Thumb`), and for the Inspector when the focused pane's tab is private. The page's own memory of answers (`thumbs.ts`) is shared by all tabs and goes when the window closes.

## What's never read
- **Cloud files:** a row with `cloud` set gets no request, and the backend checks again (`cloud.rs`, per file on Windows, per mount on Linux). An archive whose file is a cloud file isn't read for its entries' thumbnails either.
- **Network drives:** "on local drives", the default, sends `anyDrive: false`, and the backend gives no thumbnail for a file on a network file system. On Linux that's the devices list's network types (`nfs`, `cifs`, `sshfs`, `rclone`…) and GVfs's network folders (`smb-share:`, `sftp:`, `dav:`…). On Windows it's a UNC path or a drive `GetDriveTypeW` calls remote (a mapped drive). "everywhere" allows them. Phones (MTP) count as local.
- **Entries inside a zip** are read into memory from the archive's index, with the same link, password and size checks as `archive_read_entry`. They aren't copied into the archive cache folder: scrolling a zip of photos would otherwise copy every photo to disk.

## Memory in the page
- The card modes render every row (that's how they were before this task), so each image card holds a `Thumb`. Only cards within about half a screen of view ask for a picture. A card further away takes back its request and drops its `<img>`, so the decoded pictures the web view holds are the ones near the screen.
- `thumbs.ts` keeps at most 400 answers (`data:` URLs, about 10 MB at most), least recently used first out, so scrolling back is instant without going to the backend. At most six requests are sent at once; the rest wait, newest first.
- Changing the setting re-renders the thumbnails and not the rows (the setting is read through `useSyncExternalStore`), as the look's settings do.
