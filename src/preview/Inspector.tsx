import React, { useState, useEffect, useRef } from "react";
import type { FileRow, FileKind } from "../data";
import { shownName } from "../bidi";
import { FileName } from "../FileName";
import { FolderSizeValue } from "../FolderSizeValue";
import { archiveSummary, fileStatExtended, gitFileInfo, setPermissions, type ArchiveSummary, type FileEntry, type FileStatExt, type GitFileInfo } from "../api";
import { isKnownInside } from "../archivePlace";
import { formatSize } from "../locale";
import { basename, parentPath } from "../paths";
import { formatDate, fullName, tagColor } from "../components";
import { dialogs } from "../dialogs/DialogHost";
import { isCancelled } from "../ops";
import { modeOctal, modeString, permBit, toggleBit } from "../octal";
import { IS_WINDOWS } from "../platform";
import { checksumsFor, type Checksums } from "./checksums";
import { AUDIO_EXTS, FilePreview } from "./FilePreview";
import { errText } from "../errors";
import { copyText } from "../clipboard";
import { showError } from "../errorDialog";
import { pushUndo } from "../state";
import { permissionsUndo } from "../undoActions";

// ============= Inspector =============
export interface InspectableFile extends FileRow {
  entry: FileEntry;
}

export interface InspectorProps {
  file: InspectableFile | null;
  onQuickAction?: (action: "run" | "copy-path" | "open-in-code" | "git-blame" | "compress") => void;
  /** Open the Quick Look overlay for the inspected file (expand button). */
  onExpand?: () => void;
}

function mimeGuess(kind: FileKind, ext: string): string {
  if (ext === "pdf") return "application/pdf";
  if (AUDIO_EXTS.has(ext)) {
    if (ext === "mp3") return "audio/mpeg";
    if (ext === "wav") return "audio/wav";
    if (ext === "flac") return "audio/flac";
    if (ext === "m4a") return "audio/mp4";
    return "audio/ogg";
  }
  if (kind === "img") {
    if (ext === "svg") return "image/svg+xml";
    if (ext === "png") return "image/png";
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    return "image/*";
  }
  if (kind === "code") {
    if (ext === "rs") return "text/x-rust";
    if (ext === "py") return "text/x-python";
    if (ext === "ts" || ext === "tsx") return "text/typescript";
    if (ext === "js" || ext === "jsx") return "text/javascript";
    return "text/plain";
  }
  if (kind === "archive") return "application/octet-stream";
  if (kind === "exec") return "application/x-executable";
  if (kind === "folder") return "inode/directory";
  return "text/plain";
}

const PERM_ROWS = [
  { label: "read", glyph: "r" },
  { label: "write", glyph: "w" },
  { label: "exec", glyph: "x" },
];
const PERM_COLS = ["owner", "group", "world"];
/** Set `path`'s permissions from `before` to `after`, with an undo entry. */
export async function applyPermissions(path: string, label: string, before: number, after: number, onChanged: () => void): Promise<void> {
  try {
    await setPermissions(path, after);
    pushUndo(permissionsUndo(label, [{ path, before, after }]));
  } catch (e) {
    void showError({ title: "couldn't change permissions", err: e });
  } finally {
    // Read the mode back either way, so the Inspector shows what's on disk.
    onChanged();
  }
}

interface PermissionsProps {
  path: string;
  /** How the confirm names the file. */
  name: string;
  /** Called after a change, applied or not, to read the mode again. */
  onChanged: () => void;
}

/** The unix permission grid, showing the file's real mode. "edit" starts a
 *  draft that clicks change; "apply" confirms the old and new mode, then
 *  runs chmod. The Inspector keys it by path, so a draft never carries over
 *  to another file. `mode` is undefined while it loads and null when it
 *  can't be read. */
