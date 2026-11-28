---
title: "Paid Plans with Stripe: Subscriptions per Band"
description: "A plan for monthly subscriptions paid by each band's Owner: a Free tier, then paid tiers by members and storage from $5.99, with Stripe holding the card data, verified webhooks, and the consumer-law rules that apply to auto-renewing plans."
pubDate: "Nov 28 2026"
tags: ["server", "billing", "stripe", "security", "legal", "plan"]
---

**Status: plan, not started.** Research done 2026-11-28 (pricing, Stripe docs, consumer law). Nothing here is legal or tax advice; the items marked **verify** need a primary-source check, and ideally an hour with a lawyer, before launch.

## Goals

- A band's **Owner** pays a monthly subscription for the band. Members, Managers, Editors and guests never pay and never see card details.
- Tiers are set by **usage** (members and storage), starting at **$5.99/month**.
- **Card data never touches our servers.** We store a few Stripe IDs and a status, nothing else.
- Every request from Stripe is **signature-checked** before we act on it.
- Signing up, renewing and cancelling follow the auto-renewal laws for where our users live (US/California, EU, UK).

## How the app works today (Nov 28 2026)

Most of the groundwork is already in place:

- **The `band.billing` capability exists** (`src/config/capabilities.ts:21`, "Manage the subscription and payment method"), and only the Owner holds it. Managers don't. Route access is declared per route and checked in `authorizeAccess` (`server/core/access.ts`).
- **The Owner is `band.owner_user_id`**, not a membership row. `transferOwnership` (`server/core/handlers/members.ts:165`) moves it, and the old Owner stays on as a Manager.
- **Per-band usage is already measured** in `server/core/costs/` for the `/admin` cost estimate: songs, people, R2 bytes, emails and transcode seconds. Storage is counted only on demand, by listing a band's R2 objects (`r2StorageBytes`, `server/core/r2.ts:143`).
- **Existing limits:** 3 owned bands per user (`MAX_OWNED_BANDS`), 32 stems and 1 GB per stem per upload call, 10 invite emails a week per band. There's no plan concept anywhere.
- **Routes reserved for this work:** `pricing`, `plans`, `billing`, `checkout`, `subscribe` (`src/config/reservedRoutes.ts:56`).
- **Gaps:**
  - **No raw request body.** `loadBody` (`server/adapters/nodeApi.ts:148`) parses JSON before the handler sees it, so Stripe's signature can't be checked yet.
  - **A public webhook fails `scripts/verify-access.ts`** unless it's added to `PUBLIC_WRITES`.
  - **The Fly machine auto-stops** (`min_machines_running = 0`), so there's no reliable cron. Stripe's request wakes the machine, so syncing has to be driven by events and requests.
  - **The Terms promise notice:** "It's free to use today… If we [introduce paid plans], we'll say so clearly before anything costs you money" (`TermsOfService.tsx:24`).
  - **Users can be 13.** A paying Owner must be an adult.

## What similar tools charge

Checked 2026-11-28. Starred figures come from third-party trackers or couldn't be confirmed.

| Product | Price / month | Unit | Tiers gated on |
|---|---|---|---|
| BandHelper | $4–$12 for 2–20 users; $10–$20 for 21–100. Annual = 10× monthly | Per band | User bracket × features × storage (5/15/50 GB) and max file size |
| BANDZONE | €7.60, or €399 lifetime | Per band, members free | Members (2–32), 8 GB |
| Planning Center Services | Free / $15 / $32 / $69 … $239 | Per org | Team size (5/20/50…) + storage (0.1/2/4… GB) |
| MultiTracks Cloud Pro | $10.99 (500 GB) | Per org | Storage, seats |
| OnSong | $3.99 / $5.99 | Per user | Devices, storage, features |
| Moises Premium | $5.99 ($3.33 annual)* | Per user | Uploads, minutes, quality |
| Band Central (Setlist Helper) | $14.99–$99.99 in-app, billing period unknown* | Per band | Band size, storage |
| Dropbox Plus / Google One 2 TB | $9.99 | Per account | Storage |

What this tells us:

- Small bands typically pay **$5–$15 a month** for a group tool.
- The usual meters are **members in brackets plus storage**. Nobody meters on songs or stems.
- **The Owner pays and members are free** almost everywhere.
- Annual plans are typically **2 months free** (17–20% off).
- A **30-day trial with no card** is the norm for band tools.
- 2 TB of general cloud storage costs about $10, so storage limits should feel generous.

## Proposed tiers

### How much storage a band really uses

Only the transcoded Opus files stay in R2. The originals in `_incoming/` are deleted by the hourly sweep (`server/core/jobs/worker.ts:223`). Stems are Opus at **128 kbps stereo or 64 kbps mono** (`server/core/media/ffmpeg.ts:199`):

| What | Size |
|---|---|
| 1 minute of one mono stem | ~0.48 MB |
| 1 minute of one stereo stem | ~0.96 MB |
| **5-minute song, 8 mono stems (the planning assumption)** | **~19 MB** |
| 5-minute song, 8 stereo stems (worst case) | ~38 MB |
| Sheet music, lyrics, images, notes | well under 1 MB per song |

We plan on **a song being ~19 MB** (5 minutes, 8 mono stems), so about **52 songs fit in 1 GB**. Stereo stems double that. Songs without stems (one stereo mixdown) are about 5 MB each.

**Check this against real bands** on `/admin` (storage per band ÷ songs) before fixing the numbers.

### Tiers

Each tier is sized as **hours of audio at a stem count**, then converted to bytes for enforcement. Mono Opus is ~0.48 MB per stem per minute.

