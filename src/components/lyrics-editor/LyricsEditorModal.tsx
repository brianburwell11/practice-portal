import React, { useState, useCallback, useRef } from 'react';
import { useSongStore } from '../../store/songStore';
import { useBandStore } from '../../store/bandStore';
import { useLyricsEditorStore, type LyricsEditorMode } from '../../store/lyricsEditorStore';
import { useLyricsStore } from '../../store/lyricsStore';
import { linesToText, textToLines } from '../../audio/lyricsMerge';
import type { LyricsData } from '../../audio/lyricsTypes';
import { confirmDialog, confirmDiscard, toast } from '../../store/dialogStore';
import { LyricsTextPane } from './LyricsTextPane';
import { LyricsTimingPane } from './LyricsTimingPane';
import { PhoneLyricsEditor } from './PhoneLyricsEditor';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { saveEdit } from '../../offline/sync';
import { SetupHint } from '../../onboarding/SetupHint';

const MODES: { id: LyricsEditorMode; label: string }[] = [
  { id: 'lyrics', label: 'Lyrics' },
  { id: 'timing', label: 'Timing' },
];

/**
 * The lyrics editor, in two modes: Lyrics (write the words in a text
 * box) and Timing (stamp each line against the audio, then tune). This
 * shell owns the toolbar, import/export and save; each pane owns its own
 * controls and keyboard shortcuts. Phones have a layout of their own
 * (`PhoneLyricsEditor`), around the same modes.
 */
export function LyricsEditorModal() {
  const selectedSong = useSongStore((s) => s.selectedSong);
  const currentBand = useBandStore((s) => s.currentBand);
  const { isOpen, mode, lines, dirty, close, setMode, importLines } = useLyricsEditorStore();

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDesktop = useMediaQuery('(min-width: 768px)');
  /** Bumped on import so the text box reloads from the store. */
  const [importKey, setImportKey] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleClose = useCallback(async () => {
    if (dirty && !(await confirmDiscard())) return;
    close();
  }, [dirty, close]);

  // Export as plain text, the same shape as the text box. Timestamps are
  // left out: this is for reuse, not re-sync.
  const handleExport = useCallback(() => {
    if (!selectedSong) return;
    const blob = new Blob([linesToText(lines)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedSong.id}-lyrics.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [lines, selectedSong]);

  // Import a plain text file, replacing everything (after a confirm when
  // there is already content).
  const handleImport = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const raw = (reader.result as string).replace(/\r\n?/g, '\n');
        // Drop a single trailing newline but keep blank lines inside.
        const parsed = textToLines(raw.endsWith('\n') ? raw.slice(0, -1) : raw);
        const hasContent = lines.some((l) => l.text !== '' || l.instrumental);
        if (hasContent && !(await confirmDialog({ title: 'Replace the existing lyrics?', confirmLabel: 'Replace', danger: true }))) return;
        importLines(parsed);
        setImportKey((k) => k + 1);
      };
      reader.readAsText(file);
      e.target.value = '';
    },
    [lines, importLines],
  );

  const handleSave = async () => {
    if (!currentBand || !selectedSong) return;
    setSaving(true);
    setError(null);
    try {
      // Trailing blank lines are just the end of the text box.
      let end = lines.length;
      while (end > 0 && lines[end - 1].text === '' && !lines[end - 1].instrumental) end--;
      const data: LyricsData = { lines: lines.slice(0, end) };
      // Kept on this device first, so it isn't lost offline.
      const outcome = await saveEdit({
        key: `${currentBand.id}/songs/${selectedSong.id}/lyrics.json`,
        url: `/api/bands/${currentBand.id}/songs/${selectedSong.id}/lyrics`,
        label: `${selectedSong.title} lyrics`,
        band: currentBand.id,
        data,
      });
      useLyricsStore.getState().setLyrics(data.lines);
      close();
      if (outcome === 'queued') toast('Saved on this device. It syncs when you’re back online.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen || !selectedSong) return null;

  const btn = 'px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 text-sm text-gray-300 transition-colors';

  const pickFile = () => fileInputRef.current?.click();
  const fileInput = (
    <input ref={fileInputRef} type="file" accept=".txt,text/plain" className="hidden" onChange={handleImport} />
  );

  if (!isDesktop) {
    return (
      <>
        {fileInput}
        <PhoneLyricsEditor
          songTitle={selectedSong.title}
          modes={MODES}
          saving={saving}
          error={error}
          importKey={importKey}
          onSave={() => void handleSave()}
          onClose={() => void handleClose()}
          onImport={pickFile}
          onExport={handleExport}
        />
      </>
    );
  }

  return (
    <div className="editor-slot flex-1 flex flex-col min-h-0">
      {/* Toolbar: mode switch on the left, file actions and save on the right */}
      <div className="flex items-center justify-between gap-2 px-5 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-gray-800 shrink-0" role="tablist" aria-label="Editor mode">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={mode === m.id}
                onClick={() => setMode(m.id)}
                className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${
                  mode === m.id ? 'bg-gray-600 text-white' : 'text-gray-400 hover:text-gray-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          {error && <span className="text-xs text-red-400 truncate">{error}</span>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            className={btn}
            onClick={pickFile}
            title="Import lyrics from a .txt file (blank lines preserved; #INSTRUMENTAL or [Instrumental] lines become instrumental)"
          >
            Import .txt
          </button>
          <button
            className={btn}
            onClick={handleExport}
            title="Download lyrics as a .txt file"
          >
            Export .txt
          </button>
          {fileInput}
          <button
            className="px-4 py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-sm text-accent-ink transition-colors"
            onClick={handleSave}
            disabled={saving}
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
          <button className={btn} onClick={handleClose}>
            Close
          </button>
        </div>
      </div>

      <SetupHint editor="lyrics" />

      {mode === 'lyrics' ? <LyricsTextPane key={importKey} /> : <LyricsTimingPane />}
    </div>
  );
}
