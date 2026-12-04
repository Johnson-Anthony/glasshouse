# thumbnails (task 51): real pictures for image files

Backlog: `survey-3.md` §51, and its "(for 51)" lines under "Found by tasks". Branch `claude/thumbnails`, from `main` at a401efc.
Decisions: `docs/decisions/2026-12-04-thumbnails-*.md`.

## What users get
- In Grid, Icons and Tiles, an image file shows a small picture of itself instead of the file-type glyph. A file that can't be pictured (broken, too big, a format left out, a cloud file, a link out of its folder) keeps the glyph; nothing is shown as an error.
- The Inspector's preview, for an image it doesn't show in full (over 10 MB, until "load anyway"), shows the thumbnail.
- Preferences → files → "thumbnails": on local drives (the default), everywhere, or off. A network drive gets none unless "everywhere" is picked.
- Formats: png, jpeg, gif (first frame), webp (first frame), bmp, ico, and svg. Left out: tiff, avif, heic/heif, psd, xcf and camera raw files (each needs another decoder, most of them C libraries).

## Backend (`src-tauri/src/commands/thumbnail.rs`, new)
- One new crate: `image` 0.25 (MIT OR Apache-2.0), with only the png, jpeg (zune-jpeg), gif, webp (image-webp), bmp and ico decoders: pure Rust, fuzzed upstream.
- `thumbnail(path, ticket, anyDrive)` (async): the cheap part (stat, the checks, the disk cache) runs on a blocking thread; a decode goes into a queue served by two worker threads, newest request first. `thumbnail_cancel(tickets)` drops queued requests. The answer is a `data:` URL or null (the icon).
- Checks before reading: a regular file (opened through `open_regular`); a link only when its target is in the same folder tree; at most 64 MiB of source (svg: 512 KiB); a cloud-flagged file is never read; with `anyDrive` false, nothing on a network file system (Linux: the devices list's network types and GVfs's network folders; Windows: `GetDriveTypeW` is `DRIVE_REMOTE`, or a UNC path).
- Decoding: dimensions read from the header first, at most 64 megapixels and 16384 px a side; `image::Limits` caps the allocation too. JPEG's EXIF orientation is applied. Result fits 256×256, saved as JPEG (opaque) or PNG (with alpha). A panic in a decoder is caught where unwinding exists (debug, tests); see the decision file for release.
- svg is not rasterised in the backend: its source (capped) goes back as a `data:image/svg+xml` URL and the web view draws it in an `<img>`, where scripts and outside loads don't run (as the Inspector already does).
- Entries inside a zip: read into memory from the archive's index (same index, link and size checks as `archive_read_entry`), not copied to the cache folder; a cloud-flagged archive is left unread.
- Disk cache: `<cache>/<APP_ID>/thumbnails/<2 hex>/<sha256 of path, size, mtime>`. An empty file means "no thumbnail" (broken or too large), so a broken file isn't decoded again until it changes. Written through a temp file and a rename. Trimmed at start, off the main thread, to 300 MB (oldest first). The freedesktop shared cache isn't read or written.

## Frontend
- `src/thumbs.ts`: which rows can have one, the setting, a request queue (at most 6 in flight, newest first, cancel), and an in-memory LRU of data URLs.
- `src/Thumb.tsx`: drawn inside a card's icon in the card modes, for image rows only. A shared `IntersectionObserver` per scroll container asks for a thumbnail when the card comes within a screen of view, and cancels or drops it when it leaves. The setting lives in the module, so changing it re-renders the thumbnails only, not the rows.
- CSS: Grid's cards get taller with a picture box; Icons and Tiles draw the picture in the icon's box. The glyph hides when a picture is in (`:has`).
- `FilePreview.tsx`: the thumbnail in place of the "large image" placeholder.
- Demo mock backend: `thumbnail` (a small drawn picture for the demo's images) and `thumbnail_cancel`.

## Tests
- cargo: each format, orientation, alpha → PNG, opaque → JPEG, the caps (pixels, bytes, sides), a truncated file, garbage with an image extension, a decompression bomb PNG, a GIF with a huge logical screen, a link out of the folder, a FIFO, the cache (hit, invalidated by mtime, negative entries, the trim), cancel, a zip entry.
- vitest: `thumbs.ts` (which rows, setting, queue order, cancel, LRU), the Thumb component in happy-dom with a fake observer.
- e2e flow 13: Grid in a folder of generated pngs shows `<img>` thumbnails, a broken one keeps its glyph, scrolling cancels.
- Benchmark: scrolling a folder of a few thousand images in Grid under the e2e harness (frame times and how many requests reach the backend).
- Hand checks L25 and W25.

## Status
Done 2026-12-04.
- [x] plan (approved by the lead, with the `image` crate and our own cache)
- [x] backend: `commands/thumbnail.rs` (queue, checks, decode, cache), `thumbnail_win.rs` (network drives on Windows), zip entries through `archive_view.rs`
- [x] the lead's three points: a "decoding" marker per key (a leftover one at start becomes "no thumbnail" plus a log line), the cache folder 0700, a private tab reads the cache and writes nothing, "clear thumbnail cache" in Preferences, the folder named in the README's data and uninstall notes; card modes still render every row, and the page keeps at most 400 pictures
- [x] frontend: `thumbs.ts`, `Thumb.tsx`, the card modes' CSS, the setting, the Inspector's large-image preview
- [x] tests: 23 cargo (formats, hostile files, caps, links, FIFO, zip, cache, markers, queue), 16 vitest, e2e flow 13
- [x] decisions (`2026-12-04-thumbnails-decoding.md`, `…-cache.md`), ARCHITECTURE.md, hand checks L25 and W25, demo mock handlers

Benchmark (e2e harness under Xvfb, debug build, 3000 JPEGs of 3000×2000 px, 818 MB, cold cache, Grid):
- listed in 842 ms; first screen of pictures in 12.3 s (a debug build decodes a 6-megapixel JPEG in about 1 s on each of the two workers; release is optimized and much faster, not measured here)
- scrolling the whole folder at 60 px a frame: 1547 frames, p50 17 ms, p95 27 ms, p99 30 ms, max 73 ms, 1 frame over 50 ms
- memory (app / web view, RSS): 227 / 905 MB before, 267 / 1058 MB after the scroll, 268 / 1067 MB with the last screen filled. The web view's growth comes mostly from 3000 cards being rendered (existing behaviour); pictures are capped at 400 in memory and dropped off screen.

Not built or run here: the Windows paths compile first in CI (only `thumbnail_win.rs` was type-checked through a scratch crate), and flow 13 hasn't run on Windows. Left out: tiff, avif, heic/heif, psd, xcf, camera raw.
