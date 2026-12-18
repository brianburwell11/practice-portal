import { create } from 'zustand';
import { clearOfflineCache } from '../offline/offline';
import { allEdits, clearEdits } from '../offline/editStore';
import { confirmDialog } from './dialogStore';
import { useBandStore } from './bandStore';
import { clearScoreEditorScores } from '../utils/scoreEditorStorage';

export type BandRole = 'owner' | 'manager' | 'editor' | 'member';

/** The roles a site admin can view a band as: a member's, or a guest link's. */
export type ViewAsRole = BandRole | 'guest';

/** A site admin previewing a band (legacy id) as another role. */
export interface ViewAs {
  bandId: string;
  role: ViewAsRole;
}

/** Read by the server too (server/core/auth/viewAs.ts), which enforces the role. */
const VIEW_AS_COOKIE = 'pp_view_as';

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface SessionBand {
  /** Legacy band id — the same `id` as `BandConfig.id`. */
  id: string;
  slug: string;
  name: string;
  role: BandRole;
  /** What this role may do here — the server's `role_capability` rows. */
  capabilities: string[];
  /** The band's plan, when paid plans exist on this server. Display only. */
  plan?: { tierId: number; name: string; state: 'paid' | 'grace' | 'comp' | 'free' | 'unpaid' };
}

/**
 * A guest link opened on this device (Phase 10): read access to a band, or
 * to one song or setlist in it (docs: song-setlist-guest-links-plan).
 */
export interface GuestAccess {
  /** `id` is the legacy band id, as in `SessionBand`. */
  band: { id: string; slug: string; name: string };
  /** Null: no expiry. */
  expiresAt: string | null;
  scope: 'band' | 'song' | 'setlist';
  /** What a song or setlist link opens: its `config.id`, slug and title. */
  target?: { id: string; slug: string | null; name: string };
}

interface SessionState {
  /**
   * Whether this deployment has accounts at all. False on static hosts
   * (GitHub Pages has no `/api/me`) and on a server without Google
   * configured; the sign-in UI hides itself either way.
   */
  available: boolean;
  loaded: boolean;
  user: SessionUser | null;
  bands: SessionBand[];
  /** In ADMIN_EMAILS: the /admin dashboard, and the Owner's powers in every band. */
  platformAdmin: boolean;
  /** A site admin's capabilities in bands they aren't in (the Owner's). Empty for everyone else. */
  supportCapabilities: string[];
  /** Site admins only: each role's capabilities, for viewing a band as that role. */
  roleCapabilities: Partial<Record<ViewAsRole, string[]>>;
  /** Site admins only: the band they're viewing as another role, if any. */
  viewAs: ViewAs | null;
  /** View the band as `role`, or as yourself with null. Reloads the page. */
  setViewAs: (bandId: string, role: ViewAsRole | null) => void;
  /** Paid plans exist on this server. Off: no plan or billing links anywhere. */
  billingEnabled: boolean;
  /** Guest links opened on this device, signed in or not. */
  guest: GuestAccess[];
  load: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Forget every guest link on this device. */
  leaveGuest: () => Promise<void>;
  /** Leave a band you're a member of (not one you own). Throws the server's message. */
  leaveBand: (bandId: string) => Promise<void>;
  /** Delete the signed-in account. Throws the server's message (an Owner must hand on their bands first). */
  deleteAccount: () => Promise<void>;
  /** The first guest link this device holds to the band; a band link if there is one. */
  guestIn: (bandId: string | undefined) => GuestAccess | null;
  /** Every guest link this device holds to the band. */
  guestsIn: (bandId: string | undefined) => GuestAccess[];
  roleIn: (bandId: string | undefined) => BandRole | null;
  /** What the signed-in user may do in the band: their role's capabilities, or a site admin's support access. */
  capabilitiesIn: (bandId: string | undefined) => string[] | undefined;
  /**
   * UX only — whether to show a control. The server checks every request
   * itself; hiding a button is never what keeps anyone out.
   */
  can: (bandId: string | undefined, capability: string) => boolean;
}

let inflight: Promise<void> | null = null;

