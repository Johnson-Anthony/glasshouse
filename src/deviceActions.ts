// Mount, Unmount and Eject as the user asks for them: from a click on a
// sidebar row, its button or its menu. They only ever run from those.

import { deviceEject, deviceMount, deviceUnmount, type Drive } from "./api";
import { dialogs } from "./dialogs/DialogHost";
import { shownName } from "./bidi";
import { deviceName } from "./devices";
import { showError } from "./errorDialog";
import { errKind, errText } from "./errors";

/** Not done because the user didn't approve it (a password prompt closed,
 *  or no way to show one): said quietly, since nothing went wrong. The
 *  backend logs the reason. */
function declined(err: unknown): boolean {
  if (errKind(err) !== "cancelled") return false;
  dialogs.showToast({ message: errText(err), variant: "info" });
  return true;
}

/** Mounts a volume that isn't mounted. Where it is now, or null when it
 *  wasn't mounted (the user has been told why). */
export async function mountDevice(d: Drive): Promise<string | null> {
  try {
    return await deviceMount(d.id);
  } catch (err) {
    if (!declined(err)) void showError({ title: "mount failed", err });
    return null;
  }
}

/** Unmounts a volume, or ejects its whole drive. False when it's still
 *  there (the user has been told why: what's using it, for one). */
export async function removeDevice(d: Drive, action: "Unmount" | "Eject"): Promise<boolean> {
  const name = shownName(deviceName(d));
  try {
    if (action === "Eject") await deviceEject(d.id);
    else await deviceUnmount(d.id);
  } catch (err) {
    if (!declined(err)) void showError({ title: action === "Eject" ? "eject failed" : "unmount failed", err });
    return false;
  }
  // Neither udisks2 nor Windows says so itself when asked this way.
  dialogs.showToast({ message: action === "Eject" ? `${name} can be removed safely` : `${name} is unmounted`, variant: "success" });
  return true;
}
