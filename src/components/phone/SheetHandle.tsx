import { useRef, type RefObject } from 'react';

/** Dragged down this far and let go, the sheet closes. */
const CLOSE_PX = 80;

/** The grabber at the top of a sheet: drag it down, or tap it, to close. */
export function SheetHandle({ sheetRef, onClose }: { sheetRef: RefObject<HTMLElement | null>; onClose: () => void }) {
  const startY = useRef<number | null>(null);

  const move = (y: number) => {
    if (startY.current === null || !sheetRef.current) return;
    sheetRef.current.style.transform = `translateY(${Math.max(0, y - startY.current)}px)`;
  };
  const end = (y: number, cancelled = false) => {
    const from = startY.current;
    startY.current = null;
    if (from === null || !sheetRef.current) return;
    if (!cancelled && y - from > CLOSE_PX) onClose();
    else sheetRef.current.style.transform = '';
  };

  return (
    <button
      type="button"
      aria-label="Close"
      onClick={onClose}
      onPointerDown={(e) => {
        startY.current = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => move(e.clientY)}
      onPointerUp={(e) => end(e.clientY)}
      onPointerCancel={(e) => end(e.clientY, true)}
      className="mx-auto flex h-7 w-24 shrink-0 touch-none items-center justify-center rounded-full"
    >
      <span aria-hidden="true" className="h-[5px] w-10 rounded-full bg-gray-600" />
    </button>
  );
}
