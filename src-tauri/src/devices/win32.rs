//! The Windows calls behind the sidebar's devices: hearing drives come and
//! go, and Eject. What the answers mean is decided in `win_logic.rs`, which
//! is tested on every platform; this file makes the calls.
//!
//! **Hearing.** A hidden window on a thread of its own, asleep in
//! `GetMessageW` until Windows has something to say: nothing polls, and
//! nothing keeps a laptop awake. Windows sends `WM_DEVICECHANGE` to every
//! top-level window when a volume arrives or goes (a stick, a disk, a card
//! or a disc put in or taken out), so the window is a top-level one that's
//! never shown; a message-only window isn't sent it. A network drive mapped
//! or disconnected is told to the shell instead, so the window also asks
//! the shell for its drive and media events.
//!
//! **Eject**, as Explorer does it, with no shell and no helper program:
//! - A drive whose disk hangs off a device that can be unplugged (a USB
//!   stick, an external disk) is ejected as that device, with
//!   `CM_Request_Device_EjectW`: Windows asks everything using it to let go,
//!   and says who refused.
//! - A disc, or a card in a built-in reader, is locked (which fails while
//!   files are open on it), dismounted, and let go of by its drive. The
//!   drive stays.
//!
//! A drive's volume is found as `\\.\E:`, and its disk by the device number
//! the two share. A volume spread over several disks has no one number, so
//! it's never ejected.
//!
//! Only std, `log` and the `windows` crate are used, so the file can be
//! type-checked on Linux through a scratch crate (`~/.claude/environment.md`).
//! The windows-latest CI job is its first real build, and
//! `docs/testing/windows.md` (W13) its first run.

use std::cell::RefCell;
use std::ffi::c_void;
use std::sync::mpsc;
use std::thread::JoinHandle;
use std::time::Duration;

