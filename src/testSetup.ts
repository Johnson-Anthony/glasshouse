// Runs before every test file (vite.config.ts `setupFiles`): tests read
// sizes, counts and sorted names, so they get one locale whatever the
// machine's is. Dates are ISO, as in the app when no system locale is known.
import { beforeEach } from "vitest";
import { setDateStyle, setLocales } from "./locale";

beforeEach(() => {
  setLocales({ time: null, numeric: "en-US", collate: "en-US" });
  setDateStyle("system");
});
