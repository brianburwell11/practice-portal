/**
 * The notice to existing Owners that paid plans are coming (Decision 1 in
 * docs: stripe-billing-plan): bands here on launch day get 6 months on
 * Standard free, no card, then move to Free and keep everything. The Terms
 * promised this notice before anything costs money; send it at least 30 days
 * before launch.
 *
 *   npx tsx scripts/founding-notice.ts --sample --launch 2027-01-15
 *       Print one sample email (two bands), no database.
 *   npx tsx scripts/founding-notice.ts --launch 2027-01-15
 *       Dry run: list who would be emailed and print each email. Sends nothing.
 *   npx tsx scripts/founding-notice.ts --launch 2027-01-15 --send --to you@example.com
 *       Send only the email for that Owner (to check it in a real inbox).
 *   npx tsx scripts/founding-notice.ts --launch 2027-01-15 --send
 *       Send to every Owner.
 *
 * Add `--production` to any of these to run against the production database
 * (a `neon.tech` DATABASE_URL, which `.env` holds): without it the script
 * refuses, so a forgotten override never reads or emails real people by
 * accident. Dry runs only read.
 *
 * Who gets it: the Owner of every band that isn't deleted, one email per
 * Owner listing all their bands. Addresses on the "Don't email me again" list
 * (`email_block`) are skipped and listed, as every email from the site does.
 * Sending needs RESEND_API_KEY; without it each email is only logged.
 *
 * Every address sent to is appended to `--sent-log` (default
 * founding-notice-sent.log in the current folder), and a rerun skips them, so
 * a run that stops halfway can be started again without emailing anyone twice.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import dotenv from 'dotenv';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../server/db/client';
import * as schema from '../server/db/schema';
import { emailLinkOrigin, emailText, escapeHtml, htmlEmail, isBlocked, sendEmail, type Email } from '../server/core/email';
import { rateSentence, usagePriceCents } from '../server/core/billing/usage';

dotenv.config({ quiet: true });

const FREE_MONTHS = 6;
const COMP_TIER = 'Standard';
const MIN_NOTICE_DAYS = 30;
const SUPPORT = 'support@practiceportal.app';
/** What a typical band (about 50 five-minute songs, so 5 hours) pays on the usage plan. */
const TYPICAL = `$${(usagePriceCents(5) / 100).toFixed(2)}`;

// ------------------------------------------------------------------ the email

export interface NoticeInput {
  to: string;
  name: string | null;
  bands: string[];
  launch: Date;
  site: string;
}

const longDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function addMonths(from: Date, months: number): Date {
  const d = new Date(from);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

/** "A", "A and B", "A, B and C". */
function list(items: string[]): string {
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function noticeEmail({ to, name, bands, launch, site }: NoticeInput): Email {
  const names = bands.map((b) => emailText(b, 'your band'));
  const many = names.length > 1;
  // First name only: "Hi Sam,", not "Hi Sam Jones,".
  const hi = emailText(name).split(' ')[0];
  const starts = longDate(launch);
  const ends = longDate(addMonths(launch, FREE_MONTHS));
  const terms = `${site}/legal/terms`;
  const privacy = `${site}/legal/privacy`;
  const guide = `${site}/help/plans-and-billing`;

  // Each paragraph as [plain text, HTML]; band names are user input, so escaped.
  const own = many
    ? [`You’re getting this because you own ${list(names)} on Practice Portal.`,
      `You’re getting this because you own ${list(names.map((n) => `<strong>${escapeHtml(n)}</strong>`))} on Practice Portal.`]
    : [`You’re getting this because you own ${names[0]} on Practice Portal.`,
      `You’re getting this because you own <strong>${escapeHtml(names[0])}</strong> on Practice Portal.`];
  const yours = many ? 'Your bands get' : 'Your band gets';
  const it = many ? 'each band' : 'your band';
  const aBand = many ? 'a band' : 'your band';
  const yourBand = many ? 'your bands' : 'your band';
  const paras: [string, string][] = [
    [hi ? `Hi ${hi},` : 'Hi,', escapeHtml(hi ? `Hi ${hi},` : 'Hi,')],
    [own[0], own[1]],
    [`Practice Portal is adding paid plans on ${starts}. Here’s what that means for you.`,
      `Practice Portal is adding paid plans on <strong>${starts}</strong>. Here’s what that means for you.`],
    [`${yours} 6 months free. Every band on Practice Portal on ${starts} gets the ${COMP_TIER} plan free until ${ends}: about 4 hours of audio, with your whole band. There’s no card to add and nothing to do.`,
      `<strong>${yours} 6 months free.</strong> Every band on Practice Portal on ${starts} gets the ${COMP_TIER} plan free until <strong>${ends}</strong>: about 4 hours of audio, with your whole band. There’s no card to add and nothing to do.`],
    [`After that, ${it} moves to the Free plan, unless you choose a paid one. The Free plan has room for 6 members, counting you, and 5 songs. Nothing is deleted. If ${aBand} has more than that, everyone can still play everything, but adding more songs or members needs a paid plan.`,
      `After that, ${it} moves to the Free plan, unless you choose a paid one. The Free plan has room for 6 members, counting you, and 5 songs. <strong>Nothing is deleted.</strong> If ${aBand} has more than that, everyone can still play everything, but adding more songs or members needs a paid plan.`],
  ];
  if (many) {
    const p = 'Each account can have one band on the Free plan, called its Free Band Portal. When the free months end, choose which of your bands that is, on its Plan & Billing page. The others will need a paid plan to add anything new. They keep everything, and everyone can still play it.';
    paras.push([p, escapeHtml(p)]);
  }
  const rest = [
    `The paid plan is priced by the hours of music your band keeps: ${rateSentence()}. A typical band with about 50 songs pays ${TYPICAL} a month. It includes your whole band, however many stems your songs have. Prices are in US dollars, plus sales tax where it applies.`,
    `Only you, as the Owner, can choose or pay for a plan. Nobody else in ${yourBand} will ever be charged. We’ll email you again 14 days and 3 days before the free months end.`,
  ];
  for (const p of rest) paras.push([p, escapeHtml(p)]);
  paras.push([
    `We’ve updated our Terms of Service (${terms}) and Privacy Policy (${privacy}) to cover paid plans, including renewals, canceling and refunds. The help guide explains it all: ${guide}`,
    `We’ve updated our <a href="${escapeHtml(terms)}" style="color:#2563eb">Terms of Service</a> and <a href="${escapeHtml(privacy)}" style="color:#2563eb">Privacy Policy</a> to cover paid plans, including renewals, canceling and refunds. The help guide explains it all.`,
  ]);
  paras.push(['Questions? Just reply to this email.', 'Questions? Just reply to this email.']);
  paras.push(['Thanks for being one of our first bands.', 'Thanks for being one of our first bands.']);

  return {
    to,
    replyTo: SUPPORT,
    subject: many
      ? `Paid plans are coming to Practice Portal, and your bands get 6 months free`
      : `Paid plans are coming to Practice Portal, and ${names[0]} gets 6 months free`,
    text: `${paras.map(([t]) => t).join('\n\n')}\n\nPractice Portal`,
    html: htmlEmail(paras.map(([, h]) => h), { label: 'Read about plans and billing', url: guide }),
  };
}

// ------------------------------------------------------------------ running it

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}
const has = (flag: string) => process.argv.includes(flag);

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function parseLaunch(): Date {
  const raw = arg('--launch');
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    fail('Usage: founding-notice.ts --launch YYYY-MM-DD [--sample] [--send] [--to <email>] [--production] [--sent-log <file>]\n'
      + '  --launch is the day paid plans start (required).');
  }
  const d = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) fail(`Not a real date: ${raw}`);
  return d;
}

function printEmail(e: Email): void {
  console.log(`To: ${e.to}\nReply-To: ${e.replyTo}\nSubject: ${e.subject}\n\n${e.text}\n${'-'.repeat(72)}`);
}