use windows::core::{w, Error, PCWSTR};
use windows::Win32::Devices::DeviceAndDriverInstallation::{
    CM_Get_DevNode_Registry_PropertyW, CM_Get_Device_Interface_ListW,
    CM_Get_Device_Interface_List_SizeW, CM_Get_Device_Interface_PropertyW, CM_Get_Parent,
    CM_Locate_DevNodeW, CM_Request_Device_EjectW, CM_DEVCAP_REMOVABLE, CM_DRP_CAPABILITIES,
    CM_GET_DEVICE_INTERFACE_LIST_PRESENT, CM_LOCATE_DEVNODE_NORMAL, CR_BUFFER_SMALL, CR_SUCCESS,
    MAX_DEVICE_ID_LEN, PNP_VETO_TYPE,
};
use windows::Win32::Devices::Properties::{
    DEVPKEY_Device_InstanceId, DEVPROPTYPE, DEVPROP_TYPE_STRING,
};
use windows::Win32::Foundation::{
    CloseHandle, BOOLEAN, ERROR_CLASS_ALREADY_EXISTS, GENERIC_READ, GENERIC_WRITE, HANDLE,
    HINSTANCE, HWND, LPARAM, LRESULT, TRUE, WIN32_ERROR, WPARAM,
};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, GetDriveTypeW, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::System::Ioctl::{
    FSCTL_DISMOUNT_VOLUME, FSCTL_LOCK_VOLUME, GUID_DEVINTERFACE_DISK, IOCTL_STORAGE_EJECT_MEDIA,
    IOCTL_STORAGE_GET_DEVICE_NUMBER, IOCTL_STORAGE_MEDIA_REMOVAL, PREVENT_MEDIA_REMOVAL,
    STORAGE_DEVICE_NUMBER,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::IO::DeviceIoControl;
use windows::Win32::UI::Shell::{
    SHCNRF_ShellLevel, SHChangeNotifyDeregister, SHChangeNotifyEntry, SHChangeNotifyRegister,
    SHGetSpecialFolderLocation, CSIDL_DESKTOP, SHCNE_DRIVEADD, SHCNE_DRIVEREMOVED,
    SHCNE_MEDIAINSERTED, SHCNE_MEDIAREMOVED,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW, PostMessageW,
    RegisterClassW, UnregisterClassW, DEV_BROADCAST_HDR, HMENU, MSG, WM_APP, WM_CLOSE,
    WM_DEVICECHANGE, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
};

use super::win_logic::{self, EjectError, EjectPlan, LockRefusal};
use crate::commands::drive_letters::bus_type;

/// The hidden window's class, registered while a watcher runs.
const CLASS: PCWSTR = w!("glasshouse.devices");
/// The shell's drive and media events arrive at the window as this message.
const SHELL_CHANGE: u32 = WM_APP + 1;
/// `Watcher::stop` posts this, and the thread's loop ends on it.
const STOP: u32 = WM_APP + 2;

thread_local! {
    /// What the window on this thread calls for a change. A window procedure
    /// is handed nothing of the caller's, and only the thread that made a
    /// window ever runs its procedure, so the callback waits here.
    static KICK: RefCell<Option<Box<dyn Fn()>>> = const { RefCell::new(None) };
}

/// Hears drives coming and going. One per process.
pub(crate) struct Watcher {
    /// The hidden window's handle as a number, because an `HWND` isn't `Send`.
    hwnd: isize,
    thread: JoinHandle<()>,
}

impl Watcher {
    /// Starts a thread with a hidden window. `kick` is called on that thread
    /// for every drive arrival, removal or media change, sometimes more than
    /// once for one change; it should only pass the word on, because Windows
    /// waits for the window while it runs. `None` (and a log line) if the
    /// window can't be made.
    pub(crate) fn start(kick: impl Fn() + Send + 'static) -> Option<Watcher> {
        let (ready, made) = mpsc::channel();
        let spawned = std::thread::Builder::new()
            .name("device-watch".into())
            .spawn(move || watch(Box::new(kick), ready));
        let thread = match spawned {
            Ok(thread) => thread,
            Err(e) => {
                log::warn!("device watch: starting its thread: {e}");
                return None;
            }
        };
        match made.recv() {
            Ok(hwnd) => Some(Watcher { hwnd, thread }),
            // No window: the thread said why in the log, and has ended.
            Err(_) => {
                let _ = thread.join();
                None
            }
        }
    }

    /// Closes the window, ends its thread and waits for it. `kick` isn't
    /// called after this returns. Not to be called from `kick`, or while
    /// holding a lock `kick` takes: both would wait for each other.
    pub(crate) fn stop(self) {
        // SAFETY: a posted message with no pointers in it. A window that's
        // gone only makes the call fail.
        let told =
            unsafe { PostMessageW(HWND(self.hwnd as *mut c_void), STOP, WPARAM(0), LPARAM(0)) };
        if let Err(e) = told {
            if !self.thread.is_finished() {
                // Waiting for a thread that was never told to end would hang.
                log::warn!(
                    "device watch: stopping it: {e}; its thread is left to end with the app"
                );
                return;
            }
        }
        let _ = self.thread.join();
    }
}

/// The watcher's thread: makes the window, tells `start` its handle, and
/// passes Windows' messages to it until `stop` says to end. `ready` is
/// dropped unanswered if there's no window.
fn watch(kick: Box<dyn Fn()>, ready: mpsc::Sender<isize>) {
    let Some((hwnd, instance)) = make_window() else {
        return;
    };
    KICK.set(Some(kick));
    let shell = watch_shell(hwnd);
    let _ = ready.send(hwnd.0 as isize);

    let mut msg = MSG::default();
    // SAFETY: `msg` lives here; a null window means any window of this
    // thread, which includes the one the shell makes to deliver its events.
    // GetMessageW answers 0 for WM_QUIT and -1 for an error: both end it.
    while unsafe { GetMessageW(&mut msg, HWND::default(), 0, 0) }.0 > 0 {
        if msg.message == STOP && msg.hwnd == hwnd {
            break;
        }
        // SAFETY: the message GetMessageW just filled in.
        unsafe { DispatchMessageW(&msg) };
    }

    if shell != 0 {
        // SAFETY: the id SHChangeNotifyRegister gave this thread.
        let _ = unsafe { SHChangeNotifyDeregister(shell) };
    }
    // SAFETY: this thread's own window and class; nothing else uses either.
    unsafe {
        let _ = DestroyWindow(hwnd);
        let _ = UnregisterClassW(CLASS, instance);
    }
    // Dropped here, not when the thread's locals are torn down, which can be
    // after `stop` has returned.
    drop(KICK.take());
}

/// The hidden window and the module it belongs to; `None` (and a log line)
/// if Windows won't make it.
fn make_window() -> Option<(HWND, HINSTANCE)> {
    // SAFETY: a null name asks for the handle of the running program.
    let instance: HINSTANCE = match unsafe { GetModuleHandleW(PCWSTR::null()) } {
        Ok(module) => module.into(),
        Err(e) => {
            log::warn!("device watch: the program's module handle: {e}");
            return None;
        }
    };
    let class = WNDCLASSW {
        lpfnWndProc: Some(window_proc),
        hInstance: instance,
        lpszClassName: CLASS,
        ..Default::default()
    };
    // SAFETY: `class` and the name it points to live through the call.
    if unsafe { RegisterClassW(&class) } == 0 {
        // A class left behind by an earlier watcher is the same class.
        let e = Error::from_win32();
        if e.code() != ERROR_CLASS_ALREADY_EXISTS.to_hresult() {
            log::warn!("device watch: registering its window class: {e}");
            return None;
        }
    }
    // A popup with no parent is a top-level window, the kind WM_DEVICECHANGE
    // is sent to. It has no WS_VISIBLE and is never shown; the tool-window
    // style keeps it off the taskbar and out of Alt+Tab regardless.
    // SAFETY: the class was just registered, and the strings are constants.
    let made = unsafe {
        CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            CLASS,
            w!("glasshouse devices"),
            WS_POPUP,
            0,
            0,
            0,
            0,
            HWND::default(),
            HMENU::default(),
            instance,
            None,
        )
    };
    match made {
        Ok(hwnd) => Some((hwnd, instance)),
        Err(e) => {
            log::warn!("device watch: making its window: {e}");
            // SAFETY: the class registered above, with no window of it left.
            let _ = unsafe { UnregisterClassW(CLASS, instance) };
            None
        }
    }
}

