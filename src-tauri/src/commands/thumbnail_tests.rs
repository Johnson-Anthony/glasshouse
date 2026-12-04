//! Thumbnails: each format, the caps against crafted files, links, the
//! cache (hits, invalidation, "no thumbnail", the crash marker, private
//! requests, the trim) and the queue. Every picture is made by the test.

use super::*;
use crate::commands::testing::{s, Scratch};
use image::{Rgb, RgbImage, Rgba, RgbaImage};
use std::time::Instant;

/// `img` encoded as `format`.
fn encoded(img: &DynamicImage, format: ImageFormat) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, format).unwrap();
    out.into_inner()
}

fn opaque(w: u32, h: u32) -> DynamicImage {
    DynamicImage::ImageRgb8(RgbImage::from_fn(w, h, |x, y| Rgb([(x % 256) as u8, (y % 256) as u8, 90])))
}

fn see_through(w: u32, h: u32) -> DynamicImage {
    DynamicImage::ImageRgba8(RgbaImage::from_fn(w, h, |x, _| Rgba([200, 40, 40, if x < w / 2 { 0 } else { 255 }])))
}

/// The picture a thumbnail's bytes hold.
fn decoded(bytes: &[u8]) -> DynamicImage {
    image::load_from_memory(bytes).unwrap()
}

/// What `data:` URL `url` holds, decoded.
fn from_url(url: &str) -> (String, DynamicImage) {
    let (head, body) = url.split_once(";base64,").unwrap();
    let bytes = STANDARD.decode(body).unwrap();
    (head.trim_start_matches("data:").to_string(), decoded(&bytes))
}

/// A PNG chunk, with its CRC.
fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = (data.len() as u32).to_be_bytes().to_vec();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let mut crc = crc32fast::Hasher::new();
    crc.update(kind);
    crc.update(data);
    out.extend_from_slice(&crc.finalize().to_be_bytes());
    out
}

/// A PNG whose header claims `w` x `h`, with a scrap of image data.
fn png_claiming(w: u32, h: u32) -> Vec<u8> {
    let mut ihdr = w.to_be_bytes().to_vec();
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    out.extend(chunk(b"IHDR", &ihdr));
    out.extend(chunk(b"IDAT", &[0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 1]));
    out.extend(chunk(b"IEND", &[]));
    out
}

fn decode_now(path: &Path, root: Option<&Path>, save: bool) -> Option<String> {
    match prepare(&s(path), true, save, root) {
        Step::Done(url) => url,
        Step::Decode(work) => decode(&work, root),
    }
}

// ---------- formats ----------

#[test]
fn every_raster_format_gives_a_picture_that_fits_the_side() {
    for format in [ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::Gif, ImageFormat::WebP, ImageFormat::Bmp] {
        let made = render(&encoded(&opaque(600, 300), format)).unwrap_or_else(|| panic!("{format:?}"));
        let pic = decoded(&made);
        assert_eq!((pic.width(), pic.height()), (SIDE, SIDE / 2), "{format:?}");
    }
    // An icon file holds at most 256 x 256, as RGBA (an RGB one isn't a
    // valid icon, and gets none).
    let ico = render(&encoded(&see_through(64, 32), ImageFormat::Ico)).unwrap();
    assert_eq!((decoded(&ico).width(), decoded(&ico).height()), (64, 32));
}

#[test]
fn a_small_picture_is_not_made_bigger() {
    let made = render(&encoded(&opaque(20, 10), ImageFormat::Png)).unwrap();
    assert_eq!((decoded(&made).width(), decoded(&made).height()), (20, 10));
}

#[test]
fn opaque_pictures_become_jpeg_and_see_through_ones_png() {
    let jpeg = render(&encoded(&opaque(300, 300), ImageFormat::Png)).unwrap();
    assert!(jpeg.starts_with(b"\xFF\xD8\xFF"));
    let png = render(&encoded(&see_through(300, 300), ImageFormat::Png)).unwrap();
    assert!(png.starts_with(b"\x89PNG"));
    // An alpha channel that is opaque everywhere is still a JPEG.
    let rgba_opaque = DynamicImage::ImageRgba8(opaque(40, 40).to_rgba8());
    assert!(render(&encoded(&rgba_opaque, ImageFormat::Png)).unwrap().starts_with(b"\xFF\xD8\xFF"));
}

