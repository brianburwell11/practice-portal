/**
 * "View as": a site admin previews a band as one of its roles, the way a
 * page admin can view their page as someone else. The SPA sets `pp_view_as`
 * to `<band legacy id>:<role>`; the adapter attaches it to the actor, and
 * `effectiveRole` (can.ts) then answers with that role in that band, so the
 * server refuses what the role couldn't do, not only the UI hiding it.
 *
 * Ignored for everyone who isn't a site admin: anyone can set a cookie.
 */
import { isSiteAdminEmail } from './siteAdmins';
import type { Actor, ViewAs } from '../types';

export const VIEW_AS_COOKIE = 'pp_view_as';

/** The roles a band can be viewed as. Guest is a sub's link: read only. */
export const VIEW_AS_ROLES = ['owner', 'manager', 'editor', 'member', 'guest'] as const;

export function parseViewAs(value: string | undefined): ViewAs | undefined {
  if (!value) return undefined;
  const i = value.lastIndexOf(':');
  if (i <= 0) return undefined;
  const bandId = value.slice(0, i);
  const role = value.slice(i + 1);
  return (VIEW_AS_ROLES as readonly string[]).includes(role) ? { bandId, role } : undefined;
}

/** The actor with its view-as role attached, when it's a site admin's and the cookie is valid. */
export function withViewAs(actor: Actor | undefined, cookies: Record<string, string>): Actor | undefined {
  if (!actor || !isSiteAdminEmail(actor.email)) return actor;
  const viewAs = parseViewAs(cookies[VIEW_AS_COOKIE]);
  return viewAs ? { ...actor, viewAs } : actor;
}
