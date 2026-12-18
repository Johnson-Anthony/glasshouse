// A first run from an AppImage says once where to add glasshouse to the
// app menu: an AppImage doesn't add itself, and nothing is written to the
// user's folders until they turn the switch on (Preferences → Integration,
// src-tauri/src/commands/integration_menu.rs).
import { integrationStatus, type IntegrationStatus } from "./api";

export const MENU_HINT = "glasshouse isn't in your app menu: Preferences → Integration can add it.";

/** The hint for `status`, on a first run: only when the switch is there
 *  (an AppImage) and off. */
export function menuHint(firstRun: boolean, status: IntegrationStatus): string | null {
  return firstRun && status.menu && !status.menu.on ? MENU_HINT : null;
}

/** Shows the hint through `show` when it applies; nothing to wait for. */
export function showMenuHint(firstRun: boolean, show: (message: string) => void, status = integrationStatus): void {
  if (!firstRun) return;
  void status().then(s => {
    const message = menuHint(firstRun, s);
    if (message) show(message);
  });
}