/// Asks the shell to send its drive and media events to `hwnd` as
/// `SHELL_CHANGE`: the only word of a network drive mapped or disconnected.
/// Returns the registration's id, or 0 (and a log line) if the shell won't;
/// the window still hears `WM_DEVICECHANGE` then.
///
/// Called on the watcher's thread, because the shell delivers through a
/// window of its own that it makes on the calling thread, and that window
/// needs this thread's message loop.
fn watch_shell(hwnd: HWND) -> u32 {
    // The desktop is the root of the shell's namespace: watched with
    // `fRecursive`, it covers every drive.
    // SAFETY: no owner window; the answer is an id list this code frees.
    let desktop = match unsafe { SHGetSpecialFolderLocation(HWND::default(), CSIDL_DESKTOP as i32) }
    {
        Ok(pidl) => pidl,
        Err(e) => {
            log::warn!("device watch: the shell's desktop: {e}; a mapped network drive shows on the next refresh");
            return 0;
        }
    };
    let entry = SHChangeNotifyEntry {
        pidl: desktop,
        fRecursive: TRUE,
    };
    let events =
        SHCNE_DRIVEADD.0 | SHCNE_DRIVEREMOVED.0 | SHCNE_MEDIAINSERTED.0 | SHCNE_MEDIAREMOVED.0;
    // Shell-level events only: the interrupt level is file changes in the
    // folder, which would have the shell watch the Desktop folder for
    // nothing. Without SHCNRF_NewDelivery the shell hands the event over
    // itself, and the window has nothing to lock or free.
    // SAFETY: `hwnd` is this thread's window, and `entry` (one entry) lives
    // through the call; the shell keeps its own copy of the id list.
    let id = unsafe {
        SHChangeNotifyRegister(
            hwnd,
            SHCNRF_ShellLevel,
            events as i32,
            SHELL_CHANGE,
            1,
            &entry,
        )
    };
    // SAFETY: the id list SHGetSpecialFolderLocation allocated, freed once.
    unsafe { CoTaskMemFree(Some(desktop as *const c_void)) };
    if id == 0 {
        log::warn!("device watch: the shell refused its drive events; a mapped network drive shows on the next refresh");
    }
    id
}

