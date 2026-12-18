/**
 * Comps (free plans a site admin grants) and the emails about deals ending.
 *
 *   GET  /api/admin/billing                 the Paid plan's bands and their hours, members' requests for
 *                                           more hours, comps in effect or upcoming, bands on a discount,
 *                                           revenue, lapsed bands scheduled for deletion
 *   POST /api/admin/comps                   { bandId, hours, months, reason }: the Paid plan with this many
 *                                           hours of music, free. A band paying for the Paid plan has its
 *                                           subscription set to end with the period it's paid for
 *   POST /api/admin/comps/:compId/extend    { months }
 *   POST /api/admin/comps/:compId/end
 *
 * Site admins only (`platformAdmin`), every change audited. Every comp ends:
 * at most 12 months from now, renewed on purpose, never open-ended.
 *
 * A comp is the Paid plan, free, with a set number of hours of music: the
 * band can keep up to that much, and the Owner can buy the Paid plan for more.
 * Comps granted before hours (migration 0025) are on a sized tier
 * (Starter, Standard, Pro) and keep its limits until they end.
 */
import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { emailLinkOrigin, escapeHtml, htmlEmail, sendEmailLater } from '../email';
import { HttpError, json } from '../http';
import type { CoreRequest, CoreResponse } from '../types';
import { loadCatalog } from './handlers';
import { freeBandOf } from './entitlements';
import { overFree, scheduledDeletions } from './lapse';
import { FREE_TIER, isPaidTierId, TIERS, USAGE_TIER, type TierId } from './tiers';
import { audioSecondsByBand, rateSentence, USAGE, usagePriceCents, WARN_AT } from './usage';
import { adminHours } from './lifecycle';
import { billingEnabled, stripe } from './stripe';
import { syncSubscription } from './sync';

const DAY = 24 * 60 * 60 * 1000;
export const MAX_COMP_MONTHS = 12;
/** The most hours a comp can give: well past any real band, so the field never gets in the way. */
export const MAX_COMP_HOURS = 100;

/** "free plan with 3 hours of music", or "free Standard plan" for an older comp. */
export function compPlanName(comp: { tierId: number; hours: number | null }): string {
  if (comp.hours !== null) return `free plan with ${comp.hours === 1 ? '1 hour' : `${comp.hours} hours`} of music`;
  return `free ${TIERS[comp.tierId as TierId]?.name ?? 'paid'} plan`;
}

/** `months` calendar months after `from`. */
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

/** Locked songs (docs: locked-songs-plan): a comp changes what the band may play. Loaded late: allowance.ts imports this file. */
async function refreshLocks(bandId: string): Promise<void> {
  const { refreshLocksFor } = await import('./allowance');
  await refreshLocksFor(bandId);
}

const longDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

async function auditAdmin(req: CoreRequest, bandId: string, action: string, diff: Record<string, unknown>): Promise<void> {
  await db().insert(schema.auditLog).values({
    bandId, actorId: req.actor?.userId ?? null, actorKind: 'support', action, target: null, diff,
  });
}

// ------------------------------------------------------------------ admin routes

