// A card's picture in the card modes (Grid, Icons, Tiles): drawn inside
// the row's icon, which it hides once the picture is in (app.css). The
// card modes render every row, so each Thumb watches its own card and asks
// for its picture only while the card is within about half a screen of
// view; a card that scrolls away takes its request back and drops its
// picture, so the page holds the pictures near the screen and no more.
// The setting is read from thumbs.ts, so changing it re-renders these and
// not the rows.
import React, { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { requestThumb, subscribeThumbSetting, thumbKey, thumbSetting, type ThumbRow } from "./thumbs";

/** Whether the pane's tab is private: its thumbnails write nothing. */
export const ThumbPrivate = createContext(false);

type Seen = (inView: boolean) => void;

// One observer per scroll container, shared by its cards.
const observers = new WeakMap<Element, { io: IntersectionObserver; seen: Map<Element, Seen> }>();

/** Call `seen` when `el` comes within reach of its scroll container's view
 *  and when it leaves; returns the function that stops watching. */
export function watchInView(el: Element, seen: Seen): () => void {
  if (typeof IntersectionObserver === "undefined") {
    seen(true);
    return () => {};
  }
  const root = el.closest(".rows") ?? el.parentElement;
  if (!root) return () => {};
  let o = observers.get(root);
  if (!o) {
    const map = new Map<Element, Seen>();
    const io = new IntersectionObserver(
      entries => { for (const e of entries) map.get(e.target)?.(e.isIntersecting); },
      { root, rootMargin: "50% 0px 50% 0px" },
    );
    o = { io, seen: map };
    observers.set(root, o);
  }
  const { io, seen: map } = o;
  map.set(el, seen);
  io.observe(el);
  return () => {
    io.unobserve(el);
    map.delete(el);
  };
}

export const Thumb = React.memo(function Thumb({ row }: { row: ThumbRow }) {
  const isPrivate = useContext(ThumbPrivate);
  const setting = useSyncExternalStore(subscribeThumbSetting, thumbSetting);
  const ref = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const key = thumbKey(row);
  useEffect(() => {
    setUrl(null);
    // The card itself is watched: this box has no size until it holds a picture.
    const card = ref.current?.closest(".row");
    if (!key || setting === "off" || !card) return;
    let takeBack: (() => void) | null = null;
    const stop = watchInView(card, inView => {
      if (inView) {
        takeBack ??= requestThumb(row, !isPrivate, u => setUrl(u));
      } else {
        takeBack?.();
        takeBack = null;
        setUrl(null);
      }
    });
    return () => {
      stop();
      takeBack?.();
    };
    // `row` is the same file whenever `key` is: not a dependency.
  }, [key, setting, isPrivate]);
  return (
    <span ref={ref} className="thumb-box" aria-hidden="true">
      {url && <img className="thumb" src={url} alt="" draggable={false} decoding="async" onError={() => setUrl(null)} />}
    </span>
  );
});
