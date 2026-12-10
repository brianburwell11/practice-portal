import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChartItem } from '../../audio/chordChart';
import { IREAL_KEYS, IREAL_STYLES, irealExport, irealKey, irealShareUrl } from '../../audio/irealExport';
import { useSongStore } from '../../store/songStore';

const STYLE_KEY = 'practice-portal.irealStyle';

function loadStyle(): string {
  try {
    return window.localStorage.getItem(STYLE_KEY) || 'Pop';
  } catch {
    return 'Pop';
  }
}

/**
 * Export to iReal Pro: pick a style and key, see what won't come across
 * exactly, then open it in iReal Pro here, or share a web link to it.
 */
export function IrealExportPanel({ items, fold, onClose }: {
  items: ChartItem[];
  /** Repeats folded, as the chart shows them. */
  fold: boolean;
  onClose: () => void;
}) {
  const song = useSongStore((s) => s.selectedSong);
  const [style, setStyle] = useState(loadStyle);
  const [key, setKey] = useState(() => irealKey(song?.key) ?? 'C');
  const [copied, setCopied] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const title = song?.title ?? 'Untitled';

  const { url, warnings } = useMemo(
    () => irealExport(items, { title, composer: song?.artist ?? '', style: style.trim() || 'Pop', key }, song?.timeSignatureMap, { fold }),
    [items, title, song?.artist, song?.timeSignatureMap, style, key, fold],
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(STYLE_KEY, style);
    } catch { /* private mode */ }
  }, [style]);

  // A click outside closes it.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      // Its own button toggles it, so leave that click to the button.
      if (target.closest?.('[data-ireal-toggle]')) return;
      if (panelRef.current && !panelRef.current.contains(target)) onClose();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [onClose]);

  // Phones get the share sheet; elsewhere the link is copied to paste.
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const share = async () => {
    const shareUrl = irealShareUrl(window.location.origin, url, { title, artist: song?.artist });
    if (canShare) {
      try {
        await navigator.share({ title: `“${title}” Chord Chart for iReal Pro`, url: shareUrl });
      } catch { /* closed without sharing */ }
      return;
    }
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const btn = 'rounded px-2.5 py-1.5 bg-gray-800 text-gray-200 hover:bg-gray-700';

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Export to iReal Pro"
      data-print-hide
      className="absolute top-full right-2 z-10 mt-1 w-80 max-w-[calc(100vw-1rem)] rounded-lg border border-gray-700 bg-gray-900 p-3 text-sm shadow-xl"
    >
      <h3 className="mb-2 font-medium text-gray-100">Export to iReal Pro</h3>
      <div className="mb-2 grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5">
        <label htmlFor="ireal-style" className="text-gray-400">Style</label>
        <input
          id="ireal-style"
          list="ireal-styles"
          value={style}
          onChange={(e) => setStyle(e.target.value)}
          className="rounded bg-gray-800 px-2 py-1 text-gray-100"
        />
        <datalist id="ireal-styles">
          {IREAL_STYLES.map((s) => <option key={s} value={s} />)}
        </datalist>
        <label htmlFor="ireal-key" className="text-gray-400">Key</label>
        <select id="ireal-key" value={key} onChange={(e) => setKey(e.target.value)} className="rounded bg-gray-800 px-2 py-1 text-gray-100">
          {IREAL_KEYS.map((k) => <option key={k} value={k}>{k.endsWith('-') ? `${k.slice(0, -1)} minor` : `${k} major`}</option>)}
        </select>
      </div>
      {warnings.length > 0 && (
        <ul className="mb-2 list-disc space-y-1 pl-4 text-xs text-gray-400" data-ireal-warnings>
          {warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      {url ? (
        <div className="flex flex-wrap gap-1.5">
          <a href={url} className="rounded px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 font-medium text-accent-ink" data-ireal-open>Open in iReal Pro</a>
          <button
            type="button"
            className={btn}
            onClick={share}
            title="A web link to the chart that opens it in iReal Pro, to send to the band"
            data-ireal-share
          >
            {canShare ? 'Share' : copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
