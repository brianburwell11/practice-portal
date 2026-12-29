import { useIsTabletPortrait } from '../hooks/useMediaQuery';
import { usePanelMinimizeStore, type PanelId } from '../store/panelMinimizeStore';
import { useSongStore } from '../store/songStore';
import { useSheetMusicStore } from '../store/sheetMusicStore';
import { useChordsStore } from '../store/chordsStore';
import { SheetMusicIcon } from './sheet/SheetMusicIcon';
import { ChordsIcon } from './chords/ChordsIcon';
import { LyricsIcon } from './lyrics/LyricsIcon';

const TOOLBAR_HEIGHT = 40;

const PANEL_LABELS: Record<PanelId, string> = {
  sheet: 'Sheet music',
  mixer: 'Mixer',
  lyrics: 'Lyrics',
  chords: 'Chords',
  notes: 'Notes',
};

function PanelIcon({ id }: { id: PanelId }) {
  if (id === 'mixer') {
    return (
      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="2" y1="14" x2="6" y2="14" />
        <line x1="12" y1="21" x2="12" y2="8" /><line x1="12" y1="4" x2="12" y2="3" /><line x1="10" y1="8" x2="14" y2="8" />
        <line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="18" y1="16" x2="22" y2="16" />
      </svg>
    );
  }
  if (id === 'notes') {
    return (
      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" />
        <path d="m18.5 2.5 3 3L12 15l-4 1 1-4 9.5-9.5z" />
      </svg>
    );
  }
  if (id === 'chords') return <ChordsIcon />;
  if (id === 'lyrics') return <LyricsIcon />;
  return <SheetMusicIcon className="w-6 h-6" />;
}

function VideoIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="2" width="20" height="20" rx="2" ry="2" />
      <line x1="2" y1="8" x2="22" y2="8" />
      <line x1="7" y1="2" x2="4" y2="8" />
      <line x1="12" y1="2" x2="9" y2="8" />
      <line x1="17" y1="2" x2="14" y2="8" />
      <polygon points="10 12 16 15 10 18 10 12" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function MinimizedRibbon() {
  const items = usePanelMinimizeStore((s) => s.items);
  const restorePanel = usePanelMinimizeStore((s) => s.restorePanel);
  const restoreVideo = usePanelMinimizeStore((s) => s.restoreVideo);
  const songVideos = useSongStore((s) => s.selectedSong?.videos);
  // The full sheet music and chords views cover the page and dock their
  // controls at the bottom, where the ribbon would sit on top of them.
  // A restored panel would open behind the full view anyway.
  const sheetFullView = useSheetMusicStore((s) => s.fullViewOpen);
  const chordsFullView = useChordsStore((s) => s.fullViewOpen);
  // A tablet held upright has the phone's docked player where the ribbon would go.
  const tabletPortrait = useIsTabletPortrait();

  if (items.length === 0 || sheetFullView || chordsFullView || tabletPortrait) return null;

  return (
    <div
      className="theme-default hidden md:flex"
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        height: TOOLBAR_HEIGHT,
        background: '#0f172a',
        borderTop: '1px solid #1e293b',
        alignItems: 'center',
        gap: 8,
        padding: '0 12px',
        overflowX: 'auto',
        zIndex: 200,
      }}
    >
      <span style={{ fontSize: 11, color: '#64748b', letterSpacing: 0.5, flexShrink: 0 }}>
        Minimized
      </span>
      {items.map((item) => {
        if (item.kind === 'panel') {
          const label = PANEL_LABELS[item.id];
          return (
            <button
              key={`panel:${item.id}`}
              type="button"
              onClick={() => restorePanel(item.id)}
              title={`Restore ${label}`}
              style={chipStyle}
            >
              <PanelIcon id={item.id} />
              <span style={chipLabelStyle}>{label}</span>
            </button>
          );
        }
        const video = songVideos?.find((v) => v.id === item.id);
        const label = video?.title || 'Video';
        return (
          <button
            key={`video:${item.id}`}
            type="button"
            onClick={() => restoreVideo(item.id)}
            title={`Restore ${label}`}
            style={chipStyle}
          >
            <VideoIcon />
            <span style={chipLabelStyle}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

const chipStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  background: '#1e293b',
  border: '1px solid #334155',
  borderRadius: 4,
  padding: '2px 10px',
  cursor: 'pointer',
  color: '#e2e8f0',
  fontSize: 12,
  flexShrink: 0,
  maxWidth: 220,
  height: 28,
} as const;

const chipLabelStyle = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

export { TOOLBAR_HEIGHT as MINIMIZED_RIBBON_HEIGHT };
