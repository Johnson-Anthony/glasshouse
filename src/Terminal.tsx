import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { listenHere } from "./events";
import "@xterm/xterm/css/xterm.css";
import {
  listShellProfiles,
  ptyKill,
  ptyResize,
  ptySpawn,
  ptyWrite,
  spawnTerminalProfile,
  type ShellProfile,
} from "./api";
import { PromptTracker, followDecision, makeCdCommand } from "./shellCd";
import { errDetail, errText } from "./errors";
import { showError } from "./errorDialog";
import { describeForLog, logWarn } from "./log";
import { goHome } from "./regions";

export interface TerminalDrawerProps {
  open: boolean;
  cwd: string;
  profile: ShellProfile | null;
  /** Follow Folder: type a `cd` when the active tab's folder changes. */
  follow: boolean;
  /** Preferences → terminal → screen reader mode: xterm keeps a text copy
   *  of the screen for assistive technology and says new output. Off by
   *  default, as that's work on every write. */
  screenReader?: boolean;
  height: number;
  onHeightChange: (h: number) => void;
  onClose: () => void;
}

interface PtyDataEvent { session_id: string; data: string }
interface PtyExitEvent { session_id: string; exit_code: number | null }

const MIN_H = 120;
const MAX_H_RATIO = 0.8;

/** Preferences' code font (look.ts's --font-mono). */
function codeFont(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim()
    || '"JetBrainsMono Nerd Font", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
}

function readThemeVars(): ITheme {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => {
    const raw = cs.getPropertyValue(name).trim();
    return raw || fallback;
  };
  return {
    background: "rgba(0,0,0,0)",
    foreground: v("--fg-1", "#a9b1d6"),
    cursor: v("--accent", "#bb9af7"),
    cursorAccent: v("--bg-1", "#16161e"),
    selectionBackground: v("--bg-sel", "#283457"),
    selectionForeground: v("--fg-0", "#c0caf5"),
    black: v("--bg-0", "#1a1b26"),
    red: v("--red", "#f7768e"),
    green: v("--green", "#9ece6a"),
    yellow: v("--yellow", "#e0af68"),
    blue: v("--blue", "#7aa2f7"),
    magenta: v("--magenta", "#bb9af7"),
    cyan: v("--cyan", "#7dcfff"),
    white: v("--fg-0", "#c0caf5"),
    brightBlack: v("--fg-3", "#565f89"),
    brightRed: v("--red", "#f7768e"),
    brightGreen: v("--green", "#9ece6a"),
    brightYellow: v("--yellow", "#e0af68"),
    brightBlue: v("--blue", "#7aa2f7"),
    brightMagenta: v("--magenta", "#bb9af7"),
    brightCyan: v("--cyan", "#7dcfff"),
    brightWhite: v("--fg-0", "#c0caf5"),
  };
}

function ttabPrefix(p: ShellProfile): string {
  switch (p.kind) {
    case "wsl": return "wsl";
    case "ssh": return "ssh";
    default: return "sh";
  }
}

function ttabLabel(p: ShellProfile): string {
  if (p.kind === "wsl") return p.label.replace(/^WSL · /, "");
  if (p.kind === "ssh") return p.label.replace(/^SSH: /, "");
  return p.label.toLowerCase();
}

interface TermTab {
  key: number;
  profile: ShellProfile;
  dead?: boolean;
}

interface TermPaneProps {
  profile: ShellProfile;
  cwd: string;
  visible: boolean;
  open: boolean;
  follow: boolean;
  screenReader: boolean;
  height: number;
  onExit: () => void;
}

// Whether a DECSET/DECRST's parameters include `mode`.
const hasMode = (params: (number | number[])[], mode: number) => params.some(p => p === mode);

/** xterm's key filter: false gives the key to the window instead of the
 *  program. F11 (Full Screen) and Shift+F6 (the previous region) are the
 *  window's; plain F6 stays the program's, as regions.ts's f6Moves says. */
export function terminalKeyFilter(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">): boolean {
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
  if (e.key === "F11" && plain && !e.shiftKey) return false;
  if (e.key === "F6" && plain && e.shiftKey) return false;
  return true;
}

/** One xterm + one PTY session, alive for the lifetime of its tab. Closing
 *  the tab unmounts the pane, which kills the PTY. Inactive panes stay
 *  mounted (their sessions keep running) and are hidden with
 *  visibility:hidden rather than display:none, so the element stays
 *  measurable and FitAddon stays accurate on hidden tabs. */
