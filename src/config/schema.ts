import { z } from 'zod';
import { normalizeTags } from '../utils/collections';

/** A sheet-music file in a song's folder, as the app names them (`wiggle-sooza.mxl`).
 *  A bare filename: no slashes, no scheme, so it can only ever resolve inside
 *  `{bandId}/songs/{songId}/`. */
export const SCORE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(mxl|musicxml|xml|mscz)$/i;

/** The original MuseScore file kept next to a converted score. */
export const MSCZ_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.mscz$/i;

export const stemConfigSchema = z.object({
  id: z.string(),
  label: z.string(),
  file: z.string(),
  defaultVolume: z.number().min(0).max(1.5),
  defaultPan: z.number().min(-1).max(1),
  color: z.string(),
  stereo: z.boolean().optional(),
  /** Alignment offset in seconds. Positive delays start, negative seeks into the buffer. */
  offsetSec: z.number().optional(),
});

/** A mixer template as the admin saves it (the id and default flag travel separately). */
export const mixerTemplateWriteSchema = z.object({
  name: z.string().trim().min(1, 'A template needs a name').max(60),
  stems: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    volume: z.number().min(0).max(1.5),
    pan: z.number().min(-1).max(1),
  })).max(500),
  groups: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    volume: z.number().min(0).max(1.5),
  })).max(500),
});

export const tempoMapEntrySchema = z.object({
  beat: z.number().min(0),
  bpm: z.number().min(1),
});

export const timeSignatureEntrySchema = z.object({
  beat: z.number().min(0),
  numerator: z.number().min(1),
  denominator: z.number().min(1),
});

export const metronomeConfigSchema = z.object({
  clickSound: z.string(),
  accentPattern: z.array(z.number().min(0).max(1)),
  subdivisions: z.number().min(1),
});

export const markerConfigSchema = z.object({
  name: z.string(),
  beat: z.number().min(0),
  color: z.string(),
});

export const stemGroupConfigSchema = z.object({
  id: z.string(),
  label: z.string(),
  color: z.string(),
  stemIds: z.array(z.string()).min(1),
  defaultVolume: z.number().min(0).max(1.5).optional(),
});

export const tapMapEntrySchema = z.object({
  time: z.number().min(0),
  type: z.enum(['section', 'measure', 'beat']),
  label: z.string().optional(),
  scoreMeasure: z.number().int().min(0).optional(),
});

export const lyricsLineSchema = z.object({
  text: z.string(),
  time: z.number().min(0).nullable(),
  instrumental: z.boolean().optional(),
});

export const lyricsDataSchema = z.object({
  lines: z.array(lyricsLineSchema),
});

/** The longest a chord symbol may be ("F#m7b5/C" is 8). */
export const CHORD_SYMBOL_MAX = 24;

/**
 * One chord change. Seconds only: bar and beat are worked out from the
 * current tapMap when drawing, never stored, so editing the tapMap can't
 * silently move chords (see docs: chord-symbols-research).
 */
export const chordEventSchema = z.object({
  /** As shown, e.g. "Cm7", "G/B", "N.C.". */
  symbol: z.string().trim().min(1).max(CHORD_SYMBOL_MAX),
  time: z.number().min(0),
});

/** A song's chord track. A chord lasts until the next one. */
export const chordsDataSchema = z.object({
  chords: z.array(chordEventSchema),
});

export const noteSchema = z.object({
  id: z.string().min(1),
  time: z.number().min(0),
  text: z.string(),
  /** Who added it (app_user id). Absent on notes from before notes had authors. */
  authorId: z.string().optional(),
  /** Set when deleted, so Undo can bring it back; reads leave these out. */
  deletedAt: z.string().optional(),
});

/** The longest a note's text may be. */
export const NOTE_TEXT_MAX = 200;

/** What a client sends to add or edit a note. */
export const noteWriteSchema = z.object({
  time: z.number().min(0).max(24 * 60 * 60),
  text: z.string().trim().min(1, 'A note needs some text').max(NOTE_TEXT_MAX),
});

