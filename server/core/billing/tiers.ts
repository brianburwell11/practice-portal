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
 *
 * Usage pricing (docs: usage-based-pricing-research) replaced Starter,
 * Standard and Pro as what's sold: one paid plan, tier 4, priced per hour of
 * music the band keeps (`usage.ts`). Tiers 1 to 3 are retired from sale but
 * keep their IDs and limits, for comps and any old rows.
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
  /**
   * For display only: limits are shown as hours and songs, never GB (our
   * compressed GB look small next to competitors' uncompressed ones). Null
   * where the tier is limited by songs instead (Free).
   */
  hours: number | null;
  /** How many 5-minute songs fit, at `stemsPerSong` mono stems each. */
  songsApprox: number;
  /** The stems per song the tier is sized for. Display only; the limit is bytes. */
  stemsPerSong: number | null;
  /** Offered on the billing page and in Checkout. Retired tiers stay for comps and old rows. */
  forSale: boolean;
}

export const TIERS = {
  0: { name: 'Free', rank: 0, members: 6, songs: 5, storageBytes: 250 * MB, lossless: false, hours: null, songsApprox: 5, stemsPerSong: null, forSale: false },
  1: { name: 'Starter', rank: 1, members: 50, songs: null, storageBytes: 550 * MB, lossless: false, hours: 1.5, songsApprox: 18, stemsPerSong: 12, forSale: false },
  2: { name: 'Standard', rank: 2, members: 50, songs: null, storageBytes: 2 * GB, lossless: false, hours: 4, songsApprox: 48, stemsPerSong: 16, forSale: false },
  3: { name: 'Pro', rank: 3, members: 50, songs: null, storageBytes: 6 * GB, lossless: true, hours: 6, songsApprox: 72, stemsPerSong: 32, forSale: false },
  // Priced per hour of music; no hours limit of its own. Storage is held to a
  // backstop per hour kept (`usageStorageLimit`), so `storageBytes` is unused.
  4: { name: 'Paid', rank: 4, members: 50, songs: null, storageBytes: 0, lossless: false, hours: null, songsApprox: 0, stemsPerSong: null, forSale: true },
} as const satisfies Record<number, Tier>;

export type TierId = keyof typeof TIERS;

export const FREE_TIER: TierId = 0;

/** The usage-priced plan: a base price with 1 hour included, then per hour (`usage.ts`). */
export const USAGE_TIER = 4 as const satisfies TierId;

/** Its one Stripe Price: graduated, monthly, quantity = whole hours of music. */
export const USAGE_LOOKUP_KEY = 'band_hours_monthly';

export type BillingInterval = 'month' | 'year';

const INTERVAL_KEYS: Record<BillingInterval, string> = { month: 'monthly', year: 'annual' };

export function isTierId(id: unknown): id is TierId {
  return typeof id === 'number' && Object.hasOwn(TIERS, id);
}

/** Tiers a band can buy: every tier but Free. */
export function isPaidTierId(id: unknown): id is Exclude<TierId, 0> {
  return isTierId(id) && id !== FREE_TIER;
}

/**
 * The Stripe Price `lookup_key` for a paid tier and interval: `tier2_monthly`.
 * The usage plan is monthly only, under its own key.
 */
export function lookupKey(tierId: Exclude<TierId, 0>, interval: BillingInterval): string {
  if (tierId === USAGE_TIER) return USAGE_LOOKUP_KEY;
  return `tier${tierId}_${INTERVAL_KEYS[interval]}`;
}

/** The billing periods a paid tier is sold in. */
export function intervalsFor(tierId: Exclude<TierId, 0>): BillingInterval[] {
  return tierId === USAGE_TIER ? ['month'] : ['month', 'year'];
}

/**
 * The tier and interval a Price `lookup_key` names, or null for anything not
 * on the allowlist (a Price made by hand in the dashboard, a typo, Free).
 */
export function parseLookupKey(key: string | null | undefined): { tierId: Exclude<TierId, 0>; interval: BillingInterval } | null {
  if (key === USAGE_LOOKUP_KEY) return { tierId: USAGE_TIER, interval: 'month' };
  const m = /^tier(\d+)_(monthly|annual)$/.exec(key ?? '');
  if (!m) return null;
  const tierId = Number(m[1]);
  if (!isPaidTierId(tierId)) return null;
  return { tierId, interval: m[2] === 'monthly' ? 'month' : 'year' };
}

/** Every paid tier on sale, cheapest first. */
export function paidTierIds(): Exclude<TierId, 0>[] {
  return (Object.keys(TIERS).map(Number).filter(isPaidTierId) as Exclude<TierId, 0>[])
    .filter((id) => TIERS[id].forSale)
    .sort((a, b) => TIERS[a].rank - TIERS[b].rank);
}

/**
 * Tiers a site admin can grant as a comp: the sized tiers, retired from sale
 * or not. Never the usage plan, which has no hours limit to give.
 */
export function compTierIds(): Exclude<TierId, 0>[] {
  return (Object.keys(TIERS).map(Number).filter(isPaidTierId) as Exclude<TierId, 0>[])
    .filter((id) => id !== USAGE_TIER)
    .sort((a, b) => TIERS[a].rank - TIERS[b].rank);
}

/** The better of two tiers, by rank. */
export function betterTier(a: TierId, b: TierId): TierId {
  return TIERS[a].rank >= TIERS[b].rank ? a : b;
}