export async function adminBilling(): Promise<CoreResponse> {
  const now = new Date();
  const comps = await db().select({
    id: schema.bandComp.id, bandId: schema.bandComp.bandId, tierId: schema.bandComp.tierId, hours: schema.bandComp.hours,
    startsAt: schema.bandComp.startsAt, endsAt: schema.bandComp.endsAt, reason: schema.bandComp.reason,
    band: schema.band.name, slug: schema.band.slug, grantedBy: schema.appUser.email,
  }).from(schema.bandComp)
    .innerJoin(schema.band, eq(schema.band.id, schema.bandComp.bandId))
    .leftJoin(schema.appUser, eq(schema.appUser.id, schema.bandComp.grantedBy))
    .where(and(isNull(schema.bandComp.endedAt), gt(schema.bandComp.endsAt, now), isNull(schema.band.deletedAt)));

  const subs = await db().select({ sub: schema.bandSubscription, band: schema.band.name, slug: schema.band.slug })
    .from(schema.bandSubscription).innerJoin(schema.band, eq(schema.band.id, schema.bandSubscription.bandId))
    .where(isNull(schema.band.deletedAt))
    .then((rows) => rows.map((r) => ({ ...r.sub, band: r.band, slug: r.slug })));
  const live = (status: string) => ['active', 'trialing', 'past_due'].includes(status);

  // Revenue a month, before and after discounts: list price vs what's charged.
  // The Paid plan's list price is its hours at the rates, not the catalog's.
  let prices: Awaited<ReturnType<typeof loadCatalog>> = [];
  try { prices = await loadCatalog(); } catch { /* Stripe down: "before" falls back to "after" */ }
  let before = 0;
  let after = 0;
  for (const s of subs) {
    if (!live(s.status)) continue;
    const perMonth = (c: number) => (s.interval === 'year' ? Math.round(c / 12) : c);
    const list = s.tierId === USAGE_TIER
      ? usagePriceCents(s.billedHours ?? 1)
      : prices.find((p) => p.tierId === s.tierId && p.interval === s.interval)?.amountCents ?? s.amountCents ?? 0;
    before += perMonth(list);
    after += perMonth(s.amountCents ?? list);
  }

  // The Paid plan's bands: hours bought, music kept, and what renews.
  const seconds = await audioSecondsByBand();
  const paid = subs.filter((s) => s.tierId === USAGE_TIER && live(s.status)).map((s) => {
    const hours = adminHours(s, seconds.get(s.bandId) ?? 0)!;
    return {
      bandId: s.bandId, band: s.band, slug: s.slug, status: s.status, hours,
      nextChargeCents: s.cancelAtPeriodEnd ? null : s.amountCents ?? usagePriceCents(hours.billed),
      renewsAt: s.currentPeriodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd,
      full: hours.usedSeconds >= hours.limit * 3600,
      near: hours.usedSeconds >= hours.limit * 3600 * WARN_AT,
    };
  }).sort((a, b) => b.hours.usedSeconds / b.hours.limit - a.hours.usedSeconds / a.hours.limit);

  // Members asking an Owner for more hours (the out-of-room dialog), last 30 days.
  const asks = await db().select({
    at: schema.auditLog.at, bandId: schema.auditLog.bandId, diff: schema.auditLog.diff,
    name: schema.appUser.displayName, email: schema.appUser.email,
  }).from(schema.auditLog)
    .leftJoin(schema.appUser, eq(schema.appUser.id, schema.auditLog.actorId))
    .where(and(eq(schema.auditLog.action, 'billing.ask_owner'), gt(schema.auditLog.at, new Date(now.getTime() - 30 * DAY))))
    .orderBy(desc(schema.auditLog.at)).limit(50);
  const askBands = [...new Set(asks.map((a) => a.bandId).filter((id): id is string => !!id))];
  const askBandRows = askBands.length
    ? await db().select({ id: schema.band.id, name: schema.band.name, slug: schema.band.slug }).from(schema.band).where(inArray(schema.band.id, askBands))
    : [];
  const bandOf = new Map(askBandRows.map((b) => [b.id, b]));
  const paidNow = new Map(paid.map((p) => [p.bandId, p]));

  return json({
    paid,
    // Totals across the Paid plan.
    hoursSold: paid.reduce((n, p) => n + p.hours.billed, 0),
    hoursKeptSeconds: paid.reduce((n, p) => n + p.hours.usedSeconds, 0),
    rates: {
      baseCents: USAGE.baseCents, includedHours: USAGE.includedHours, perHourCents: USAGE.perHourCents,
      breakAtHours: USAGE.breakAtHours, afterCents: USAGE.afterCents, warnAt: WARN_AT, text: rateSentence(),
    },
    requests: asks.map((a) => {
      const b = a.bandId ? bandOf.get(a.bandId) : undefined;
      const p = a.bandId ? paidNow.get(a.bandId) : undefined;
      return {
        at: a.at, band: b?.name ?? 'Deleted band', slug: b?.slug ?? null, who: a.name ?? a.email ?? 'Deleted user', email: a.email,
        // Whether the Owner has made room since: the band is no longer full.
        resolved: p ? !p.full : null,
      };
    }),
    comps: comps.map((c) => ({
      ...c, tier: TIERS[c.tierId as TierId]?.name ?? `Tier ${c.tierId}`,
      usedSeconds: seconds.get(c.bandId) ?? 0,
    })),
    discounts: subs.filter((s) => s.discountEndsAt && s.discountEndsAt > now && s.status !== 'canceled')
      .map((s) => ({
        band: s.band, slug: s.slug, tier: TIERS[s.tierId as TierId]?.name, amountCents: s.amountCents, interval: s.interval,
        discountEndsAt: s.discountEndsAt, hours: s.tierId === USAGE_TIER ? s.billedHours : null,
      })),
    revenue: { beforeDiscountsCents: before, afterDiscountsCents: after },
    deletions: (await scheduledDeletions()).map((d) => ({
      bandId: d.bandId, band: d.band, slug: d.slug, deletesAt: d.deletesAt, lastActiveAt: d.lastActiveAt, over: d.over, notified: d.notified,
    })),
    maxCompHours: MAX_COMP_HOURS,
  });
}