| Tier | Monthly | Annual (2 months free) | Members (incl. Owner) | Sized for | Storage limit | 5-minute songs | Our storage cost at the cap |
|---|---|---|---|---|---|---|---|
| **Free** | $0 | n/a | 10 | 1 h × 8 stems (230 MB) | 250 MB | ~12 | under $0.01 |
| **Starter** | $5.99 | $59.90 | 10 | 3 h × 12 stems (1.04 GB) | 1.1 GB | ~36 | $0.02 |
| **Band** | $9.99 | $99.90 | 20 | 5 h × 16 stems (2.3 GB) | 2.5 GB | ~60 | $0.04 |
| **Professional** | $17.99 | $179.90 | 50 | 10 h × 24 stems (6.9 GB) | 7 GB | ~120 | $0.11, plus lossless (below) |

Stereo stems are twice the size, so a band uploading stereo gets about half the hours.

**How the prices sit in the market:** $5.99 / $9.99 / $17.99 is inside the usual $5–$15 a month small bands pay for a group tool (BandHelper $6–$9 for 6–20 users, BANDZONE about €7.60, Planning Center $15 for 20 people). Our storage limits look far smaller than theirs in GB (BandHelper 5–50 GB, BANDZONE 8 GB), only because our audio is compressed. Hence the rule below.

- **Show limits as hours and songs, never GB.** Competitors quote 5–50 GB of uncompressed files; our compressed GB look small next to them even though they hold the same music.
- **Per hour of audio:** Starter $2.00, Band $2.00, Professional $1.80, each at its tier's stem count. Band also doubles members (10 to 20) and adds 4 stems a song for the same hourly price.
- **Most bands keep at most about 50 songs,** so a typical band lands on Band, which holds ~60. Starter's ~36 suits a new band or a short set.
- **Professional is priced to be the best deal, not just the biggest.** Going from Band to Professional costs 1.8× but gives:

  | | Band | Professional | Ratio |
  |---|---|---|---|
  | Price | $9.99 | $17.99 | 1.8× |
  | Hours of audio | 5 h | 10 h | 2× |
  | Stems per song it's sized for | 16 | 24 | 1.5× |
  | Storage | 2.5 GB | 7 GB | 2.8× |
  | Members | 20 | 50 | 2.5× |
  | Lossless audio and original downloads | no | yes | |

  Every usage ratio is at or above the price ratio, so a band that needs any of it isn't paying a premium for the top tier.
- **Price per GB falls at every step:** Starter $5.45, Band $4.00, Professional $2.57.
- **Free is limited by storage, not a song count.** One rule for every tier is simpler to enforce and explain, and a band of short or mono-only songs gets a few more.
- **Free and Starter allow the same 10 members.** The difference is storage.
- **10 members** covers a typical band plus its regular subs. **20** fits horns or backing vocals plus subs. **50** fits big bands, choirs and school ensembles.
- **Guests (guest links) never count** toward members. That's already the promise in `auth/guests.ts`.
- **Every tier gets every feature except lossless audio,** which is Professional only. Otherwise tiers differ only in usage, which keeps the entitlement code simple.
- **No trial.** The Free tier replaces it: no card, no expiry, nothing converts to a paid plan on its own.
- **A band with no subscription is on Free.** It needs no Stripe customer and no `band_subscription` row.
- **Need more?** Email us. Custom pricing can wait until someone asks.
- **USD only at launch.** EU/UK prices come later as VAT-inclusive Prices (see Decision 2).

### Lossless audio on Professional

**What changes:** today the worker transcodes every stem to Opus and the hourly sweep deletes the original from `_incoming/` (`server/core/jobs/worker.ts:218-226`). For a Professional band, the worker would also keep a **lossless FLAC copy** next to the Opus file, and the player could load it instead.

**Is it audible?** Honestly, rarely. 128 kbps Opus is transparent to most listeners on most gear. The value is for engineers and players who want the exact source, want to download their originals, or are practicing on studio monitors. Sell it as "your original files, kept and playable", not as "better sound".

**Sizes** (FLAC of a 24-bit/48 kHz source; FLAC is usually 50–70% of WAV, so these are estimates):

| | Opus (today) | FLAC | WAV, for comparison |
|---|---|---|---|
| 1 minute, one mono stem | 0.48 MB | ~5 MB | 8.6 MB |
| 5-minute song, 24 mono stems | 58 MB | ~600 MB | 1,037 MB |
| Professional at the cap (10 h × 24 stems) | 6.9 GB | ~72 GB | 124 GB |

Stereo stems double the FLAC and WAV figures.

**What it costs us, per Professional band at the cap:**

| Cost | Today | With lossless | Why |
|---|---|---|---|
| R2 storage | $0.11/mo | ~$1.20/mo (stereo ~$2.25) | $0.015/GB-month |
| R2's free 10 GB | covers all bands today | one full Professional band uses it up | After that every GB is billed, for every band |
| Bandwidth | $0 | $0 | Media is a redirect to a signed R2 URL (`/api/media`); R2 has no egress fees and Fly never carries the bytes |
| R2 read/write operations | cents | cents | Same number of files, just bigger |
| Transcoding (Fly CPU) | ~16 s per 4-min stem | + a few seconds | FLAC encodes much faster than Opus. It needs the same normalization gain applied (`normalizeFilters`) so lossless and Opus play at the same level |
| Worker disk | one stem at a time | same | Already downloads the original to transcode it |
| Upload time | unchanged | unchanged | Bands already upload the originals |

So at $17.99, lossless adds about $1–2.25 a month in storage per full Professional band. **Storage is still not what costs money.** The real costs are on the listener's device and in the code:

