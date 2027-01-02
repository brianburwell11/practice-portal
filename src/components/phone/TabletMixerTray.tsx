import { MixerPanel } from '../mixer/MixerPanel';
import { DockTray } from './DockTray';

/**
 * The mixer on a tablet held upright: the desktop's strips (sized for
 * fingers) in a tray over the player, like the speed tray, in the band's
 * colors. The band page and the full screen sheet music and chords open it.
 */
export function TabletMixerTray({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <DockTray open={open} onClose={onClose} label="Mixer" bandColors>
      <MixerPanel inTray />
    </DockTray>
  );
}
