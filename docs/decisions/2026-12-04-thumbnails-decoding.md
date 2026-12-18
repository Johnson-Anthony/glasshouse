# Thumbnails: which formats, which decoder, and the limits

Task 51 (`survey-3.md` §51). Code: `src-tauri/src/commands/thumbnail.rs`.

## Formats
png, jpeg, gif and webp (the first frame of an animated one), bmp, ico, and svg. Left out, each with its reason:
- **tiff**: one more decoder (`tiff` with its own LZW and JPEG paths), and few people keep pictures as TIFF in folders they browse.
- **avif, heic/heif**: the decoders are C libraries (dav1d, libheif) with their own build on every platform and a history of advisories. Windows and most Linux desktops already ship them for the system's viewer; asking the OS (Windows' `IShellItemImageFactory`, a freedesktop thumbnailer) is a separate job, after the release.
- **psd, xcf, camera raw**: no well-kept pure-Rust decoder.

## One crate
`image` 0.25 (MIT OR Apache-2.0) with default features off and only `png`, `jpeg`, `gif`, `webp`, `bmp` and `ico`. That brings `png` (already in the lock file through Tauri's icons), `zune-jpeg`, `gif` with `weezl`, `image-webp`, and `moxcms` and `pxfm`, which `image` always pulls in. All pure Rust, and the four big decoders are fuzzed upstream (OSS-Fuzz and their own fuzz targets). The task asked for one well-kept decoder over many; `image` is the one front for all of them, and its `Limits` cover every format.

## svg is drawn by the web view
Rasterising svg in the backend would take `resvg` (a renderer with a text engine and fonts). The web view already draws svg, and in an `<img>` it runs no scripts and loads nothing from outside, which is how the Inspector already shows one. So the backend sends the svg's own text (at most 512 KiB) as a `data:` URL, and it isn't cached. A heavy svg costs the web view the time to draw it once, at the card's size.

## Where decoding happens
- The command checks and reads the cache on a blocking thread, never on the main thread or an async worker.
- A decode goes to one queue served by two threads of its own. Two, because each may hold a full picture in memory (below); more cores don't help when memory sets the limit.
- The queue takes the newest request first: the user has scrolled to it. A request whose card left the screen is taken back (`thumbnail_cancel`) before it starts. One that has started finishes, because it's bounded, and its result is cached for next time.
- Two requests for one file share one decode.

## Limits
- At most 64 MiB of a file is read; a bigger file gets its icon without being opened.
- The size in the header is checked before any pixels are decoded: at most 16,384 px a side and 64 megapixels (a 61-megapixel camera's pictures fit). A 9,000 × 9,000 PNG, a GIF whose screen is 65,535 px wide, or a JPEG that claims 60,000 × 60,000 is refused at once; the tests craft each.
- `image::Limits` caps what a decoder may allocate at 320 MiB, so a decoder that would hold more stops with an error. Two workers make the worst case about 640 MB for a moment, then the thumbnail is 256 px.
- GIF and WebP give their first frame only, whatever their frame count.
- JPEG's EXIF orientation is applied, so phone photos stand upright.
- A file that fails any check, or doesn't decode, gets `None` and the page keeps the file-type icon. Nothing shows as an error.
- Links: followed only to a file in the same folder tree (the link's folder, resolved). Files are opened through `open_regular`, so a FIFO or device named `x.png` is never opened.

## A decoder that panics
Release builds have `panic = "abort"`, so a panic in a decoder would end the app, and `catch_unwind` only helps in debug builds and tests. Switching the whole release to unwinding would change every other panic's path (`fatal.rs`), and decoding in a separate process would cost a second binary mode, its own start-up and a protocol, which is more than this task should take on before the release. The fuzzed decoders make a panic unlikely, and the cache makes a panic a one-time event (the lead's rule, 2026-12-04):
- Before each decode, a `<key>.decoding` marker holding our pid is written into the cache, and it's removed after.
- A marker whose process is gone means that decode ended the app. The next request for that file, or the sweep at the next start, makes it "no thumbnail" (an empty cache file) and logs one line. So one bad picture can crash glasshouse at most once, and its folder always opens again.
- A marker from a running process (another window process, the file chooser) is a decode in progress and is left alone.
- A private tab writes no marker (it writes nothing), so there the protection doesn't hold. A picture that crashed glasshouse in a private tab can do it again there. It's still marked the first time a normal tab shows it.

A decode in its own process, which would also survive an out-of-memory kill, is the way to go further, after the release.