- **Download size:** a 24-stem song is ~600 MB instead of 58 MB. Fine on wired or fast Wi-Fi, painful on mobile data.
- **Memory:** `AudioEngine` decodes every stem to PCM, which takes the same RAM whatever the file format. But `pendingStems` (`src/audio/AudioEngine.ts:41`) keeps the fetched files for muted stems; at 10× the size that could crash Safari on iPhone. Lossless mode must drop the fetched file once decoded, or refetch on unmute.
- **Offline cache:** the service worker caches versioned media up to a per-device cap (`sw/sw.ts`). One lossless song could fill it. Lossless files should not be cached offline; offline playback uses Opus.
- **Browser support:** FLAC in `decodeAudioData` works in Chrome, Firefox and Safari 11+ (**verify** on current iOS).

### What it costs us, with R2 fully billed

Every storage figure above already uses R2's paid rate ($0.015/GB-month), as if the free 10 GB didn't exist. Once we're past it, those figures become real bills, and Free bands start costing actual money.

**Per band at the cap:**

| Tier | Price | Storage cost/mo | Left after Stripe and storage |
|---|---|---|---|
| Free (250 MB) | $0 | $0.004 | −$0.004 |
| Starter (1.1 GB) | $5.99 | $0.02 | ~$5.45 |
| Band (2.5 GB) | $9.99 | $0.04 | ~$9.29 |
| Professional (7 GB) | $17.99 | $0.11 | ~$16.93 |
| Professional + lossless, mono (~79 GB) | $17.99 | $1.19 | ~$15.85 |
| Professional + lossless, stereo or the 150 GB cap (~157 GB) | $17.99 | $2.36 | ~$14.68 |

Stripe's share is 2.9% + 30¢ + 0.7% Billing on a US card: ~52¢ on $5.99, ~66¢ on $9.99, ~95¢ on $17.99. Add about 3.5% if Decision 2 is Managed Payments.

**At scale:**
- **1,000 Free bands, all at the cap:** 250 GB, about $3.75 a month in total. Storage isn't a risk even with a generous Free tier.
- **100 full Professional bands with lossless:** 8–16 TB, about $120–$235 a month, against $1,799 in revenue.

**R2 operations** (not in `server/core/costs/pricing.ts` today; rates from Cloudflare's pricing page, **verify** before relying on them):
- **Reads** (each stem a player fetches): $0.36 per million after 10 million free a month. A 10-member band each loading 20 songs a day with 16 stems is ~100,000 reads a month, about 4¢. The offline cache cuts it further. Lossless doesn't change the count, and R2 doesn't charge for bytes downloaded.
- **Writes and listings:** $4.50 per million after 1 million free. Uploads are a few writes per stem. The bigger item is listing: the storage panel and `/admin` count a band's storage by listing every object. Phase 3's stored `storage_bytes` counter replaces that and removes this cost.
- [ ] Add R2 operations to `PRICING` and the `/admin` estimate once billing launches.

**What actually costs money is the server:** the Fly machine (~$6.70 a month), plus Neon once we leave its free plan. Two Starter bands cover the machine. Free bands cost us transcode time on that machine, not storage. If Free usage grows, the risk is the job queue slowing for everyone, which the [Noisy Neighbours plan](/docs/noisy-neighbour-plan/) covers, not the R2 bill.

**Rules:**
- [ ] **A per-listener "Play lossless" toggle**, off by default, remembered on the device, and **ignored on mobile data** where the browser can tell. The Opus file always exists and is the fallback.
- [ ] **Only for lossless sources.** WAV, AIFF and FLAC uploads get a FLAC copy. MP3, M4A and Ogg uploads don't; re-encoding lossy audio as FLAC only makes it bigger. The stem shows "Original was MP3".
- [ ] **Only for uploads made while on Professional.** Earlier originals are already deleted; to get lossless for an old song, upload it again. Say this clearly on the upgrade page.
- [ ] **Lossless copies don't count toward the hours limit.** They're tracked separately (`band.lossless_bytes`) with a safety cap of 150 GB, just above the 10-hour, 24-stem stereo worst case (~144 GB).
- [ ] **"Download original"** for Owners, Managers and Editors. It's cheap once the file is kept, and it's the most useful part for many bands.
- [ ] **If the band leaves Professional,** lossless copies are kept for 30 days (in case of a lapsed card), then deleted. Opus copies stay, so nothing stops playing. Warn the Owner by email at 30 and 7 days, and say this in the Terms.
- [ ] **Alignment and tempo tools** (`AlignSongPage`, SoundTouch) keep working on whichever file is loaded. Check that stem offsets measured on Opus still line up on FLAC: Opus adds encoder delay (pre-skip), which ffmpeg normally trims, so they should match. **Verify** with a click track.

## Architecture

```
Owner clicks "Choose plan"
  → POST /api/bands/:bandId/billing/checkout   (band.billing; server picks the price)
  → 303 to checkout.stripe.com                 (Stripe-hosted: card, 3DS, tax address)
  → back to /:band/billing?session_id=…        (page calls /billing/sync once)

Stripe → POST /api/stripe/webhook
  → verify Stripe-Signature over the raw bytes (5 min tolerance)
  → insert event.id into stripe_event (already there? → 200, done)
  → re-fetch the Subscription from Stripe, upsert band_subscription
  → 200

Owner clicks "Manage billing" → POST /billing/portal → 303 to Stripe Customer Portal
  (change card, switch tier, cancel, invoices: all on Stripe's pages)
```

### Hosted Checkout + Customer Portal, nothing embedded

- **Stripe Checkout (redirect)** keeps us at **PCI SAQ A**, the smallest scope. No Stripe script runs on our pages, so the CSP, `Permissions-Policy: payment=()` and the service worker stay as they are.
- **Elements is ruled out:** it would add `js.stripe.com` to our pages and widen our scope.
- **Payment Links are ruled out:** they can't reliably tie a payment to a logged-in band.
- **The Customer Portal** handles card updates, invoices, switching tiers and **cancellation**. Cancelling online with no barriers is exactly what California's law and ROSCA require, so we don't build our own cancel flow.

### What we store, and only this

**`band_subscription`**, one row per band that has ever started checkout:

| Column | Why |
|---|---|
| `band_id` (PK, FK) | Which band |
| `stripe_customer_id` (unique) | One Stripe Customer **per band**, not per user, so the subscription stays with the band when ownership changes |
| `stripe_subscription_id` (unique, nullable) | The live subscription |
| `tier` | Our key (`starter`/`band`/`professional`), mapped from the Price's `lookup_key` |
| `status` | Stripe's status, copied as is |
| `current_period_end` | For "renews on…" and the grace period |
| `cancel_at_period_end` | For "ends on…" |
| `discount_ends_at` | For "25% off until…" (see Discounts and deals) |
| `amount_cents` | What the band pays per period after discounts, for MRR |
| `updated_at` | |

- **We don't store** card brand, last 4, expiry, billing address, name, invoices, or event payloads. The Portal shows all of that from Stripe.
- **The Stripe Customer gets only** the Owner's email (needed for receipts) and `metadata.band_id`. No band name.

**`stripe_event`** (`id` PK, `type`, `received_at`) is only for dedupe. Rows are deleted after 30 days, which is how long Stripe keeps them too.

**`billing_consent`** (`band_id`, `user_id`, `tier`, `price_cents`, `interval`, `terms_version`, `at`) records the consent the auto-renewal laws need us to prove. No IP address: user, time and the terms shown are enough. It's kept for 3 years after the subscription ends (**verify** California's retention rule), and it survives account deletion with `user_id` set to null.

