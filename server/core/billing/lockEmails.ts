/**
 * Locked songs (docs: locked-songs-plan): the Owner's emails. One when the
 * band goes over and its songs are scheduled to lock, one 7 days before the
 * lock, and one on the lock date. Each goes once per schedule: `band.lock_notice`
 * holds the last one sent, and clears when the band is back within its allowance.
 */
import { eq } from 'drizzle-orm';
import { db } from '../../db/client';
import * as schema from '../../db/schema';
import { emailLinkOrigin, escapeHtml, htmlEmail, sendEmailLater } from '../email';
import type { LockSchedule } from './allowance';
import { musicLength } from './usage';

type BandRow = typeof schema.band.$inferSelect;
export type LockNotice = 'over' | 'week' | 'locked';

const DAY = 24 * 60 * 60 * 1000;
const longDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/**
 * The notice due now, or null. A lock less than 7 days off skips straight to
 * the 7-day notice; one already come skips to the lock notice.
 */
export function noticeDue(sent: string | null, lockAt: Date | null, now: Date): LockNotice | null {
  if (!lockAt) return null;
  const left = lockAt.getTime() - now.getTime();
  const due: LockNotice = left <= 0 ? 'locked' : left <= 7 * DAY ? 'week' : 'over';
  const order: (string | null)[] = [null, 'over', 'week', 'locked'];
  return order.indexOf(due) > order.indexOf(sent) ? due : null;
}

/** What the band may keep, in words. */
function allowanceWords(s: LockSchedule): string {
  if (s.allowance.source === 'free') return `the Free plan’s ${s.allowance.songs} songs`;
  if (s.allowance.hours !== null) return `${s.allowance.hours} ${s.allowance.hours === 1 ? 'hour' : 'hours'} of music`;
  if (s.allowance.songs !== null) return `${s.allowance.songs} songs`;
  return 'its plan';
}

export function lockEmail(notice: LockNotice, band: Pick<BandRow, 'name' | 'slug'>, s: LockSchedule, lockedCount = 0) {
  const link = `${emailLinkOrigin('https://practiceportal.app')}/${band.slug}/billing`;
  const when = longDate(s.lockAt!);
  const keeps = s.allowance.source === 'free' ? `${s.holdings.songs} songs` : `${musicLength(s.holdings.seconds)} of music`;
  const why = `${band.name} keeps ${keeps}, more than its plan covers (${allowanceWords(s)}).`;
  const choose = 'Choose which songs stay playable on the Plan & Billing page. If you don’t choose, the most recently edited songs that fit stay playable.';
  const fix = 'Adding hours back or deleting songs before then means nothing locks.';
  const until = 'Until then, everyone can still play everything.';

  if (notice === 'locked') {
    const what = lockedCount === 1
      ? `One of ${band.name}’s songs is now locked because it goes past ${allowanceWords(s)}. Nobody can play or change it, but nothing is deleted yet.`
      : `${lockedCount > 1 ? lockedCount : 'Some'} of ${band.name}’s songs are now locked because they go past ${allowanceWords(s)}. Nobody can play or change them, but nothing is deleted yet.`;
    const back = 'Paying for them again unlocks them right away. You can also download any locked song from the Plan & Billing page, one song at a time, or change which songs stay playable once every 30 days.';
    const later = 'Songs that stay locked for 12 months are deleted.';
    return {
      subject: `Some of ${band.name}’s songs are locked`,
      text: `${what} ${back} ${later} Plan & Billing: ${link}`,
      html: htmlEmail([escapeHtml(what), escapeHtml(back), escapeHtml(later)], { label: 'Plan & Billing', url: link }),
    };
  }

  const lead = notice === 'week'
    ? `In 7 days, on ${when}, some of ${band.name}’s songs lock.`
    : `On ${when}, some of ${band.name}’s songs lock.`;
  const locks = 'Nobody can play or change a locked song until the band pays for it again.';
  return {
    subject: notice === 'week' ? `${band.name}’s songs lock in 7 days` : `Some of ${band.name}’s songs lock on ${when}`,
    text: `${lead} ${why} ${locks} ${choose} ${fix} ${until} Plan & Billing: ${link}`,
    html: htmlEmail([
      `<strong>${escapeHtml(lead)}</strong>`,
      escapeHtml(`${why} ${locks}`),
      escapeHtml(choose),
      escapeHtml(`${fix} ${until}`),
    ], { label: 'Choose songs', url: link }),
  };
}

/**
 * Send the notice due for this band's schedule, if any, and record it. A
 * schedule cleared clears the record, so going over again starts afresh.
 */
export async function sendLockNotice(band: BandRow, s: LockSchedule, lockedCount: number, now: Date): Promise<LockNotice | null> {
  if (!s.lockAt) {
    if (band.lockNotice !== null) await db().update(schema.band).set({ lockNotice: null }).where(eq(schema.band.id, band.id));
    return null;
  }
  const due = noticeDue(band.lockNotice, s.lockAt, now);
  if (!due) return null;
  const [owner] = await db().select({ email: schema.appUser.email }).from(schema.appUser)
    .where(eq(schema.appUser.id, band.ownerUserId));
  await db().update(schema.band).set({ lockNotice: due }).where(eq(schema.band.id, band.id));
  if (owner?.email) sendEmailLater({ to: owner.email, ...lockEmail(due, band, s, lockedCount) });
  return due;
}
