// Words for a cloud file: one whose contents may have to be fetched before
// they can be read (`FileEntry.cloud`, src-tauri/src/cloud.rs). What's
// known differs by platform, and the words say no more than that:
// - Windows knows per file: the file isn't on this PC.
// - Linux knows only the mount: the file is on a cloud drive, and whether
//   it's cached there is the mounting program's business.
// docs/decisions/2026-12-04-transfers-and-cloud-cloud-flag.md

import { count } from "./locale";

/** The cloud mark's words: its tooltip, and what a screen reader says
 *  after the row's name. */
export function cloudWords(windows: boolean): string {
  return windows ? "not downloaded" : "on a cloud mount; may need downloading";
}

/** Why a preview isn't shown until asked for. */
export function cloudPreviewNote(windows: boolean): string {
  return windows
    ? "This file isn't downloaded. A preview would download it."
    : "This file is on a cloud mount. A preview may download it.";
}

/** How many files a search left unread, or null for none. */
export function cloudSkippedNote(n: number, windows: boolean): string | null {
  if (n <= 0) return null;
  const one = n === 1;
  const files = count(n, "file");
  return windows
    ? `${files} that ${one ? "isn't" : "aren't"} downloaded ${one ? "wasn't" : "weren't"} searched`
    : `${files} on a cloud mount ${one ? "wasn't" : "weren't"} searched (${one ? "it" : "they"} may need downloading)`;
}
