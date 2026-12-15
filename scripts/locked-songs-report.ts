/**
 * Locked songs, Phase 6 (docs: locked-songs-plan): what turning it on would
 * do, before it's on. Read only: writes nothing and emails nobody.
 *
 *   npx tsx scripts/locked-songs-report.ts --since 2027-02-01
 *       As of the turn-on date: every band over its allowance, when its
 *       songs would lock and which ones (the default picks), and every band
 *       that becomes due for deletion because fitting the Free plan no
 *       longer saves an unused band.
 *
 * Add `--production` to read the production database (a `neon.tech`
 * DATABASE_URL, which `.env` holds): without it the script refuses.
 */
import dotenv from 'dotenv';
import { isNull } from 'drizzle-orm';
import { db } from '../server/db/client';
import * as schema from '../server/db/schema';

dotenv.config({ quiet: true });

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function parseDay(raw: string | undefined, usage: string): Date {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) fail(usage);
  const d = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) fail(`Not a real date: ${raw}`);
  return d;
}

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '-');
const hours = (s: number) => `${(s / 3600).toFixed(1)} h`;

async function main(): Promise<void> {
  const since = parseDay(arg('--since'), 'Usage: locked-songs-report.ts --since YYYY-MM-DD [--production]\n  --since is the day LOCKED_SONGS turns on.');
  const url = process.env.DATABASE_URL;
  if (!url) fail('DATABASE_URL is not set.');
  if (url.includes('neon.tech') && !process.argv.includes('--production')) {
    fail('Refusing: DATABASE_URL is the production database (Neon). Point it at a scratch database, or add --production to read it.');
  }
  // Compute only: dry-run never writes, and the schedule counts from the turn-on date.
  process.env.LOCKED_SONGS = 'dry-run';
  process.env.LOCKED_SONGS_SINCE = since.toISOString();
  const { lockScheduleFor } = await import('../server/core/billing/allowance');
  const { bandSongs, defaultPicks, targetAllowance } = await import('../server/core/billing/picks');
  const { factsFor } = await import('../server/core/billing/allowance');

  const bands = await db().select().from(schema.band)
    .where(isNull(schema.band.deletedAt));
  const live = bands.filter((b) => b.legacyId);

  console.log(`As of ${day(since)} (LOCKED_SONGS_SINCE). ${live.length} bands.\n`);
  console.log('== Bands over their allowance: songs past it would lock');
  let over = 0;
  let songsLocking = 0;
  for (const b of live) {
    // As it will be the first time it runs: any schedule stored by a test run is ignored.
    const s = await lockScheduleFor({ ...b, overSince: null, lockAt: null, graceUsedAt: null }, since);
    if (!s.lockAt) continue;
    over++;
    const facts = await factsFor(b, since);
    const songs = await bandSongs(b.id);
    const keep = new Set(defaultPicks(targetAllowance(facts), songs));
    const lock = songs.filter((x) => !keep.has(x.id));
    songsLocking += lock.length;
    const allowance = s.allowance.source === 'free' ? `Free, ${s.allowance.songs} songs`
      : s.allowance.hours !== null ? `${s.allowance.source}, ${s.allowance.hours} h` : s.allowance.source;
    console.log(`${b.slug} (${b.name}): keeps ${s.holdings.songs} songs, ${hours(s.holdings.seconds)}; allowance ${allowance}; locks ${day(s.lockAt)}${s.graceUsedAt ? ' (with grace)' : ''}`);
    for (const x of lock) console.log(`    would lock: ${x.title} (${hours(x.seconds)}, edited ${day(x.updatedAt)})`);
  }
  console.log(`${over} band(s), ${songsLocking} song(s) by the default picks.\n`);

  console.log('== Bands newly due for deletion: unused, no paid plan, within the Free limits');
  const { scheduledDeletions } = await import('../server/core/billing/lapse');
  const before = new Set((await scheduledDeletions(since.getTime())).map((d) => d.bandId));
  process.env.LOCKED_SONGS = 'on'; // Read only: scheduledDeletions only reads.
  const after = await scheduledDeletions(since.getTime());
  process.env.LOCKED_SONGS = 'dry-run';
  const newly = after.filter((d) => !before.has(d.bandId));
  for (const d of newly) console.log(`${d.slug} (${d.band}): unused since ${day(d.lastActiveAt)}, would be deleted ${day(d.deletesAt)} after the emails`);
  console.log(`${newly.length} band(s) newly due; ${before.size} already due under today's rule.`);
}

main().then(() => process.exit(0), (err) => {
  console.error(err);
  process.exit(1);
});