/// The hidden window's procedure: calls this thread's `KICK` for a volume
/// that came or went and for the shell's drive events, and leaves the rest
/// to Windows.
unsafe extern "system" fn window_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let kick = || {
        KICK.with_borrow(|kick| {
            if let Some(kick) = kick {
                kick()
            }
        })
    };
    match msg {
        WM_DEVICECHANGE => {
            let device_type = || {
                // SAFETY: only called for an arrival or a removal, whose
                // lparam, when it isn't null, points to a DEV_BROADCAST_HDR
                // that lives until this procedure returns.
                (lparam.0 != 0)
                    .then(|| unsafe { (*(lparam.0 as *const DEV_BROADCAST_HDR)).dbch_devicetype.0 })
            };
            if win_logic::volume_came_or_went(wparam.0, device_type) {
                kick();
            }
            // TRUE: this window never refuses a change it's asked about.
            LRESULT(1)
        }
        SHELL_CHANGE => {
            kick();
            LRESULT(0)
        }
        // Only `stop` ends this window. A WM_CLOSE from anywhere else would
        // otherwise destroy it and leave the thread with nothing to hear.
        WM_CLOSE => LRESULT(0),
        // SAFETY: the message as it came, for the window it came to.
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}

/// How often a refused lock or eject is asked again, and how long between.
/// A virus scanner or an indexer that had a file open lets go in well under
/// a second; an Eject that stays refused says so about a second later.
const TRIES: u32 = 3;
const PAUSE: Duration = Duration::from_millis(400);

/// Ejects the drive at `root` (`E:\`): see the top of this file for how.
/// Windows shows no dialog of its own either way. It can take a few seconds,
/// while Windows asks the apps and drivers using the drive to let go, so
/// it's for a worker thread.
pub(crate) fn eject(root: &str) -> Result<(), EjectError> {
    let Some(root) = win_logic::drive_root(root) else {
        return Err(EjectError::NotEjectable);
    };
    let root_w = wide(&root);
    // SAFETY: `root_w` is NUL-terminated and lives through the call.
    let drive_type = unsafe { GetDriveTypeW(PCWSTR(root_w.as_ptr())) };
    let mut parent = None;
    let plan = win_logic::eject_plan(
        drive_type,
        || bus_type(&root),
        || {
            parent = removable_parent(&root);
            parent.is_some()
        },
    );
    match (plan, parent) {
        (EjectPlan::Device, Some(parent)) => eject_device(parent),
        (EjectPlan::Media, _) => eject_media(&root, drive_type),
        _ => Err(EjectError::NotEjectable),
    }
}

/// Asks Windows to eject a device, as Safely Remove Hardware does. Windows
/// asks every app and driver using it to let go; one that refuses is the
/// veto, and the drive stays as it was.
fn eject_device(devinst: u32) -> Result<(), EjectError> {
    let mut answer = Ok(());
    for attempt in 0..TRIES {
        if attempt > 0 {
            std::thread::sleep(PAUSE);
        }
        let mut veto = PNP_VETO_TYPE::default();
        let mut name = [0u16; 260];
        // Given somewhere to put the veto, Windows shows no message of its
        // own, for a refusal or for a success.
        // SAFETY: `veto` and `name` live through the call, and the slice
        // carries the buffer's real length.
        let cr =
            unsafe { CM_Request_Device_EjectW(devinst, Some(&mut veto), Some(&mut name[..]), 0) };
        answer = win_logic::device_eject_result(cr.0, veto.0, &win_logic::text(&name));
        if !matches!(answer, Err(EjectError::InUse(_))) {
            break;
        }
    }
    answer
}

/// Locks and dismounts the volume, then has its drive let go of the media.
/// The lock is what makes it safe: a file system gives it only when nothing
/// is open on the volume, and nothing can be opened while it's held. The
/// volume is never dismounted without it.
fn eject_media(root: &str, drive_type: u32) -> Result<(), EjectError> {
    let path = win_logic::volume_path(root);
    let path_w = wide(&path);
    // Read and write access, as Microsoft's example asks for a removable
    // disk; a disc is read-only and opens with read alone.
    let volume = Handle::open(&path_w, GENERIC_READ.0 | GENERIC_WRITE.0)
        .or_else(|_| Handle::open(&path_w, GENERIC_READ.0))
        .map_err(|e| EjectError::Failed(format!("opening {path}: {e}")))?;
    if lock(&volume)? {
        volume
            .control(FSCTL_DISMOUNT_VOLUME)
            .map_err(|e| EjectError::Failed(format!("FSCTL_DISMOUNT_VOLUME on {path}: {e}")))?;
    }
    // A program reading a disc may have told the drive to hold it; let it
    // go. Not every drive knows the request, and the eject says if it
    // mattered.
    let allow = PREVENT_MEDIA_REMOVAL {
        PreventMediaRemoval: BOOLEAN(0),
    };
    let _ = volume.control_with(IOCTL_STORAGE_MEDIA_REMOVAL, &allow);
    match volume.control(IOCTL_STORAGE_EJECT_MEDIA) {
        Ok(()) => Ok(()),
        Err(e) => {
            let detail = format!("IOCTL_STORAGE_EJECT_MEDIA on {path}: {e}");
            log::warn!("eject: {detail}");
            win_logic::media_kept(drive_type, detail)
        }
    }
    // `volume` closes here, which gives the lock back.
}