### Stripe is the source of truth

- Our table is a **cache**. On every subscription or invoice event we **fetch the Subscription from Stripe and overwrite the row**, instead of applying the event's fields. That makes out-of-order and duplicate events harmless.
- **Sync also runs** when the Owner returns from Checkout or the Portal, and when anyone loads the billing page.
- **Stale rows:** if a row says `active` but `current_period_end` is more than a day old, the next request that checks limits re-fetches. That covers events lost while the machine was stopped, without a cron.
- **Simplest choice:** we sync inside the webhook request, not on the job queue. One API call takes about 300 ms. If Stripe is slow or down we return 500 and Stripe retries for up to 3 days. The `job` table's `kind` check only allows `transcode_stem`, and adding a kind isn't worth it at this size.

### Webhook security

- [ ] **Raw body:** add `body: 'raw'` to `RouteDef`. `readBody` (`nodeRequest.ts:18`) already returns the exact bytes, so the change is to hand them over unparsed. Cap the body at 1 MB.
- [ ] **Verify the signature** with `stripe.webhooks.constructEvent(raw, header, STRIPE_WEBHOOK_SECRET)` at the default 5-minute tolerance, **never 0**.
  - Reject with 400 and an empty body, and log only `event.id` / the reason.
  - Never parse the JSON before verification succeeds.
- [ ] **Never trust the payload:** use only `event.id`, `event.type` and the object ID, then re-fetch from the API with our key. A forged-but-signed or replayed event can't set a status we didn't fetch.
- [ ] **Match band by `stripe_customer_id`**, not by metadata. If `metadata.band_id` disagrees, log it, alert and do nothing.
- [ ] **Its own rate-limit bucket** so the general "writes" limit (300/15 min per IP) can't drop Stripe's retries. Signature failures count toward a strict per-IP limit.
- [ ] **Route setup:**
  - `access: 'public'`, `writes: 'documents'`.
  - Add the route to `PUBLIC_WRITES` in `scripts/verify-access.ts`, with a comment saying the signature is its authentication.
  - The Origin/CSRF check doesn't apply because Stripe sends no session cookie. Confirm it's never sent one.
- [ ] **Secret rotation:** Stripe's "Roll secret" keeps the old secret valid for up to 7 days. Support a comma-separated `STRIPE_WEBHOOK_SECRET` and try each one.
- [ ] **Pin the API version** in the SDK constructor, and set the webhook endpoint to the same version. Current is `2026-11-18.endive`; pin whatever is current when we build.
- [ ] **No IP allowlist.** The signature is the control, and Stripe's IP list changes. Revisit if we see abuse.

Events to subscribe to (nothing else):

`checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.upcoming`, `customer.discount.created`, `customer.discount.updated`, `customer.discount.deleted`, `charge.dispute.created`.

Stripe now recommends **thin events** for new endpoints. They're verified the same way and fit the "re-fetch everything" pattern. Use them if `stripe-node` supports `parseEventNotification` cleanly when we build; the design above works either way.

### Checkout session hardening

- [ ] The client sends **only** `{ tier, interval }`. The server maps it to an allowlisted Price by `lookup_key`. **No amounts or Price IDs from the client.**
- [ ] Only for `band.billing` (the Owner, or a site admin).
  - Refuse if the band already has a subscription in a live status (`active`, `past_due`, `incomplete`). Those go to the Portal instead.
  - Refuse if the band is soft-deleted.
- [ ] **Pass to Stripe:**
  - The band's own `customer`, created on the first checkout.
  - `client_reference_id = band_id` and `subscription_data.metadata.band_id`.
  - `success_url` / `cancel_url` built from `CANONICAL_HOST`, not the request's Host header.
  - `billing_mode: flexible`, and `automatic_tax` (if Decision 2 is Stripe Tax).
- [ ] **Portal sessions** are created only for the requesting Owner's band customer, with a `return_url` from `CANONICAL_HOST`.
- [ ] **Restricted API key (`rk_live_…`), not a secret key.** Write: Checkout Sessions, Customers, Customer Portal sessions. Read: Subscriptions, Prices, Products, Invoices, Events, Coupons, Promotion Codes. Everything else: None (see Discounts and deals for the one optional Write).
  - Stored as a Fly secret.
  - Add an access policy limiting it to Fly's egress IPs if that works with Fly.
  - Separate sandbox keys in local `.env`.
  - Never log keys or full Stripe responses.

