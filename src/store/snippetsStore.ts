import { create } from 'zustand';
import type { AudioEngine } from '../audio/AudioEngine';
import type { Snippet } from '../audio/types';
import { OFFLINE_MESSAGE, onlineFetch } from '../offline/connectivity';
import { useTransportStore } from './transportStore';

/** What a snippet's owner can change. */
export type SnippetFields = Pick<Snippet, 'label' | 'start' | 'end' | 'tempo'>;

/** How long a deleted snippet's row offers Undo. */
export const UNDO_MS = 5000;

/** What saving needs, said plainly: the app's offline line is about reading. */
export const SAVE_OFFLINE_MESSAGE = 'Saving needs a connection.';

/** A snippet that was just deleted, kept briefly so its row can offer Undo. */
export interface DeletedSnippet {
  snippet: Snippet;
  deletedAt: number;
}

/**
 * The snippet being edited. Its ends are the transport's loop while this is
 * set, so they can be dragged on the waveform; the speed is held here.
 */
export interface SnippetEdit {
  id: string;
  tempo: number | null;
}

interface SnippetsState {
  /** Your snippets on the current song, in song order. */
  snippets: Snippet[];
  /** True once there's a list to show: fetched, or from this device's copy while offline. */
  loaded: boolean;
  bandId: string | null;
  songId: string | null;
  lastDeleted: DeletedSnippet | null;
  editing: SnippetEdit | null;

  /** Fetch your snippets on the song; offline, the last list this device saw. */
  load: (bandId: string, songId: string) => Promise<void>;
  clear: () => void;
  create: (fields: SnippetFields) => Promise<Snippet>;
  update: (id: string, patch: Partial<SnippetFields>) => Promise<void>;
  remove: (id: string) => Promise<void>;
  undoRemove: () => Promise<void>;
  clearLastDeleted: () => void;
  /** Start editing: the caller puts the snippet on the loop. */
  startEdit: (snippet: Snippet) => void;
  setEditTempo: (tempo: number | null) => void;
  endEdit: () => void;
}

const inSongOrder = (snippets: Snippet[]) => [...snippets].sort((a, b) => a.start - b.start || a.end - b.end);

const cacheKey = (bandId: string, songId: string) => `snippets:${bandId}/${songId}`;

function readCache(bandId: string, songId: string): Snippet[] | null {
  try {
    const raw = localStorage.getItem(cacheKey(bandId, songId));
    return raw ? (JSON.parse(raw) as Snippet[]) : null;
  } catch {
    return null;
  }
}

function writeCache(bandId: string, songId: string, snippets: Snippet[]): void {
  try {
    localStorage.setItem(cacheKey(bandId, songId), JSON.stringify(snippets));
  } catch {
    // Storage full or blocked: the list still works, just not offline.
  }
}

/** One snippet request; returns the response's JSON. Saving needs the server, like notes. */
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await onlineFetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? (res.status >= 500 ? 'That didn’t save. Try again in a moment.' : 'That didn’t save.'));
  return data as T;
}

/** A failed save's message for the person: offline gets what saving needs. */
export function saveErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : '';
  if (!message || message === OFFLINE_MESSAGE) return message ? SAVE_OFFLINE_MESSAGE : 'That didn’t save.';
  return message;
}

export const useSnippetsStore = create<SnippetsState>((set, get) => {
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  const base = () => {
    const { bandId, songId } = get();
    if (!bandId || !songId) throw new Error('No song loaded');
    return `/api/bands/${encodeURIComponent(bandId)}/songs/${encodeURIComponent(songId)}/snippets`;
  };
  /** Set the list, and keep this device's copy in step. */
  const put = (snippets: Snippet[], extra: Partial<SnippetsState> = {}) => {
    const { bandId, songId } = get();
    const sorted = inSongOrder(snippets);
    if (bandId && songId) writeCache(bandId, songId, sorted);
    set({ snippets: sorted, ...extra });
  };

  return {
    snippets: [],
    loaded: false,
    bandId: null,
    songId: null,
    lastDeleted: null,
    editing: null,

    load: async (bandId, songId) => {
      clearTimeout(undoTimer);
      set({ bandId, songId, snippets: [], loaded: false, lastDeleted: null, editing: null });
      const stillCurrent = () => get().bandId === bandId && get().songId === songId;
      try {
        const { snippets } = await request<{ snippets: Snippet[] }>('GET', base());
        if (stillCurrent()) put(snippets, { loaded: true });
      } catch {
        // Offline: what this device saw last, to play from. Otherwise (not in
        // the band, say) there's no list, and the controls stay hidden.
        const cached = readCache(bandId, songId);
        if (cached && stillCurrent()) set({ snippets: cached, loaded: true });
      }
    },

    clear: () => {
      clearTimeout(undoTimer);
      set({ snippets: [], loaded: false, bandId: null, songId: null, lastDeleted: null, editing: null });
    },

    create: async (fields) => {
      const { snippet } = await request<{ snippet: Snippet }>('POST', base(), fields);
      put([...get().snippets, snippet]);
      return snippet;
    },

    update: async (id, patch) => {
      const { snippet } = await request<{ snippet: Snippet }>('PUT', `${base()}/${encodeURIComponent(id)}`, patch);
      put(get().snippets.map((s) => (s.id === id ? snippet : s)));
    },

    remove: async (id) => {
      const target = get().snippets.find((s) => s.id === id);
      if (!target) return;
      await request('DELETE', `${base()}/${encodeURIComponent(id)}`);
      put(get().snippets.filter((s) => s.id !== id), {
        lastDeleted: { snippet: target, deletedAt: Date.now() },
        editing: get().editing?.id === id ? null : get().editing,
      });
      clearTimeout(undoTimer);
      undoTimer = setTimeout(() => set({ lastDeleted: null }), UNDO_MS);
    },

    undoRemove: async () => {
      const { lastDeleted } = get();
      if (!lastDeleted) return;
      const { label, start, end, tempo } = lastDeleted.snippet;
      await get().create({ label, start, end, tempo });
      clearTimeout(undoTimer);
      set({ lastDeleted: null });
    },

    clearLastDeleted: () => {
      clearTimeout(undoTimer);
      set({ lastDeleted: null });
    },

    startEdit: (snippet) => set({ editing: { id: snippet.id, tempo: snippet.tempo } }),
    setEditTempo: (tempo) => set((s) => (s.editing ? { editing: { ...s.editing, tempo } } : {})),
    endEdit: () => set({ editing: null }),
  };
});

/** Loop the snippet from its start, at its speed when it has one. The music keeps going if it was. */
export function playSnippet(engine: AudioEngine, snippet: Snippet): void {
  engine.setLoop(snippet.start, snippet.end);
  engine.seek(snippet.start);
  if (snippet.tempo !== null) {
    engine.setTempo(snippet.tempo);
    useTransportStore.getState().setTempoRatio(snippet.tempo);
  }
}

/** True when the transport's loop is this snippet's. */
export function isActiveSnippet(snippet: Snippet, loopA: number | null, loopB: number | null): boolean {
  return loopA !== null && loopB !== null && Math.abs(loopA - snippet.start) < 0.01 && Math.abs(loopB - snippet.end) < 0.01;
}
