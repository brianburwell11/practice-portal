import { useMemo, useState } from 'react';
import type { PartInfo } from './EngravedStripRenderer';

/**
 * The parts picked so far, before they're applied: a draft that a selection
 * changed from elsewhere (another song's score) replaces, and that never
 * hides the last part showing.
 */
export function usePartsDraft(parts: PartInfo[], hiddenPartIds: ReadonlySet<string>) {
  const [draft, setDraft] = useState<Set<string>>(() => new Set(hiddenPartIds));

  const [from, setFrom] = useState(hiddenPartIds);
  if (from !== hiddenPartIds) {
    setFrom(hiddenPartIds);
    setDraft(new Set(hiddenPartIds));
  }

  const differs = useMemo(() => {
    if (draft.size !== hiddenPartIds.size) return true;
    for (const id of draft) if (!hiddenPartIds.has(id)) return true;
    return false;
  }, [draft, hiddenPartIds]);

  const toggle = (id: string) => {
    setDraft((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        return next;
      }
      // Refuse to hide the last visible part rather than silently keeping it.
      if (parts.length - next.size - 1 < 1) return prev;
      next.add(id);
      return next;
    });
  };

  return { draft, differs, toggle };
}
