// The system's locales, asked for once before a window's first render: a
// row holds its date and size as text, so the formats have to be known
// before any row is built. Without a backend (the site's demo, tests)
// there's nothing to ask, and locale.ts keeps its defaults.

import { systemLocale } from "./api";
import { setLocales } from "./locale";

/** How long the first render waits for the answer. One that comes later
 *  still applies, from the next listing on. */
export const LOCALE_WAIT_MS = 2000;

export function loadSystemLocale(waitMs = LOCALE_WAIT_MS): Promise<void> {
  const asked = systemLocale()
    .then(found => { if (found) setLocales(found); })
    .catch(() => { /* locale.ts's defaults stand */ });
  return Promise.race([asked, new Promise<void>(resolve => setTimeout(resolve, waitMs))]);
}