const GrantBody = z.object({
  bandId: z.string().uuid(),
  /** Hours of music on the Paid plan, free. */
  hours: z.number().int().min(1).max(MAX_COMP_HOURS),
  months: z.number().int().min(1).max(MAX_COMP_MONTHS),
  reason: z.string().trim().min(1).max(80),
}).strict();

export async function grantComp(req: CoreRequest): Promise<CoreResponse> {
  const body = GrantBody.parse(req.body);
  const [band] = await db().select({ id: schema.band.id }).from(schema.band)
    .where(and(eq(schema.band.id, body.bandId), isNull(schema.band.deletedAt)));
  if (!band) throw new HttpError(404, 'No such band');
  const now = new Date();
  const [open] = await db().select({ id: schema.bandComp.id }).from(schema.bandComp)
    .where(and(eq(schema.bandComp.bandId, band.id), isNull(schema.bandComp.endedAt), gt(schema.bandComp.endsAt, now)));
  if (open) throw new HttpError(409, 'This band already has a comp. Extend or end that one instead.');
  // A band paying for the Paid plan stops paying: its subscription is set to
  // end with the period it's paid for, and the comp takes over (the band has
  // whichever gives more hours until then). One already ending is left as is.
  const endedSubscription = await endSubscriptionForComp(band.id);
  const [comp] = await db().insert(schema.bandComp).values({
    bandId: band.id, tierId: USAGE_TIER, hours: body.hours, startsAt: now, endsAt: addMonths(now, body.months),
    reason: body.reason, grantedBy: req.actor?.userId,
  }).returning();
  await auditAdmin(req, band.id, 'billing.comp.grant', {
    compId: comp.id, hours: body.hours, months: body.months, reason: body.reason,
    ...(endedSubscription ? { endedSubscription } : {}),
  });
  await refreshLocks(band.id);
  return json({ comp, endedSubscription });
}

/**
 * Set a band's renewing Paid-plan subscription to end at its period end, so a
 * comp replaces it. Returns the subscription's id if it changed one.
 */
async function endSubscriptionForComp(bandId: string): Promise<string | null> {
  const [sub] = await db().select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, bandId));
  if (!sub || sub.tierId !== USAGE_TIER || !['active', 'trialing', 'past_due'].includes(sub.status) || sub.cancelAtPeriodEnd) return null;
  if (!sub.stripeSubscriptionId) return null;
  if (!billingEnabled()) {
    throw new HttpError(409, 'This band pays for the Paid plan, and billing is off here, so its subscription can’t be set to end. Cancel it in Stripe first.');
  }
  await stripe().subscriptions.update(sub.stripeSubscriptionId, { cancel_at_period_end: true });
  await syncSubscription(sub.stripeCustomerId);
  return sub.stripeSubscriptionId;
}

const HoursBody = z.object({ hours: z.number().int().min(1).max(MAX_COMP_HOURS) }).strict();

/** `POST /api/admin/comps/:compId/hours` `{ hours }`: change a running comp's hours. */
export async function setCompHours(req: CoreRequest): Promise<CoreResponse> {
  const { hours } = HoursBody.parse(req.body);
  const [comp] = await db().select().from(schema.bandComp).where(eq(schema.bandComp.id, req.params.compId));
  if (!comp || comp.endedAt || comp.endsAt <= new Date()) throw new HttpError(404, 'No such comp');
  // An older sized-tier comp moves onto the Paid plan with these hours.
  await db().update(schema.bandComp).set({ hours, tierId: USAGE_TIER }).where(eq(schema.bandComp.id, comp.id));
  await auditAdmin(req, comp.bandId, 'billing.comp.hours', { compId: comp.id, from: comp.hours, to: hours, tierId: comp.tierId });
  await refreshLocks(comp.bandId);
  return json({ hours });
}

const ExtendBody = z.object({ months: z.number().int().min(1).max(MAX_COMP_MONTHS) }).strict();

