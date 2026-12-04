// Runs before every test file (vite.config.ts `setupFiles`): tests read
// sizes, counts and sorted names, so they get one locale whatever the
// machine's is. Dates are ISO, as in the app when no system locale is known.
// Sizes count in 1000s, as the app does everywhere but on Windows.
import { beforeEach } from "vitest";
import { setDateStyle, setLocales } from "./locale";

beforeEach(() => {
  setLocales({ time: null, numeric: "en-US", collate: "en-US" }, 1000);
  setDateStyle("system");
});
