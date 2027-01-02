export interface StemConfig {
  id: string;
  label: string;
  file: string;
  defaultVolume: number;
  defaultPan: number;
  color: string;
  stereo?: boolean;
  /** Alignment offset in seconds. Positive delays start, negative seeks into the buffer. */
  offsetSec?: number;
}

export interface TempoMapEntry {
  beat: number;
  bpm: number;
}

export interface TimeSignatureEntry {
  beat: number;
  numerator: number;
  denominator: number;
}

export interface MetronomeConfig {
  clickSound: string;
  accentPattern: number[];
  subdivisions: number;
}

export interface MarkerConfig {
  name: string;
  beat: number;
  color: string;
}

export interface StemGroupConfig {
  id: string;
  label: string;
  color: string;
  stemIds: string[];
  defaultVolume?: number;
}

export interface TapMapEntry {
  time: number;                              // seconds into the audio
  type: 'section' | 'measure' | 'beat';      // hierarchy: section > measure > beat
  label?: string;                            // only for sections
  /** Measure and section taps: the score shows this written measure (0-based)
   *  here, then carries on in the score's order. For vamps, cuts and jumps
   *  the chart doesn't show. */
  scoreMeasure?: number;
}

export interface NavLinkConfig {
  title: string;
  url: string;
}

export interface Note {
  id: string;
  time: number;
  text: string;
  /** Who added it. Absent on notes from before notes had authors. */
  author?: NoteAuthor;
}

/** A personal practice snippet: a stretch of the song, its name, and the speed it's played at. */
export interface Snippet {
  id: string;
  label: string;
  /** Seconds into the song, as loop points. */
  start: number;
  end: number;
  /** The Speed slider's ratio (1 = full speed). Null: not set yet. */
  tempo: number | null;
  updatedAt: string;
}

export interface NoteAuthor {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface NotesData {
  notes: Note[];
}

export interface Video {
  id: string;
  /** Currently always a YouTube 11-char id; field stays generic so
   *  future video sources can reuse the schema. */
  videoId: string;
  title?: string;
  /** Video time at song time 0. Positive = video starts ahead of song. */
  offsetSeconds: number;
  /** ISO timestamp of when the admin added this video. */
  addedAt: string;
}

export interface SongConfig {
  id: string;
  /** Kebab-case URL segment, editable. Optional for legacy songs
   *  whose `id` is itself a slug. */
  slug?: string;
  title: string;
  artist: string;
  key: string;
  durationSeconds: number;
  beatOffset: number;
  stems: StemConfig[];
  groups?: StemGroupConfig[];
  /**
   * Top-level display order for the mixer: an array of group IDs and
   * standalone (ungrouped) stem IDs. When unset, the legacy default is
   * used: groups first (in `groups` order), then ungrouped stems
   * (in `stems` order). IDs not present in `stems`/`groups` are
   * ignored; missing IDs are appended using the legacy default so a
   * newly added stem/group never disappears.
   */
  mixerOrder?: string[];
  tempoMap: TempoMapEntry[];
  timeSignatureMap: TimeSignatureEntry[];
  metronome: MetronomeConfig;
  markers: MarkerConfig[];
  tapMap?: TapMapEntry[];
  navLinks?: NavLinkConfig[];
  videos?: Video[];
  tags?: string[];
  sheetMusicUrl?: string;
  /** Original MuseScore file the score was converted from (see schema). */
  sheetMusicMsczUrl?: string;
  /** YYYY-MM-DD last-modified date of that MuseScore file. */
  sheetMusicModified?: string;
  /** Served, never stored: content version per media file (see schema). */
  mediaVersions?: Record<string, string>;
  audioOffsetSeconds?: number;
  /** When true, internal repeats / voltas are re-taken on the return
   *  pass after a D.C. / D.S. jump. Default (unset / false) matches
   *  the usual convention where D.C./D.S. walks straight through. */
  repeatAfterDcDs?: boolean;
  /** Whether stem uploads are leveled to -16 LUFS. Stems added later follow
   *  it so they match the first batch. Unset (older songs) means true. */
  normalizeStems?: boolean;
}

export interface SongManifestEntry {
  id: string;
  slug?: string;
  title: string;
  artist: string;
  audioBasePath?: string;
  /** The song's tags, which the player offers as collections. */
  tags?: string[];
  /** The song's key, from its config (server-built discography only). */
  key?: string;
  /** The song's length in seconds, from its config (server-built discography only). */
  durationSeconds?: number;
  /** Whether it has a beat map, lyrics, chords (server-built discography only; for the setup checklist). */
  hasTapMap?: boolean;
  hasLyrics?: boolean;
  hasChords?: boolean;
  /** Locked: the band's plan doesn't cover it, so its audio is refused (server-built discography only). */
  locked?: boolean;
}

export interface SongManifest {
  songs: SongManifestEntry[];
}

export interface BandColors {
  /** No longer used or edited; older bands still have one saved. */
  primary?: string;
  accent: string;
  background: string;
  text: string;
}

export interface BandConfig {
  id: string;
  name: string;
  route: string;
  colors: BandColors;
  logo?: string;
  website?: string;
  palette?: string[];
}

export interface BandIndexEntry {
  id: string;
  name: string;
  route: string;
  logo?: string;
  background: string;
  text: string;
}

export interface BandsManifest {
  bands: BandIndexEntry[];
}

export type SetlistEntry =
  | { type: 'song'; songId: string }
  | { type: 'heading'; label: string };

export interface SetlistConfig {
  id: string;
  slug?: string;
  name: string;
  entries: SetlistEntry[];
  navLinks?: NavLinkConfig[];
  desiredLengthSeconds?: number;
}

export interface SetlistIndex {
  setlists: { id: string; slug?: string; name: string }[];
}

/** A band's saved mix: channel and stack names with their gain and pan. */
export interface MixerTemplate {
  id: string;
  name: string;
  /** The band's default, which sets the starting mix of new stems. */
  isDefault: boolean;
  /** Matched to tracks by label, ignoring case. Volume is linear gain (0..1.5). */
  stems: { name: string; volume: number; pan: number }[];
  /** Matched to stacks by label. Stacks have no pan. */
  groups: { name: string; volume: number }[];
}
