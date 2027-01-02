/**
 * Postgres schema — the source of truth for band/song/setlist config once
 * Phase 4 imports the R2 JSON. Media stays in R2; rows hold object keys.
 *
 * Drizzle is both the migration generator and the query layer. Run
 * `npm run db:generate` after editing this file, and commit the generated SQL.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Case-insensitive text, for email. Requires the `citext` extension, which
 * the first migration installs.
 */
const citext = customType<{ data: string }>({ dataType: () => 'citext' });

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

// --- Tenancy -----------------------------------------------------------------

/**
 * The Org tier is explicitly out of scope. This table exists only so
 * `band.org_id` can be a real foreign key rather than a loose uuid — it stays
 * empty until a school or a teacher with many ensembles actually shows up.
 */
export const org = pgTable('org', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const appUser = pgTable('app_user', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: citext('email').notNull().unique(),
  displayName: text('display_name'),
  /**
   * Google's stable account id (the ID token's `sub`). Email can change on a
   * Google account; `sub` can't, so it's what sign-in matches on. Null for a
   * user who has never signed in — e.g. the owner created by the R2 import,
   * who is linked by verified email on first sign-in.
   */
  googleSub: text('google_sub').unique(),
  avatarUrl: text('avatar_url'),
  createdAt: createdAt(),
  /** The last time they signed in with Google. Kept here because sessions are deleted on sign-out. */
  lastSignInAt: timestamp('last_sign_in_at', { withTimezone: true }),
  /** Roughly when they last used the site signed in (updated at most hourly, like sessions). */
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  /**
   * The Terms of Service version (`TERMS_VERSION`) they agreed to, and when:
   * set when they sign in from a button shown with the terms notice. Null for
   * accounts from before the notice.
   */
  termsVersion: text('terms_version'),
  termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }),
  /**
   * Their Free Band Portal: the one band they own that may run on the Free
   * plan (docs: stripe-billing-plan). Any other band they own needs a plan.
   * No foreign key (band already points here); `entitlements.ts` treats a
   * slot naming a deleted band, a band they no longer own, or one with a
   * paid plan as empty.
   */
  freeBandId: uuid('free_band_id'),
  /** When they last moved their Free Band Portal to another band. At most once every 30 days. */
  freeBandChangedAt: timestamp('free_band_changed_at', { withTimezone: true }),
  /**
   * When they deleted the account. The row stays, emptied of anything that
   * identifies them, because the audit log and band content point at it.
   */
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

/**
 * A signed-in browser. The cookie holds a random token; only its SHA-256 is
 * stored, so a database leak doesn't hand out live sessions. Expiry is
 * absolute — sliding sessions never end for a device left signed in.
 */
export const session = pgTable('session', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => appUser.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('session_user_idx').on(t.userId),
]);

export interface BandColors {
  /** No longer used or edited; older bands still have one saved. */
  primary?: string;
  accent: string;
  background: string;
  text: string;
}

