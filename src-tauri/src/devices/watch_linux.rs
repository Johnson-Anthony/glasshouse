//! Hearing devices come and go on Linux, without polling. Three threads,
//! each asleep in the kernel until there's something to hear:
//!
//! - the mount table: `poll()` on `/proc/self/mountinfo`, which the kernel
//!   flags (`POLLPRI`) whenever anything is mounted or unmounted;
//! - udisks2's signals on the system bus: a stick plugged in or pulled, a
//!   card put in a reader, a volume's mount points changing;
//! - GVfs's mount tracker on the session bus: an smb share or a phone
//!   mounted or unmounted (those aren't kernel mounts).
//!
//! Each bus thread has a connection of its own, and closing it is what ends
//! the thread. A machine without a bus, udisks2 or GVfs just has fewer
//! threads. Nothing here reads a file system: a kick only says "look again".

use std::collections::HashMap;
use std::io::Write;
use std::os::fd::AsRawFd;
use std::os::unix::net::UnixStream;
use std::sync::Arc;
use std::thread::JoinHandle;

use zbus::blocking::{Connection, MessageIterator};
use zbus::zvariant::{ObjectPath, Value};

type Kick = Arc<dyn Fn() + Send + Sync>;

pub(crate) struct Watcher {
    /// A byte written here wakes the mount-table thread, which then ends.
    wake: UnixStream,
    buses: Vec<Connection>,
    threads: Vec<JoinHandle<()>>,
}

impl Watcher {
    /// Starts the threads. `kick` is called from them, once per event (a
    /// change comes as several), so it should only signal. None when not
    /// even the mount table can be watched.
    pub(crate) fn start(kick: impl Fn() + Send + Sync + 'static) -> Option<Watcher> {
        let kick: Kick = Arc::new(kick);
        let (wake, woken) = UnixStream::pair().ok()?;
        let table = std::fs::File::open("/proc/self/mountinfo").ok()?;
        let for_mounts = kick.clone();
        let mounts = spawn("devices-mounts", move || mount_table(&table, &woken, &*for_mounts)).ok()?;
        let mut watcher = Watcher { wake, buses: Vec::new(), threads: vec![mounts] };
        watcher.listen("devices-udisks", zbus::blocking::connection::Builder::system(), udisks_rule(), udisks_matters, &kick);
        watcher.listen("devices-gvfs", zbus::blocking::connection::Builder::session(), gvfs_rule(), |_| true, &kick);
        Some(watcher)
    }

    /// One bus thread: kicks for each signal matching `rule` that `matters`.
    fn listen(
        &mut self,
        name: &str,
        bus: zbus::Result<zbus::blocking::connection::Builder<'static>>,
        rule: zbus::Result<zbus::MatchRule<'static>>,
        matters: fn(&zbus::Message) -> bool,
        kick: &Kick,
    ) {
        let started = (|| -> zbus::Result<(Connection, MessageIterator)> {
            let conn = bus?.build()?;
            let signals = MessageIterator::for_match_rule(rule?, &conn, Some(32))?;
            Ok((conn, signals))
        })();
        let (conn, signals) = match started {
            Ok(pair) => pair,
            Err(e) => {
                log::info!("{name}: not listening ({e})");
                return;
            }
        };
        let kick = kick.clone();
        let thread = spawn(name, move || {
            // Ends with the connection: an error, then nothing more.
            for message in signals {
                match message {
                    Ok(m) if matters(&m) => kick(),
                    Ok(_) => {}
                    Err(_) => break,
                }
            }
        });
        if let Ok(thread) = thread {
            self.buses.push(conn);
            self.threads.push(thread);
        }
    }

    /// Ends the threads and waits for them. Not to be called from `kick`.
    pub(crate) fn stop(self) {
        let _ = (&self.wake).write_all(b"x");
        for bus in self.buses {
            let _ = bus.close();
        }
        for thread in self.threads {
            let _ = thread.join();
        }
    }
}

fn spawn(name: &str, body: impl FnOnce() + Send + 'static) -> std::io::Result<JoinHandle<()>> {
    std::thread::Builder::new().name(name.into()).spawn(body)
}

/// Sleeps until the mount table changes (kick) or `woken` has a byte (end).
fn mount_table(table: &std::fs::File, woken: &UnixStream, kick: &(dyn Fn() + Send + Sync)) {
    let mut fds = [
        libc::pollfd { fd: table.as_raw_fd(), events: libc::POLLPRI, revents: 0 },
        libc::pollfd { fd: woken.as_raw_fd(), events: libc::POLLIN, revents: 0 },
    ];
    loop {
        // SAFETY: `fds` is two initialized pollfds, both files open for the call.
        let n = unsafe { libc::poll(fds.as_mut_ptr(), 2, -1) };
        if n < 0 {
            if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                continue;
            }
            log::warn!("devices: watching the mount table stopped: {}", std::io::Error::last_os_error());
            return;
        }
        if fds[1].revents != 0 {
            return;
        }
        // The kernel reports a change once per open file, as an "error".
        if fds[0].revents & (libc::POLLPRI | libc::POLLERR) != 0 {
            kick();
        }
    }
}

const UDISKS: &str = "/org/freedesktop/UDisks2";