export function PermissionsGrid({ path, name, mode, onChanged }: PermissionsProps & { mode: number | null | undefined }) {
  const [draft, setDraft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = draft ?? mode ?? null;
  const editing = draft !== null;

  const apply = async () => {
    if (draft === null || mode == null || busy) return;
    if (draft === mode) { setDraft(null); return; }
    const ok = await dialogs.showConfirm({
      title: "change permissions",
      message:
        `Change the permissions of ${name}?\n\n` +
        `now  ${modeString(mode)}  ${modeOctal(mode)}\nnew  ${modeString(draft)}  ${modeOctal(draft)}`,
      okLabel: "apply",
    });
    if (!ok) return;
    setBusy(true);
    await applyPermissions(path, `chmod ${modeOctal(draft)} ${name}`, mode, draft, onChanged);
    setBusy(false);
    setDraft(null);
  };

  return (
    <div className="insp-section">
      <h4>PERMISSIONS{" "}
        {mode != null && !editing && <button type="button" className="link-btn" aria-label="edit permissions" onClick={() => setDraft(mode)}>edit</button>}
        {editing && (
          <span style={{display:"inline-flex", gap:10}}>
            <button type="button" className="link-btn" onClick={() => void apply()}>{busy ? "applying…" : "apply"}</button>
            <button type="button" className="link-btn quiet" aria-label="cancel the permission change" onClick={() => setDraft(null)}>cancel</button>
          </span>
        )}
      </h4>
      <div style={{fontFamily:"var(--font-mono)", color:"var(--fg-0)", marginBottom:6}}>
        {shown === null
          ? <span style={{color:"var(--fg-3)"}}>{mode === undefined ? "…" : "—"}</span>
          : <>
              <span>{modeString(shown)}</span> <span style={{color:"var(--fg-3)"}}>{modeOctal(shown)}</span>
              {editing && mode != null && draft !== mode && (
                <span style={{color:"var(--fg-3)"}}> · now {modeOctal(mode)}</span>
              )}
            </>}
      </div>
      {shown !== null && (
        <div className="perm-grid">
          <div></div><div className="h">owner</div><div className="h">group</div><div className="h">world</div>
          {PERM_ROWS.map((row, ri) => (
            <React.Fragment key={row.label}>
              <div className="h" style={{textAlign:"right"}}>{row.label}</div>
              {PERM_COLS.map((col, ci) => {
                const on = (shown & permBit(ci, ri)) !== 0;
                return (
                  <div
                    key={col}
                    className={"perm-cell" + (on ? "" : " off")}
                    style={{cursor: editing ? "pointer" : "default", userSelect:"none"}}
                    onClick={editing ? () => setDraft(d => (d === null ? d : toggleBit(d, ci, ri))) : undefined}
                    // While editing, each cell is a checkbox the keys reach.
                    role={editing ? "checkbox" : "img"}
                    aria-checked={editing ? on : undefined}
                    aria-label={editing ? `${row.label} for ${col}` : `${row.label} for ${col}: ${on ? "yes" : "no"}`}
                    tabIndex={editing ? 0 : undefined}
                    onKeyDown={editing ? (e) => {
                      if (e.key !== " " && e.key !== "Enter") return;
                      e.preventDefault();
                      setDraft(d => (d === null ? d : toggleBit(d, ci, ri)));
                    } : undefined}
                    title={editing ? `${row.label} for ${col}: click to toggle` : `${row.label} for ${col}`}
                  >{on ? row.glyph : "—"}</div>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

/** Windows has no mode bits to show, only the read-only attribute.
 *  `readonly` is undefined while it loads and null when it can't be read. */
export function ReadOnlyLine({ path, name, readonly, onChanged }: PermissionsProps & { readonly: boolean | null | undefined }) {
  const toggle = async () => {
    if (readonly == null) return;
    const action = readonly ? "make writable" : "make read-only";
    const ok = await dialogs.showConfirm({
      title: "change permissions",
      message: readonly ? `Make ${name} writable?` : `Make ${name} read-only?`,
      okLabel: action,
    });
    // set_permissions reads only the owner-write bit on Windows.
    if (ok) await applyPermissions(path, `make ${name} ${readonly ? "writable" : "read-only"}`, readonly ? 0 : 0o200, readonly ? 0o200 : 0, onChanged);
  };
  return (
    <div className="insp-section">
      <h4>PERMISSIONS{" "}
        {readonly != null && (
          <button type="button" className="link-btn" onClick={() => void toggle()}>{readonly ? "make writable" : "make read-only"}</button>
        )}
      </h4>
      <dl className="kv">
        <dt>read-only</dt><dd>{readonly === undefined ? "…" : readonly === null ? "—" : readonly ? "yes" : "no"}</dd>
      </dl>
    </div>
  );
}

/** What's in an archive: its entry count, total size and first entries.
 *  `summary` is undefined while it's read, null when it couldn't be, and
 *  `onRead` is offered for a cloud file, which isn't read unasked. */
export function ArchiveContents({ summary, onRead }: { summary: ArchiveSummary | null | undefined; onRead?: () => void }) {
  let body: React.ReactNode;
  if (onRead) {
    body = <p className="prefs-note">This file is in the cloud: reading what's in it downloads it.{" "}
      <button type="button" className="link-btn" onClick={onRead}>read it</button></p>;
  } else if (summary === undefined) {
    body = <span style={{color:"var(--fg-3)"}}>…</span>;
  } else if (summary === null || !summary.listed) {
    body = <span style={{color:"var(--fg-3)"}}>{summary === null ? "couldn't be read" : "listed only for .zip archives"}</span>;
  } else {
    const notes: string[] = [];
    if (summary.encrypted > 0) notes.push(`${summary.encrypted} protected with a password`);
    if (summary.leftOut > 0) notes.push(`${summary.leftOut} left out: their names lead outside the archive`);
    body = <>
      <dl className="kv">
        <dt>files</dt><dd>{summary.files.toLocaleString()}</dd>
        <dt>folders</dt><dd>{summary.folders.toLocaleString()}</dd>
        <dt>unpacked</dt><dd>{formatSize(summary.size)}</dd>
      </dl>
      {summary.first.length > 0 && (
        <ul className="insp-archive-list" aria-label="first entries">
          {summary.first.map(name => <li key={name}><FileName name={name} /></li>)}
          {summary.more > 0 && <li style={{color:"var(--fg-3)"}}>…and {summary.more.toLocaleString()} more</li>}
        </ul>
      )}
      {notes.map(n => <p key={n} className="prefs-note">{n}</p>)}
    </>;
  }
  return (
    <div className="insp-section">
      <h4>CONTENTS</h4>
      {body}
    </div>
  );
}

export function Inspector({ file, onQuickAction, onExpand }: InspectorProps) {
  // Each result remembers its file and shows only while that file is the
  // inspected one, so nothing lands on the next file.
  const [sums, setSums] = useState<Checksums | null>(null);
  const [hashingPath, setHashingPath] = useState<string | null>(null);
  const [stat, setStat] = useState<{ path: string; ext: FileStatExt | null } | null>(null);
  const [statTick, setStatTick] = useState(0);
  const [gitFile, setGitFile] = useState<GitFileInfo | null>(null);
  const inspected = useRef<string | undefined>(undefined);
  useEffect(() => { inspected.current = file?.entry.path; }, [file?.entry.path]);
  // An archive's contents; a cloud one only once asked (`readCloud`).
  const [summary, setSummary] = useState<{ path: string; s: ArchiveSummary | null } | null>(null);
  const [readCloud, setReadCloud] = useState<string | null>(null);
  const isArchive = file?.kind === "archive";
  const cloudWait = isArchive && !!file?.entry.cloud && readCloud !== file.entry.path;
  useEffect(() => {
    if (!file || !isArchive || cloudWait) return;
    const p = file.entry.path;
    let cancelled = false;
    const id = window.setTimeout(() => {
      archiveSummary(p).then(
        s => { if (!cancelled) setSummary({ path: p, s }); },
        () => { if (!cancelled) setSummary({ path: p, s: null }); },
      );
    }, 150);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, [file?.entry.path, isArchive, cloudWait]);
  // An entry inside an archive has no inode, owner or repository to ask about.
  const inside = !!file && isKnownInside(file.entry.path);

  // Debounce both backend fetches so rapid arrow/click navigation doesn't
  // queue up one IPC + subprocess per row. 150ms is imperceptible when you
  // land on a file but discards intermediate selections during a flurry.
  // `statTick` reads the stat again after a permission change.
  useEffect(() => {
    setStat(null);
    if (!file || inside) return;
    const p = file.entry.path;
    let cancelled = false;
    const id = window.setTimeout(() => {
      void (async () => {
        const s = await fileStatExtended(p);
        if (!cancelled) setStat({ path: p, ext: s });
      })();
    }, 150);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, [file?.entry.path, statTick, inside]);

  useEffect(() => {
    setGitFile(null);
    if (!file || inside) return;
    const parent = parentPath(file.entry.path);
    let cancelled = false;
    const id = window.setTimeout(() => {
      void (async () => {
        const g = await gitFileInfo(parent, file.entry.path);
        if (!cancelled) setGitFile(g);
      })();
    }, 150);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, [file?.entry.path, inside]);

  const computeHash = () => {
    if (!file) return;
    if (file.kind === "folder") return;
    const p = file.entry.path;
    if (hashingPath === p) return;
    setHashingPath(p);
    void (async () => {
      try {
        const got = await checksumsFor(p, () => inspected.current);
        if (got) setSums(got);
      } catch (err) {
        if (isCancelled(err)) return;
        const msg = errText(err);
        console.error("hash compute:", msg);
        void dialogs.showAlert({ title: "hash failed", variant: "error", message: `${shownName(basename(p))}: ${msg}` });
      } finally {
        setHashingPath(cur => (cur === p ? null : cur));
      }
    })();
  };

  if (!file) {
    return (
      <aside className="inspector" aria-label="Inspector" data-region="inspector" tabIndex={-1}>
        <div className="insp-hero">
          <div className="insp-preview"><div className="ghost">no selection</div></div>
          <div className="insp-title">—</div>
          <div className="insp-path">—</div>
        </div>
      </aside>
    );
  }

  const f = file;
  const displayName = fullName(f);
  const statLoaded = stat?.path === f.entry.path;
  const statExt = statLoaded ? stat.ext : null;
  const restat = () => setStatTick(t => t + 1);
  const shownSums = sums?.path === f.entry.path ? sums : null;
  const sha256 = shownSums?.sha256 ?? null;
  const md5 = shownSums?.md5 ?? null;
  const crc32 = shownSums?.crc32 ?? null;
  const hashing = hashingPath === f.entry.path;
  const shownSummary = summary?.path === f.entry.path ? summary.s : undefined;
  // An archive's type from its first bytes, once read.
  const mime = shownSummary?.mime ?? mimeGuess(f.kind, f.ext);
  const createdStr = formatDate(statExt?.created_ms ?? null);
  const ownerStr = statExt?.owner ?? "—";
  const inodeStr = statExt?.file_index != null ? String(statExt.file_index) : "—";
  const diffStr =
    gitFile && (gitFile.added > 0 || gitFile.removed > 0)
      ? `+${gitFile.added} −${gitFile.removed}`
      : gitFile && gitFile.sha
        ? "clean"
        : "—";

  return (
    <aside className="inspector" aria-label="Inspector" data-region="inspector" tabIndex={-1}>
      <div className="insp-hero">
        <div className="insp-preview">
          <FilePreview file={f} onExpand={onExpand} />
        </div>
        <div className="insp-title"><FileName name={displayName} /></div>
        <div className="insp-path">{f.entry.path}</div>
        <div>
          {f.tag && <span className="chip"><span className="dot" style={{background: tagColor(f.tag)}}></span>{f.tag}</span>}
          <span className="chip">{f.kind}</span>
          {f.git && <span className="chip" style={{color: f.git === "M" ? "var(--yellow)" : f.git === "A" ? "var(--green)" : f.git === "D" || f.git === "U" ? "var(--red)" : "var(--fg-2)"}}>
            git: {f.git}
          </span>}
        </div>
      </div>

      <div className="insp-section">
        <h4>METADATA</h4>
        <dl className="kv">
          {/* A folder is counted only on a click: the Inspector follows the
              selection, and a walk per folder passed would be waste. */}
          <dt>size</dt><dd>{f.entry.kind === "folder"
            ? <FolderSizeValue key={f.entry.path} path={f.entry.path} name={f.entry.name} auto={false} cloud={f.entry.cloud} />
            : f.size}</dd>
          <dt>modified</dt><dd>{f.date}</dd>
          <dt>created</dt><dd>{createdStr}</dd>
          <dt>owner</dt><dd title={ownerStr}>{ownerStr}</dd>
          <dt>inode</dt><dd className="mono">{inodeStr}</dd>
          <dt>mime</dt><dd className="mono">{mime}</dd>
          {statExt?.is_symlink && statExt.symlink_target && (
            <>
              <dt>→ target</dt>
              <dd className="mono" style={{fontSize:10, wordBreak:"break-all"}} title={statExt.symlink_target}>
                {statExt.symlink_target}
              </dd>
            </>
          )}
        </dl>
      </div>

      {isArchive && (
        <ArchiveContents
          summary={shownSummary}
          onRead={cloudWait ? () => setReadCloud(f.entry.path) : undefined}
        />
      )}

      {inside ? null : IS_WINDOWS ? (
        <ReadOnlyLine
          key={f.entry.path}
          path={f.entry.path}
          name={shownName(displayName)}
          readonly={statLoaded ? (statExt?.readonly ?? null) : undefined}
          onChanged={restat}
        />
      ) : (
        <PermissionsGrid
          key={f.entry.path}
          path={f.entry.path}
          name={statExt?.is_symlink ? `the file the link ${shownName(displayName)} points to` : shownName(displayName)}
          mode={statLoaded ? (statExt?.mode ?? null) : undefined}
          onChanged={restat}
        />
      )}

      <div className="insp-section">
        <h4>CHECKSUMS {sha256 && (
          <button
            type="button"
            className="link-btn"
            aria-label="copy the sha256 checksum"
            onClick={() => { void copyText(sha256); }}
          >copy</button>
        )}</h4>
        <dl className="kv">
          <dt>sha256</dt>
          <dd
            className="mono"
            style={{fontSize:10, wordBreak:"break-all"}}
            title={sha256 ?? undefined}
          >
            {hashing ? "…" : (sha256 ?? "—")}
          </dd>
          <dt>md5</dt>
          <dd className="mono" style={{fontSize:10, wordBreak:"break-all"}} title={md5 ?? undefined}>
            {hashing ? "…" : (md5 ?? "—")}
          </dd>
          <dt>crc32</dt>
          <dd className="mono" title={crc32 ?? undefined}>
            {hashing ? "…" : (crc32 ?? "—")}
          </dd>
        </dl>
      </div>

      <div className="insp-section">
        <h4>GIT {f.git ? <span style={{color:"var(--orange)"}}>{f.git}</span> : <span style={{color:"var(--fg-3)"}}>—</span>}</h4>
        <dl className="kv">
          <dt>last commit</dt><dd>{gitFile?.last_commit_ago ?? "—"}</dd>
          <dt>author</dt><dd>{gitFile?.author ?? "—"}</dd>
          <dt>sha</dt><dd className="mono">{gitFile?.sha ?? "—"}</dd>
          <dt>diff</dt><dd>{diffStr}</dd>
        </dl>
      </div>

      <div className="insp-section">
        <h4>QUICK ACTIONS</h4>
        <div style={{display:"flex", flexWrap:"wrap", gap:4}}>
          <button type="button" className="chip" aria-label="run" onClick={() => onQuickAction?.("run")}>▶ run</button>
          <button type="button" className="chip" aria-label="open in code" onClick={() => onQuickAction?.("open-in-code")}>⌨ open in code</button>
          <button type="button" className="chip" aria-label="git blame" onClick={() => onQuickAction?.("git-blame")}>⎇ git blame</button>
          <button type="button" className="chip" aria-label="copy path" onClick={() => onQuickAction?.("copy-path")}>⌘ copy path</button>
          <button type="button" className="chip" aria-label="compress" onClick={() => onQuickAction?.("compress")}>◫ compress</button>
          <button
            type="button"
            className="chip"
            aria-label="hash"
            aria-busy={hashing || undefined}
            style={{cursor: hashing ? "progress" : "pointer", opacity: hashing ? 0.6 : 1}}
            onClick={computeHash}
          ># hash</button>
        </div>
      </div>
    </aside>
  );
}
