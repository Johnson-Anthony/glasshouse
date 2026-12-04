//! The device filter against mount tables as different machines have them.

use super::*;

fn viewer(home: &str) -> Viewer {
    Viewer { home: home.to_string() }
}

/// `(mount point, kind)` of what shows, in order.
fn rows(table: &str, home: &str) -> Vec<(String, Kind)> {
    shown_mounts(&parse_mountinfo(table), &viewer(home)).into_iter().map(|s| (s.point, s.kind)).collect()
}

fn want(rows: &[(&str, Kind)]) -> Vec<(String, Kind)> {
    rows.iter().map(|(p, k)| (p.to_string(), *k)).collect()
}

/// A desktop with Docker, snaps, GVfs, a portal, a running AppImage, sticks
/// in both of udisks2's folders, a disc image, an optical drive, sshfs and
/// an encrypted folder in the home folder, NFS and CIFS, and bind mounts.
const DESKTOP: &str = r"22 28 0:21 / /sys rw,nosuid,nodev,noexec,relatime shared:7 - sysfs sysfs rw
23 28 0:22 / /proc rw,nosuid,nodev,noexec,relatime shared:13 - proc proc rw
24 28 0:5 / /dev rw,nosuid,relatime shared:2 - devtmpfs udev rw,size=7854036k,nr_inodes=1963509,mode=755
26 28 0:24 / /run rw,nosuid,nodev,noexec,relatime shared:5 - tmpfs tmpfs rw,size=1580808k,mode=755
28 1 259:6 / / rw,relatime shared:1 - ext4 /dev/nvme0n1p6 rw,errors=remount-ro
35 28 0:31 / /tmp rw,nosuid,nodev shared:17 - tmpfs tmpfs rw
90 28 259:1 / /boot/efi rw,relatime shared:40 - vfat /dev/nvme0n1p1 rw,fmask=0077,dmask=0077
91 28 259:7 / /home rw,relatime shared:41 - ext4 /dev/nvme0n1p7 rw
92 28 259:8 / /mnt/data rw,relatime shared:42 - xfs /dev/nvme0n1p8 rw
93 28 259:8 /projects /srv/projects rw,relatime shared:42 - xfs /dev/nvme0n1p8 rw
94 28 259:8 / /srv/data rw,relatime shared:42 - xfs /dev/nvme0n1p8 rw
100 28 7:0 / /snap/core22/1621 ro,nodev,relatime shared:50 - squashfs /dev/loop0 ro,errors=continue
101 28 7:1 / /snap/firefox/5000 ro,nodev,relatime shared:51 - squashfs /dev/loop1 ro
110 28 0:60 / /var/lib/docker/overlay2/3f5a/merged rw,relatime shared:60 - overlay overlay rw,lowerdir=/var/lib/docker/overlay2/l/A:/var/lib/docker/overlay2/l/B,upperdir=/var/lib/docker/overlay2/3f5a/diff,workdir=/var/lib/docker/overlay2/3f5a/work
111 28 0:4 net:[4026532600] /run/docker/netns/1a2b3c rw shared:61 - nsfs nsfs rw
120 26 0:52 / /run/user/1000 rw,nosuid,nodev,relatime shared:70 - tmpfs tmpfs rw,size=1580804k,mode=700,uid=1000,gid=1000
121 120 0:53 / /run/user/1000/gvfs rw,nosuid,nodev,relatime shared:71 - fuse.gvfsd-fuse gvfsd-fuse rw,user_id=1000,group_id=1000
122 120 0:54 / /run/user/1000/doc rw,nosuid,nodev,relatime shared:72 - fuse.portal portal rw,user_id=1000,group_id=1000
130 35 0:70 / /tmp/.mount_glassAbCdEf ro,nosuid,nodev,relatime shared:80 - fuse.glasshouse_0.3.0_amd64.AppImage glasshouse_0.3.0_amd64.AppImage ro,user_id=1000,group_id=1000
140 26 8:17 / /run/media/ann/USB\040STICK rw,nosuid,nodev,relatime shared:90 - vfat /dev/sdb1 rw,uid=1000
141 28 8:33 / /media/ann/Backup rw,nosuid,nodev,relatime shared:91 - fuseblk /dev/sdc1 rw,user_id=0,group_id=0,allow_other,blksize=4096
142 26 7:8 / /run/media/ann/Ubuntu\04024.04 ro,nosuid,nodev,relatime shared:92 - iso9660 /dev/loop8 ro
143 28 11:0 / /media/cdrom0 ro,nosuid,nodev,relatime shared:93 - udf /dev/sr0 ro
144 28 7:9 / /opt/tool/image ro,relatime shared:94 - ext4 /dev/loop9 ro
150 91 0:80 / /home/ann/remote rw,nosuid,nodev,relatime shared:100 - fuse.sshfs ann@server:/srv rw,user_id=1000,group_id=1000
151 91 0:81 / /home/ann/.cache/doc-mount rw,nosuid,nodev,relatime shared:101 - fuse.somefs somefs rw
152 91 0:82 / /home/ann/Vault rw,nosuid,nodev,relatime shared:102 - fuse.gocryptfs /home/ann/.vault rw
153 28 0:83 / /opt/app/mnt rw,nosuid,nodev,relatime shared:103 - fuse.appfs appfs rw
160 28 0:90 / /mnt/nas rw,relatime shared:110 - nfs4 nas.local:/export rw,vers=4.2
161 28 0:91 / /mnt/share rw,relatime shared:111 - cifs //fileserver/Shared\040Docs rw,vers=3.1.1
170 28 0:95 / /var/lib/lxcfs rw,nosuid,nodev,relatime shared:120 - fuse.lxcfs lxcfs rw
171 28 259:9 / /var rw,relatime shared:121 - ext4 /dev/nvme0n1p9 rw
172 28 0:96 / /mnt/ramdisk rw,relatime shared:122 - tmpfs tmpfs rw
";