export const band = pgTable('band', {
  id: uuid('id').primaryKey().defaultRandom(),
  // The cheap hedge: null today, non-null if the Org tier ever lands. Adding
  // it later would be a migration across every table.
  orgId: uuid('org_id').references(() => org.id),
  slug: text('slug').notNull().unique(),
  /**
   * The pre-Postgres band id (`z17zqzxv`, `dev`). Every R2 key for this band
   * starts with it, and media doesn't move, so it outlives the import. Null
   * for bands created after Phase 4.
   */
  legacyId: text('legacy_id').unique(),
  name: text('name').notNull(),
  /** Order in the band picker — `registry.json` order, which the UI shows as-is. */
  position: integer('position').notNull().default(0),
  colors: jsonb('colors').$type<BandColors>().notNull(),
  /** R2 object key, not a public URL — Phase 7 serves it behind a capability check. */
  logoKey: text('logo_key'),
  website: text('website'),
  palette: jsonb('palette').$type<string[]>(),
  visibility: text('visibility').notNull().default('private'),
  ownerUserId: uuid('owner_user_id').notNull().references(() => appUser.id),
  /**
   * Bytes this band keeps in R2, for plan limits. Kept up to date on upload
   * and delete, and corrected whenever something lists the band's R2 objects.
   */
  storageBytes: bigint('storage_bytes', { mode: 'number' }).notNull().default(0),
  /**
   * Roughly when someone in the band (a member or a guest-link holder) last
   * opened it: read its songs, setlists or audio. Written at most hourly by
   * `server/core/billing/activity.ts`. Writes are in `audit_log`; together
   * they're the band's activity for deleting lapsed bands (Decision 4).
   * Existing bands start at the migration, so no band's year began earlier.
   */
  lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
  /**
   * When a lapsed band (no plan, over the Free limits, a year unused) will be
   * deleted, set with the first warning email. Null when it isn't scheduled;
   * activity, a plan, a comp or getting under the limits clear it.
   */
  lapseDeletesAt: timestamp('lapse_deletes_at', { withTimezone: true }),
  /** The days-before-deletion warning last emailed (60, 30, then 7), so the hourly sweep sends each once. */
  lapseNotified: smallint('lapse_notified'),
  /**
   * Locked songs (docs: locked-songs-plan). When the band's allowance (what
   * it was last billed for, a comp, or Free) first fell below the music it
   * keeps. Null while it's within its allowance.
   */
  overSince: timestamp('over_since', { withTimezone: true }),
  /** When the songs over the allowance lock: one billing period after it dropped, or the next renewal without grace. */
  lockAt: timestamp('lock_at', { withTimezone: true }),
  /** When the band's last grace period began. Grace is given once every 6 months. */
  graceUsedAt: timestamp('grace_used_at', { withTimezone: true }),
  /** When the Owner last changed which songs stay playable after a lock. Changes are once every 30 days. */
  picksChangedAt: timestamp('picks_changed_at', { withTimezone: true }),
  /** The last lock email sent for the current schedule: 'over', 'week' (7 days before) or 'locked'. Null when none. */
  lockNotice: text('lock_notice'),
  createdAt: createdAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [
  check('band_visibility_check', sql`${t.visibility} in ('private','public')`),
  index('band_owner_idx').on(t.ownerUserId),
]);

// --- Roles and capabilities --------------------------------------------------
//
// The capability catalog and the role → capability mapping are rows, not code.
// Splitting Contributor into Contributor + Producer later is an insert, not a deploy.

export const capability = pgTable('capability', {
  key: text('key').primaryKey(),
  description: text('description').notNull(),
});

export const role = pgTable('role', {
  key: text('key').primaryKey(),
  label: text('label').notNull(),
  /** Display order in the roster UI, most privileged first. */
  sortOrder: integer('sort_order').notNull(),
  /**
   * Whether this role can appear in `membership.role`. False for `owner`
   * (authoritative home is `band.owner_user_id`) and `guest` (a grant-link
   * actor kind, which has no membership row). Postgres can't express this as
   * a check constraint across tables, so the invite/roster code enforces it.
   */
  membershipEligible: boolean('membership_eligible').notNull().default(true),
});

export const roleCapability = pgTable('role_capability', {
  roleKey: text('role_key').notNull().references(() => role.key, { onDelete: 'cascade' }),
  capabilityKey: text('capability_key').notNull().references(() => capability.key, { onDelete: 'cascade' }),
}, (t) => [
  primaryKey({ columns: [t.roleKey, t.capabilityKey] }),
]);

export const membership = pgTable('membership', {
  userId: uuid('user_id').notNull().references(() => appUser.id, { onDelete: 'cascade' }),
  bandId: uuid('band_id').notNull().references(() => band.id, { onDelete: 'cascade' }),
  role: text('role').notNull().references(() => role.key),
  joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.bandId] }),
  index('membership_band_idx').on(t.bandId),
]);

// --- Content -----------------------------------------------------------------

/**
 * Songs belong to the BAND, never to the uploader. `uploadedBy` is attribution
 * only. This is the Shared-Drive lesson: if content belongs to a person, it
 * leaves when they do.
 */
