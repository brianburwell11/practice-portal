import { create } from 'zustand';

/**
 * The optional steps after a song is added: its beat map, lyrics, chords and
 * sheet music. Like the band's setup checklist, they live in a header pill
 * whose popover lists them; each ticks itself off from the song's data, and
 * each can be skipped. They last for this browser session only.
 */
export type NewSongStep = 'tapmap' | 'lyrics' | 'chords' | 'sheet';

export const NEW_SONG_STEPS: NewSongStep[] = ['tapmap', 'lyrics', 'chords', 'sheet'];

/** The capability each step's editor needs (hiding a step is UX only). */
export const STEP_CAPABILITY: Record<NewSongStep, string> = {
  tapmap: 'song.timing.write',
  lyrics: 'song.content.write',
  chords: 'song.content.write',
  sheet: 'song.score.write',
};

export const STEP_COPY: Record<NewSongStep, { title: string; action: string; why: string }> = {
  tapmap: {
    title: 'Tap a beat map',
    action: 'Tap it',
    why: 'Tap along once so loops, the count-in and chords land on the beat.',
  },
  lyrics: {
    title: 'Add lyrics',
    action: 'Lyrics',
    why: 'Paste the words, then tap each line as it’s sung so they scroll with the music.',
  },
  chords: {
    title: 'Add chords',
    action: 'Chords',
    why: 'Place them bar by bar, or stamp them in as the song plays.',
  },
  sheet: {
    title: 'Add sheet music',
    action: 'Sheet music',
    why: 'Upload a MusicXML or MuseScore file, or start a score from the beat map.',
  },
};

/** What lasts the session: which song, and what's been skipped. */
interface Saved {
  bandId: string;
  songId: string;
  songTitle: string;
  steps: NewSongStep[];
  skipped: NewSongStep[];
}

interface NewSongStepsState {
  saved: Saved | null;
  /** The header pill's popover. */
  open: boolean;
  /** Open the popover once the band page shows this song (straight from the wizard). */
  autoOpen: boolean;
  /** A step asked for, opened once its song has loaded. */
  pending: NewSongStep | null;
  /** The step whose editor is open; the popover comes back as it closes. */
  editing: NewSongStep | null;
  begin: (saved: Omit<Saved, 'skipped'>) => void;
  skip: (step: NewSongStep) => void;
  request: (step: NewSongStep) => void;
  clearPending: () => void;
  setEditing: (step: NewSongStep | null) => void;
  setOpen: (open: boolean) => void;
  clearAutoOpen: () => void;
  dismiss: () => void;
}

const KEY = 'practice-portal.new-song-steps.v1';

function read(): Saved | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}

function write(saved: Saved | null): void {
  try {
    if (saved) window.sessionStorage.setItem(KEY, JSON.stringify(saved));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // Storage blocked: it lasts until the page reloads.
  }
}

export const useNewSongSteps = create<NewSongStepsState>((set, get) => ({
  saved: read(),
  open: false,
  autoOpen: false,
  pending: null,
  editing: null,
  begin: (saved) => {
    const next = { ...saved, skipped: [] };
    write(next);
    set({ saved: next, open: false, autoOpen: true, pending: null, editing: null });
  },
  skip: (step) => {
    const saved = get().saved;
    if (!saved || saved.skipped.includes(step)) return;
    const next = { ...saved, skipped: [...saved.skipped, step] };
    write(next);
    set({ saved: next });
  },
  request: (step) => set({ pending: step, open: false }),
  clearPending: () => set({ pending: null }),
  setEditing: (editing) => set({ editing }),
  setOpen: (open) => set({ open }),
  clearAutoOpen: () => set({ autoOpen: false }),
  dismiss: () => {
    write(null);
    set({ saved: null, open: false, autoOpen: false, pending: null, editing: null });
  },
}));
