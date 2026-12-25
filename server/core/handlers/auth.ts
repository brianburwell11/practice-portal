import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import { isPlatformAdmin } from '../access';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { clearCookie, setCookie } from '../auth/cookies';
import { beginSignIn, finishSignIn, type GoogleIdentity, type PendingSignIn } from '../auth/google';
import { approveHandoff, claimHandoff, createHandoff, handoffCode } from '../auth/handoff';
import { guestView } from '../auth/guests';
import { VIEW_AS_ROLES } from '../auth/viewAs';
import { createSession, deleteSession, SESSION_COOKIE, SESSION_TTL_SECONDS } from '../auth/sessions';
import { HttpError, json, ok } from '../http';
import type { CoreRequest, CoreResponse } from '../types';
import { TERMS_VERSION } from '../../../src/config/legal';
import { billingEnabled as billingOn } from '../billing/stripe';
import { entitlementsFor, type Entitlement } from '../billing/entitlements';
import { TIERS } from '../billing/tiers';

function planView(ent: Entitlement) {
  return { tierId: ent.tierId, name: TIERS[ent.tierId].name, state: ent.state };
}

const PENDING_COOKIE = 'pp_oauth';
const PENDING_PATH = '/api/auth/google';
const PENDING_TTL_SECONDS = 10 * 60;

/**
 * Only same-site paths: `/x`, never `//evil.com`, `/\evil.com`, or one with a
 * tab or newline in it (browsers drop those, so `/\t/evil.com` is `//evil.com`).
 */
function safeNext(next: string | null): string {
  // eslint-disable-next-line no-control-regex
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\x00-\x1f\x7f]/.test(next)) return '/';
  return next;
}

function redirect(location: string, cookies: string[] = []): CoreResponse {
  return { status: 302, body: null, headers: { Location: location, 'Set-Cookie': cookies } };
}

/** `GET /api/auth/google/start?next=/path` — off to Google's account chooser. */
export async function googleStart(req: CoreRequest): Promise<CoreResponse> {
  const { url, pending } = beginSignIn(req.origin, safeNext(req.query.get('next')));
  if (req.query.get('terms') === '1') pending.agreedTerms = true;
  const value = Buffer.from(JSON.stringify(pending)).toString('base64url');
  return redirect(url, [setCookie(PENDING_COOKIE, value, { maxAge: PENDING_TTL_SECONDS, path: PENDING_PATH })]);
}

/**
 * Find or create the account for a Google identity. Matches on Google's
 * stable `sub` first; failing that, a verified email links an account that
 * has never signed in (the owner the R2 import created, or a future
 * pre-provisioned member) instead of creating a duplicate.
 */
async function upsertUser(g: GoogleIdentity): Promise<string> {
  const profile = { displayName: g.name ?? null, avatarUrl: g.picture ?? null };
  return db().transaction(async (tx) => {
    const [bySub] = await tx.select({ id: schema.appUser.id }).from(schema.appUser)
      .where(eq(schema.appUser.googleSub, g.sub));
    if (bySub) {
      // Follow an email change on the Google side, unless another account holds it.
      const [clash] = await tx.select({ id: schema.appUser.id }).from(schema.appUser)
        .where(and(eq(schema.appUser.email, g.email), ne(schema.appUser.id, bySub.id)));
      await tx.update(schema.appUser).set({ ...profile, ...(clash ? {} : { email: g.email }) })
        .where(eq(schema.appUser.id, bySub.id));
      return bySub.id;
    }

    const [byEmail] = await tx.select({ id: schema.appUser.id, googleSub: schema.appUser.googleSub })
      .from(schema.appUser).where(eq(schema.appUser.email, g.email));
    if (byEmail) {
      if (byEmail.googleSub) {
        // The address belongs to a different Google account than the one we
        // know. Don't silently re-point an existing account at a new identity.
        throw new HttpError(409, `${g.email} is already linked to a different Google account`);
      }
      await tx.update(schema.appUser).set({ ...profile, googleSub: g.sub })
        .where(and(eq(schema.appUser.id, byEmail.id), isNull(schema.appUser.googleSub)));
      return byEmail.id;
    }

    const [created] = await tx.insert(schema.appUser)
      .values({ email: g.email, googleSub: g.sub, ...profile })
      .returning({ id: schema.appUser.id });
    return created.id;
  });
}