export const song = pgTable('song', {
  id: uuid('id').primaryKey().defaultRandom(),
  bandId: uuid('band_id').notNull().references(() => band.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  artist: text('artist').notNull(),
  /** Validated by `songConfigSchema` before it ever reaches this column. */
  config: jsonb('config').notNull(),
  /** `lyricsDataSchema`. Null when the song has no lyrics file. */
  lyrics: jsonb('lyrics'),
  /** `chordsDataSchema`. Null when the song has no chords file. */
  chords: jsonb('chords'),
  /**
   * `notesDataSchema` — the band's timestamp notes, written by admins.
   * Personal notes are a different thing and live in `user_song_state`.
   */
  notes: jsonb('notes'),
  /**
   * Revisions of `config`, `lyrics` and `chords`, bumped on every write of
   * that document. A save based on an older revision gets a 409, so two
   * editors (or an offline edit) can't silently overwrite each other.
   */
  configRev: integer('config_rev').notNull().default(1),
  lyricsRev: integer('lyrics_rev').notNull().default(1),
  chordsRev: integer('chords_rev').notNull().default(1),
  /**
   * R2 prefix holding this song's audio and score objects, e.g.
   * `dev/songs/8xDKlqH`. Media does not move in Phase 4, so the legacy
   * id-based prefix has to survive as a reference even after a slug rename.
   */
  mediaPrefix: text('media_prefix'),
  uploadedBy: uuid('uploaded_by').references(() => appUser.id),
  /** Picked by the Owner (or by default, the last edited) to stay playable when the band is over its allowance. */
  kept: boolean('kept').notNull().default(false),
  /** When the song locked: no audio until the band pays for it again. Null while playable. */
  lockedAt: timestamp('locked_at', { withTimezone: true }),
  /** A locked song's deletion date, set with the first warning email (60 days ahead at least). Null otherwise. */
  deleteAt: timestamp('delete_at', { withTimezone: true }),
  /** The last deletion warning emailed for it (60, 30, 7 days), or null before the first. */
  deleteNotified: smallint('delete_notified'),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [
  unique('song_band_slug_unique').on(t.bandId, t.slug),
]);

export const setlist = pgTable('setlist', {
  id: uuid('id').primaryKey().defaultRandom(),
  bandId: uuid('band_id').notNull().references(() => band.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  /** Order in the band's setlist menu — `setlists/index.json` order, shown as-is. */
  position: integer('position').notNull().default(0),
  config: jsonb('config').notNull(),
  /** Bumped on every write; see `song.configRev`. */
  rev: integer('rev').notNull().default(1),
  createdAt: createdAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [
  unique('setlist_band_slug_unique').on(t.bandId, t.slug),
]);

/**
 * A band's mixer templates: channel name → gain and pan, applied to a song's
 * mixer by matching names. Postgres only; nothing reads them from R2.
 */
export const mixerTemplate = pgTable('mixer_template', {
  id: uuid('id').primaryKey(),
  bandId: uuid('band_id').notNull().references(() => band.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** The band's default: sets the starting mix of new stems. At most one per band. */
  isDefault: boolean('is_default').notNull().default(false),
  /** `{ stems: [{name, volume, pan}], groups: [{name, volume}] }` */
  config: jsonb('config').notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('mixer_template_band_name_unique').on(t.bandId, sql`lower(${t.name})`),
]);

/**
 * Per-user private layer: personal notes, mixer state, loop points.
 * Always writable by its owner, no capability check.
 */
export const userSongState = pgTable('user_song_state', {
  userId: uuid('user_id').notNull().references(() => appUser.id, { onDelete: 'cascade' }),
  songId: uuid('song_id').notNull().references(() => song.id, { onDelete: 'cascade' }),
  state: jsonb('state').notNull().default({}),
}, (t) => [
  primaryKey({ columns: [t.userId, t.songId] }),
]);

// --- Access ------------------------------------------------------------------

export const invite = pgTable('invite', {
  id: uuid('id').primaryKey().defaultRandom(),
  bandId: uuid('band_id').notNull().references(() => band.id, { onDelete: 'cascade' }),
  /** When set, only a Google account with this verified email can accept. */
  email: citext('email'),
  role: text('role').notNull().references(() => role.key),
  /** Only the hash is stored; the token itself exists solely in the emailed link. */
  tokenHash: text('token_hash').notNull().unique(),
  /** Null: never expires (every invite since 0018). Older invites had 7 days. */
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  acceptedBy: uuid('accepted_by').references(() => appUser.id),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdBy: uuid('created_by').notNull().references(() => appUser.id),
  createdAt: createdAt(),
  /** When the invite was emailed. Null: not emailed (no address, the band's weekly limit, or a blocked address). */
  emailedAt: timestamp('emailed_at', { withTimezone: true }),
}, (t) => [
  index('invite_band_idx').on(t.bandId),
  index('invite_band_emailed_idx').on(t.bandId, t.emailedAt),
]);

/** Addresses that asked never to be emailed again, from the link in an invite email. */
export const emailBlock = pgTable('email_block', {
  email: citext('email').primaryKey(),
  createdAt: createdAt(),
});

/**
 * Background work (Phase 9) — today, transcoding one uploaded stem. The
 * browser uploads the raw file straight to R2 (`uploading`), says so
 * (`queued`), and the in-process worker claims one job at a time with
 * `FOR UPDATE SKIP LOCKED` (`running`), heartbeating `locked_at` as it
 * reports progress, until `done` or, after its retries, `failed`.
 */
export const job = pgTable('job', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  bandId: uuid('band_id').notNull().references(() => band.id, { onDelete: 'cascade' }),
  createdBy: uuid('created_by').references(() => appUser.id, { onDelete: 'set null' }),
  /** What the kind needs — for `transcode_stem`: song, stem id, raw key, original name, normalize. */
  payload: jsonb('payload').notNull(),
  status: text('status').notNull().default('uploading'),
  attempts: integer('attempts').notNull().default(0),
  /** 0–1, while running. */
  progress: real('progress').notNull().default(0),
  error: text('error'),
  /** What it produced — for `transcode_stem`: the `.opus` file name. */
  result: jsonb('result'),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  /** Set when claimed and on every progress write; a stale one means the worker died. */
  lockedAt: timestamp('locked_at', { withTimezone: true }),
  /** When the worker last claimed it: `finished_at - started_at` is the run's machine time (the cost estimate). */
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
}, (t) => [
  check('job_kind_check', sql`${t.kind} in ('transcode_stem')`),
  check('job_status_check', sql`${t.status} in ('uploading','queued','running','done','failed')`),
  index('job_status_idx').on(t.status, t.createdAt),
  index('job_band_idx').on(t.bandId),
]);

/**
 * A signed-in non-member asking to join a Members-only band. The Owner is
 * emailed; an Owner or Manager approves (joins as Member) or declines, and the
 * requester is emailed either way. One pending request per person per band.
 */
export const accessRequest = pgTable('access_request', {
  id: uuid('id').primaryKey().defaultRandom(),
  bandId: uuid('band_id').notNull().references(() => band.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => appUser.id, { onDelete: 'cascade' }),
  /** Optional note to the band, as typed. */
  message: text('message'),
  status: text('status').notNull().default('pending'),
  createdAt: createdAt(),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decidedBy: uuid('decided_by').references(() => appUser.id, { onDelete: 'set null' }),
}, (t) => [
  check('access_request_status_check', sql`${t.status} in ('pending','approved','declined')`),
  index('access_request_band_idx').on(t.bandId),
  uniqueIndex('access_request_one_pending').on(t.bandId, t.userId).where(sql`${t.status} = 'pending'`),
]);

/**
 * Guest access for subs and deps: needs no account, consumes no seat.
 *
 * Phase 10 uses `scope = 'band'`: one "anyone with the link" link per band,
 * read-only, optionally expiring, replaced by Reset and ended by turning it
 * off (`revoked_at`). `scope = 'song'` and `'setlist'` are the same for one
 * song or setlist (`target_id` is its row id): one live link each, no expiry. Owners and Managers can copy it again at any time, so
 * the token is stored as well as its hash; lookups go by the hash.
 *
 * `targetId` is polymorphic on `scope`, so it carries no foreign key.
 */
export const grantLink = pgTable('grant_link', {
  id: uuid('id').primaryKey().defaultRandom(),
  bandId: uuid('band_id').notNull().references(() => band.id, { onDelete: 'cascade' }),
  scope: text('scope').notNull(),
  targetId: uuid('target_id').notNull(),
  capabilities: text('capabilities').array().notNull().default(sql`'{song.read}'`),
  /** The link's secret, kept so the link can be shown again. Revoked links clear it. */
  token: text('token'),
  tokenHash: text('token_hash').notNull().unique(),
  /** Null: no expiry — it lasts until reset or turned off. */
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdBy: uuid('created_by').notNull().references(() => appUser.id),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  check('grant_link_scope_check', sql`${t.scope} in ('band','setlist','song')`),
  index('grant_link_band_idx').on(t.bandId),
  // At most one live band link: Reset revokes the old one in the same transaction.
  uniqueIndex('grant_link_one_live_band_link').on(t.bandId).where(sql`${t.scope} = 'band' and ${t.revokedAt} is null`),
  // And at most one live link per song or setlist: Reset swaps it the same way.
  uniqueIndex('grant_link_one_live_item_link').on(t.scope, t.targetId).where(sql`${t.scope} <> 'band' and ${t.revokedAt} is null`),
]);

export const auditLog = pgTable('audit_log', {
  id: bigserial('id', { mode: 'bigint' }).primaryKey(),
  bandId: uuid('band_id').references(() => band.id, { onDelete: 'set null' }),
  actorId: uuid('actor_id').references(() => appUser.id),
  /** user | grant | system | support */
  actorKind: text('actor_kind').notNull().default('user'),
  /** e.g. 'song.timing.write' */
  action: text('action').notNull(),
  target: text('target'),
  diff: jsonb('diff'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check('audit_log_actor_kind_check', sql`${t.actorKind} in ('user','grant','system','support')`),
  index('audit_log_band_at_idx').on(t.bandId, t.at.desc()),
]);

/**
 * How long the server machine ran, per UTC day, for the cost estimate on
 * /admin (Fly bills per second while a machine runs). Written by
 * `server/core/costs/uptime.ts` on Fly only, so local dev against the shared
 * database doesn't count.
 */
export const machineUptime = pgTable('machine_uptime', {
  day: date('day').notNull(),
  machineId: text('machine_id').notNull(),
  seconds: integer('seconds').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.day, t.machineId] })]);

// --- Billing (docs: stripe-billing-plan) -------------------------------------
//
// Stripe holds the card, the invoices and the truth about every subscription.
// These rows are a cache of it (`band_subscription`, rewritten from a fresh
// Stripe fetch on every event), a dedupe list for webhook deliveries, and the
// record of what each Owner agreed to. No card data, addresses or payloads.

/**
 * One row per band that has ever started checkout. A band with no row is on
 * Free (tier 0). Written only by `server/core/billing/sync.ts`.
 */
export const bandSubscription = pgTable('band_subscription', {
  // Goes with the band: a band is only deleted once its plan is canceled (`lifecycle.ts`).
  bandId: uuid('band_id').primaryKey().references(() => band.id, { onDelete: 'cascade' }),
  /** One Stripe Customer per band, so the plan stays with the band when ownership moves. */
  stripeCustomerId: text('stripe_customer_id').notNull().unique(),
  stripeSubscriptionId: text('stripe_subscription_id').unique(),
  /** A key of TIERS (`server/core/billing/tiers.ts`), never a name. */
  tierId: smallint('tier_id').notNull().default(0),
  /** Stripe's subscription status, copied as is; 'none' before the first subscription. */
  status: text('status').notNull().default('none'),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  /** When the current discount ends, for "25% off until…". */
  discountEndsAt: timestamp('discount_ends_at', { withTimezone: true }),
  /** What the band pays per period after discounts, for MRR. */
  amountCents: integer('amount_cents'),
  /** 'month' | 'year', from the subscription's Price. */
  interval: text('interval'),
  /**
   * The usage plan's quantity in Stripe: whole hours of music, billed at the
   * next renewal (docs: usage-based-pricing-research). Null on other plans.
   */
  billedHours: smallint('billed_hours'),
  /**
   * The hours of music the Owner chose for the usage plan: what each renewal
   * charges for, and the most the band may keep. Ours, not Stripe's: sync
   * never writes it. Null on other plans.
   */
  planHours: smallint('plan_hours'),
  /**
   * "Grow automatically, up to": the band may keep more than `planHours`, up
   * to this many, and each renewal charges for the hours kept that day (never
   * fewer than `planHours`). Null: no growing, `planHours` is the limit. Ours,
   * not Stripe's.
   */
  hoursCap: smallint('hours_cap'),
  /** The limit, in hours, the Owner was last warned the band is close to. Null once back under. */
  hoursWarnedLimit: smallint('hours_warned_limit'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Webhook event IDs already handled, so a redelivery is a no-op. Swept after 30 days. */
/**
 * What each paid renewal billed (docs: locked-songs-plan): one row per paid
 * invoice that started or renewed the usage plan, written on `invoice.paid`.
 * A band's playable allowance is what it was billed, not what the billing
 * page is set to, so raising hours and lowering them before the renewal
 * gets nothing extra.
 */
export const bandPaidPeriod = pgTable('band_paid_period', {
  id: uuid('id').primaryKey().defaultRandom(),
  bandId: uuid('band_id').notNull().references(() => band.id, { onDelete: 'cascade' }),
  stripeInvoiceId: text('stripe_invoice_id').notNull().unique(),
  periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
  periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
  /** Whole hours of music the invoice billed: the usage line's quantity. */
  hours: smallint('hours').notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('band_paid_period_band_idx').on(t.bandId, t.periodEnd),
]);

export const stripeEvent = pgTable('stripe_event', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('stripe_event_received_idx').on(t.receivedAt)]);

/**
 * Proof of the auto-renewal consent the laws ask for: who agreed, to which
 * plan, at what price, and the exact sentence shown. Kept after the account
 * goes (user_id set null), because it's a record of the agreement.
 */
export const billingConsent = pgTable('billing_consent', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Null once the band is deleted: the record of what was agreed stays. */
  bandId: uuid('band_id').references(() => band.id, { onDelete: 'set null' }),
  userId: uuid('user_id').references(() => appUser.id, { onDelete: 'set null' }),
  tierId: smallint('tier_id').notNull(),
  /** The tier's name as shown then, in case it's renamed later. */
  tierName: text('tier_name').notNull(),
  consentText: text('consent_text').notNull(),
  priceCents: integer('price_cents').notNull(),
  interval: text('interval').notNull(),
  termsVersion: text('terms_version').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check('billing_consent_interval_check', sql`${t.interval} in ('month','year')`),
  index('billing_consent_band_idx').on(t.bandId),
]);

/**
 * A plan we grant for free, with no card and no Stripe: founding bands,
 * partners, testers. A band's limits are the better of its comp and its
 * subscription. Every comp ends (`ends_at` is required, at most 12 months
 * on), and only site admins grant or end one (audited).
 */
export const bandComp = pgTable('band_comp', {
  id: uuid('id').primaryKey().defaultRandom(),
  bandId: uuid('band_id').notNull().references(() => band.id, { onDelete: 'cascade' }),
  /** A key of TIERS, never a name. The Paid plan (4) for every comp since 0025; older ones a sized tier. */
  tierId: smallint('tier_id').notNull(),
  /** Hours of music the comp gives on the Paid plan. Null on the older sized-tier comps. */
  hours: smallint('hours'),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  /** Set when a site admin ends it early. */
  endedAt: timestamp('ended_at', { withTimezone: true }),
  /** Short and internal: 'founding', 'partner', 'tester'. */
  reason: text('reason').notNull(),
  grantedBy: uuid('granted_by').references(() => appUser.id),
  /** The days-before-end reminder last emailed (14, then 3), so the hourly sweep sends each once. */
  compNotified: smallint('comp_notified'),
  createdAt: createdAt(),
}, (t) => [
  check('band_comp_ends_after_start', sql`${t.endsAt} > ${t.startsAt}`),
  index('band_comp_band_idx').on(t.bandId),
]);
