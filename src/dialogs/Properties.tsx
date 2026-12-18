import React, { useState, useEffect } from "react";
import { hashSha256, type FileEntry } from "../api";
import { FileName } from "../FileName";
import { shownName } from "../bidi";
import { isCancelled, runOp } from "../ops";
import { errText } from "../errors";
import { useEscapeClose } from "./useEscapeClose";
import { useModal } from "./modal";
import { useDialogPanel } from "./dialogPanel";
import { formatDateLong, formatSizeExact } from "../locale";
import { FolderSizeValue } from "../FolderSizeValue";

// ============= PropertiesDialog =============
export interface PropertiesDialogProps {
  entry: FileEntry | null;
  onClose: () => void;
}

const formatBytes = formatSizeExact;

export function PropertiesDialog({ entry, onClose }: PropertiesDialogProps) {
  const [sha, setSha] = useState<string | null>(null);
  const [hashing, setHashing] = useState(false);
  const [hashErr, setHashErr] = useState<string | null>(null);

  useEffect(() => {
    setSha(null);
    setHashing(false);
    setHashErr(null);
  }, [entry?.path]);

  useEscapeClose(onClose, !!entry);
  useModal(!!entry);
  const dlg = useDialogPanel("Properties");

  if (!entry) return null;

  const isFolder = entry.kind === "folder";
  const computeHash = async () => {
    if (isFolder || hashing) return;
    setHashing(true);
    setHashErr(null);
    try {
      const hex = await runOp(`hashing ${shownName(entry.name)}`, track => hashSha256(entry.path, track()));
      setSha(hex);
    } catch (err) {
      if (!isCancelled(err)) setHashErr(errText(err));
    } finally {
      setHashing(false);
    }
  };

  const rows: Array<[string, React.ReactNode]> = [
    ["name", <FileName name={entry.name} />],
    ["path", <FileName name={entry.path} />],
    ["kind", entry.kind],
    // A folder is added up as the dialog opens (an op in the tray, stopped
    // when the dialog closes); one on a cloud place waits to be asked.
    ["size", isFolder
      ? <FolderSizeValue key={entry.path} path={entry.path} name={entry.name} auto onDisk cloud={entry.cloud} />
      : formatBytes(entry.size)],
    ["modified", formatDateLong(entry.modified_ms)],
    ["extension", entry.ext && entry.ext.length > 0 ? entry.ext : "—"],
    ["hidden", entry.hidden ? "yes" : "no"],
    ["symlink", entry.is_symlink ? "yes" : "no"],
    ["git", entry.git ?? "—"],
    [
      "sha256",
      isFolder ? (
        <span style={{ color: "var(--fg-3)" }}>— (folder)</span>
      ) : sha ? (
        <span style={{ wordBreak: "break-all" }}>{sha}</span>
      ) : hashErr ? (
        <span style={{ color: "var(--red, #f7768e)" }}>error: {hashErr}</span>
      ) : (
        <button
          onClick={() => { void computeHash(); }}
          disabled={hashing}
          style={{
            background: "transparent", border: "1px solid var(--fg-3)", color: "var(--fg-1)",
            padding: "2px 10px", cursor: hashing ? "wait" : "pointer",
            borderRadius: 2, fontFamily: "inherit", fontSize: 12,
          }}
        >{hashing ? "computing…" : "Compute…"}</button>
      ),
    ],
  ];

  return (
    <div onClick={onClose} style={{
      position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)",
      zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center",
    }}>
      <div {...dlg} onClick={(e) => e.stopPropagation()} style={{
        width: "64ch", maxWidth: "95vw", maxHeight: "85vh",
        background: "var(--bg-1, #1a1b26)", border: "1px solid var(--fg-3)",
        borderRadius: 4, display: "flex", flexDirection: "column",
        fontFamily: "var(--font-mono)", color: "var(--fg-1)",
      }}>
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "8px 12px", borderBottom: "1px solid var(--fg-3)",
          background: "var(--bg-2, #16161e)",
        }}>
          <span style={{ color: "var(--accent)" }}>ℹ properties</span>
          <button onClick={onClose} style={{
            background: "transparent", border: "1px solid var(--fg-3)", color: "var(--fg-1)",
            padding: "2px 8px", cursor: "pointer", borderRadius: 2,
          }}>×</button>
        </div>
        <div style={{ padding: "10px 12px", overflow: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <tbody>
              {rows.map(([k, v]) => (
                <tr key={k}>
                  <td style={{
                    color: "var(--fg-3)", padding: "4px 12px 4px 0", verticalAlign: "top",
                    width: "12ch", whiteSpace: "nowrap",
                  }}>{k}</td>
                  <td style={{ padding: "4px 0", verticalAlign: "top", wordBreak: "break-all" }}>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{
          padding: "8px 12px", borderTop: "1px solid var(--fg-3)",
          display: "flex", justifyContent: "flex-end", gap: 6,
          background: "var(--bg-2, #16161e)",
        }}>
          <button onClick={onClose} style={{
            background: "transparent", border: "1px solid var(--fg-3)", color: "var(--fg-1)",
            padding: "4px 12px", cursor: "pointer", borderRadius: 2, fontFamily: "inherit",
          }}>close</button>
        </div>
      </div>
    </div>
  );
}
