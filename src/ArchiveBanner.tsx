// The line over a pane that shows a folder inside an archive: it's
// read-only, what the listing left out, and a way to extract
// (archivePlace.ts).
import type { ArchiveInfo } from "./api";
import { bannerLines } from "./archivePlace";

export function ArchiveBanner({ info, onExtract }: { info: ArchiveInfo; onExtract: () => void }) {
  const { title, notes } = bannerLines(info);
  return (
    <div className="archive-banner" role="note">
      <span className="archive-banner-title">{title}</span>
      <button type="button" className="link-btn" onClick={onExtract}>extract…</button>
      {notes.map(n => <span key={n} className="archive-banner-note">{n}</span>)}
    </div>
  );
}
