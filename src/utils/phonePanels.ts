/**
 * What a phone shows above its player: the song list, or the lyrics and
 * chords in its place once the listener turns either on. Their choice is
 * remembered on this device.
 */
export type PhonePanel = 'chords' | 'lyrics';

// `.phonePanels` held the older layout's choices, where both started open.
const KEY = 'practice-portal.phoneReading';

function readAll(): Partial<Record<PhonePanel, boolean>> {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Closed unless this device has turned it on. */
export function phonePanelOpen(panel: PhonePanel): boolean {
  if (typeof window === 'undefined') return false;
  const v = readAll()[panel];
  return v === true;
}

export function rememberPhonePanel(panel: PhonePanel, open: boolean): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [panel]: open }));
  } catch { /* private mode: just don't remember */ }
}
