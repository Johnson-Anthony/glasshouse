# toast-stack: toasts never cover a dialog, and the stack has a cap

Date: 2026-12-19. Code: `src/dialogs/DialogHost.tsx` (`addToast`, `TOAST_CAP`, the stack's layer), tests in `src/dialogs/toasts.dom.test.tsx`.

## Context
The e2e task's second CI run (`docs/plans/completed/e2e-core-flows.md`) failed to click the Trash dialog's ×: 14 toasts were stacked above it. The stack was fixed at z-index 350, above every dialog backdrop (100, 280, 300). Its container already let clicks through, and so did plain toasts, but a toast with a button (undo, "show skipped", "what's new") took clicks on its whole box. The burst of plain toasts pushed the two sticky ones from an earlier flow up to the dialog's title bar, and sticky toasts stay until dismissed.

## Decisions

**While any dialog is open, the stack goes under it** (z-index 90, below the lowest backdrop), and back to 350 when the last one closes. DialogHost watches `dialogPanel.ts`'s panel stack, which every modal dialog of the app registers with, so this covers the host's own prompts and the separate dialogs (Trash, Preferences) alike. The toasts stay in the page, dimmed by the backdrop: the live region is the same element, so new ones are still read out, and a sticky toast is there to answer by mouse and F6 once the dialog closes. While a dialog is open the keyboard can't reach them anyway (the panel traps Tab and focus). Rejected: moving the stack beside the dialog, since dialogs range up to 95vw and there is no place that fits every size; hiding it, which would also silence the live region.

**At most four toasts show (`TOAST_CAP`).** A new one past that pushes out the oldest that isn't sticky. Each one was read out as it came and would have gone by itself in seconds. The toast with the keyboard focus in it is never pushed out, as it already outlasts its timer.

**Sticky toasts are never pushed out or folded.** Each is the only way to the list of what one copy skipped. So stickies alone can exceed the cap: they come only from copies where the user chose to skip something, one per copy, until dismissed. Folding older ones into a "+N more" line was rejected as new UI for a rare case; a scrolling stack was rejected because its overflow would clip every toast's shadow and its scrollbar couldn't take clicks through the stack.

**A repeat of a plain message takes the earlier one's place**, with a fresh timer (five "copied 1 item" make one toast). Toasts with a button aren't merged: each undo is its own.

**Only a toast's buttons take clicks.** The rest of a toast, like the stack's empty area, lets clicks through to what's under it.

No motion was added, so the reduced-motion settings have nothing new to stop.