#[test]
fn a_desktop_lists_drives_and_shares_and_nothing_of_the_systems_own() {
    assert_eq!(
        rows(DESKTOP, "/home/ann"),
        want(&[
            ("/", Kind::Disk),
            ("/home", Kind::Disk),
            ("/home/ann/Vault", Kind::Other),
            ("/home/ann/remote", Kind::Network),
            ("/media/ann/Backup", Kind::Removable),
            ("/media/cdrom0", Kind::Optical),
            ("/mnt/data", Kind::Disk),
            ("/mnt/nas", Kind::Network),
            ("/mnt/share", Kind::Network),
            ("/run/media/ann/USB STICK", Kind::Removable),
            ("/run/media/ann/Ubuntu 24.04", Kind::Optical),
        ])
    );
}

#[test]
fn each_kind_of_noise_is_left_out_for_its_own_reason() {
    let points: Vec<String> = rows(DESKTOP, "/home/ann").into_iter().map(|(p, _)| p).collect();
    for hidden in [
        "/var/lib/docker/overlay2/3f5a/merged", // a container's overlay
        "/snap/core22/1621",                    // a snap's squashfs loop
        "/srv/projects",                        // a folder of /mnt/data bound elsewhere
        "/srv/data",                            // /mnt/data mounted a second time
        "/run/user/1000/gvfs",                  // GVfs's FUSE root (its mounts are rows of their own)
        "/run/user/1000/doc",                   // the document portal
        "/tmp/.mount_glassAbCdEf",              // a running AppImage's own image
        "/boot/efi",                            // the EFI partition
        "/var",                                 // a separate system partition
        "/opt/tool/image",                      // a loop device mounted where no drive goes
        "/opt/app/mnt",                         // a program's FUSE mount outside the user's places
        "/home/ann/.cache/doc-mount",           // a FUSE mount in a hidden folder
        "/mnt/ramdisk",                         // tmpfs, wherever it is
        "/tmp",
        "/proc",
    ] {
        assert!(!points.iter().any(|p| p == hidden), "{hidden} shows");
    }
}

#[test]
fn sources_and_file_systems_come_through_unescaped() {
    let shown = shown_mounts(&parse_mountinfo(DESKTOP), &viewer("/home/ann"));
    let share = shown.iter().find(|s| s.point == "/mnt/share").unwrap();
    assert_eq!((share.source.as_str(), share.fs.as_str()), ("//fileserver/Shared Docs", "cifs"));
    let root = shown.iter().find(|s| s.point == "/").unwrap();
    assert!(root.system && shown.iter().find(|s| s.point == "/home").unwrap().system);
    assert!(!share.system);
}