## Discounts and deals

Two mechanisms cover every kind of deal. **Stripe discounts** change what a paying band is charged. **Comps** give a band a tier for free, with no Stripe involved.

| Deal | How | Example |
|---|---|---|
| Public promo code | Stripe Coupon + Promotion Code, typed at Checkout | `GIGSEASON`: 25% off for 3 months |
| Deep-link deal | Same, with the code in a link (`/:band/billing?code=GIGSEASON`) | A link in a newsletter or a forum post |
| One-off code | Single-use Promotion Code, optionally locked to one band's Stripe Customer | Making up for an outage, a support favour |
| Discount on an existing subscription | Applied by a site admin from `/admin` (or the Stripe Dashboard) | A band asks for a deal at renewal |
| Group discount | Codes handed out after we check eligibility by email | Schools, nonprofits, music teachers: 30% off forever |
| First month free | 100%-off Coupon, `duration: once` | A launch promotion |
| **Comp** | Our own `band_comp` row: a tier until a date, no card | Founding bands (Decision 1), partners, beta testers, reviewers |
| Annual plans | Already a separate Price ("2 months free"), not a discount | |

### How Stripe discounts work here

- **Coupons hold the deal; Promotion Codes are what people type.**
  - A **Coupon** is percent or amount off, for `once`, `repeating` (N months) or `forever`, optionally limited to some Products.
  - A **Promotion Code** is a customer-facing code on a Coupon, with its own limits: `max_redemptions`, `expires_at`, `first_time_transaction`, or locked to one Customer.
- **Checkout handles the code.** Sessions set `allow_promotion_codes: true`, so Stripe validates whatever the Owner types and shows the discounted total. Our server never parses or checks a code.
- **Deep links:** the billing page passes `?code=` to the checkout route. The server looks it up (`promotionCodes.list({ code, active: true })`) and, if it's live, sends it as `discounts: [{ promotion_code }]` instead of `allow_promotion_codes` (Stripe allows one or the other). An unknown or expired code just opens normal Checkout; we never say why, so the endpoint can't be used to test which codes exist.
- **Switching tiers keeps the discount** unless the Coupon is limited to certain Products. Restrict every Coupon to the paid tier Products it's meant for. **Verify** how the Portal treats a restricted discount on a tier switch, using test clocks.
- **Codes in the Portal:** turn on promotion codes in the Portal settings if Stripe offers it there, so an existing subscriber can add one (**verify**).
- **We store almost nothing new:** `band_subscription` gains `discount_ends_at` (nullable) and `amount_cents` (what the band actually pays each period, after discounts), both copied from Stripe on every sync. Used for the billing page ("25% off until March 3") and MRR on `/admin`. Coupon and code details stay in Stripe.

### Comps (free tiers we grant)

Founding bands, partners and testers shouldn't need a card, so comps live in our database, not in Stripe:

**`band_comp`**: `band_id`, `tier`, `starts_at`, `ends_at` (**required**), `reason` (short text), `granted_by` (site admin user), `created_at`.

- **Entitlements take the better of the two:** a band's limits are the higher of its subscription tier and any comp in effect today.
- **Only site admins can grant or end a comp,** from `/admin`, through a `platformAdmin` route with `writes: 'documents'`, so every grant is in the audit log.
- **Every comp ends.** At most 12 months at a time; renew it on purpose. No open-ended free plans hiding in the database.
- **The Owner is told before it ends.** Email 14 days and 3 days before `ends_at`. Without a cron, the check runs in the existing hourly sweep and on any request for the band; a `comp_notified` column stops repeats.
- **Paying while comped:** an Owner can subscribe during a comp (to lock in a tier above it, say). Show "You're on a free Band plan until June 1" on the billing page so nobody pays twice by mistake.
- **Bulk grant for launch:** a one-off script grants every band that exists on launch day its founding comp, on the scratch DB first.

### Guardrails

- **Coupons are made in the Stripe Dashboard, never by our server.** The restricted key gets **Read** on Coupons and Promotion Codes only, so a leaked key or a bug can't mint discounts. Applying a discount to an existing subscription (from `/admin`) needs **Write** on Subscriptions; scope that to the admin route only, or do it in the Dashboard and skip the permission.
- **Every public code has an end:** `expires_at` and `max_redemptions` set, `first_time_transaction` where it makes sense. Codes end up on coupon sites; assume any public code is public forever.
- **No 100%-off `forever` coupons.** That's a comp; use `band_comp` so it has an end date and an audit trail.
- **The client never sends an amount or a coupon ID,** only a code string the server looks up, or nothing at all.
- **Rate-limit the deep-link lookup** (tokens bucket, 30 per 15 min per IP) so codes can't be brute-forced through us.
- **Watch the numbers:** `/admin` shows active discounts and comps, and MRR before and after discounts.

### What the law needs for deals

- **Show the price after the deal ends,** as clearly as the deal itself: "$4.49 a month for 3 months, then $5.99 a month until you cancel". California's auto-renewal law and ROSCA both treat the later price as a material term. The consent checkbox and `billing_consent` record the full sentence shown.
- **Free first months are free trials** under the auto-renewal laws: say when the first charge happens and how to cancel before it. California also wants a reminder before a free period longer than 31 days ends (**verify** the current rule). Stripe's `customer.subscription.trial_will_end` is only for trials, so for discounts use **`invoice.upcoming`**: when the next invoice is the first at full price, email the Owner.
- **Real reference prices only.** "Was $9.99, now $7.49" must be a price we actually charged (FTC Guides Against Deceptive Pricing, 16 CFR 233). In the EU, an announced reduction must show the lowest price of the previous 30 days (Omnibus Directive); that matters when EUR pricing arrives.
- **Group discounts are eligibility-checked, not age or identity data.** We don't store proof; a site admin replies with a code and the email stays in the inbox.
- **Comps aren't purchases,** so the payment rules don't apply, but the founding-band notice (Decision 1) still has to say when the free period ends and what happens next.