#[test]
fn a_jpeg_turned_by_its_exif_orientation_is_shown_upright() {
    // Exif "rotate 90° clockwise" (6), little-endian TIFF with one entry.
    let mut exif = b"II\x2a\x00\x08\x00\x00\x00".to_vec();
    exif.extend_from_slice(&1u16.to_le_bytes());
    exif.extend_from_slice(&0x0112u16.to_le_bytes());
    exif.extend_from_slice(&3u16.to_le_bytes());
    exif.extend_from_slice(&1u32.to_le_bytes());
    exif.extend_from_slice(&6u16.to_le_bytes());
    exif.extend_from_slice(&[0, 0, 0, 0, 0, 0]);
    let mut jpeg = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new(&mut jpeg);
    enc.set_exif_metadata(exif).unwrap();
    enc.write_image(opaque(80, 40).to_rgb8().as_raw(), 80, 40, image::ExtendedColorType::Rgb8).unwrap();
    let pic = decoded(&render(&jpeg).unwrap());
    assert_eq!((pic.width(), pic.height()), (40, 80));
}

#[test]
fn an_animated_gif_gives_its_first_frame() {
    let mut gif = Vec::new();
    {
        let mut enc = image::codecs::gif::GifEncoder::new(&mut gif);
        for color in [[255u8, 0, 0, 255], [0, 0, 255, 255]] {
            let frame = image::Frame::new(RgbaImage::from_pixel(10, 10, Rgba(color)));
            enc.encode_frame(frame).unwrap();
        }
    }
    let pic = decoded(&render(&gif).unwrap()).to_rgb8();
    let p = pic.get_pixel(5, 5).0;
    assert!(p[0] > 200 && p[2] < 60, "{p:?}");
}

#[test]
fn an_svg_goes_to_the_page_as_its_source_and_a_big_one_does_not() {
    let dir = Scratch::new("thumb-svg");
    let svg = dir.join("a.svg");
    std::fs::write(&svg, r#"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>"#).unwrap();
    let url = decode_now(&svg, None, true).unwrap();
    assert!(url.starts_with("data:image/svg+xml;base64,"));
    let big = dir.join("big.svg");
    std::fs::write(&big, vec![b' '; SVG_CAP as usize + 1]).unwrap();
    assert_eq!(decode_now(&big, None, true), None);
}

#[test]
fn other_files_get_no_thumbnail() {
    let dir = Scratch::new("thumb-other");
    for name in ["a.txt", "a.tiff", "a.heic", "noext"] {
        std::fs::write(dir.join(name), encoded(&opaque(4, 4), ImageFormat::Png)).unwrap();
        assert!(matches!(prepare(&s(&dir.join(name)), true, true, None), Step::Done(None)), "{name}");
    }
    assert!(matches!(prepare("relative/a.png", true, true, None), Step::Done(None)));
}

// ---------- hostile files ----------

#[test]
fn garbage_truncated_files_and_other_formats_named_png_get_none() {
    let png = encoded(&opaque(100, 100), ImageFormat::Png);
    assert_eq!(render(b"not a picture at all"), None);
    assert_eq!(render(&png[..png.len() / 2]), None);
    assert_eq!(render(&png[..20]), None);
    assert_eq!(render(&[]), None);
    // A TIFF is a format left out, whatever its name says.
    assert_eq!(render(b"II*\x00\x08\x00\x00\x00\x00\x00"), None);
}

#[test]
fn a_header_claiming_huge_sides_is_refused_before_any_pixels() {
    let started = Instant::now();
    assert_eq!(render(&png_claiming(60_000, 60_000)), None);
    assert_eq!(render(&png_claiming(MAX_SIDE + 1, 10)), None);
    // Each side fits, but together they're over MAX_PIXELS (81 MP).
    assert_eq!(render(&png_claiming(9_000, 9_000)), None);
    assert_eq!(render(&png_claiming(0, 10)), None);
    assert!(started.elapsed().as_secs() < 2, "refusing took {:?}", started.elapsed());
}

#[test]
fn a_gif_with_a_huge_screen_and_a_jpeg_with_huge_sides_are_refused() {
    let mut gif = b"GIF89a".to_vec();
    gif.extend_from_slice(&[0xFF, 0xFF, 0xFF, 0xFF, 0, 0, 0]);
    gif.extend_from_slice(&[0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0, 0x3B]);
    assert_eq!(render(&gif), None);

    let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xC0, 0, 17, 8];
    jpeg.extend_from_slice(&60_000u16.to_be_bytes());
    jpeg.extend_from_slice(&60_000u16.to_be_bytes());
    jpeg.extend_from_slice(&[3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xFF, 0xD9]);
    assert_eq!(render(&jpeg), None);

    // A BMP whose header claims 40000 x 40000.
    let mut bmp = encoded(&opaque(2, 2), ImageFormat::Bmp);
    bmp[18..22].copy_from_slice(&40_000i32.to_le_bytes());
    bmp[22..26].copy_from_slice(&40_000i32.to_le_bytes());
    assert_eq!(render(&bmp), None);
}

