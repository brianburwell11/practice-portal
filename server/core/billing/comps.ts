/**
 * Comps (free plans a site admin grants) and the emails about deals ending.
 *
 *   GET  /api/admin/billing                 comps in effect or upcoming, bands on a discount, revenue
 *   POST /api/admin/comps                   { bandId, tierId, months, reason }
 *   POST /api/admin/comps/:compId/extend    { months }
 *   POST /api/admin/comps/:compId/end
 *
 * Site admins only (`platformAdmin`), every change audited. Every comp ends:
 * at most 12 months from now, renewed on purpose, never open-ended.
 */
import { and, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { emailLinkOrigin, escapeHtml, htmlEmail, sendEmailLater } from '../email';
import { HttpError, json } from '../http';
import type { CoreRequest, CoreResponse } from '../types';
import { loadCatalog } from './handlers';
import { isPaidTierId, TIERS, type TierId } from './tiers';

const DAY = 24 * 60 * 60 * 1000;
export const MAX_COMP_MONTHS = 12;

/** `months` calendar months after `from`. */
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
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
    id: schema.bandComp.id, bandId: schema.bandComp.bandId, tierId: schema.bandComp.tierId,
    startsAt: schema.bandComp.startsAt, endsAt: schema.bandComp.endsAt, reason: schema.bandComp.reason,
    band: schema.band.name, slug: schema.band.slug, grantedBy: schema.appUser.email,
  }).from(schema.bandComp)
    .innerJoin(schema.band, eq(schema.band.id, schema.bandComp.bandId))
    .leftJoin(schema.appUser, eq(schema.appUser.id, schema.bandComp.grantedBy))
    .where(and(isNull(schema.bandComp.endedAt), gt(schema.bandComp.endsAt, now), isNull(schema.band.deletedAt)));

  const subs = await db().select({
    bandId: schema.bandSubscription.bandId, tierId: schema.bandSubscription.tierId, status: schema.bandSubscription.status,
    interval: schema.bandSubscription.interval, amountCents: schema.bandSubscription.amountCents,
    discountEndsAt: schema.bandSubscription.discountEndsAt, band: schema.band.name, slug: schema.band.slug,
  }).from(schema.bandSubscription).innerJoin(schema.band, eq(schema.band.id, schema.bandSubscription.bandId));

  // Revenue a month, before and after discounts: list price vs what's charged.
  let prices: Awaited<ReturnType<typeof loadCatalog>> = [];
  try { prices = await loadCatalog(); } catch { /* Stripe down: "before" falls back to "after" */ }
  let before = 0;
  let after = 0;
  for (const s of subs) {
    if (!['active', 'trialing', 'past_due'].includes(s.status)) continue;
    const perMonth = (c: number) => (s.interval === 'year' ? Math.round(c / 12) : c);
    const list = prices.find((p) => p.tierId === s.tierId && p.interval === s.interval)?.amountCents ?? s.amountCents ?? 0;
    before += perMonth(list);
    after += perMonth(s.amountCents ?? list);
  }

  return json({
    comps: comps.map((c) => ({ ...c, tier: TIERS[c.tierId as TierId]?.name ?? `Tier ${c.tierId}` })),
    discounts: subs.filter((s) => s.discountEndsAt && s.discountEndsAt > now && s.status !== 'canceled')
      .map((s) => ({ band: s.band, slug: s.slug, tier: TIERS[s.tierId as TierId]?.name, amountCents: s.amountCents, interval: s.interval, discountEndsAt: s.discountEndsAt })),
    revenue: { beforeDiscountsCents: before, afterDiscountsCents: after },
    tiers: Object.entries(TIERS).filter(([id]) => isPaidTierId(Number(id))).map(([id, t]) => ({ tierId: Number(id), name: t.name })),
  });
}

const GrantBody = z.object({
  bandId: z.string().uuid(),
  tierId: z.number().int(),
  months: z.number().int().min(1).max(MAX_COMP_MONTHS),
  reason: z.string().trim().min(1).max(80),
}).strict();

