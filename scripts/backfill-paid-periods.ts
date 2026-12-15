/**
 * Backfill `band_paid_period` (docs: locked-songs-plan, Phase 1) for usage
 * plans that renewed before the webhook started recording: each live usage
 * subscription's recent paid invoices, through the same `recordPaidPeriod`
 * the webhook uses, so a rerun writes nothing twice.
 *
 *   npx tsx scripts/backfill-paid-periods.ts
 *       Dry run: list what each band's paid invoices billed. Writes nothing.
 *   npx tsx scripts/backfill-paid-periods.ts --write
 *       Record them.
 *
 * Add `--production` to run against the production database (a `neon.tech`
 * DATABASE_URL, which `.env` holds): without it the script refuses. Needs
 * STRIPE_SECRET_KEY for the Stripe account the subscriptions are in.
 */
import dotenv from 'dotenv';
import { eq } from 'drizzle-orm';
import { db } from '../server/db/client';
import * as schema from '../server/db/schema';
import { isLiveUsage } from '../server/core/billing/usage';
import { paidPeriodOf, recordPaidPeriod } from '../server/core/billing/paidPeriods';
import { stripe } from '../server/core/billing/stripe';

dotenv.config({ quiet: true });

/** Enough to cover the last renewal, and the one before for the 6-month grace rule. */
const INVOICES_PER_BAND = 8;

const has = (flag: string) => process.argv.includes(flag);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) fail('DATABASE_URL is not set.');
  if (url.includes('neon.tech') && !has('--production')) {
    fail('Refusing: DATABASE_URL is the production database (Neon, shared with the live site).\n'
      + 'Point DATABASE_URL at a scratch database, or add --production if you mean to read (and with --write, change) real bands.');
  }
  const write = has('--write');
  const subs = await db().select({
    bandId: schema.bandSubscription.bandId, tierId: schema.bandSubscription.tierId,
    status: schema.bandSubscription.status, stripeSubscriptionId: schema.bandSubscription.stripeSubscriptionId,
    slug: schema.band.slug,
  }).from(schema.bandSubscription).innerJoin(schema.band, eq(schema.band.id, schema.bandSubscription.bandId));

  const prices = new Map<string, string | null>();
  const lookupKeyOf = async (id: string) => {
    if (!prices.has(id)) prices.set(id, (await stripe().prices.retrieve(id)).lookup_key ?? null);
    return prices.get(id)!;
  };

  const totals = { bands: 0, found: 0, recorded: 0, exists: 0 };
  for (const s of subs) {
    if (!isLiveUsage(s)) continue;
    totals.bands++;
    const invoices = await stripe().invoices.list({ subscription: s.stripeSubscriptionId!, status: 'paid', limit: INVOICES_PER_BAND });
    for (const inv of invoices.data) {
      const period = await paidPeriodOf(inv, lookupKeyOf);
      if (!period) continue;
      totals.found++;
      const line = `${s.slug}: ${inv.id} billed ${period.hours} h for ${period.periodStart.toISOString().slice(0, 10)} to ${period.periodEnd.toISOString().slice(0, 10)}`;
      if (!write) {
        console.log(`would record ${line}`);
        continue;
      }
      const result = await recordPaidPeriod(inv.id!);
      if (result === 'recorded') totals.recorded++;
      if (result === 'exists') totals.exists++;
      console.log(`${result} ${line}`);
    }
  }
  console.log(`\n${totals.bands} live usage plans, ${totals.found} paid periods found`
    + (write ? `: ${totals.recorded} recorded, ${totals.exists} already there.` : '. Dry run: nothing written; add --write to record them.'));
}

main().then(() => process.exit(0), (err) => fail(String(err?.stack ?? err)));