async function main(): Promise<void> {
  const launch = parseLaunch();
  const site = emailLinkOrigin('https://practiceportal.app');

  if (has('--sample')) {
    printEmail(noticeEmail({ to: 'owner@example.com', name: 'Sam', bands: ['The Regulars', 'Sunday Choir'], launch, site }));
    printEmail(noticeEmail({ to: 'owner@example.com', name: null, bands: ['The Regulars'], launch, site }));
    return;
  }

  const send = has('--send');
  const only = arg('--to')?.toLowerCase();
  const url = process.env.DATABASE_URL;
  if (!url) fail('DATABASE_URL is not set.');
  if (url.includes('neon.tech') && !has('--production')) {
    fail('Refusing: DATABASE_URL is the production database (Neon, shared with the live site).\n'
      + 'Point DATABASE_URL at a scratch database, or add --production if you mean to read (and with --send, email) real Owners.');
  }
  const daysAhead = (launch.getTime() - Date.now()) / 86_400_000;
  if (daysAhead < MIN_NOTICE_DAYS) {
    const msg = `The launch date is ${Math.floor(daysAhead)} days away; Owners must get at least ${MIN_NOTICE_DAYS} days' notice.`;
    if (send) fail(`Refusing to send. ${msg}`);
    console.warn(`Warning: ${msg}\n`);
  }

  const rows = await db().select({
    email: schema.appUser.email, name: schema.appUser.displayName, band: schema.band.name,
  }).from(schema.band)
    .innerJoin(schema.appUser, eq(schema.appUser.id, schema.band.ownerUserId))
    .where(and(isNull(schema.band.deletedAt), isNull(schema.appUser.deletedAt)))
    .orderBy(schema.appUser.email, schema.band.position, schema.band.name);

  const owners = new Map<string, { name: string | null; bands: string[] }>();
  for (const r of rows) {
    const key = r.email.toLowerCase();
    if (key.endsWith('.invalid')) continue;
    const o = owners.get(key) ?? { name: r.name, bands: [] };
    o.bands.push(r.band);
    owners.set(key, o);
  }

  const logPath = arg('--sent-log') ?? 'founding-notice-sent.log';
  const alreadySent = new Set(existsSync(logPath)
    ? readFileSync(logPath, 'utf8').split('\n').map((l) => l.trim().toLowerCase()).filter(Boolean)
    : []);

  const blocked: string[] = [];
  const skipped: string[] = [];
  const toSend: Email[] = [];
  for (const [email, o] of owners) {
    if (only && email !== only) continue;
    if (alreadySent.has(email)) { skipped.push(email); continue; }
    if (await isBlocked(email)) { blocked.push(email); continue; }
    toSend.push(noticeEmail({ to: email, name: o.name, bands: o.bands, launch, site }));
  }

  console.log(`${send ? 'SENDING' : 'DRY RUN (add --send to send)'}: paid plans start ${longDate(launch)}, free until ${longDate(addMonths(launch, FREE_MONTHS))}.`);
  console.log(`Owners: ${owners.size}. To email: ${toSend.length}. Already sent (${logPath}): ${skipped.length}. Asked not to be emailed: ${blocked.length}.`);
  if (only && !owners.has(only)) console.log(`No Owner with the address ${only}.`);
  for (const b of blocked) console.log(`  not emailing (on the do-not-email list): ${b}`);
  console.log('');

  if (!send) {
    for (const e of toSend) printEmail(e);
    return;
  }
  if (!process.env.RESEND_API_KEY) fail('RESEND_API_KEY is not set, so nothing would actually be sent.');

  let ok = 0;
  for (const e of toSend) {
    if (await sendEmail(e)) {
      appendFileSync(logPath, `${e.to}\n`);
      console.log(`sent  ${e.to}`);
      ok++;
    } else {
      console.log(`FAIL  ${e.to}`);
    }
    // Resend's default limit is a few requests a second.
    await new Promise((r) => setTimeout(r, 600));
  }
  console.log(`\nSent ${ok} of ${toSend.length}.${ok < toSend.length ? ' Run again to retry the rest; sent addresses are skipped.' : ''}`);
}

main().then(() => process.exit(0), (err) => {
  console.error(err);
  process.exit(1);
});