export const useSessionStore = create<SessionState>((set, get) => ({
  available: false,
  loaded: false,
  user: null,
  bands: [],
  platformAdmin: false,
  supportCapabilities: [],
  roleCapabilities: {},
  viewAs: null,
  billingEnabled: false,
  guest: [],

  load: () => {
    inflight ??= fetch('/api/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: {
        signInEnabled?: boolean; user: SessionUser | null; bands: SessionBand[]; platformAdmin?: boolean;
        supportCapabilities?: string[]; guest?: GuestAccess[]; billingEnabled?: boolean;
        roleCapabilities?: Partial<Record<ViewAsRole, string[]>>; viewAs?: ViewAs | null;
      } | null) => {
        set({
          available: !!data?.signInEnabled,
          user: data?.user ?? null,
          bands: data?.bands ?? [],
          platformAdmin: !!data?.platformAdmin,
          supportCapabilities: data?.supportCapabilities ?? [],
          roleCapabilities: data?.roleCapabilities ?? {},
          viewAs: data?.viewAs ?? null,
          billingEnabled: !!data?.billingEnabled,
          guest: data?.guest ?? [],
          loaded: true,
        });
      })
      // No API here (static hosting) — accounts simply don't exist.
      .catch(() => set({ available: false, loaded: true }));
    return inflight;
  },

  signOut: async () => {
    // Edits waiting to sync go too: say so first.
    const waiting = (await allEdits().catch(() => [])).length;
    if (waiting > 0 && !(await confirmDialog({
      title: 'Sign out with changes not synced?',
      message: `${waiting === 1 ? '1 change' : `${waiting} changes`} saved on this device haven’t reached the server yet. Signing out discards ${waiting === 1 ? 'it' : 'them'}.`,
      confirmLabel: 'Sign out and discard',
      danger: true,
    }))) return;
    // Songs kept offline go with the account: this may be a shared device.
    // So do the sheet music editor's copies of the scores opened here.
    await clearOfflineCache();
    await clearEdits().catch(() => undefined);
    await clearScoreEditorScores();
    await fetch('/api/auth/logout', { method: 'POST' });
    // A full load of the home page, so every cached band list and document is
    // refetched as anonymous — and a Members-only band isn't left on screen.
    window.location.assign('/');
  },

  leaveGuest: async () => {
    await fetch('/api/guest', { method: 'DELETE' });
    // A Members-only band reached through the link is no longer readable.
    window.location.assign('/');
  },

  leaveBand: async (bandId) => {
    const userId = get().user?.id;
    if (!userId) return;
    const res = await fetch(`/api/bands/${bandId}/members/${userId}`, { method: 'DELETE' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? 'Couldn’t leave the band');
    }
    // As with signing out: a Members-only band isn't left on screen.
    window.location.assign('/');
  },

  deleteAccount: async () => {
    const res = await fetch('/api/me', { method: 'DELETE' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? 'Couldn’t delete the account');
    }
    window.location.assign('/');
  },

  guestIn: (bandId) => {
    const mine = get().guestsIn(bandId);
    return mine.find((g) => g.scope === 'band') ?? mine[0] ?? null;
  },
  guestsIn: (bandId) => get().guest.filter((g) => g.band.id === bandId),

  setViewAs: (bandId, role) => {
    // A session cookie: viewing as someone else ends with the browser.
    document.cookie = role
      ? `${VIEW_AS_COOKIE}=${encodeURIComponent(`${bandId}:${role}`)}; path=/; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`
      : `${VIEW_AS_COOKIE}=; path=/; max-age=0`;
    // Everything on screen was fetched as the old role: start again.
    window.location.reload();
  },

  roleIn: (bandId) => {
    const { viewAs, bands } = get();
    if (viewAs && viewAs.bandId === bandId) return viewAs.role === 'guest' ? null : viewAs.role;
    return bands.find((b) => b.id === bandId)?.role ?? null;
  },

  capabilitiesIn: (bandId) => {
    const { bands, platformAdmin, supportCapabilities, viewAs, roleCapabilities } = get();
    if (viewAs && viewAs.bandId === bandId) return roleCapabilities[viewAs.role] ?? [];
    const mine = bands.find((b) => b.id === bandId)?.capabilities;
    return mine ?? (platformAdmin && bandId ? supportCapabilities : undefined);
  },

  can: (bandId, capability) => !!get().capabilitiesIn(bandId)?.includes(capability),
}));

/** Whether the signed-in user holds `capability` in the band on screen. UX only. */
export function useCan(capability: string): boolean {
  const bandId = useBandStore((s) => s.currentBand?.id);
  return useSessionStore((s) => s.can(bandId, capability));
}

/**
 * Full-page hop to Google; comes back to `next` (defaults to here). `agreeing`
 * marks a button shown with the terms notice (`AgreeNotice`): signing in from
 * it records that the user agreed to the current terms.
 */
export function signInHref(next = window.location.pathname + window.location.search, agreeing = false): string {
  return `/api/auth/google/start?next=${encodeURIComponent(next)}${agreeing ? '&terms=1' : ''}`;
}

export const ROLE_LABELS: Record<BandRole, string> = {
  owner: 'Owner',
  manager: 'Manager',
  editor: 'Contributor',
  member: 'Member',
};
