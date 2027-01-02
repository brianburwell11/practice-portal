import { create } from 'zustand';
import { useEffect } from 'react';
import type { GuestAccess } from '../store/sessionStore';
import { confirmDialog, toast } from '../store/dialogStore';

/**
 * Song and setlist guest links (docs: song-setlist-guest-links-plan). Each
 * song or setlist has at most one, made the first time it's copied. Whoever
 * opens it plays that song, or that setlist's songs, and nothing else of the
 * band's. The band-wide link lives in Members & sharing.
 */
export type GuestItemScope = 'song' | 'setlist';

/** A live song or setlist link, as Members & sharing lists it. */
export interface ItemGuestLink {
  scope: GuestItemScope;
  /** The song's or setlist's `config.id`. */
  id: string;
  name: string;
  url: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const itemKey = (scope: GuestItemScope, id: string) => `${scope}:${id}`;

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

const itemPath = (bandId: string, scope: GuestItemScope, id: string) =>
  `/api/bands/${encodeURIComponent(bandId)}/guest-links/${scope}/${encodeURIComponent(id)}`;

interface ItemLinksState {
  /** The band `links` belongs to. */
  bandId: string | null;
  links: ItemGuestLink[] | null;
  load: (bandId: string, force?: boolean) => Promise<void>;
  has: (scope: GuestItemScope, id: string | undefined) => boolean;
}

let inflight: { bandId: string; promise: Promise<void> } | null = null;

/** The band's live song and setlist links, for those who manage sharing. */
export const useItemGuestLinks = create<ItemLinksState>((set, get) => ({
  bandId: null,
  links: null,
  load: (bandId, force = false) => {
    if (!force && get().bandId === bandId && get().links) return Promise.resolve();
    if (!force && inflight?.bandId === bandId) return inflight.promise;
    const promise = api<{ links: ItemGuestLink[] }>('GET', `/api/bands/${encodeURIComponent(bandId)}/guest-links`)
      .then(({ links }) => set({ bandId, links }))
      .catch((err) => console.warn('Loading guest links failed', err))
      .finally(() => { if (inflight?.promise === promise) inflight = null; });
    inflight = { bandId, promise };
    return promise;
  },
  has: (scope, id) => !!id && !!get().links?.some((l) => itemKey(l.scope, l.id) === itemKey(scope, id)),
}));

/** Load the band's song and setlist links once, when `enabled` (you can manage sharing). */
export function useLoadItemGuestLinks(bandId: string | undefined, enabled: boolean): void {
  const load = useItemGuestLinks((s) => s.load);
  useEffect(() => {
    if (bandId && enabled) void load(bandId);
  }, [bandId, enabled, load]);
}

const what = (scope: GuestItemScope) => (scope === 'song' ? 'this song' : 'this setlist');
const copiedNote = (scope: GuestItemScope) => (scope === 'song'
  ? 'Guest link to this song copied. Anyone with it can play this song and nothing else.'
  : 'Guest link to this setlist copied. Anyone with it can play its songs and nothing else.');

/** Copy the song's or setlist's guest link, making it if there isn't one yet. */
export async function copyItemGuestLink(bandId: string, scope: GuestItemScope, id: string): Promise<void> {
  try {
    const { link } = await api<{ link: { url: string; created: boolean } }>('POST', itemPath(bandId, scope, id), {});
    await navigator.clipboard.writeText(link.url);
    if (link.created) void useItemGuestLinks.getState().load(bandId, true);
    toast(copiedNote(scope));
  } catch (err) {
    toast(`Couldn’t copy the guest link: ${(err as Error).message}`, 'error');
  }
}

/** Replace the song's or setlist's guest link with a new one, and copy it. Asks first. */
export async function resetItemGuestLink(bandId: string, scope: GuestItemScope, id: string): Promise<void> {
  if (!(await confirmDialog({
    title: `Reset the guest link to ${what(scope)}?`,
    message: 'Everyone with the current link loses access. The new link is copied, ready to send.',
    confirmLabel: 'Reset link',
    danger: true,
  }))) return;
  try {
    const { link } = await api<{ link: { url: string } }>('POST', itemPath(bandId, scope, id), { reset: true });
    void useItemGuestLinks.getState().load(bandId, true);
    try {
      await navigator.clipboard.writeText(link.url);
      toast('New guest link copied. The old one no longer works.');
    } catch {
      // After the dialog, some browsers won't let a page write the clipboard.
      toast('Guest link reset. The old one no longer works. Copy guest link to send the new one.');
    }
  } catch (err) {
    toast(`Couldn’t reset the guest link: ${(err as Error).message}`, 'error');
  }
}

/** Turn off the song's or setlist's guest link. Asks first. */
export async function turnOffItemGuestLink(bandId: string, scope: GuestItemScope, id: string, name?: string): Promise<boolean> {
  if (!(await confirmDialog({
    title: `Turn off the guest link to ${name ? `“${name}”` : what(scope)}?`,
    message: 'Everyone using it loses access. Copying the guest link again makes a new one.',
    confirmLabel: 'Turn off',
    danger: true,
  }))) return false;
  try {
    await api('DELETE', itemPath(bandId, scope, id));
    await useItemGuestLinks.getState().load(bandId, true);
    toast('Guest link turned off.');
    return true;
  } catch (err) {
    toast(`Couldn’t turn off the guest link: ${(err as Error).message}`, 'error');
    return false;
  }
}

/** When a guest link runs out, as "Dec 20". Undefined when it doesn't. */
export function guestUntil(guest: GuestAccess | null): string | undefined {
  return guest?.expiresAt ? new Date(guest.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : undefined;
}

/**
 * What this device's links to a band let it play, to finish "lets this
 * device play …": "its songs", "“Song”", or "the “Gig” setlist and “Song”".
 */
export function guestPlays(guests: GuestAccess[]): string {
  if (guests.length === 0 || guests.some((g) => g.scope === 'band')) return 'its songs';
  const names = guests.map((g) => (g.scope === 'setlist' ? `the “${g.target?.name}” setlist` : `“${g.target?.name}”`));
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
