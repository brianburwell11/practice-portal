import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLyricsEditorStore } from '../../store/lyricsEditorStore';
import { LYRIC_SECTIONS } from '../../audio/lyricSections';
import { linesToText, mergeLyricTimes, textToLines } from '../../audio/lyricsMerge';
import { Sheet, SHEET_ROW } from '../phone/Sheet';
import { timedCount } from './useLyricTiming';

const CHIP = 'flex h-11 items-center gap-1.5 rounded-full bg-gray-800 pl-3.5 pr-4 text-[15px] font-semibold active:bg-gray-700';
const PlusIcon = () => (
  <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
);

/**
 * Lyrics mode: the words in one text box, one lyric per line. Edits keep
 * timestamps: unchanged lines keep theirs, and a line whose words were
 * changed in place keeps the time of the line it replaced. Only new lines
 * need timing. On a `phone` the sections are in a sheet, and the player
 * below has the count of timed lines.
 */
export function LyricsTextPane({ phone = false }: { phone?: boolean }) {
  const lines = useLyricsEditorStore((s) => s.lines);
  const replaceLines = useLyricsEditorStore((s) => s.replaceLines);

  // What the times are matched against: the lines as they were when the
  // box opened, so typing a line back to its old text restores its time.
  const [baseline] = useState(() => lines);
  const [text, setText] = useState(() => linesToText(lines));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  // Width of the textarea's text column, so the gutter's hidden copy of
  // each line wraps exactly where the textarea does.
  const [textWidth, setTextWidth] = useState<number | null>(null);
  const [sectionMenuOpen, setSectionMenuOpen] = useState(false);

  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const measure = () => {
      const cs = getComputedStyle(ta);
      setTextWidth(ta.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(ta);
    return () => ro.disconnect();
  }, []);

  const syncGutter = () => {
    if (gutterRef.current && textareaRef.current) gutterRef.current.scrollTop = textareaRef.current.scrollTop;
  };
  useLayoutEffect(syncGutter, [text, textWidth]);
  const sectionMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!sectionMenuOpen || phone) return;
    const onDown = (e: PointerEvent) => {
      if (!sectionMenuRef.current?.contains(e.target as Node)) setSectionMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [sectionMenuOpen, phone]);

  const update = (next: string) => {
    setText(next);
    replaceLines(mergeLyricTimes(baseline, textToLines(next)));
  };

  // Insert whole lines after the line the cursor is on, then put the
  // cursor at the end of what was inserted.
  const insertLinesAtCursor = (block: string[]) => {
    const ta = textareaRef.current;
    const pos = ta ? ta.selectionEnd : text.length;
    const lineEnd = text.indexOf('\n', pos);
    const at = lineEnd === -1 ? text.length : lineEnd;
    const insert = (text === '' ? '' : '\n') + block.join('\n');
    const next = text.slice(0, at) + insert + text.slice(at);
    update(next);
    requestAnimationFrame(() => {
      if (!ta) return;
      ta.focus();
      const caret = at + insert.length;
      ta.setSelectionRange(caret, caret);
    });
  };

  const { timed, total } = timedCount(lines);
  const hadTimes = baseline.some((l) => l.time !== null);

  const btn = 'px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 text-sm text-gray-300 transition-colors';

  return (
    <div className={`flex-1 min-h-0 flex flex-col max-w-2xl w-full mx-auto ${phone ? 'px-3 pb-3' : 'pb-[max(0.75rem,env(safe-area-inset-bottom))]'}`}>
      {phone ? (
        <div className="mb-2 flex shrink-0 gap-2">
          <button type="button" onClick={() => setSectionMenuOpen(true)} aria-haspopup="dialog" className={CHIP}><PlusIcon />Section</button>
          <button type="button" onClick={() => insertLinesAtCursor(['#INSTRUMENTAL'])} className={CHIP}><PlusIcon />Instrumental</button>
        </div>
      ) : (
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <div ref={sectionMenuRef} className="relative">
          <button className={btn} onClick={() => setSectionMenuOpen((v) => !v)} title="Insert a section marker (#VERSE, #CHORUS, etc.)">
            + Section ▾
          </button>
          {sectionMenuOpen && (
            <div className="theme-default absolute left-0 top-full mt-1 z-20 min-w-[10rem] rounded border border-gray-600 bg-gray-800 shadow-lg py-1">
              {LYRIC_SECTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => { setSectionMenuOpen(false); insertLinesAtCursor([`#${s}`]); }}
                  className="block w-full text-left px-3 py-2 md:py-1 text-sm md:text-xs font-mono text-purple-300 hover:bg-gray-700 transition-colors"
                >
                  #{s}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          className={btn}
          onClick={() => insertLinesAtCursor(['#INSTRUMENTAL'])}
          title="Insert an instrumental gap, shown as a music note in the song view"
        >
          + Instrumental
        </button>
        <span className="ml-auto text-xs text-gray-500">
          {timed} of {total} lines timed
          {hadTimes && timed < total && `, ${total - timed} need timing`}
        </span>
      </div>
      )}

      <div className={`flex-1 flex overflow-hidden border focus-within:border-blue-500 ${phone ? 'min-h-0 rounded-xl border-transparent bg-gray-800' : 'min-h-[8rem] rounded-lg border-gray-700 bg-gray-900/60'}`}>
        {/* Line numbers. Each row holds an invisible copy of its line at the
            textarea's width, so a wrapped lyric pushes the next number down. */}
        <div ref={gutterRef} aria-hidden className={`w-10 shrink-0 overflow-hidden select-none border-r ${phone ? 'border-gray-700' : 'border-gray-800'}`}>
          <div className="py-3">
            {text.split('\n').map((line, i) => (
              <div key={i} className="flex items-baseline">
                <span className={`w-10 shrink-0 pr-2 text-right text-xs font-mono ${phone ? 'text-gray-500' : 'text-gray-600'}`}>{i + 1}</span>
                <span
                  className="invisible shrink-0 whitespace-pre-wrap break-words text-base md:text-sm leading-relaxed"
                  style={textWidth !== null ? { width: textWidth } : undefined}
                >
                  {line || ' '}
                </span>
              </div>
            ))}
          </div>
        </div>
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => update(e.target.value)}
          onScroll={syncGutter}
          placeholder={'Paste or type the lyrics here, one line per lyric.\n\nLeave a blank line between sections.'}
          spellCheck={false}
          autoCapitalize="sentences"
          className={`flex-1 min-w-0 resize-none bg-transparent px-3 py-3 text-base md:text-sm leading-relaxed text-gray-200 ${phone ? 'focus-quiet placeholder-gray-500' : 'placeholder-gray-600'} focus:outline-none`}
        />
      </div>

      {!phone && <p className="mt-2 text-xs text-gray-500">
        One lyric per line. Blank lines are gaps. Lines like #VERSE or [Guitar solo] are section markers and never show in the song view. #END marks where the lyrics stop.
      </p>}

      {phone && sectionMenuOpen && (
        <Sheet label="Add a section" onClose={() => setSectionMenuOpen(false)}>
          {(close) => (
            <>
              <h2 className="px-3 pt-1 text-xl font-bold">Add a section</h2>
              <p className="px-3 pb-2.5 pt-1 text-sm text-gray-400">Sections help you find your way here. They never show in the song view.</p>
              {LYRIC_SECTIONS.map((s) => (
                <button key={s} type="button" onClick={() => { close(false); insertLinesAtCursor([`#${s}`]); }} className={SHEET_ROW}>
                  {s[0] + s.slice(1).toLowerCase()}
                </button>
              ))}
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}