export async function extendComp(req: CoreRequest): Promise<CoreResponse> {
  const { months } = ExtendBody.parse(req.body);
  const now = new Date();
  const [comp] = await db().select().from(schema.bandComp).where(eq(schema.bandComp.id, req.params.compId));
  if (!comp || comp.endedAt) throw new HttpError(404, 'No such comp');
  const from = comp.endsAt > now ? comp.endsAt : now;
  const endsAt = addMonths(from, months);
  if (endsAt > addMonths(now, MAX_COMP_MONTHS)) {
    throw new HttpError(400, `A comp can run at most ${MAX_COMP_MONTHS} months from today. Extend it again nearer the time.`);
  }
  // A fresh end date gets fresh reminders.
  await db().update(schema.bandComp).set({ endsAt, compNotified: null }).where(eq(schema.bandComp.id, comp.id));
  await auditAdmin(req, comp.bandId, 'billing.comp.extend', { compId: comp.id, months, endsAt });
  await refreshLocks(comp.bandId);
  return json({ endsAt });
}

export async function endComp(req: CoreRequest): Promise<CoreResponse> {
  const [comp] = await db().select().from(schema.bandComp).where(eq(schema.bandComp.id, req.params.compId));
  if (!comp || comp.endedAt) throw new HttpError(404, 'No such comp');
  await db().update(schema.bandComp).set({ endedAt: new Date() }).where(eq(schema.bandComp.id, comp.id));
  await auditAdmin(req, comp.bandId, 'billing.comp.end', { compId: comp.id });
  await refreshLocks(comp.bandId);
  return json({ ended: true });
}

// ------------------------------------------------------------------ reminders

/**
 * What happens to a band when its comp ends, in a sentence or two for the
 * reminder: its paid plan carries on, it moves to Free with room to add, or
 * it keeps everything but needs a plan to add more (over the Free limits, or
 * the Owner's Free Band Portal is another band).
 */
export async function afterCompEnds(band: { id: string; ownerUserId: string; storageBytes: number }, now = Date.now()):
  Promise<{ outcome: 'paid' | 'free' | 'over' | 'slotTaken'; lines: string[]; button: string }> {
  const [sub] = await db().select().from(schema.bandSubscription).where(eq(schema.bandSubscription.bandId, band.id));
  if (sub && ['active', 'trialing'].includes(sub.status) && isPaidTierId(sub.tierId)) {
    const tier = TIERS[sub.tierId as TierId].name;
    return { outcome: 'paid', lines: [`After that, its paid ${tier} plan carries on, so nothing changes.`], button: 'Open Plan & billing' };
  }
  const free = TIERS[FREE_TIER];
  const freeMb = Math.round(free.storageBytes / (1024 * 1024));
  const { over, songs, members } = await overFree(band);
  if (over.length) {
    const holds = [
      over.includes('songs') ? `${songs} songs, and the Free plan holds ${free.songs}` : null,
      over.includes('members') ? `${members} members, and the Free plan holds ${free.members}` : null,
      over.includes('storage') ? `more audio than the Free plan’s ${freeMb} MB` : null,
    ].filter(Boolean).join('; it has ');
    return {
      outcome: 'over',
      lines: [
        `After that, the band keeps everything it has and can still play all of it. It has ${holds}, so adding more needs a plan.`,
        'Pick one in Plan & billing, or bring the band back within the Free limits.',
      ],
      button: 'Pick a plan',
    };
  }
  const slot = await freeBandOf(band.ownerUserId, now);
  if (slot && slot !== band.id) {
    const [other] = await db().select({ name: schema.band.name }).from(schema.band).where(eq(schema.band.id, slot));
    return {
      outcome: 'slotTaken',
      lines: [
        `After that, the band keeps everything it has and can still play all of it, but adding more needs a plan, because your Free Band Portal is ${other?.name ?? 'another band'}.`,
        'Pick a plan in Plan & billing, or make this band your Free Band Portal instead.',
      ],
      button: 'Pick a plan',
    };
  }
  return {
    outcome: 'free',
    lines: [
      `After that, it moves to the Free plan as your Free Band Portal. It keeps everything, and can keep adding up to ${free.songs} songs, ${free.members} members and ${freeMb} MB of audio.`,
      'For more room, pick a plan in Plan & billing.',
    ],
    button: 'Open Plan & billing',
  };
}