#[test]
fn a_file_over_the_source_cap_is_not_read() {
    let dir = Scratch::new("thumb-cap");
    let big = dir.join("big.png");
    let f = std::fs::File::create(&big).unwrap();
    f.set_len(SOURCE_CAP + 1).unwrap();
    assert!(matches!(prepare(&s(&big), true, true, None), Step::Done(None)));
    let empty = dir.join("empty.png");
    std::fs::write(&empty, b"").unwrap();
    assert!(matches!(prepare(&s(&empty), true, true, None), Step::Done(None)));
}

#[cfg(unix)]
#[test]
fn a_fifo_named_like_a_picture_is_never_opened() {
    let dir = Scratch::new("thumb-fifo");
    let fifo = dir.join("pipe.png");
    crate::commands::testing::mkfifo(&fifo);
    let p = s(&fifo);
    let got = crate::commands::testing::without_blocking(move || matches!(prepare(&p, true, true, None), Step::Done(None)));
    assert!(got);
}

#[cfg(unix)]
#[test]
fn a_link_is_followed_inside_its_folder_only() {
    let outside = Scratch::new("thumb-link-out");
    let dir = Scratch::new("thumb-link-in");
    let png = encoded(&opaque(30, 30), ImageFormat::Png);
    std::fs::write(outside.join("secret.png"), &png).unwrap();
    std::fs::create_dir(dir.join("sub")).unwrap();
    std::fs::write(dir.join("sub/real.png"), &png).unwrap();
    std::os::unix::fs::symlink(outside.join("secret.png"), dir.join("out.png")).unwrap();
    std::os::unix::fs::symlink(dir.join("sub/real.png"), dir.join("in.png")).unwrap();
    std::os::unix::fs::symlink("../out.png", dir.join("sub/climb.png")).unwrap();
    assert_eq!(decode_now(&dir.join("out.png"), None, true), None);
    assert_eq!(decode_now(&dir.join("sub/climb.png"), None, true), None);
    assert!(decode_now(&dir.join("in.png"), None, true).is_some());
}

#[test]
fn a_picture_inside_a_zip_is_read_from_the_archive() {
    let dir = Scratch::new("thumb-zip");
    let zip_path = dir.join("pics.zip");
    {
        let mut z = zip::ZipWriter::new(std::fs::File::create(&zip_path).unwrap());
        let opts: zip::write::FileOptions<'_, '_, ()> = zip::write::FileOptions::default();
        z.start_file("in/a.png", opts).unwrap();
        z.write_all(&encoded(&opaque(500, 250), ImageFormat::Png)).unwrap();
        z.start_file("broken.png", opts).unwrap();
        z.write_all(b"nope").unwrap();
        z.finish().unwrap();
    }
    let cache = Scratch::new("thumb-zip-cache");
    let url = decode_now(&zip_path.join("in").join("a.png"), Some(cache.path()), true).unwrap();
    let (mime, pic) = from_url(&url);
    assert_eq!((mime.as_str(), pic.width(), pic.height()), ("image/jpeg", SIDE, SIDE / 2));
    // Now from the cache, with no decode.
    assert!(matches!(prepare(&s(&zip_path.join("in").join("a.png")), true, true, Some(cache.path())), Step::Done(Some(_))));
    assert_eq!(decode_now(&zip_path.join("broken.png"), Some(cache.path()), true), None);
    assert_eq!(decode_now(&zip_path.join("missing.png"), Some(cache.path()), true), None);
    // Nothing was copied into the archive cache folder for them.
    assert!(super::super::archive_view::thumb_entry(&zip_path.join("in")).is_none());
}

// ---------- the cache ----------

#[test]
fn the_cache_answers_the_second_time_and_a_change_makes_a_new_one() {
    let dir = Scratch::new("thumb-cache");
    let cache = Scratch::new("thumb-cache-root");
    let pic = dir.join("p.png");
    std::fs::write(&pic, encoded(&opaque(400, 400), ImageFormat::Png)).unwrap();
    let first = decode_now(&pic, Some(cache.path()), true).unwrap();
    assert_eq!(info_of(cache.path()).files, 1);
    let Step::Done(Some(again)) = prepare(&s(&pic), true, true, Some(cache.path())) else { panic!("not cached") };
    assert_eq!(first, again);
    // Changed: another size and time, another key.
    std::fs::write(&pic, encoded(&see_through(400, 200), ImageFormat::Png)).unwrap();
    let f = std::fs::File::options().write(true).open(&pic).unwrap();
    f.set_modified(SystemTime::now() + std::time::Duration::from_secs(5)).unwrap();
    assert!(matches!(prepare(&s(&pic), true, true, Some(cache.path())), Step::Decode(_)));
    let (mime, _) = from_url(&decode_now(&pic, Some(cache.path()), true).unwrap());
    assert_eq!(mime, "image/png");
}