export const notesDataSchema = z.object({
  notes: z.array(noteSchema),
});

/** The longest a practice snippet's name may be. */
export const SNIPPET_LABEL_MAX = 80;
/** The most practice snippets one person keeps on one song. */
export const SNIPPETS_MAX = 100;

const snippetFields = {
  label: z.string().trim().min(1, 'Give it a name').max(SNIPPET_LABEL_MAX),
  start: z.number().min(0).max(24 * 60 * 60),
  end: z.number().min(0).max(24 * 60 * 60),
  /** Speed it's played at, as the Speed slider's ratio (1 = full speed). Null: not set yet. */
  tempo: z.number().min(0.25).max(1.5).nullable(),
};

/**
 * A personal practice snippet: a stretch of a song one person is working on,
 * and the speed they can play it at. Kept in `user_song_state.state.snippets`.
 */
export const snippetSchema = z.object({
  id: z.string().min(1),
  ...snippetFields,
  updatedAt: z.string(),
});

const endAfterStart = (s: { start?: number; end?: number }) => s.start === undefined || s.end === undefined || s.end > s.start;
const END_MESSAGE = { message: 'The end has to come after the start', path: ['end'] };

/** What a client sends to add a snippet. */
export const snippetCreateSchema = z.object(snippetFields).refine(endAfterStart, END_MESSAGE);

/** What a client sends to change one: any of its fields. */
export const snippetUpdateSchema = z.object(snippetFields).partial().refine(endAfterStart, END_MESSAGE);

export const navLinkConfigSchema = z.object({
  title: z.string().min(1).max(40),
  url: z.string().url(),
});

export const videoSchema = z.object({
  id: z.string(),
  videoId: z.string(),
  title: z.string().optional(),
  offsetSeconds: z.number(),
  addedAt: z.string(),
});

const slugSchema = z.string().regex(/^[a-z0-9-]+$/).optional();

export const songConfigSchema = z.object({
  id: z.string(),
  slug: slugSchema,
  title: z.string(),
  artist: z.string(),
  key: z.string(),
  durationSeconds: z.number().positive(),
  beatOffset: z.number().min(0).default(0),
  stems: z.array(stemConfigSchema).min(1),
  groups: z.array(stemGroupConfigSchema).optional(),
  /** Top-level mixer display order: a list of group IDs and ungrouped
   *  stem IDs. Missing/unknown IDs are tolerated at runtime. */
  mixerOrder: z.array(z.string()).optional(),
  tempoMap: z.array(tempoMapEntrySchema).min(1),
  timeSignatureMap: z.array(timeSignatureEntrySchema).min(1),
  metronome: metronomeConfigSchema,
  markers: z.array(markerConfigSchema),
  tapMap: z.array(tapMapEntrySchema).optional(),
  navLinks: z.array(navLinkConfigSchema).optional(),
  videos: z.array(videoSchema).optional(),
  /** Lowercased on load and save, so a collection never splits by case. */
  tags: z.array(z.string().min(1).max(40)).transform(normalizeTags).optional(),
  /** Filename of the song's score in its R2 folder (`{bandId}/songs/{songId}/`).
   *  If absent, the score panel is hidden. Only bare score filenames are
   *  accepted: URLs and paths would let the player fetch from anywhere, so an
   *  invalid value is dropped (on load and on save) rather than failing the
   *  whole song config. */
  sheetMusicUrl: z.string().regex(SCORE_FILENAME).optional().catch(undefined),
  /** Filename of the original MuseScore file (`.mscz`) the score was
   *  converted from, kept next to it. When present it is what gets drawn,
   *  exactly as MuseScore lays it out; `sheetMusicUrl` still drives the
   *  repeat structure. Same rules as `sheetMusicUrl`. */
  sheetMusicMsczUrl: z.string().regex(MSCZ_FILENAME).optional().catch(undefined),
  /** Last-modified date (YYYY-MM-DD) of the uploaded MuseScore file, for
   *  scores whose header or footer shows it (MuseScore's `$M`). */
  sheetMusicModified: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  /** Seconds of silence / count-in before the score's first downbeat. When
   *  absent, falls back to the first measure-tap time in tapMap. */
  audioOffsetSeconds: z.number().optional(),
  /**
   * Served, never stored: a short content version per media file of the song
   * (stems and scores), from R2's ETag. The app adds it to media URLs as
   * `?v=`, so an offline copy is replaced exactly when the file changes.
   * The config save handler drops it.
   */
  mediaVersions: z.record(z.string(), z.string().regex(/^[A-Za-z0-9-]{1,40}$/)).optional().catch(undefined),
  /** When true, internal repeats (`|: :|`, voltas) are re-taken after a
   *  D.C. / D.S. jump. Default (unset / false) matches the usual convention
   *  where internal repeats are honored only on the first pass and the
   *  D.C./D.S. return walks straight through. */
  repeatAfterDcDs: z.boolean().optional(),
  /** Whether stem uploads are leveled to -16 LUFS; stems added later follow
   *  it. Unset (older songs) means true. */
  normalizeStems: z.boolean().optional(),
});