/**
 * For the hourly sweep: email the Owner 14 days and 3 days before a comp
 * ends. `comp_notified` records the last one sent, so each goes once.
 */
export async function sendCompReminders(now = Date.now()): Promise<number> {
  const soon = new Date(now + 14 * DAY);
  const rows = await db().select({
    comp: schema.bandComp, band: schema.band.name, slug: schema.band.slug, ownerEmail: schema.appUser.email,
    ownerUserId: schema.band.ownerUserId, storageBytes: schema.band.storageBytes,
  }).from(schema.bandComp)
    .innerJoin(schema.band, eq(schema.band.id, schema.bandComp.bandId))
    .innerJoin(schema.appUser, eq(schema.appUser.id, schema.band.ownerUserId))
    .where(and(isNull(schema.bandComp.endedAt), gt(schema.bandComp.endsAt, new Date(now)), isNull(schema.band.deletedAt)));
  let sent = 0;
  for (const { comp, band, slug, ownerEmail, ownerUserId, storageBytes } of rows) {
    if (comp.endsAt > soon) continue;
    const days = (comp.endsAt.getTime() - now) / DAY;
    const due = days <= 3 ? 3 : 14;
    if (comp.compNotified !== null && comp.compNotified <= due) continue;
    const tier = compPlanName(comp);
    const link = `${emailLinkOrigin('https://practiceportal.app')}/${slug}/billing`;
    const ends = longDate(comp.endsAt);
    const after = await afterCompEnds({ id: comp.bandId, ownerUserId, storageBytes }, now);
    sendEmailLater({
      to: ownerEmail,
      subject: `${band}’s ${tier} ends on ${ends}`,
      text: `${band}’s ${tier} ends on ${ends}. ${after.lines.join(' ')} ${link}`,
      html: htmlEmail([
        `<strong>${escapeHtml(band)}</strong>’s ${escapeHtml(tier)} ends on ${escapeHtml(ends)}.`,
        ...after.lines.map(escapeHtml),
      ], { label: after.button, url: link }),
    });
    await db().update(schema.bandComp).set({ compNotified: due }).where(eq(schema.bandComp.id, comp.id));
    sent++;
  }
  return sent;
}

/**
 * On `invoice.upcoming`: if the band's discount ends before this renewal,
 * tell the Owner the full price before they're charged it (a deal's later
 * price is a material term under the auto-renewal laws).
 */
export async function sendDealEndingEmail(customerId: string): Promise<boolean> {
  const [row] = await db().select({
    sub: schema.bandSubscription, band: schema.band.name, slug: schema.band.slug, ownerEmail: schema.appUser.email,
  }).from(schema.bandSubscription)
    .innerJoin(schema.band, eq(schema.band.id, schema.bandSubscription.bandId))
    .innerJoin(schema.appUser, eq(schema.appUser.id, schema.band.ownerUserId))
    .where(eq(schema.bandSubscription.stripeCustomerId, customerId));
  const s = row?.sub;
  if (!s?.discountEndsAt || !s.currentPeriodEnd || s.cancelAtPeriodEnd) return false;
  // Ends by this renewal (a day's slack for Stripe's timing).
  if (s.discountEndsAt.getTime() > s.currentPeriodEnd.getTime() + DAY) return false;
  const full = s.tierId === USAGE_TIER
    ? usagePriceCents(s.billedHours ?? 1)
    : (await loadCatalog()).find((p) => p.tierId === s.tierId && p.interval === s.interval)?.amountCents;
  if (!full) return false;
  const every = s.interval === 'year' ? 'year' : 'month';
  const when = longDate(s.currentPeriodEnd);
  const price = `$${(full / 100).toFixed(2)}`;
  const link = `${emailLinkOrigin('https://practiceportal.app')}/${row.slug}/billing`;
  sendEmailLater({
    to: row.ownerEmail,
    subject: `${row.band}’s discount ends, and the plan renews at ${price} a ${every}`,
    text: `${row.band}’s discount ends with this period. On ${when}, its plan renews at ${price} a ${every}, plus any sales tax. To change or cancel it before then, open Manage billing: ${link}`,
    html: htmlEmail([
      `<strong>${escapeHtml(row.band)}</strong>’s discount ends with this period.`,
      `On ${escapeHtml(when)}, its plan renews at ${price} a ${every}, plus any sales tax. To change or cancel it before then, open Manage billing.`,
    ], { label: 'Open Plan & billing', url: link }),
  });
  return true;
}