#[cfg(unix)]
#[test]
fn the_cache_folder_is_private() {
    use std::os::unix::fs::PermissionsExt;
    let dir = Scratch::new("thumb-private-dir");
    let cache = dir.join("cache/thumbnails");
    let pic = dir.join("p.png");
    std::fs::write(&pic, encoded(&opaque(10, 10), ImageFormat::Png)).unwrap();
    decode_now(&pic, Some(&cache), true).unwrap();
    assert_eq!(std::fs::metadata(&cache).unwrap().permissions().mode() & 0o777, 0o700);
}

#[test]
fn a_broken_file_is_remembered_as_no_thumbnail_until_it_changes() {
    let dir = Scratch::new("thumb-broken");
    let cache = Scratch::new("thumb-broken-root");
    let bad = dir.join("bad.jpg");
    std::fs::write(&bad, b"\xFF\xD8\xFF not really").unwrap();
    assert_eq!(decode_now(&bad, Some(cache.path()), true), None);
    let Step::Done(None) = prepare(&s(&bad), true, true, Some(cache.path())) else { panic!("decoded again") };
}

#[test]
fn a_private_request_reads_the_cache_and_writes_nothing() {
    let dir = Scratch::new("thumb-private");
    let cache = Scratch::new("thumb-private-root");
    let pic = dir.join("p.png");
    let bad = dir.join("bad.png");
    std::fs::write(&pic, encoded(&opaque(50, 50), ImageFormat::Png)).unwrap();
    std::fs::write(&bad, b"broken").unwrap();
    assert!(decode_now(&pic, Some(cache.path()), false).is_some());
    assert_eq!(decode_now(&bad, Some(cache.path()), false), None);
    assert!(cache_files(cache.path()).is_empty(), "{:?}", cache_files(cache.path()));
    // What a normal tab saved, a private one reads.
    decode_now(&pic, Some(cache.path()), true).unwrap();
    assert!(matches!(prepare(&s(&pic), true, false, Some(cache.path())), Step::Done(Some(_))));
}

/// A pid no process has.
const GONE: u32 = 999_999_999;

#[test]
fn a_decode_that_ended_the_app_makes_that_file_no_thumbnail() {
    let dir = Scratch::new("thumb-crash");
    let cache = Scratch::new("thumb-crash-root");
    let pic = dir.join("p.png");
    std::fs::write(&pic, encoded(&opaque(50, 50), ImageFormat::Png)).unwrap();
    let Step::Decode(work) = prepare(&s(&pic), true, true, Some(cache.path())) else { panic!() };
    // As a crashed process leaves it: the marker, and no thumbnail.
    let sl = slot(cache.path(), &work.key);
    std::fs::create_dir_all(&sl.dir).unwrap();
    std::fs::write(&sl.marker, GONE.to_string()).unwrap();
    // A private request sees it too, but writes nothing.
    assert!(matches!(prepare(&s(&pic), true, false, Some(cache.path())), Step::Done(None)));
    assert!(sl.marker.exists());
    // The next request gives the icon and settles it for good.
    assert!(matches!(prepare(&s(&pic), true, true, Some(cache.path())), Step::Done(None)));
    assert!(!sl.marker.exists());
    assert_eq!(read_cached(&sl), Cached::NoPicture);
}

#[test]
fn a_marker_of_a_running_process_is_a_decode_in_progress() {
    let dir = Scratch::new("thumb-live");
    let cache = Scratch::new("thumb-live-root");
    let pic = dir.join("p.png");
    std::fs::write(&pic, encoded(&opaque(50, 50), ImageFormat::Png)).unwrap();
    let Step::Decode(work) = prepare(&s(&pic), true, true, Some(cache.path())) else { panic!() };
    let sl = slot(cache.path(), &work.key);
    std::fs::create_dir_all(&sl.dir).unwrap();
    std::fs::write(&sl.marker, std::process::id().to_string()).unwrap();
    assert!(matches!(prepare(&s(&pic), true, true, Some(cache.path())), Step::Decode(_)));
    // The decode itself removes its marker.
    assert!(decode(&work, Some(cache.path())).is_some());
    assert!(!sl.marker.exists());
}