/// WSL 2 with Docker Desktop: Windows' drives are 9p mounts under /mnt.
const WSL: &str = r"60 1 8:32 / / rw,relatime - ext4 /dev/sdc rw,discard,errors=remount-ro,data=ordered
61 60 0:30 / /mnt/wsl rw,relatime shared:1 - tmpfs none rw
62 60 0:31 / /usr/lib/wsl/drivers ro,nosuid,nodev,noatime - 9p none ro,dirsync,aname=drivers;fmask=222;dmask=222,mmap,access=client,msize=65536,trans=fd,rfd=7,wfd=7
63 60 0:33 / /usr/lib/wsl/lib rw,relatime - overlay none rw,lowerdir=/gpu_lib_packaged:/gpu_lib_inbox,upperdir=/gpu_lib/rw/upper,workdir=/gpu_lib/rw/work
70 60 0:40 / /mnt/wslg rw,relatime shared:2 - tmpfs none rw
71 70 8:32 / /mnt/wslg/distro ro,relatime shared:3 - ext4 /dev/sdc rw,discard,errors=remount-ro,data=ordered
72 60 0:41 / /init ro,relatime - rootfs rootfs ro,size=8134868k,nr_inodes=2033717
80 60 0:50 / /mnt/c rw,noatime - 9p C:\134 rw,dirsync,aname=drvfs;path=C:\;uid=1000;gid=1000;symlinkroot=/mnt/,mmap,access=client,msize=65536,trans=fd,rfd=5,wfd=5
81 60 0:51 / /mnt/d rw,noatime - 9p D:\134 rw,dirsync,aname=drvfs;path=D:\;uid=1000;gid=1000;symlinkroot=/mnt/,mmap,access=client,msize=65536,trans=fd,rfd=5,wfd=5
82 60 8:48 / /mnt/wsl/docker-desktop/cli-tools ro,relatime shared:4 - iso9660 /dev/sdd ro
83 70 0:55 / /mnt/wslg/doc rw,nosuid,nodev,relatime - fuse.portal portal rw,user_id=1000,group_id=1000
";