## Limits and what happens when they're hit

| State | Play songs & setlists | Upload / invite / approve joins | Banner |
|---|---|---|---|
| Free (no subscription) | ✓ | ✓ up to Free limits | none until near a limit |
| `active` | ✓ | ✓ up to the tier's limits | none |
| Comped (`band_comp` in effect) | ✓ | ✓ up to the better of the comp and any subscription | Owner: "Free Band plan until June 1" |
| `past_due` (card failed) | ✓ | ✓ at the paid tier's limits for a **14-day grace period**, then Free limits | Owner: "Update your card"; others: nothing |
| `canceled`, `unpaid` | ✓ | ✓ up to Free limits | Owner: "Your band is on the Free plan" |
| Over a limit (e.g. back on Free after cancelling, or after a downgrade) | ✓ | ✗ for what's over: no new members if over members, no uploads if over storage. Everything else still works | Owner: what's over and how to fix it; others: "Ask your band's Owner" |

- **We never delete a band's content because of billing.** A band that cancels keeps everything it uploaded and can still play all of it. It just can't add more until it's under the Free limits or picks a plan again. (Decision 4.)
- **Playback is never blocked**, even offline. The service worker caches `/api/me`, so entitlement data there can be stale; the server always re-checks writes.
- **Downgrades** happen at period end (a Portal setting). The billing page warns before sending the Owner to the Portal if the band is over the lower tier's limits.
- **Upgrades** take effect immediately, prorated (`always_invoice`), so a band that hits a limit can fix it on the spot.

**Measuring storage without listing R2 on every upload:**
- Add `band.storage_bytes`, updated when an upload completes (stems, `.mscz`, images) and when files are deleted.
- Correct it from the real R2 listing whenever the admin cost page or the band settings storage panel runs it. Those already list R2.
- The upload presign checks `storage_bytes + incoming size ≤ limit`.

**Members:** count the Owner plus membership rows. Check when an invite is accepted, an access request is approved, and an invite is created. Pending invites don't count, but you can't create more invites than the free seats left.

## Lifecycle edge cases

- **Ownership transfer:** the subscription belongs to the band's Stripe Customer, so it carries on, but the card is still the old Owner's.
  - In the same transaction as the transfer, set the Customer's email to the new Owner's and **detach the old Owner's payment methods** through the API. They should never keep paying for a band they don't own.
  - Email both people. The new Owner has until the next renewal to add a card in the Portal; after that the normal `past_due` grace applies.
  - The transfer dialog tells both sides this before they confirm.
- **Deleting a band** cancels its subscription immediately (`subscriptions.cancel`, no proration refund unless Decision 3 says otherwise) before the soft delete.
  - If Stripe can't be reached, refuse with 503 rather than leave a band billing after it's gone.
- **Deleting an account:** already refused while you own a band (`account.ts:90`). No change needed.
- **Data export** (`/api/me/export`): add the user's `billing_consent` rows. Invoices stay in the Portal.
- **Disputes / chargebacks** (`charge.dispute.created`): email the site admin. No automatic action.
- **Admin page:** add a tier and status column to `/admin` bands, plus MRR next to the cost estimate.

## Consent, cancellation and the law

Not legal advice. This is what the research says each rule needs, and how the design meets it.

| Rule | What it needs | How we meet it |
|---|---|---|
| **ROSCA** (US federal) | Material terms shown **before** billing info is collected; express informed consent; a simple way to cancel | Plan page shows price, renewal and how to cancel above the button; Portal cancels online |
| **FTC click-to-cancel** | Vacated by the 8th Circuit, July 2025. FTC reopened rulemaking (ANPRM, Mar 2026); no new rule yet | Design to it anyway: online cancel, no save flow. **Verify** status at launch |
| **California ARL** (AB 2863, July 2025) | Separate affirmative consent to auto-renewal; online cancel; at most one save offer; **annual reminder**; notice of price changes; keep records | Unticked checkbox: "I agree this plan renews every month at $5.99 until I cancel"; Portal cancel; Stripe renewal reminders on; price changes emailed 30 days ahead; `billing_consent` table |
| **Free-trial notice** | Several US states require a reminder before a trial converts | No trial: the Free tier never converts to a paid plan on its own |
| **EU 14-day withdrawal** | SaaS counts as a digital service: you can't waive the right; refund pro-rata if withdrawn within 14 days. **Withdrawal button required since 19 June 2026** | Consent to start now at checkout; a "Withdraw from contract" button on the billing page within 14 days of purchase, which cancels and refunds pro-rata through the API |
| **UK DMCC subscriptions** | Reminders, easy exit, renewal cooling-off; expected around **Jan 2027** | Same as EU above; **verify** the final rules |
| **Under 18** | Minors can disaffirm contracts; Stripe's terms want an adult payer | "I'm 18 or older" in the same consent step; the Terms say an Owner who pays must be an adult |
| **VAT / sales tax** | EU and UK: VAT from the **first** B2C sale, no threshold. US: SaaS taxable in some states once past nexus thresholds | Decision 2 |
| **GDPR / UK GDPR / CCPA** | Minimise data; name processors; DPA in place | Store IDs only. Add Stripe to the Privacy Policy; Stripe's DPA is part of its services agreement. Stripe is also an independent controller for fraud and AML |
| **Promotional prices** | The price after the deal ends is a material term; reference prices must be real; EU shows the 30-day lowest price | See Discounts and deals: full "then $5.99 a month" sentence in the consent step, `invoice.upcoming` email before the first full-price charge |
| **Price display** | EU/UK consumer prices shown VAT-inclusive | USD only at launch; EUR/GBP Prices with `tax_behavior=inclusive` later |
| **Stripe restricted businesses** | "Music without authorization", "file-sharing services" | We're a practice tool for a band's own material, uploads private by default, with a DMCA process. Describe the business that way in the Stripe application |