/** `GET /api/auth/google/callback` — Google sends the browser back here. */
export async function googleCallback(req: CoreRequest): Promise<CoreResponse> {
  const clearPending = clearCookie(PENDING_COOKIE, PENDING_PATH);
  let pending: PendingSignIn | undefined;
  try {
    pending = JSON.parse(Buffer.from(req.cookies[PENDING_COOKIE] ?? '', 'base64url').toString('utf8')) as PendingSignIn;
  } catch {
    // fall through to the check below
  }
  const fail = (why: string) =>
    redirect(`${safeNext(pending?.next ?? null)}${pending?.next?.includes('?') ? '&' : '?'}signin_error=${encodeURIComponent(why)}`, [clearPending]);

  if (!pending?.state) return fail('Your sign-in expired. Please try again.');
  // The state ties this callback to the browser that started the sign-in.
  if (req.query.get('state') !== pending.state) return fail('Sign-in could not be verified. Please try again.');
  if (req.query.get('error')) return fail(req.query.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'Google sign-in failed.');
  const code = req.query.get('code');
  if (!code) return fail('Google sign-in failed.');

  try {
    const identity = await finishSignIn(req.origin, code, pending);
    const userId = await upsertUser(identity);
    if (pending.agreedTerms) {
      await db().update(schema.appUser).set({ termsVersion: TERMS_VERSION, termsAcceptedAt: new Date() })
        .where(eq(schema.appUser.id, userId));
    }
    // A fresh token every sign-in; end the browser's previous session if it had one.
    if (req.actor) await deleteSession(req.actor.sessionHash);
    const token = await createSession(userId);
    return redirect(safeNext(pending.next), [
      clearPending,
      setCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS }),
    ]);
  } catch (err) {
    console.error('[auth] Google sign-in failed:', err);
    return fail(err instanceof HttpError ? err.message : 'Google sign-in failed.');
  }
}

/** The app's random id and secret: base64url, long enough not to guess. */
const HANDOFF_TOKEN = /^[A-Za-z0-9_-]{22,64}$/;

function handoffBody(body: unknown): { id: string; secret: string } {
  const { id, secret } = (body ?? {}) as { id?: unknown; secret?: unknown };
  if (typeof id !== 'string' || !HANDOFF_TOKEN.test(id) || typeof secret !== 'string' || !HANDOFF_TOKEN.test(secret)) {
    throw new HttpError(400, 'A sign-in needs an id and a secret');
  }
  return { id, secret };
}

/**
 * `POST /api/auth/handoff` `{ id, secret }` — the iPhone home screen app
 * starts a sign-in in another window (auth/handoff.ts). Returns the code to show.
 */
export async function handoffStart(req: CoreRequest): Promise<CoreResponse> {
  const { id, secret } = handoffBody(req.body);
  const code = createHandoff(id, secret);
  if (!code) throw new HttpError(409, 'That sign-in already exists');
  return json({ code });
}

/** `GET /api/auth/handoff/:id` — the code to confirm in the sign-in window. */
export async function handoffGet(req: CoreRequest): Promise<CoreResponse> {
  const code = handoffCode(req.params.id);
  if (!code) throw new HttpError(404, 'This sign-in has expired or was already used. Start again from the app.');
  return json({ code });
}

/** `POST /api/auth/handoff/:id/approve` — the signed-in window confirms the code. */
export async function handoffApprove(req: CoreRequest): Promise<CoreResponse> {
  if (!req.actor) throw new HttpError(401, 'Sign in first');
  if (!approveHandoff(req.params.id, req.actor.userId)) {
    throw new HttpError(404, 'This sign-in has expired or was already used. Start again from the app.');
  }
  return ok();
}

/**
 * `POST /api/auth/handoff/claim` `{ id, secret }` — the app asks whether the
 * window has confirmed yet; once it has, the app gets a session of its own.
 */
export async function handoffClaim(req: CoreRequest): Promise<CoreResponse> {
  const { id, secret } = handoffBody(req.body);
  const result = claimHandoff(id, secret);
  if (!result) throw new HttpError(404, 'This sign-in has expired. Please try again.');
  if (result === 'pending') return json({ status: 'pending' });
  if (req.actor) await deleteSession(req.actor.sessionHash);
  const token = await createSession(result.userId);
  return {
    status: 200,
    body: { status: 'done' },
    headers: { 'Set-Cookie': [setCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS })] },
  };
}

