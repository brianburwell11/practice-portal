/**
 * The plan tiers: the only place on the server where tier names and limits
 * live. The database stores a tier ID (`tier_id smallint`), never a name, so
 * renaming a tier is a one-line change here and a deploy.
 *
 * IDs are never renumbered or reused; a retired tier keeps its ID so old rows
 * still mean something. Compare tiers by `rank`, never by ID: a tier added
 * later between two others gets the next free ID and a rank between them.
 *
 * Stripe Prices carry `lookup_key`s built from the ID (`tier2_monthly`), so
 * Stripe never sees our names either. See docs: stripe-billing-plan.
 */

const MB = 1024 * 1024;
const GB = 1024 * MB;

export interface Tier {
  name: string;
  rank: number;
  /** Members including the Owner. Paid tiers: the fair-use cap. */
  members: number;
  /** Songs a band can hold, or null for no song limit. */
  songs: number | null;
  storageBytes: number;
  lossless: boolean;
}

export const TIERS = {
  0: { name: 'Free', rank: 0, members: 6, songs: 5, storageBytes: 250 * MB, lossless: false },
  1: { name: 'Starter', rank: 1, members: 50, songs: null, storageBytes: 550 * MB, lossless: false },
  2: { name: 'Standard', rank: 2, members: 50, songs: null, storageBytes: 2 * GB, lossless: false },
  3: { name: 'Pro', rank: 3, members: 50, songs: null, storageBytes: 6 * GB, lossless: true },
} as const satisfies Record<number, Tier>;

export type TierId = keyof typeof TIERS;

export const FREE_TIER: TierId = 0;

export type BillingInterval = 'month' | 'year';

const INTERVAL_KEYS: Record<BillingInterval, string> = { month: 'monthly', year: 'annual' };

export function isTierId(id: unknown): id is TierId {
  return typeof id === 'number' && Object.hasOwn(TIERS, id);
}

/** Tiers a band can buy: every tier but Free. */
export function isPaidTierId(id: unknown): id is Exclude<TierId, 0> {
  return isTierId(id) && id !== FREE_TIER;
}

/** The Stripe Price `lookup_key` for a paid tier and interval: `tier2_monthly`. */
export function lookupKey(tierId: Exclude<TierId, 0>, interval: BillingInterval): string {
  return `tier${tierId}_${INTERVAL_KEYS[interval]}`;
}

/**
 * The tier and interval a Price `lookup_key` names, or null for anything not
 * on the allowlist (a Price made by hand in the dashboard, a typo, Free).
 */
export function parseLookupKey(key: string | null | undefined): { tierId: Exclude<TierId, 0>; interval: BillingInterval } | null {
  const m = /^tier(\d+)_(monthly|annual)$/.exec(key ?? '');
  if (!m) return null;
  const tierId = Number(m[1]);
  if (!isPaidTierId(tierId)) return null;
  return { tierId, interval: m[2] === 'monthly' ? 'month' : 'year' };
}

/** The better of two tiers, by rank. */
export function betterTier(a: TierId, b: TierId): TierId {
  return TIERS[a].rank >= TIERS[b].rank ? a : b;
}
