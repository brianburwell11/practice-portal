import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Menu } from '../../admin/AdminRibbon';
import { SetlistOfflineToggle } from '../../offline/OfflineToggle';
import { useSetlistStore } from '../../store/setlistStore';
import { useViewFocus } from '../../hooks/useViewFocus';
import { InPlace } from './InPlace';
import { MenuBody } from './MenuSheet';
import { PhoneSongList } from './PhoneSongList';
import { SetlistPicker } from './SetlistSheet';
import { Sheet } from './Sheet';

interface Props {
  /** Whether the lyrics or chords are still showing underneath. */
  reading: boolean;
  setlistMenu?: Menu;
  onAddSong: () => void;
  onEditSetlist: () => void;
  onAddSetlist: () => void;
  onManageSetlists: () => void;
}

/** The song list in a sheet, over the lyrics or chords: choose another song
 *  without putting them away. `from="left"`: a drawer, on a tablet held upright. */
export function PhoneSongs({ onClose, from = 'bottom', ...props }: Props & { onClose: () => void; from?: 'bottom' | 'left' }) {
  return (
    <Sheet label="Songs" fill from={from} onClose={onClose}>
      {(close) => <Songs {...props} close={close} />}
    </Sheet>
  );
}

function Songs({ reading, setlistMenu, onAddSong, onEditSetlist, onAddSetlist, onManageSetlists, close }: Props & { close: (refocus?: boolean) => void }) {
  const setlist = useSetlistStore((s) => s.activeSetlist);
  const [view, setView] = useState<'songs' | 'pick' | 'options'>('songs');
  // Opening a setlist closes the song, which brings the list itself back underneath.
  const closeRef = useRef(close);
  useEffect(() => { closeRef.current = close; });
  useEffect(() => { if (!reading) closeRef.current(false); }, [reading]);
  const viewRef = useViewFocus(view);

  const leaveFor = (open: () => void) => () => {
    close(false);
    open();
  };
  const back = () => setView('songs');
  return (
    // The list's pinned title and search take their background from here.
    <div ref={viewRef} tabIndex={-1} className="focus-quiet relative flex min-h-0 flex-1 flex-col" style={{ '--band-bg': 'var(--color-gray-900)' } as CSSProperties}>
      {view === 'pick' ? (
        <InPlace title="Setlists" backTo="the songs" onBack={back}>
          <SetlistPicker onDone={back} onAddSetlist={leaveFor(onAddSetlist)} onManageSetlists={leaveFor(onManageSetlists)} />
        </InPlace>
      ) : view === 'options' && setlist ? (
        <InPlace title={setlist.name} backTo="the songs" onBack={back}>
          <MenuBody menu={setlistMenu} extra={<SetlistOfflineToggle setlist={setlist} row />} onDone={() => close(false)} />
        </InPlace>
      ) : (
        <PhoneSongList
          onView={setView}
          setlistMenu={setlistMenu}
          onAddSong={leaveFor(onAddSong)}
          onEditSetlist={leaveFor(onEditSetlist)}
          onAddSetlist={leaveFor(onAddSetlist)}
          onManageSetlists={leaveFor(onManageSetlists)}
          onPicked={() => close()}
        />
      )}
    </div>
  );
}