## Decisions to make first

- [ ] **1. Existing bands.** The Terms promise notice. Proposal:
  - Email every Owner **at least 30 days** before billing starts.
  - Give bands that exist on launch day **6 months free** on the Band tier ("founding bands"), as a comp (see Discounts and deals). No card needed.
  - After that they move to Free. Nothing is lost; if they're over Free limits they can't add more until they pick a plan.
  - Alternative: free forever for founding bands.
- [ ] **2. Who handles tax.** Recommendation: **Stripe Managed Payments** at launch.
  - **What it is:** Stripe becomes merchant of record for tax in 80+ countries, disputes and fraud. It's +3.5%, about 21¢ on $5.99 (net about $5.26 vs $5.47).
  - **Why:** for a solo developer selling worldwide, the alternative is registering for EU non-Union OSS and UK VAT before the first European sale and filing quarterly.
  - **Downside:** the checkout shows "Sold through Link", and Stripe sends its own renewal reminders.
  - **Alternative:** Stripe Tax (+0.5%) with **US-only** sales at launch.
- [ ] **3. Refunds.** Proposal:
  - No refunds for partial months on cancel; access continues to period end.
  - Pro-rata refund on EU/UK withdrawal within 14 days, or when deleting a band within 14 days of a charge.
  - Anything else by email, case by case.
- [ ] **4. What happens to a lapsed band.** Proposal: it drops to Free and keeps everything forever, which costs us about 2¢ a GB-month. Alternative: delete bands that have been over Free limits and inactive for 12 months, with emails at 60, 30 and 7 days, written into the Terms.
- [ ] **5. Tier limits.** Are 10 / 10 / 20 / 50 members and 250 MB / 1.1 GB / 2.5 GB / 7 GB (1 h / 3 h / 5 h / 10 h of audio) right? Check songs-per-GB on `/admin` against the estimate above before fixing them.
- [ ] **6. Annual plans at launch,** or monthly only? Annual cuts Stripe's fixed 30¢ by about 11× and is standard in this market.
- [ ] **7. Free bands per person.** Today anyone signed in can own up to 3 bands (`MAX_OWNED_BANDS`). With a Free tier that's 3 hours (about 36 songs) of free storage per Google account. Keep 3, or allow 1 free band per Owner and up to 3 in total?
- [ ] **8. Deals at launch.** Proposal: founding-band comps only, plus `allow_promotion_codes` turned on so codes can be used whenever you make one. Decide later on a public launch code (e.g. 25% off the first 3 months) and a school/nonprofit discount.

## Plan

Everything ships behind `BILLING=off` (default) until Phase 6. With it off, no route is registered, no limits are enforced, and the UI shows nothing.

### Phase 0: Stripe account (no code)
- [ ] Create the Stripe account. Describe the business as a band practice tool for the band's own material.
  - Turn on 2FA, and add a second admin if there's anyone to add.
- [ ] Make Products and Prices in the **sandbox**: three paid tiers × monthly/annual, with `lookup_key`s like `band_monthly`. Free has no Stripe Product; its limits live in our code.
- [ ] Configure the Customer Portal:
  - Update payment method; invoices; switch tiers (upgrades immediate, downgrades at period end); cancel at period end with no retention offer.
  - Link to Terms and Privacy.
- [ ] Settings > Emails: receipts, failed-payment emails, renewal reminders (at least yearly; also before annual renewals).
- [ ] Smart Retries for failed payments, ending in **`canceled`** after the retry window.
- [ ] Restricted sandbox key with the permissions above. Webhook endpoint for the Stripe CLI.
- [ ] Decision 2: turn on Managed Payments or Stripe Tax.

