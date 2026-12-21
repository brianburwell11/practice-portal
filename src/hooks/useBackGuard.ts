import { useEffect, useRef } from 'react';

/**
 * Holds the browser's back button (and a phone's back swipe) while there are
 * unsaved edits: a spare history entry, at the same address, sits on top while
 * `active`. Going back lands on the entry under it; that is caught here, the
 * spare goes back on top, and `confirmLeave` decides. True carries on back to
 * the page before and then calls `leave` (to close what held it); false stays put.
 *
 * The listener is added when this module loads, before the router's and the
 * song list's, so a caught step back never reaches them.
 */

const GUARD = '__backGuard';

let guarded = false;
/** The step back made here to take the spare entry away again. */
let skipNextPop = false;
let onBack: (() => void) | null = null;

const onTop = () => !!(history.state as Record<string, unknown> | null)?.[GUARD];

function pushGuard() {
  const state = (history.state as Record<string, unknown> | null) ?? {};
  history.pushState({ ...state, [GUARD]: true }, '', location.href);
  guarded = true;
}

function dropGuard() {
  if (!guarded) return;
  guarded = false;
  if (onTop()) {
    skipNextPop = true;
    history.back();
  }
}

window.addEventListener('popstate', (e) => {
  if (skipNextPop) {
    skipNextPop = false;
    e.stopImmediatePropagation();
    return;
  }
  if (!guarded || onTop()) return;
  // Stepped back off the spare entry: stay, and ask.
  e.stopImmediatePropagation();
  pushGuard();
  onBack?.();
});

export function useBackGuard(active: boolean, confirmLeave: () => Promise<boolean>, leave: () => void) {
  const confirmRef = useRef(confirmLeave);
  const leaveRef = useRef(leave);
  useEffect(() => {
    confirmRef.current = confirmLeave;
    leaveRef.current = leave;
  });

  useEffect(() => {
    if (!active) return;
    let asking = false;
    onBack = async () => {
      if (asking) return;
      asking = true;
      const ok = await confirmRef.current();
      asking = false;
      if (!ok) return;
      // Past the spare entry and the one it stood on, to the page before.
      guarded = false;
      onBack = null;
      history.go(-2);
      leaveRef.current();
    };
    if (!guarded) pushGuard();
    return () => {
      onBack = null;
      dropGuard();
    };
  }, [active]);
}