/** `POST /api/auth/logout` */
export async function logout(req: CoreRequest): Promise<CoreResponse> {
  if (req.actor) await deleteSession(req.actor.sessionHash);
  return { ...ok(), headers: { 'Set-Cookie': [clearCookie(SESSION_COOKIE)] } };
}

/**
 * `GET /api/me` — the signed-in user and the bands they belong to, or
 * `{ user: null }`. Band ids are the legacy ids the SPA uses everywhere.
 */
export async function me(req: CoreRequest): Promise<CoreResponse> {
  // Lets the SPA hide the sign-in button on a server without Google configured.
  const signInEnabled = !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  // Guest links this device holds, signed in or not.
  const guest = (req.guests ?? []).map(guestView);
  // Paid plans exist on this server (BILLING=on): the app shows plan links.
  const billingEnabled = billingOn();
  if (!req.actor) return json({ signInEnabled, billingEnabled, user: null, bands: [], guest });
  const { userId } = req.actor;
  const [user] = await db().select({
    id: schema.appUser.id,
    email: schema.appUser.email,
    name: schema.appUser.displayName,
    avatarUrl: schema.appUser.avatarUrl,
  }).from(schema.appUser).where(eq(schema.appUser.id, userId));
  if (!user) throw new HttpError(401, 'Unknown user');

  const bandFields = {
    id: schema.band.legacyId, slug: schema.band.slug, name: schema.band.name,
    uuid: schema.band.id, ownerUserId: schema.band.ownerUserId,
  };
  const owned = await db().select(bandFields).from(schema.band)
    .where(and(eq(schema.band.ownerUserId, userId), isNull(schema.band.deletedAt)));
  const joined = await db().select({ ...bandFields, role: schema.membership.role })
    .from(schema.membership)
    .innerJoin(schema.band, eq(schema.band.id, schema.membership.bandId))
    .where(and(eq(schema.membership.userId, userId), isNull(schema.band.deletedAt)));

  const ownedIds = new Set(owned.map((b) => b.id));
  const bands = [
    ...owned.map((b) => ({ ...b, role: 'owner' })),
    ...joined.filter((b) => !ownedIds.has(b.id)),
  ];

  // Each band's capabilities, from the same role tables the server enforces
  // with, so the UI shows exactly the controls a request would be allowed.
  const roles = [...new Set(bands.map((b) => b.role))];
  const grants = roles.length
    ? await db().select({ role: schema.roleCapability.roleKey, cap: schema.roleCapability.capabilityKey })
      .from(schema.roleCapability).where(inArray(schema.roleCapability.roleKey, roles))
    : [];
  const capsByRole = new Map<string, string[]>();
  for (const g of grants) capsByRole.set(g.role, [...(capsByRole.get(g.role) ?? []), g.cap]);

  // A site admin acts as the Owner in bands they aren't in (support access):
  // the Owner's capabilities, for the app to show the same controls.
  // A site admin can also view a band as any role (viewAs.ts), so they get
  // every such role's capabilities, for the app to show that role's controls.
  const platformAdmin = isPlatformAdmin(req.actor);
  const roleCapabilities: Record<string, string[]> = {};
  if (platformAdmin) {
    const rows = await db().select({ role: schema.roleCapability.roleKey, cap: schema.roleCapability.capabilityKey })
      .from(schema.roleCapability).where(inArray(schema.roleCapability.roleKey, [...VIEW_AS_ROLES]));
    for (const role of VIEW_AS_ROLES) roleCapabilities[role] = [];
    for (const r of rows) roleCapabilities[r.role].push(r.cap);
    for (const caps of Object.values(roleCapabilities)) caps.sort();
  }
  const supportCapabilities = roleCapabilities.owner ?? [];
  // Every band's plan, read together rather than band by band.
  const plans = billingEnabled ? await entitlementsFor(bands.map(({ uuid, ownerUserId }) => ({ id: uuid, ownerUserId }))) : null;

  return json({
    signInEnabled,
    billingEnabled,
    user,
    platformAdmin,
    supportCapabilities,
    ...(platformAdmin ? { roleCapabilities, viewAs: req.actor.viewAs ?? null } : {}),
    bands: bands.map(({ uuid, ...b }) => ({
      ...b,
      ownerUserId: undefined, // read for the plan, not sent
      capabilities: (capsByRole.get(b.role) ?? []).sort(),
      // For display only (the server checks limits itself): the band's plan.
      ...(plans ? { plan: planView(plans.get(uuid)!) } : {}),
    })),
    guest,
  });
}

