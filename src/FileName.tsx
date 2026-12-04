// A file or folder name in the page, drawn so it can't pass for another
// (bidi.ts). The <bdi> isolates it inline: right-to-left letters keep their
// own order and move nothing beside them, and the element around it keeps
// its alignment and its ellipsis. A direction control in the name isn't put
// in the page; a mark with its code point stands where it was.

import { controlLabel, controlTitle, hasBidiControls, nameParts } from "./bidi";

/** `name` as isolated text. The marks are drawn by CSS (`.bidi-ctl`) and
 *  hidden from assistive technology, so the element's text and its
 *  accessible name are the name without its hidden characters. */
export function FileName({ name, className }: { name: string; className?: string }) {
  if (!hasBidiControls(name)) return <bdi className={className}>{name}</bdi>;
  return (
    <bdi className={className}>
      {nameParts(name).map((part, i) => "text" in part
        ? part.text
        : <span key={i} className="bidi-ctl" aria-hidden="true" data-ctl={controlLabel(part.control)} title={controlTitle(part.control)} />)}
    </bdi>
  );
}