fn udisks_rule() -> zbus::Result<zbus::MatchRule<'static>> {
    Ok(zbus::MatchRule::builder().msg_type(zbus::message::Type::Signal).path_namespace(UDISKS)?.build())
}

fn gvfs_rule() -> zbus::Result<zbus::MatchRule<'static>> {
    Ok(zbus::MatchRule::builder().msg_type(zbus::message::Type::Signal).interface("org.gtk.vfs.MountTracker")?.build())
}

/// Whether a udisks2 signal can change the list: `member` about `object`
/// (and, for a property change, on `interface`). Block devices and drives
/// count; udisks2's jobs, which come and go with every operation, and a
/// disk's SMART readings, refreshed every few minutes, don't.
pub(super) fn signal_matters(member: &str, object: &str, interface: Option<&str>) -> bool {
    let device = object.starts_with("/org/freedesktop/UDisks2/block_devices/") || object.starts_with("/org/freedesktop/UDisks2/drives/");
    match member {
        "InterfacesAdded" | "InterfacesRemoved" => device,
        "PropertiesChanged" => {
            device
                && matches!(
                    interface.and_then(|i| i.strip_prefix("org.freedesktop.UDisks2.")),
                    Some("Block" | "Filesystem" | "Drive" | "Loop" | "Encrypted" | "Partition")
                )
        }
        _ => false,
    }
}

fn udisks_matters(message: &zbus::Message) -> bool {
    let header = message.header();
    let (Some(member), Some(path)) = (header.member(), header.path()) else { return false };
    let body = message.body();
    match member.as_str() {
        // The object manager names the object in the signal's first field.
        "InterfacesAdded" => body
            .deserialize::<(ObjectPath<'_>, HashMap<String, HashMap<String, Value<'_>>>)>()
            .is_ok_and(|(object, _)| signal_matters("InterfacesAdded", object.as_str(), None)),
        "InterfacesRemoved" => body
            .deserialize::<(ObjectPath<'_>, Vec<String>)>()
            .is_ok_and(|(object, _)| signal_matters("InterfacesRemoved", object.as_str(), None)),
        "PropertiesChanged" => body
            .deserialize::<(String, HashMap<String, Value<'_>>, Vec<String>)>()
            .is_ok_and(|(interface, _, _)| signal_matters("PropertiesChanged", path.as_str(), Some(&interface))),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn only_block_devices_and_drives_changing_matter() {
        let block = "/org/freedesktop/UDisks2/block_devices/sdb1";
        let drive = "/org/freedesktop/UDisks2/drives/SanDisk_Ultra_1234";
        assert!(signal_matters("InterfacesAdded", block, None));
        assert!(signal_matters("InterfacesRemoved", drive, None));
        assert!(!signal_matters("InterfacesAdded", "/org/freedesktop/UDisks2/jobs/12", None));
        assert!(signal_matters("PropertiesChanged", block, Some("org.freedesktop.UDisks2.Filesystem")));
        assert!(signal_matters("PropertiesChanged", block, Some("org.freedesktop.UDisks2.Block")));
        assert!(signal_matters("PropertiesChanged", drive, Some("org.freedesktop.UDisks2.Drive")));
        assert!(!signal_matters("PropertiesChanged", drive, Some("org.freedesktop.UDisks2.Drive.Ata")));
        assert!(!signal_matters("PropertiesChanged", "/org/freedesktop/UDisks2/Manager", Some("org.freedesktop.UDisks2.Manager")));
        assert!(!signal_matters("PropertiesChanged", block, None));
        assert!(!signal_matters("JobCompleted", block, None));
    }

    /// The watcher starts and, above all, stops: every thread ends when
    /// told to, bus threads included (where this machine has the buses).
    #[test]
    fn the_watcher_stops_when_told() {
        let (kicked, kicks) = mpsc::channel();
        let watcher = Watcher::start(move || {
            let _ = kicked.send(());
        })
        .expect("the mount table can be watched");
        let threads = watcher.threads.len();
        assert!((1..=3).contains(&threads));
        let (done, stopped) = mpsc::channel();
        std::thread::spawn(move || {
            watcher.stop();
            let _ = done.send(());
        });
        stopped.recv_timeout(Duration::from_secs(10)).expect("stop() returns: every thread ended");
        // Nothing mounted meanwhile, so most likely no kick; either way the
        // sender is gone with the threads.
        while kicks.recv_timeout(Duration::from_millis(50)).is_ok() {}
        assert!(matches!(kicks.try_recv(), Err(mpsc::TryRecvError::Disconnected)));
    }

    #[test]
    fn the_mount_table_thread_sleeps_until_woken() {
        let (mut wake, woken) = UnixStream::pair().unwrap();
        let table = std::fs::File::open("/proc/self/mountinfo").unwrap();
        let (done, ended) = mpsc::channel();
        std::thread::spawn(move || {
            mount_table(&table, &woken, &|| {});
            let _ = done.send(());
        });
        // Still asleep with nothing to hear…
        assert!(ended.recv_timeout(Duration::from_millis(300)).is_err());
        // …and gone as soon as it's woken.
        wake.write_all(b"x").unwrap();
        ended.recv_timeout(Duration::from_secs(5)).expect("the thread ended");
    }
}