### Phase 1: Schema and the webhook
- [ ] Migration: `band_subscription`, `stripe_event`, `billing_consent`, `band.storage_bytes`.
- [ ] `server/core/billing/stripe.ts`:
  - The one place the SDK is created, with the pinned version, restricted key and timeouts.
  - Reads `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
- [ ] `server/core/billing/sync.ts`: `syncSubscription(customerId)` fetches from Stripe and upserts the row; it's the only writer of `band_subscription`. Tier comes from the Price `lookup_key` allowlist; unknown keys are logged and ignored.
- [ ] `body: 'raw'` in the router; the webhook route as above; add it to `PUBLIC_WRITES`.
- [ ] Hourly sweep (existing in `jobs/worker.ts`): delete `stripe_event` rows older than 30 days.
- [ ] Tests (vitest, PGlite):
  - Valid signature is accepted.
  - **Rejected:** a tampered body, wrong secret, a timestamp 6 minutes old, a missing header, or JSON re-serialised so the bytes differ.
  - The same event twice is processed once.
  - Out-of-order `updated` events end in the state Stripe returns.
  - A metadata/customer mismatch writes nothing.

### Phase 2: Choosing a plan
- [ ] `GET /api/bands/:bandId/billing` (`band.billing`): tier, status, period end, usage vs limits. It syncs first if the row is stale.
- [ ] `POST /api/bands/:bandId/billing/checkout` and `POST …/billing/portal` (`band.billing`); `POST …/billing/sync` for the return from Stripe.
- [ ] `src/components/billing/BillingPage.tsx` at `/:band/billing`, linked from band settings for the Owner only. It shows:
  - Tiers with members and storage, the price, "renews monthly until you cancel", and how to cancel.
  - The consent checkboxes (auto-renewal terms, 18+), which are written to `billing_consent` before the redirect.
- [ ] Copy follows the copy style (no em dashes).
- [ ] Tests:
  - A Manager, Editor, Member, guest and signed-out user each get 401/403, and the handler never runs. Copy the `costs/access.test.ts` pattern.
  - The client can't pick a price.
  - A second checkout while a plan is live is refused.

### Phase 3: Limits
- [ ] `server/core/billing/entitlements.ts`: `limitsFor(band)` and `canWrite(band, kind)`, used in one place in `runRoute` for upload, invite and approve routes.
- [ ] Keep `storage_bytes` up to date on upload and delete; correct it from R2 listings.
- [ ] Return 402 with `{ error, limit, used }`. The client shows the Owner what to do and shows others "Ask your band's Owner".
- [ ] Add tier and limit info to `/api/me` for display only.
- [ ] A band with no `band_subscription` row gets Free limits, so nothing changes for bands while `BILLING=off`.
- [ ] Tests:
  - Each state in the limits table.
  - Over storage blocks uploads but not playback.
  - Over members blocks approve/accept but not existing members.
  - `past_due` grace ends on day 15, and the band then has Free limits.
  - A cancelled band over Free limits keeps every song playable.

### Phase 4: Lifecycle
- [ ] Ownership transfer: switch the Customer's email, detach payment methods, send both emails, add the dialog copy.
- [ ] Band delete cancels first and refuses on a Stripe outage.
- [ ] The EU/UK withdrawal button and pro-rata refund within 14 days of purchase.
- [ ] Account export includes consent rows.
- [ ] `/admin`: tier, status and MRR. Email the site admin on disputes.

### Phase 4b: Discounts and deals
- [ ] Migration: `band_comp`; `discount_ends_at`, `amount_cents` and `comp_notified` columns.
- [ ] `allow_promotion_codes` on Checkout; the `?code=` deep link with its lookup and rate limit.
- [ ] Entitlements take the better of subscription and comp.
- [ ] `/admin`: grant, extend and end comps (audited); list active discounts and comps; MRR before and after discounts.
- [ ] Comp-ending emails at 14 and 3 days; `invoice.upcoming` email before the first full-price charge after a deal.
- [ ] Billing page: the deal, when it ends, and the price after, in one sentence.
- [ ] Founding-band grant script, run on the scratch DB first.
- [ ] Tests:
  - A Manager, Member or signed-out user can't grant comps; a comp without `ends_at` is refused.
  - An expired or unknown code opens normal Checkout and reveals nothing.
  - The client can't send an amount, coupon ID or discount.
  - A comped band gets the comp's limits, and its own tier's once the comp ends.
  - Test clocks: a 3-month coupon ends and the 4th invoice is full price, with the email sent before it.

### Phase 5: Terms, privacy, notice
- [ ] Terms: a new "Paid plans" section covering:
  - Who pays (the Owner, who must be 18+), auto-renewal and cancelling.
  - The Free tier, refunds, withdrawal, what happens on lapse (Decision 4), price changes with 30 days' notice, and taxes.
  - Promotions and comps: they end on the date given, the normal price applies after, one code per subscription, and we can end a code early for new sign-ups (never for people already using it).
  - Bump `TERMS_VERSION`.
- [ ] Privacy Policy: Stripe as a processor (and independent controller for fraud), what we keep (IDs, status, consent records) and for how long.
- [ ] Help guide: "Plans and billing" for Owners; update "Roles and permissions" (`RolesAndPermissions.tsx:78`, "when we add paid plans").
- [ ] The notice email to existing Owners (Decision 1), sent at least 30 days before launch.

### Phase 6: Launch
- [ ] Full flow on the scratch Docker Postgres (see the testing rules below) with the sandbox and `stripe listen`, using **test clocks** for:
  - Renewal, failed renewal → `past_due` → `canceled` → Free.
  - Upgrade, downgrade at period end, transfer, and withdrawal refund.
- [ ] Live Products and Prices, a live restricted key, and a live webhook endpoint with its own secret. Store them as Fly secrets.
- [ ] Turn on `BILLING=on` on Fly. Buy the Starter plan with your own card, then cancel and refund it.
- [ ] Watch the webhook delivery page in Stripe for a week. Any failed delivery is a bug.
- [ ] Update `design-decisions.md` and the "Deliberately not in scope" list in [Multi-User Server Architecture](/docs/multi-user-server-architecture/).

## Testing rules

- **Never point a billing test at Neon.** It's shared with production. Use the scratch Docker Postgres with R2 blanked, as in the other `verify-*` scripts.
- **Sandbox keys only** outside Fly. The server refuses to start with an `rk_live_` / `sk_live_` key unless `FLY_APP_NAME` is set, and refuses an `sk_` key anywhere.
- **Use the Stripe CLI** to send real signed events (`stripe trigger`, `stripe listen --forward-to localhost:5173/api/stripe/webhook`), plus hand-built bad signatures for the rejection tests.
- **No webhook payloads or Stripe responses in logs**, only event IDs, types and our own band IDs.

## Out of scope

- Per-member (per-seat) pricing, metered or usage-billed overages, and Stripe Meters or Metronome. Fixed tiers with app-enforced limits cover it.
- Referral rewards (credit for bringing in another band). Promotion Codes can carry one later.
- Currencies other than USD at launch.
- The Org tier (`band.org_id`): one bill for many bands.
- Apple/Google in-app purchase. The app is a web app; if a native wrapper ever ships, its store rules apply.