function TermPane({ profile, cwd, visible, open, follow, screenReader, height, onExit }: TermPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef<string | null>(null);
  const lastCwdRef = useRef<string>(cwd);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const promptRef = useRef(new PromptTracker());
  // The folder a busy shell should cd to at its next prompt.
  const pendingCdRef = useRef<string | null>(null);

  // Follow-folder: type a `cd` into the shell, but only while it waits at an
  // empty prompt in the open drawer's active tab (see followDecision). Reads
  // props through a ref so the parser hook below always sees current ones.
  const followRef = useRef<(path: string) => void>(() => {});
  followRef.current = (path: string) => {
    const term = termRef.current;
    const id = sessionRef.current;
    pendingCdRef.current = null;
    if (!term || !id) return;
    const tracker = promptRef.current;
    const decision = followDecision({
      enabled: follow,
      drawerOpen: open,
      visible,
      altScreen: term.buffer.active.type === "alternate",
      prompt: tracker.state,
      signals: tracker.signals,
    });
    if (decision === "wait") pendingCdRef.current = path;
    if (decision !== "send") return;
    const cmd = makeCdCommand(profile, path);
    if (cmd !== null) void ptyWrite(id, cmd + "\r");
  };

  // Create the terminal, register pty event routing, then spawn the PTY —
  // strictly in that order. The Rust reader thread starts emitting pty-data
  // the moment the shell launches, before the pty_spawn invoke resolves with
  // our session id, so the listeners must already be up and early chunks are
  // buffered until the id is known, then replayed. (Filtering on a
  // not-yet-set id silently ate the shell's first prompt.)
  useEffect(() => {
    if (!hostRef.current) return;
    const term = new Terminal({
      fontFamily: codeFont(),
      fontSize: 12,
      lineHeight: 1.25,
      cursorBlink: true,
      cursorStyle: "block",
      theme: readThemeVars(),
      allowProposedApi: true,
      convertEol: false,
      scrollback: 5000,
      screenReaderMode: screenReader,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    termRef.current = term;
    fitRef.current = fit;
    try { fit.fit(); } catch { /* ignore */ }

    // F11 is the window's (Full Screen) here as everywhere: xterm would
    // send it to the shell and stop it, and the keymap would never see it.
    // Shift+F6 is the window's too: it moves to the previous region
    // (regions.ts), so the keyboard can leave the terminal. Plain F6 stays
    // the program's (Midnight Commander, htop): terminalKeyFilter.
    term.attachCustomKeyEventHandler(terminalKeyFilter);

    term.onData(d => {
      promptRef.current.input(d, term.buffer.active.type === "alternate");
      const id = sessionRef.current; if (id) void ptyWrite(id, d);
    });
    // Bracketed paste on/off is how bash, zsh and fish show they are reading
    // a line (PromptTracker). Returning false leaves xterm to apply the mode.
    term.parser.registerCsiHandler({ prefix: "?", final: "h" }, params => {
      if (hasMode(params, 2004)) {
        promptRef.current.editorStarted();
        const pending = pendingCdRef.current;
        if (pending !== null) followRef.current(pending);
      }
      return false;
    });
    term.parser.registerCsiHandler({ prefix: "?", final: "l" }, params => {
      if (hasMode(params, 2004)) promptRef.current.editorStopped();
      return false;
    });
    term.onResize(({ cols, rows }) => {
      const id = sessionRef.current; if (id) void ptyResize(id, cols, rows);
    });

    let disposed = false;
    let unData: UnlistenFn | null = null;
    let unExit: UnlistenFn | null = null;
    let myId: string | null = null;
    const pendingData: PtyDataEvent[] = [];
    const pendingExits: PtyExitEvent[] = [];

    const showExit = (code: number | null) => {
      sessionRef.current = null;
      term.write(`\r\n\x1b[2m[process exited${code !== null ? ` (${code})` : ""}]\x1b[0m\r\n`);
      onExitRef.current();
    };

    void (async () => {
      const [ud, ue] = await Promise.all([
        listenHere<PtyDataEvent>("pty-data", evt => {
          const p = evt.payload;
          if (disposed) return;
          if (myId === null) {
            if (pendingData.length < 256) pendingData.push(p);
            return;
          }
          if (p.session_id !== myId) return;
          term.write(p.data);
        }),
        listenHere<PtyExitEvent>("pty-exit", evt => {
          const p = evt.payload;
          if (disposed) return;
          if (myId === null) { pendingExits.push(p); return; }
          if (p.session_id !== myId || sessionRef.current === null) return;
          showExit(p.exit_code);
        }),
      ]);
      unData = ud;
      unExit = ue;
      if (disposed) { ud(); ue(); return; }

      try {
        const id = await ptySpawn(profile, cwd || "", term.cols, term.rows);
        if (disposed) { void ptyKill(id); return; }
        myId = id;
        sessionRef.current = id;
        for (const p of pendingData) {
          if (p.session_id === id) term.write(p.data);
        }
        pendingData.length = 0;
        const exited = pendingExits.find(p => p.session_id === id);
        pendingExits.length = 0;
        if (exited) showExit(exited.exit_code);
      } catch (e) {
        // The sentence in red, the raw error under it in grey.
        logWarn(`terminal: ${describeForLog(e)}`);
        const detail = errDetail(e);
        if (!disposed) term.write(`\x1b[31m${errText(e)}\x1b[0m\r\n${detail ? `\x1b[90m${detail}\x1b[0m\r\n` : ""}`);
      }
    })();

    return () => {
      disposed = true;
      unData?.();
      unExit?.();
      const id = sessionRef.current;
      if (id) void ptyKill(id);
      sessionRef.current = null;
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, []);

  // The theme, the accent and the code font (Preferences) as they change.
  useEffect(() => {
    const obs = new MutationObserver(() => {
      const term = termRef.current;
      if (!term) return;
      term.options.theme = readThemeVars();
      const font = codeFont();
      if (term.options.fontFamily !== font) {
        term.options.fontFamily = font;
        fitRef.current?.fit();
      }
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    return () => obs.disconnect();
  }, []);

  // Screen reader mode as Preferences changes it, in every open terminal.
  useEffect(() => {
    const term = termRef.current;
    if (term && term.options.screenReaderMode !== screenReader) term.options.screenReaderMode = screenReader;
  }, [screenReader]);

  // A folder change is followed or dropped as it happens. A skipped one is
  // never replayed, so opening the drawer or switching tabs doesn't cd a
  // shell you left somewhere on purpose; only a busy shell catches up, at
  // its next prompt.
  useEffect(() => {
    if (!cwd || cwd === lastCwdRef.current) return;
    lastCwdRef.current = cwd;
    followRef.current(cwd);
  }, [cwd]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try { fitRef.current?.fit(); } catch { /* ignore */ }
    }, 40);
    return () => window.clearTimeout(t);
  }, [height, open, visible]);

  useEffect(() => {
    const onWinResize = () => { try { fitRef.current?.fit(); } catch { /* ignore */ } };
    window.addEventListener("resize", onWinResize);
    return () => window.removeEventListener("resize", onWinResize);
  }, []);

  // The shown screen takes the focus, unless the keyboard is on a tab: the
  // arrow keys there show each tab in turn and stay on the strip.
  useEffect(() => {
    if (!open || !visible) return;
    const t = window.setTimeout(() => {
      if (document.activeElement?.closest(".term-head [role=tab]")) return;
      try { termRef.current?.focus(); } catch { /* ignore */ }
    }, 200);
    return () => window.clearTimeout(t);
  }, [open, visible]);

  return (
    <div
      className={"term-body" + (visible ? "" : " hidden")}
      ref={hostRef}
      tabIndex={0}
      onClick={() => { try { termRef.current?.focus(); } catch { /* ignore */ } }}
    />
  );
}

export function TerminalDrawer({ open, cwd, profile, follow, screenReader = false, height, onHeightChange, onClose }: TerminalDrawerProps) {
  const [profiles, setProfiles] = useState<ShellProfile[]>([]);
  const [tabs, setTabs] = useState<TermTab[]>([]);
  const [activeKey, setActiveKey] = useState(0);
  const [plusOpen, setPlusOpen] = useState(false);
  const nextKeyRef = useRef(1);
  const plusRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const handledProfileRef = useRef<ShellProfile | null>(null);
  // App mounts the drawer the first time it opens. It starts closed for that
  // first style pass, so it slides in like every later open.
  const drawerRef = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState(false);
  useLayoutEffect(() => {
    void drawerRef.current?.offsetHeight;
    setPlaced(true);
  }, []);

  useEffect(() => {
    void (async () => setProfiles(await listShellProfiles()))();
  }, []);

  const addTab = (p: ShellProfile) => {
    const key = nextKeyRef.current++;
    setTabs(ts => [...ts, { key, profile: p }]);
    setActiveKey(key);
    setPlusOpen(false);
  };

  const closeTab = (key: number) => {
    const ts = tabsRef.current;
    const idx = ts.findIndex(t => t.key === key);
    if (idx < 0) return;
    const next = ts.filter(t => t.key !== key);
    setTabs(next);
    if (next.length === 0) { onClose(); return; }
    if (key === activeKey) {
      setActiveKey(next[Math.min(idx, next.length - 1)].key);
    }
  };

  const markDead = (key: number) => {
    setTabs(ts => ts.map(t => (t.key === key ? { ...t, dead: true } : t)));
  };

  // Tab lifecycle driven from outside:
  //  - App pushes a profile (ssh Connect, run-profile menu items): focus an
  //    existing live tab with the same id, else open a new tab for it. App
  //    creates a fresh object per request, so identity tracks "new request".
  //  - First open with no tabs: spawn the default shell lazily (no PTY until
  //    the drawer is actually used).
  useEffect(() => {
    if (profile && profile !== handledProfileRef.current) {
      handledProfileRef.current = profile;
      const existing = tabsRef.current.find(t => t.profile.id === profile.id && !t.dead);
      if (existing) setActiveKey(existing.key);
      else addTab(profile);
      return;
    }
    if (open && tabsRef.current.length === 0 && profiles.length > 0) {
      addTab(profiles[0]);
    }
  }, [open, profile, profiles]);

  // "New Terminal Tab" (the menu item, and Ctrl+Shift+` through keymap.ts,
  // which xterm lets through) — App can't reach into drawer state, so it
  // opens the drawer and signals via a window event. No `open` check: the
  // dispatch that fires this is also the one flipping the drawer open.
  useEffect(() => {
    const onNewTab = () => {
      const p = tabsRef.current.find(t => t.key === activeKey)?.profile ?? profiles[0];
      if (p) addTab(p);
    };
    window.addEventListener("glasshouse:term-new-tab", onNewTab);
    return () => window.removeEventListener("glasshouse:term-new-tab", onNewTab);
  }, [profiles, activeKey]);

  // The plus menu closes on any outside mousedown; the button and menu stop
  // propagation so their own clicks don't count as "outside".
  useEffect(() => {
    if (!plusOpen) return;
    const onDown = () => setPlusOpen(false);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [plusOpen]);

  const onDragStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const maxH = Math.floor(window.innerHeight * MAX_H_RATIO);
    const onMove = (me: MouseEvent) => {
      const next = Math.min(maxH, Math.max(MIN_H, startH + (startY - me.clientY)));
      onHeightChange(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const activeTab = tabs.find(t => t.key === activeKey) ?? null;

  // + with several profiles opens a menu of them; with one, a tab of it.
  const several = profiles.length > 1;

  const handlePlus = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (profiles.length === 0) return;
    if (!several) { addTab(profiles[0]); return; }
    setPlusOpen(v => !v);
  };

  // The menu takes the focus as it opens, on its first profile, so the
  // arrow keys work it whichever way it was opened.
  useEffect(() => {
    if (plusOpen) menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [plusOpen]);

  const closeMenu = () => {
    setPlusOpen(false);
    plusRef.current?.focus();
  };

  // Up and Down (Home, End) move through the profiles; Enter or Space opens
  // one; Escape closes the menu and gives the focus back to +. Stopped here,
  // so the window's own keys (Escape back to the file list) leave them be.
  const onMenuKey = (e: React.KeyboardEvent, p: ShellProfile) => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const n = items.length;
    const at = items.indexOf(e.currentTarget as HTMLElement);
    const to = e.key === "ArrowDown" ? (at + 1) % n
      : e.key === "ArrowUp" ? (at - 1 + n) % n
      : e.key === "Home" ? 0
      : e.key === "End" ? n - 1
      : -1;
    if (to >= 0) {
      e.preventDefault();
      e.stopPropagation();
      items[to]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      addTab(p);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    } else if (e.key === "Tab") {
      setPlusOpen(false);
    }
  };

  // Down on + opens the menu, as on a menu button.
  const onPlusKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" || !several || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    setPlusOpen(true);
  };

  // A tab closed from the keyboard hands the focus to the tab shown next.
  const refocusTab = useRef(false);
  useEffect(() => {
    if (!refocusTab.current) return;
    refocusTab.current = false;
    drawerRef.current?.querySelector<HTMLElement>(".term-head [role=tab][aria-selected=true]")?.focus();
  }, [tabs]);

  // The tab strip's keys, as the file tabs': Left, Right, Home and End move
  // along the tabs and show the one reached; Enter and Space show the tab
  // with the focus. Delete closes it; closing the last one closes the
  // terminal, and the focus goes back to the file list.
  const onTabKey = (e: React.KeyboardEvent<HTMLElement>, i: number) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || tabs.length === 0) return;
    const n = tabs.length;
    if (e.key === "Delete") {
      e.preventDefault();
      if (n === 1) goHome();
      else refocusTab.current = true;
      closeTab(tabs[i].key);
      return;
    }
    const to = e.key === "ArrowRight" ? (i + 1) % n
      : e.key === "ArrowLeft" ? (i - 1 + n) % n
      : e.key === "Home" ? 0
      : e.key === "End" ? n - 1
      : e.key === "Enter" || e.key === " " ? i
      : -1;
    if (to < 0) return;
    e.preventDefault();
    setActiveKey(tabs[to].key);
    e.currentTarget.closest("[role=tablist]")?.querySelectorAll<HTMLElement>("[role=tab]")[to]?.focus();
  };

  const handleExport = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!activeTab) return;
    void spawnTerminalProfile(activeTab.profile, cwd || "")
      .catch(err => showError({ title: "open in terminal failed", err }));
  };

  const handleClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    onClose();
  };

  // The drawer is the "Terminal" landmark. Its tab strip and its screen are
  // two regions for F6 (regions.ts), the strip first: Tab moves between the
  // strip's controls, and Escape goes back to the file list. A tab is its
  // label (role "tab"); its close button sits beside it, out of the Tab
  // order, as in the file tab bar. A mouse press on a tab leaves the focus
  // where it was, and the shown screen then takes it. Closed, the drawer
  // only slides out of view, so it's hidden from screen readers too.
  return (
    <div ref={drawerRef} className={"term-drawer" + (open && placed ? " open" : "")} style={{ height }} role="region" aria-label="Terminal" aria-hidden={open ? undefined : true}>
      <div className="term-resize" onMouseDown={onDragStart} title="drag to resize" />
      <div className="term-head" data-region="tabs">
        <div className="ttab-list" role="tablist" aria-label="Terminal tabs">
          {tabs.map((t, i) => {
            const isActive = t.key === activeKey;
            const name = `${ttabPrefix(t.profile)} · ${ttabLabel(t.profile)}`;
            return (
              <div
                key={t.key}
                role="presentation"
                className={"ttab" + (isActive ? " active" : "") + (t.dead ? " dead" : "")}
                onMouseDown={e => { if (e.button === 0) e.preventDefault(); }}
                onClick={() => setActiveKey(t.key)}
                onAuxClick={e => { if (e.button === 1) closeTab(t.key); }}
                title={t.profile.label + (t.dead ? " (exited)" : "")}
              >
                <span
                  role="tab"
                  aria-selected={isActive}
                  aria-label={t.dead ? `${name} (exited)` : undefined}
                  tabIndex={isActive ? 0 : -1}
                  onKeyDown={e => onTabKey(e, i)}
                >{name}</span>
                <button
                  type="button"
                  className="close plain-btn"
                  tabIndex={-1}
                  title="close tab"
                  aria-label={`Close ${name}`}
                  onClick={e => { e.stopPropagation(); closeTab(t.key); }}
                >×</button>
              </div>
            );
          })}
        </div>
        <span className="term-plus">
          <button
            ref={plusRef}
            type="button"
            className="ttab plus plain-btn"
            title="new terminal tab (Ctrl+Shift+`)"
            aria-label="New terminal tab"
            aria-haspopup={several ? "menu" : undefined}
            aria-expanded={several ? plusOpen : undefined}
            onMouseDown={e => { e.stopPropagation(); if (e.button === 0) e.preventDefault(); }}
            onClick={handlePlus}
            onKeyDown={onPlusKey}
          >+</button>
          {plusOpen && (
            <div ref={menuRef} className="term-plus-menu" role="menu" aria-label="New terminal tab" onMouseDown={e => e.stopPropagation()}>
              {profiles.map(p => (
                <button
                  key={p.id}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="item plain-btn"
                  onClick={e => { e.stopPropagation(); addTab(p); }}
                  onKeyDown={e => onMenuKey(e, p)}
                >
                  {ttabPrefix(p)} · {ttabLabel(p)}
                </button>
              ))}
            </div>
          )}
        </span>
        <div className="right">
          <button type="button" className="plain-btn" title="open in external terminal" aria-label="Open in an external terminal" onClick={handleExport}>↗</button>
          <button type="button" className="plain-btn" title="close (Ctrl+`)" aria-label="Close the terminal" onClick={handleClose}>×</button>
        </div>
      </div>
      <div className="term-stack" data-region="terminal">
        {tabs.map(t => (
          <TermPane
            key={t.key}
            profile={t.profile}
            cwd={cwd}
            visible={t.key === activeKey}
            open={open}
            follow={follow}
            screenReader={screenReader}
            height={height}
            onExit={() => markDead(t.key)}
          />
        ))}
      </div>
    </div>
  );
}
