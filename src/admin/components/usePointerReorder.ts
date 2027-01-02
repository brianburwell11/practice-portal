import { useId, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';

/**
 * Reordering a list by its rows' grip handles, with pointer events so the
 * same press-and-drag works with a mouse, a finger or a pencil (HTML drag and
 * drop doesn't, on touch screens). The arrow keys move a focused handle's row.
 */
export function usePointerReorder(count: number, onMove: (from: number, to: number) => void) {
  const list = useId();
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  // Pointer events can arrive before the render that follows setDragIdx.
  const drag = useRef<{ from: number; to: number; x: number; y: number; frame: number } | null>(null);

  /** The row under a point, if it's one of this list's. */
  const track = (x: number, y: number) => {
    const d = drag.current;
    if (!d) return;
    d.x = x;
    d.y = y;
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-reorder-row]');
    if (!row || row.dataset.reorderList !== list) return;
    const to = Number(row.dataset.reorderRow);
    if (to !== d.to) {
      d.to = to;
      setDropIdx(to);
    }
  };

  /** Held near the top or bottom of the screen, the page scrolls, so a row
   *  can be carried past what's in view (a long list on a phone). */
  const autoScroll = () => {
    const d = drag.current;
    if (!d) return;
    const edge = 96;
    const step = d.y > innerHeight - edge ? 1 : d.y < edge ? -1 : 0;
    if (step) {
      const depth = step > 0 ? d.y - (innerHeight - edge) : edge - d.y;
      window.scrollBy(0, step * Math.min(16, 4 + depth / 6));
      track(d.x, d.y);
    }
    d.frame = requestAnimationFrame(autoScroll);
  };

  const end = (commit: boolean) => {
    const d = drag.current;
    if (d) cancelAnimationFrame(d.frame);
    drag.current = null;
    setDragIdx(null);
    setDropIdx(null);
    if (commit && d && d.from !== d.to) onMove(d.from, d.to);
  };

  /** Spread on each row. */
  const rowProps = (i: number) => ({ 'data-reorder-list': list, 'data-reorder-row': i });

  /** Spread on each row's handle (a GripHandle). */
  const handleProps = (i: number) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { from: i, to: i, x: e.clientX, y: e.clientY, frame: requestAnimationFrame(autoScroll) };
      setDragIdx(i);
      setDropIdx(i);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => track(e.clientX, e.clientY),
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : null;
      if (to === null || to < 0 || to >= count) return;
      e.preventDefault();
      onMove(i, to);
    },
  });

  /** Classes for a row: faded while it's carried, outlined where it would land. */
  const rowState = (i: number) =>
    `${dragIdx === i ? 'opacity-40' : ''} ${dropIdx === i && dragIdx !== null && dragIdx !== i ? 'ring-1 ring-blue-500' : ''}`;

  return { rowProps, handleProps, rowState, dragging: dragIdx !== null };
}