/** A song id is one path segment of its media prefix, so no `/` or `..`. */
export const songIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);

export const songManifestEntrySchema = z.object({
  id: songIdSchema,
  slug: slugSchema,
  title: z.string(),
  artist: z.string(),
  audioBasePath: z.string().optional(),
  /** The song's tags, which the player offers as collections. */
  tags: z.array(z.string()).transform(normalizeTags).optional(),
  /** Key and length, from the song's config (server-built discography only). */
  key: z.string().optional(),
  durationSeconds: z.number().optional(),
  /** Whether it has a beat map, lyrics, chords (server-built discography only). */
  hasTapMap: z.boolean().optional(),
  hasLyrics: z.boolean().optional(),
  hasChords: z.boolean().optional(),
  /** Locked: the band's plan doesn't cover it (server-built discography only; never written back). */
  locked: z.boolean().optional(),
});

// A new band has no songs yet, so an empty list is valid.
export const songManifestSchema = z.object({
  songs: z.array(songManifestEntrySchema),
});

export const bandColorsSchema = z.object({
  primary: z.string().optional(),
  accent: z.string(),
  background: z.string(),
  text: z.string(),
});

export const bandConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
  route: z.string(),
  colors: bandColorsSchema,
  logo: z.string().optional(),
  website: z.string().optional(),
  palette: z.array(z.string()).optional(),
});

const httpUrl = z.string().max(2048).refine((u) => /^https?:\/\//i.test(u), 'Must start with http:// or https://');

/**
 * What the server accepts when a band is saved: `bandConfigSchema` with
 * limits. Reads stay lenient, so an older record never stops a page loading.
 */
export const bandConfigWriteSchema = bandConfigSchema.extend({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Invalid band id'),
  name: z.string().trim().min(1).max(80),
  route: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/, 'Use letters, numbers, dots, dashes or underscores (at most 60)'),
  colors: z.object({
    primary: z.string().max(32).optional(),
    accent: z.string().max(32),
    background: z.string().max(32),
    text: z.string().max(32),
  }),
  logo: httpUrl.optional(),
  website: z.union([httpUrl, z.literal('')]).optional(),
  palette: z.array(z.string().max(32)).max(64).optional(),
});

export const bandIndexEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  route: z.string(),
  logo: z.string().optional(),
  background: z.string(),
  text: z.string(),
});

export const bandsManifestSchema = z.object({
  bands: z.array(bandIndexEntrySchema),
});

export const setlistEntrySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('song'), songId: z.string() }),
  z.object({ type: z.literal('heading'), label: z.string() }),
]);

export const setlistConfigSchema = z.object({
  id: z.string(),
  slug: slugSchema,
  name: z.string(),
  entries: z.array(setlistEntrySchema),
  navLinks: z.array(navLinkConfigSchema).optional(),
  desiredLengthSeconds: z.number().min(0).optional(),
});

export const setlistIndexSchema = z.object({
  setlists: z.array(
    z.object({ id: z.string(), slug: slugSchema, name: z.string() }),
  ),
});
