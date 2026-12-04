import { useEffect, useState } from "react";

/** Whether the page is in view (not a minimized or hidden window). What
 *  polls or watches for the page's sake stops while it isn't: the status
 *  bar's readings, the sidebar's device watch. */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    const h = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", h);
    return () => document.removeEventListener("visibilitychange", h);
  }, []);
  return visible;
}