export async function grantComp(req: CoreRequest): Promise<CoreResponse> {
  const body = GrantBody.parse(req.body);
  if (!isPaidTierId(body.tierId)) throw new HttpError(400, 'Pick a paid tier');
  const [band] = await db().select({ id: schema.band.id }).from(schema.band)
    .where(and(eq(schema.band.id, body.bandId), isNull(schema.band.deletedAt)));
  if (!band) throw new HttpError(404, 'No such band');
  const now = new Date();
  const [open] = await db().select({ id: schema.bandComp.id }).from(schema.bandComp)
    .where(and(eq(schema.bandComp.bandId, band.id), isNull(schema.bandComp.endedAt), gt(schema.bandComp.endsAt, now)));
  if (open) throw new HttpError(409, 'This band already has a comp. Extend or end that one instead.');
  const [comp] = await db().insert(schema.bandComp).values({
    bandId: band.id, tierId: body.tierId, startsAt: now, endsAt: addMonths(now, body.months),
    reason: body.reason, grantedBy: req.actor?.userId,
  }).returning();
  await auditAdmin(req, band.id, 'billing.comp.grant', { compId: comp.id, tierId: body.tierId, months: body.months, reason: body.reason });
  return json({ comp });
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
  return json({ endsAt });
}

export async function endComp(req: CoreRequest): Promise<CoreResponse> {
  const [comp] = await db().select().from(schema.bandComp).where(eq(schema.bandComp.id, req.params.compId));
  if (!comp || comp.endedAt) throw new HttpError(404, 'No such comp');
  await db().update(schema.bandComp).set({ endedAt: new Date() }).where(eq(schema.bandComp.id, comp.id));
  await auditAdmin(req, comp.bandId, 'billing.comp.end', { compId: comp.id });
  return json({ ended: true });
}

// ------------------------------------------------------------------ reminders

/**
 * For the hourly sweep: email the Owner 14 days and 3 days before a comp
 * ends. `comp_notified` records the last one sent, so each goes once.
 */
export async function sendCompReminders(now = Date.now()): Promise<number> {
  const soon = new Date(now + 14 * DAY);
  const rows = await db().select({
    comp: schema.bandComp, band: schema.band.name, slug: schema.band.slug, ownerEmail: schema.appUser.email,
  }).from(schema.bandComp)
    .innerJoin(schema.band, eq(schema.band.id, schema.bandComp.bandId))
    .innerJoin(schema.appUser, eq(schema.appUser.id, schema.band.ownerUserId))
    .where(and(isNull(schema.bandComp.endedAt), gt(schema.bandComp.endsAt, new Date(now)), isNull(schema.band.deletedAt)));
  let sent = 0;
  for (const { comp, band, slug, ownerEmail } of rows) {
    if (comp.endsAt > soon) continue;
    const days = (comp.endsAt.getTime() - now) / DAY;
    const due = days <= 3 ? 3 : 14;
    if (comp.compNotified !== null && comp.compNotified <= due) continue;
    const tier = TIERS[comp.tierId as TierId]?.name ?? 'paid';
    const link = `${emailLinkOrigin('https://practiceportal.app')}/${slug}/billing`;
    const ends = longDate(comp.endsAt);
    sendEmailLater({
      to: ownerEmail,
      subject: `${band}’s free ${tier} plan ends on ${ends}`,
      text: `${band}’s free ${tier} plan ends on ${ends}. After that, the band keeps everything it has and can still play all of it, but adding more needs a plan. Pick one in Plan & Billing: ${link}`,
      html: htmlEmail([
        `<strong>${escapeHtml(band)}</strong>’s free ${escapeHtml(tier)} plan ends on ${escapeHtml(ends)}.`,
        'After that, the band keeps everything it has and can still play all of it, but adding more needs a plan.',
      ], { label: 'Pick a plan', url: link }),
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
  const full = (await loadCatalog()).find((p) => p.tierId === s.tierId && p.interval === s.interval)?.amountCents;
  if (!full) return false;
  const every = s.interval === 'year' ? 'year' : 'month';
  const tier = TIERS[s.tierId as TierId]?.name ?? 'paid';
  const when = longDate(s.currentPeriodEnd);
  const price = `$${(full / 100).toFixed(2)}`;
  const link = `${emailLinkOrigin('https://practiceportal.app')}/${row.slug}/billing`;
  sendEmailLater({
    to: row.ownerEmail,
    subject: `${row.band}’s discount ends, and the plan renews at ${price} a ${every}`,
    text: `${row.band}’s discount ends with this period. On ${when}, its ${tier} plan renews at ${price} a ${every}, plus any sales tax. To change or cancel it before then, open Manage billing: ${link}`,
    html: htmlEmail([
      `<strong>${escapeHtml(row.band)}</strong>’s discount ends with this period.`,
      `On ${escapeHtml(when)}, its ${escapeHtml(tier)} plan renews at ${price} a ${every}, plus any sales tax. To change or cancel it before then, open Manage billing.`,
    ], { label: 'Open Plan & Billing', url: link }),
  });
  return true;
}