#[test]
fn the_start_sweep_settles_markers_removes_temp_files_and_trims_oldest_first() {
    let cache = Scratch::new("thumb-sweep");
    let root = cache.path();
    let key = "ab".repeat(32);
    let sl = slot(root, &key);
    std::fs::create_dir_all(&sl.dir).unwrap();
    std::fs::write(&sl.marker, GONE.to_string()).unwrap();
    std::fs::write(sl.dir.join(format!(".{GONE}.7.tmp")), b"half").unwrap();
    // Three 1000-byte thumbnails, oldest first.
    let old = SystemTime::now() - std::time::Duration::from_secs(1000);
    for (i, name) in ["c1", "c2", "c3"].iter().enumerate() {
        let p = sl.dir.join(name);
        std::fs::write(&p, vec![1u8; 1000]).unwrap();
        std::fs::File::options().write(true).open(&p).unwrap().set_modified(old + std::time::Duration::from_secs(i as u64)).unwrap();
    }
    sweep(root, 2500);
    assert_eq!(read_cached(&sl), Cached::NoPicture);
    assert!(!sl.marker.exists());
    let mut left: Vec<String> = cache_files(root).iter().map(|f| f.0.file_name().unwrap().to_string_lossy().into_owned()).collect();
    // 3000 bytes against a 2500 cap: down to 1875, so the two oldest go.
    left.sort();
    let mut want = vec!["c3".to_string(), key.clone()];
    want.sort();
    assert_eq!(left, want);
    clear(root);
    assert_eq!(info_of(root).files, 0);
}

#[cfg(target_os = "linux")]
#[test]
fn network_mounts_and_gvfs_network_folders_are_told_apart() {
    let table = "\
22 1 259:2 / / rw - ext4 /dev/nvme0n1p2 rw
40 22 0:50 / /mnt/nas rw - cifs //nas/share rw
41 22 0:51 / /run/user/1000/gvfs rw - fuse.gvfsd-fuse gvfsd-fuse rw
42 22 0:52 / /home/u/remote rw - fuse.sshfs u@host: rw
";
    let all = crate::devices::mounts::parse_mountinfo(table);
    assert!(!network_place(&all, Path::new("/home/u/Pictures")));
    assert!(network_place(&all, Path::new("/mnt/nas/photos")));
    assert!(network_place(&all, Path::new("/home/u/remote/x")));
    assert!(network_place(&all, Path::new("/run/user/1000/gvfs/smb-share:server=nas,share=media/a")));
    assert!(!network_place(&all, Path::new("/run/user/1000/gvfs/mtp:host=Phone/DCIM")));
}

// ---------- the queue ----------

fn work(dir: &Path, name: &str) -> Work {
    let p = dir.join(name);
    std::fs::write(&p, encoded(&opaque(64, 64), ImageFormat::Png)).unwrap();
    match prepare(&s(&p), true, false, None) {
        Step::Decode(w) => w,
        other => panic!("{other:?}"),
    }
}

#[test]
fn the_queue_answers_shares_a_decode_and_takes_back_cancelled_requests() {
    let dir = Scratch::new("thumb-queue");
    let pool = Arc::new(Pool::new(None));
    let (tx1, mut rx1) = tauri::async_runtime::channel(1);
    let (tx2, mut rx2) = tauri::async_runtime::channel(1);
    let w = work(dir.path(), "a.png");
    pool.submit("t1".into(), w.clone(), tx1);
    pool.submit("t2".into(), w, tx2);
    assert!(rx1.blocking_recv().unwrap().is_some());
    assert!(rx2.blocking_recv().unwrap().is_some());

    // Hold both workers with no one to answer, then queue and cancel.
    let held = Arc::new(Pool::new(None));
    {
        let mut q = lock(&held.queue);
        q.workers = WORKERS;
    }
    let (tx3, mut rx3) = tauri::async_runtime::channel(1);
    let (tx4, mut rx4) = tauri::async_runtime::channel(1);
    let c = work(dir.path(), "c.png");
    held.submit("t3".into(), work(dir.path(), "b.png"), tx3);
    held.submit("t4".into(), c.clone(), tx4);
    assert_eq!(held.queued(), 2);
    // Newest first: c.png is what a worker would take next.
    assert!(lock(&held.queue).order.last().unwrap().starts_with(&c.key));
    held.cancel(&["t3".to_string(), "nobody".to_string()]);
    assert_eq!(rx3.blocking_recv().unwrap(), None);
    assert_eq!(held.queued(), 1);
    held.cancel(&["t4".to_string()]);
    assert_eq!(rx4.blocking_recv().unwrap(), None);
    assert_eq!(held.queued(), 0);
}
