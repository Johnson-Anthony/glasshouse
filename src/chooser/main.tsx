// The file chooser window's page (chooser.html). The resident starts
// `glasshouse --chooser` for each open or save request from
// xdg-desktop-portal; this page asks the backend for everything its first
// render needs in one call (chooser_start: the request, home, the locale,
// the start folder and usually its rows), renders the dialog and answers
// through chooser_finish. It uses the main window's display settings
// (theme, density, font, zoom, hidden files) as saved.

import React from "react";
import ReactDOM from "react-dom/client";
import { Chooser, type ChooserSettings } from "./Chooser";
import { chooserFinish, chooserFirstListing, chooserReady, chooserStart, winSetTheme } from "../api";
import { applyZoom, validZoom } from "../zoom";
import { ErrorBoundary } from "../CrashScreen";
import { logUncaught } from "../log";
import { setDateStyle, setLocales, validDateStyle } from "../locale";
import type { SeedListing } from "../state";
import { lastFolders } from "./chooserLogic";
import { noArchivePlaces } from "../archivePlace";

// An archive is a file here, never a place (archivePlace.ts).
noArchivePlaces();
import "../styles/themes.css";
import "../styles/app.css";
import "./chooser.css";

function savedTweaks(): Record<string, unknown> {
  try {
    const saved = JSON.parse(localStorage.getItem("glasshouse.tweaks") || "null");
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

const tweaks = savedTweaks();
const root = document.documentElement;
root.setAttribute("data-theme", typeof tweaks.theme === "string" ? tweaks.theme : "gruvbox-dark");
root.setAttribute("data-density", typeof tweaks.density === "string" ? tweaks.density : "default");
if (typeof tweaks.font === "string") root.style.setProperty("--font-mono", tweaks.font);
applyZoom(validZoom(tweaks.zoom));
const scheme = getComputedStyle(root).colorScheme ?? "";
void winSetTheme(/\bdark\b/.test(scheme) || !/\blight\b/.test(scheme) ? "dark" : "light");

const settings: ChooserSettings = {
  hidden: tweaks.hidden === true,
  showExtensions: tweaks.showExtensions !== false,
  foldersFirst: tweaks.foldersFirst !== false,
  showSidebar: tweaks.showSidebar !== false,
};

// Dates as the main window writes them: its setting, and the system's
// formats, which come with the start.
setDateStyle(validDateStyle(tweaks.dateFormat));

logUncaught();
const cancel = () => void chooserFinish({ response: 2, paths: [], choices: [], currentFilter: null });
const mount = ReactDOM.createRoot(document.getElementById("root")!);
void chooserStart(lastFolders(), settings.hidden).then(start => {
  if (!start) {
    // Not started for a request: nothing to show, so answer "cancelled".
    cancel();
    return;
  }
  setLocales(start.locale);
  // Made here, once: StrictMode runs a component's hooks twice.
  const listed: SeedListing = start.entries
    ? { hidden: settings.hidden, entries: start.entries }
    : { hidden: settings.hidden, pending: chooserFirstListing(start.folder, settings.hidden) };
  mount.render(
    <React.StrictMode>
      <ErrorBoundary onCancel={cancel} onCrash={() => void chooserReady()}>
        <Chooser view={start.view} home={start.home} settings={settings} start={start.folder} listed={listed} />
      </ErrorBoundary>
    </React.StrictMode>,
  );
});