/// Locks the volume: true once it's locked, false when there's nothing in
/// the drive to lock. "In use" when files are still open on it after a few
/// tries.
fn lock(volume: &Handle) -> Result<bool, EjectError> {
    let mut refused = String::new();
    for attempt in 0..TRIES {
        if attempt > 0 {
            std::thread::sleep(PAUSE);
        }
        let e = match volume.control(FSCTL_LOCK_VOLUME) {
            Ok(()) => return Ok(true),
            Err(e) => e,
        };
        refused = format!("FSCTL_LOCK_VOLUME: {e}");
        match win_logic::lock_refusal(WIN32_ERROR::from_error(&e).map_or(0, |code| code.0)) {
            LockRefusal::InUse => {}
            LockRefusal::NoMedia => return Ok(false),
            LockRefusal::Other => return Err(EjectError::Failed(refused)),
        }
    }
    Err(EjectError::InUse(refused))
}

/// The device above `root`'s disk, if Windows says it can be unplugged: a
/// stick's or an external disk's USB device. `None` for a disk on a
/// controller inside the machine, and when any step of finding it fails.
fn removable_parent(root: &str) -> Option<u32> {
    let wanted = Handle::open(&wide(&win_logic::volume_path(root)), 0)
        .ok()?
        .device_number()?;
    let disks = disk_interfaces()?;
    for path in win_logic::multi_sz(&disks) {
        let path: Vec<u16> = path.iter().copied().chain(Some(0)).collect();
        let Ok(disk) = Handle::open(&path, 0) else {
            continue;
        };
        if disk.device_number() != Some(wanted) {
            continue;
        }
        let node = devnode(&path)?;
        let mut parent = 0u32;
        // SAFETY: `parent` lives here; `node` is the devnode just found.
        if unsafe { CM_Get_Parent(&mut parent, node, 0) } != CR_SUCCESS {
            return None;
        }
        return removable(parent).then_some(parent);
    }
    None
}

/// The device paths of every disk now in the system, as cfgmgr32's list of
/// NUL-terminated strings.
fn disk_interfaces() -> Option<Vec<u16>> {
    // The list can grow between asking its size and reading it.
    for _ in 0..3 {
        let mut len = 0u32;
        // SAFETY: `len` lives here; a null device id means every device.
        let sized = unsafe {
            CM_Get_Device_Interface_List_SizeW(
                &mut len,
                &GUID_DEVINTERFACE_DISK,
                PCWSTR::null(),
                CM_GET_DEVICE_INTERFACE_LIST_PRESENT,
            )
        };
        if sized != CR_SUCCESS {
            return None;
        }
        let mut list = vec![0u16; len as usize];
        // SAFETY: the slice carries the buffer's real length.
        let read = unsafe {
            CM_Get_Device_Interface_ListW(
                &GUID_DEVINTERFACE_DISK,
                PCWSTR::null(),
                &mut list,
                CM_GET_DEVICE_INTERFACE_LIST_PRESENT,
            )
        };
        if read == CR_SUCCESS {
            return Some(list);
        }
        if read != CR_BUFFER_SMALL {
            return None;
        }
    }
    None
}

