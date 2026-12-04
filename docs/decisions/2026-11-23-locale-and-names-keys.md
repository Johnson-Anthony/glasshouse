# locale-and-names: shortcuts on other keyboard layouts

Date: 2026-11-23 (finished 2026-12-03). Task: `locale-and-names` (survey-3 task 39). Plan: `docs/plans/completed/locale-and-names.md`. Code: `src/keymap.ts` (`held`, `shortcutKey`, `matches`, `matchesCode`, `findBinding`), and the handlers that read a key themselves: Ctrl+A in the file list (`components.tsx`), the git chord's second key (`App.tsx`), the chooser's Ctrl+L/H/F.

## Context
Shortcuts matched `KeyboardEvent.key`, the character a key types. That fails in three ways:
- on a Russian, Greek, Hebrew or Arabic layout the C key types a letter of that script, so Ctrl+C, Ctrl+V and every other letter shortcut did nothing;
- on most European layouts `` ` ``, `[`, `]` and `\` need AltGr or a dead key, so Ctrl+` (terminal), Ctrl+[ and Ctrl+] (back, forward) and Ctrl+\ (split) couldn't be typed;
- on Windows AltGr arrives as Ctrl+Alt, so typing a character with it could set off a shortcut.

The a11y task gave bindings a `code` (the physical key) and used it for Ctrl+\.

## Chosen

**1. What a key types comes first.** A binding matches by the typed character, as before. On a German keyboard the key beside Enter types +, and Ctrl with it is Zoom In, though the US keyboard has ] there. On AZERTY and Dvorak the letters are where their labels are.

**2. A key that can't spell a shortcut counts as the US key in its place** (`shortcutKey`). "Can't spell" means the key is a dead key, or types a character outside ASCII: any Cyrillic, Greek, Hebrew or Arabic letter, or ü, ö, é, ñ. Then the physical key's US character is used: Ctrl+С is Ctrl+C, Ctrl+ü on a German keyboard is Ctrl+[. Only with Ctrl, and never with Alt or AltGr down. No binding table changes for it, so a new shortcut gets it for free.

**3. `code` is a second try, for keys that type some other ASCII character.** A French keyboard's `$` key sits where ] is. It's tried only when the typed key spells no binding at all, in any state: a binding that doesn't apply right now (Zoom In while typing in a field) still owns its key, so the physical key under it never fires something else. `code` is on Ctrl+` and Ctrl+Shift+` (Backquote), Ctrl+[ and Ctrl+] (BracketLeft, BracketRight), Ctrl+\ (Backslash, from a11y), and Ctrl+0 to Ctrl+7 (Digit keys: AZERTY types & é " ' there without Shift). Ctrl+, has none: every layout either types "," on some key or rule 2 covers it.

**4. A character typed with AltGr is text.** `held()` reads `getModifierState("AltGraph")`:
- Windows reports AltGr as Ctrl+Alt with the AltGraph state on: neither modifier counts, so nothing fires;
- the left-hand Ctrl and Alt have no AltGraph state: a real Ctrl+Alt combination still works. (The keymap has none of its own today; Ctrl+P and Ctrl+` accept Alt as an extra, and those are tested both ways.)
- Linux reports AltGr as AltGraph alone, so Ctrl held with it is a real Ctrl: Ctrl+AltGr+ß, which types \ on a German keyboard, is Split.

## What it gives, by layout
| Layout | Ctrl+` | Ctrl+[ / Ctrl+] | Ctrl+\ | Letters |
|---|---|---|---|---|
| US, UK | as labelled | as labelled | as labelled | as labelled |
| German | the ^ key (dead key → rule 2) | ü; **none for ]** (the + key is Zoom In) | the # key, or Ctrl+AltGr+ß on Linux | as labelled |
| French (AZERTY) | the ² key | ^ (dead) and $ | the * key | as labelled (A and Q where they're printed) |
| Nordic | the § / ½ key | å and ¨ (dead) | the ' key | as labelled |
| Spanish | the º key | the dead ` and + keys: **[ works, ] is Zoom In** | the ç key | as labelled |
| Russian, Greek, Hebrew, Arabic | the US position | the US positions | the US position | the US positions |

## Limits
- **Where a bracket key types +, it stays Zoom In** (rule 1), so that layout has no key for one of the two: Ctrl+] (Next Location) on German, Spanish and Italian keyboards, Ctrl+[ (Previous Location) on Portuguese ones. Alt+Right and Alt+Left do the same things.
- **AZERTY has no key for Ctrl+6 (Tree Flat).** Its 6 key types - without Shift, and Ctrl+- is Zoom Out. The other digit shortcuts work from the unshifted digit row.
- **Italian and Portuguese have no key for Ctrl+`.** Their key in that place types \, which is Split. Ctrl+Shift+` is the same there. The terminal is also on the View menu.
- **On Windows, Ctrl held together with AltGr can't be told from AltGr alone**, so Ctrl+AltGr+ß isn't Split there (the # key is).
- A layout that puts ASCII letters in other places than its labels (none known) would follow the characters, not the positions.
- Tested with events as the browsers report them (`keymap.test.ts`), not with real keyboards. WebKitGTK's `getModifierState("AltGraph")` and WebView2's are assumed to follow the UI Events spec; the hand checks in `docs/testing/` cover it.