#[test]
fn wsl_lists_the_windows_drives_and_not_its_own_plumbing() {
    assert_eq!(rows(WSL, "/home/ann"), want(&[("/", Kind::Disk), ("/mnt/c", Kind::Network), ("/mnt/d", Kind::Network)]));
    let shown = shown_mounts(&parse_mountinfo(WSL), &viewer("/home/ann"));
    assert_eq!(shown[1].source, r"C:\");
}

/// btrfs as Fedora sets it up: the root and home are subvolumes of one file
/// system; a folder of it is also bound elsewhere.
const BTRFS: &str = r"70 1 0:35 /root / rw,relatime shared:1 - btrfs /dev/nvme0n1p3 rw,seclabel,compress=zstd:1,ssd,space_cache=v2,subvolid=257,subvol=/root
71 70 0:35 /home /home rw,relatime shared:30 - btrfs /dev/nvme0n1p3 rw,seclabel,compress=zstd:1,ssd,subvolid=256,subvol=/home
72 70 259:2 / /boot rw,relatime shared:31 - ext4 /dev/nvme0n1p2 rw,seclabel
73 72 259:1 / /boot/efi rw,relatime shared:32 - vfat /dev/nvme0n1p1 rw,fmask=0077
74 70 0:35 /home/ann/Projects/site /srv/site rw,relatime shared:30 - btrfs /dev/nvme0n1p3 rw,subvolid=256,subvol=/home
75 70 0:35 /snapshots /mnt/snapshots rw,relatime shared:33 - btrfs /dev/nvme0n1p3 rw,subvolid=300,subvol=/snapshots
76 70 0:35 /root/var/lib/containers/storage/overlay /var/lib/containers/storage/overlay rw,relatime - btrfs /dev/nvme0n1p3 rw,subvolid=257,subvol=/root
";

#[test]
fn btrfs_subvolumes_show_and_bound_folders_do_not() {
    assert_eq!(rows(BTRFS, "/home/ann"), want(&[("/", Kind::Disk), ("/home", Kind::Disk), ("/mnt/snapshots", Kind::Disk)]));
}

/// An image-based desktop (Fedora Silverblue): the root is composefs, and
/// the home folder and `/mnt` live under `/var`.
const IMAGE_BASED: &str = r"80 1 0:40 / / ro,relatime - composefs composefs ro,seclabel
81 80 0:35 /root /sysroot ro,relatime shared:2 - btrfs /dev/nvme0n1p3 ro,seclabel,subvolid=258,subvol=/root
82 80 0:35 /root/ostree/deploy/fedora/deploy/abc.0/etc /etc rw,relatime shared:3 - btrfs /dev/nvme0n1p3 rw,subvolid=258,subvol=/root
83 80 0:35 /var /var rw,relatime shared:4 - btrfs /dev/nvme0n1p3 rw,subvolid=259,subvol=/var
84 83 0:35 /home /var/home rw,relatime shared:5 - btrfs /dev/nvme0n1p3 rw,subvolid=256,subvol=/home
85 80 259:2 / /boot rw,relatime shared:6 - ext4 /dev/nvme0n1p2 rw
86 26 8:17 / /run/media/ann/STICK rw,nosuid,nodev,relatime shared:90 - exfat /dev/sdb1 rw
87 83 8:49 / /var/mnt/games rw,relatime - ext4 /dev/sdd1 rw
";

#[test]
fn an_image_based_desktop_keeps_the_root_the_home_volume_and_its_var_mnt() {
    assert_eq!(
        rows(IMAGE_BASED, "/var/home/ann"),
        want(&[("/", Kind::Disk), ("/run/media/ann/STICK", Kind::Removable), ("/var/home", Kind::Disk), ("/var/mnt/games", Kind::Disk)])
    );
}

/// Inside a container: the root is an overlay, and the host's folders are bound in.
const CONTAINER: &str = r"500 400 0:80 / / rw,relatime master:100 - overlay overlay rw,lowerdir=/var/lib/docker/overlay2/l/X,upperdir=/var/lib/docker/overlay2/y/diff,workdir=/var/lib/docker/overlay2/y/work
501 500 0:81 / /proc rw,nosuid,nodev,noexec,relatime - proc proc rw
502 500 259:6 /var/lib/docker/containers/abc/resolv.conf /etc/resolv.conf rw,relatime - ext4 /dev/nvme0n1p6 rw
503 500 259:6 /home/ann/project /workspace rw,relatime - ext4 /dev/nvme0n1p6 rw
504 500 259:6 /var/lib/docker/volumes/data/_data /data rw,relatime - ext4 /dev/nvme0n1p6 rw
";

#[test]
fn a_container_shows_its_root_whatever_it_is_made_of() {
    assert_eq!(rows(CONTAINER, "/root"), want(&[("/", Kind::Disk)]));
}

#[test]
fn only_the_mount_on_top_of_a_mount_point_counts() {
    let table = "28 1 259:6 / / rw - ext4 /dev/nvme0n1p6 rw\n\
40 28 0:44 / /mnt/x rw - autofs systemd-1 rw\n\
41 40 8:1 / /mnt/x rw - ext4 /dev/sda1 rw\n\
42 28 8:2 / /mnt/y rw - ext4 /dev/sda2 rw\n\
43 42 0:45 / /mnt/y rw - tmpfs tmpfs rw\n";
    assert_eq!(rows(table, "/home/ann"), want(&[("/", Kind::Disk), ("/mnt/x", Kind::Disk)]));
}

#[test]
fn a_home_folder_on_a_network_share_is_a_network_row() {
    let table = "28 1 259:6 / / rw - ext4 /dev/nvme0n1p6 rw\n60 28 0:90 / /home rw - nfs4 server:/home rw\n";
    assert_eq!(rows(table, "/home/ann"), want(&[("/", Kind::Disk), ("/home", Kind::Network)]));
}

#[test]
fn a_mount_in_the_home_folder_shows_wherever_the_home_is() {
    // A home under a folder the system owns: an account under /var/lib, or
    // a test's scratch home under /tmp.
    let table = "28 1 259:6 / / rw - ext4 /dev/nvme0n1p6 rw\n\
                 60 28 0:60 / /tmp rw - tmpfs tmpfs rw\n\
                 61 60 0:61 / /tmp/scratch/home/remote rw - fuse.sshfs ann@host:/srv rw\n\
                 62 60 0:62 / /tmp/scratch/home/merged rw - fuse.fuse-overlayfs fuse-overlayfs rw\n\
                 63 60 0:63 / /tmp/scratch/home/.cache/doc rw - fuse.portal portal rw\n\
                 64 60 0:64 / /tmp/elsewhere rw - fuse.sshfs ann@host:/srv rw\n\
                 65 28 0:65 / /var/lib/kiosk/share rw - cifs //nas/share rw\n";
    // `/tmp` shows too: it's the volume that home is on.
    assert_eq!(
        rows(table, "/tmp/scratch/home"),
        want(&[("/", Kind::Disk), ("/tmp", Kind::Disk), ("/tmp/scratch/home/merged", Kind::Other), ("/tmp/scratch/home/remote", Kind::Network)])
    );
    assert_eq!(rows(table, "/var/lib/kiosk"), want(&[("/", Kind::Disk), ("/var/lib/kiosk/share", Kind::Network)]));
    // For anyone else, none of them is a place of theirs.
    assert_eq!(rows(table, "/home/ann"), want(&[("/", Kind::Disk)]));
}

#[test]
fn zfs_datasets_show_outside_the_system_folders() {
    let table = "28 1 0:30 / / rw - zfs rpool/ROOT/ubuntu rw,xattr\n\
29 28 0:31 / /home rw - zfs rpool/home rw\n\
30 28 0:32 / /var/log rw - zfs rpool/var/log rw\n\
31 28 0:33 / /tank rw - zfs tank rw\n";
    assert_eq!(rows(table, "/home/ann"), want(&[("/", Kind::Disk), ("/home", Kind::Disk), ("/tank", Kind::Disk)]));
}

#[test]
fn mountinfo_lines_parse_with_their_escapes_and_bad_ones_are_skipped() {
    let table = "36 35 98:0 /mnt1 /mnt/a\\040b\\011c\\134d rw,noatime master:1 - ext3 /dev/root rw,errors=continue\n\
garbage\n\
37 35 0:5 / /x rw - tmpfs\n\
38 35 0:6 / /y rw shared:1 master:2 - nfs4 host:/a\\040b rw\n\
39 35 0:7 / /odd\\04 rw - ext4 /dev/sda1 rw\n";
    let m = parse_mountinfo(table);
    assert_eq!(m.len(), 3);
    assert_eq!(m[0], Mount { dev: "98:0".into(), root: "/mnt1".into(), point: "/mnt/a b\tc\\d".into(), fs: "ext3".into(), source: "/dev/root".into(), super_options: "rw,errors=continue".into() });
    assert_eq!((m[1].point.as_str(), m[1].source.as_str()), ("/y", "host:/a b"));
    // A cut-off escape stays as written.
    assert_eq!(m[2].point, "/odd\\04");
}

#[test]
fn within_matches_whole_components() {
    assert!(within("/mnt/data", "/mnt"));
    assert!(within("/mnt", "/mnt"));
    assert!(within("/anything", "/"));
    assert!(!within("/mnt2", "/mnt"));
    assert!(!within("/mn", "/mnt"));
}

#[test]
fn gvfs_folders_become_rows_with_readable_names() {
    let names: Vec<String> = [
        "smb-share:server=nas.local,share=media",
        "mtp:host=Google_Pixel_7_1A2B3C",
        "sftp:host=example.com,user=ann",
        "google-drive:host=gmail.com,user=ann",
        "dav:host=cloud.example.com,ssl=true,prefix=%2Fremote.php%2Fwebdav",
        "smb-share:server=nas,share=My%20Files",
        "odd name",
        "..",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let got: Vec<(String, Kind)> = gvfs_rows("/run/user/1000/gvfs/", &names).into_iter().map(|s| (s.label, s.kind)).collect();
    assert_eq!(
        got,
        vec![
            ("cloud.example.com".to_string(), Kind::Network),
            ("ann@gmail.com".to_string(), Kind::Network),
            ("Google Pixel 7 1A2B3C".to_string(), Kind::Phone),
            ("odd name".to_string(), Kind::Other),
            ("example.com".to_string(), Kind::Network),
            ("My Files on nas".to_string(), Kind::Network),
            ("media on nas.local".to_string(), Kind::Network),
        ]
    );
    let rows = gvfs_rows("/run/user/1000/gvfs", &names);
    assert_eq!(rows[2].point, "/run/user/1000/gvfs/mtp:host=Google_Pixel_7_1A2B3C");
    assert!(rows.iter().all(|r| !r.system));
}

#[test]
fn labels_lose_control_characters_and_reordering_marks() {
    assert_eq!(display_text("USB\u{202E}gnp.exe"), "USBgnp.exe");
    assert_eq!(display_text("  a\nb\tc\u{0}\u{1b}[31m "), "abc[31m");
    assert_eq!(display_text("\u{2066}x\u{2069}\u{200F}"), "x");
    assert_eq!(display_text("Données"), "Données");
    assert_eq!(display_text(&"x".repeat(500)).len(), 120);
}

#[test]
fn this_machines_mounts_parse_and_the_root_shows() {
    let Ok(text) = std::fs::read_to_string("/proc/self/mountinfo") else { return };
    let shown = shown_mounts(&parse_mountinfo(&text), &viewer("/nonexistent-home"));
    assert!(shown.iter().any(|s| s.point == "/"));
    assert!(shown.iter().all(|s| !within(&s.point, "/proc") && !within(&s.point, "/sys")));
}