/// The devnode behind a device path (NUL-terminated), through the device's
/// instance id.
fn devnode(interface: &[u16]) -> Option<u32> {
    let mut kind = DEVPROPTYPE::default();
    let mut id = [0u16; MAX_DEVICE_ID_LEN as usize + 1];
    let mut size = std::mem::size_of_val(&id) as u32;
    // SAFETY: `interface` is NUL-terminated; `id` is `size` bytes, and the
    // other out-pointers live here.
    let got = unsafe {
        CM_Get_Device_Interface_PropertyW(
            PCWSTR(interface.as_ptr()),
            &DEVPKEY_Device_InstanceId,
            &mut kind,
            Some(id.as_mut_ptr().cast()),
            &mut size,
            0,
        )
    };
    if got != CR_SUCCESS || kind != DEVPROP_TYPE_STRING {
        return None;
    }
    // An id that filled the buffer would have no NUL of its own.
    id[MAX_DEVICE_ID_LEN as usize] = 0;
    let mut devinst = 0u32;
    // SAFETY: `id` is NUL-terminated, and `devinst` lives here.
    let found =
        unsafe { CM_Locate_DevNodeW(&mut devinst, PCWSTR(id.as_ptr()), CM_LOCATE_DEVNODE_NORMAL) };
    (found == CR_SUCCESS).then_some(devinst)
}

/// Whether Windows says a device can be unplugged from what it's attached
/// to: its capabilities have `CM_DEVCAP_REMOVABLE`.
fn removable(devinst: u32) -> bool {
    let mut capabilities = 0u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    // SAFETY: the buffer is the four bytes of `capabilities`, as `size` says.
    let got = unsafe {
        CM_Get_DevNode_Registry_PropertyW(
            devinst,
            CM_DRP_CAPABILITIES,
            None,
            Some((&mut capabilities as *mut u32).cast()),
            &mut size,
            0,
        )
    };
    got == CR_SUCCESS && capabilities & CM_DEVCAP_REMOVABLE.0 != 0
}

/// An open volume or disk, closed when it's dropped, however its user
/// returns.
struct Handle(HANDLE);

impl Handle {
    /// Opens a device path (NUL-terminated). An `access` of 0, no rights at
    /// all, is enough for the questions asked here, needs no administrator,
    /// and reads nothing from the disk; only ejecting media asks for more.
    /// Everything is shared, so the handle keeps nothing else from the
    /// device.
    fn open(path: &[u16], access: u32) -> windows::core::Result<Handle> {
        // SAFETY: `path` is NUL-terminated and lives through the call.
        unsafe {
            CreateFileW(
                PCWSTR(path.as_ptr()),
                access,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                None,
                OPEN_EXISTING,
                FILE_FLAGS_AND_ATTRIBUTES(0),
                HANDLE::default(),
            )
        }
        .map(Handle)
    }

    /// A control code that takes and gives nothing.
    fn control(&self, code: u32) -> windows::core::Result<()> {
        self.io(code, None, None)
    }

    /// A control code that takes `input`.
    fn control_with<T>(&self, code: u32, input: &T) -> windows::core::Result<()> {
        self.io(
            code,
            Some(((input as *const T).cast(), std::mem::size_of::<T>() as u32)),
            None,
        )
    }

    /// The device's type and number among the system's disks: the same pair
    /// for a volume and the disk it's on.
    fn device_number(&self) -> Option<(u32, u32)> {
        let mut number = STORAGE_DEVICE_NUMBER::default();
        let out = (&mut number as *mut STORAGE_DEVICE_NUMBER).cast();
        let size = std::mem::size_of::<STORAGE_DEVICE_NUMBER>() as u32;
        self.io(IOCTL_STORAGE_GET_DEVICE_NUMBER, None, Some((out, size)))
            .ok()?;
        Some((number.DeviceType, number.DeviceNumber))
    }

    /// One `DeviceIoControl` call, with each buffer as a pointer and its
    /// size in bytes.
    fn io(
        &self,
        code: u32,
        input: Option<(*const c_void, u32)>,
        output: Option<(*mut c_void, u32)>,
    ) -> windows::core::Result<()> {
        // Windows wants somewhere to put the count even when there's no
        // output.
        let mut returned = 0u32;
        // SAFETY: the handle is open, and each buffer is a value of the
        // caller's with its real size.
        unsafe {
            DeviceIoControl(
                self.0,
                code,
                input.map(|(p, _)| p),
                input.map_or(0, |(_, size)| size),
                output.map(|(p, _)| p),
                output.map_or(0, |(_, size)| size),
                Some(&mut returned),
                None,
            )
        }
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: the handle CreateFileW gave, closed once.
        let _ = unsafe { CloseHandle(self.0) };
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
