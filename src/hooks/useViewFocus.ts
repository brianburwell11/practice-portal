import { useEffect, useRef } from 'react';

/** Goes on what holds the views. What was tapped is gone once the view changes, so the keyboard starts over in the new one. */
export function useViewFocus(view: string) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef(view);
  useEffect(() => {
    if (shown.current !== view) ref.current?.focus();
    shown.current = view;
  }, [view]);
  return ref;
}
