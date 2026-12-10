/**
 * The one place the Stripe SDK is created.
 *
 *   BILLING                on | off (default off). Off: billing routes answer
 *                          404 and nothing calls Stripe.
 *   STRIPE_SECRET_KEY      a restricted key (rk_test_… locally, rk_live_… on
 *                          Fly). A full secret key (sk_…) is refused anywhere,
 *                          and a live key is refused off Fly.
 *   STRIPE_WEBHOOK_SECRET  whsec_…, or several comma-separated while a rolled
 *                          secret's old value is still valid (up to 7 days).
 *
 * Never log keys or whole Stripe responses: IDs and types only.
 */
import Stripe from 'stripe';

/**
 * Pinned, and the webhook endpoint in the Stripe dashboard is set to the same
 * version, so event payloads and API responses have one shape.
 */
export const STRIPE_API_VERSION = '2026-11-18.endive' as const;

export function billingEnabled(): boolean {
  return process.env.BILLING === 'on';
}

/** Why a key can't be used here, or null if it can. Exported for tests. */
export function keyProblem(key: string | undefined, onFly: boolean): string | null {
  if (!key) return 'STRIPE_SECRET_KEY is not set';
  if (key.startsWith('sk_')) return 'STRIPE_SECRET_KEY must be a restricted key (rk_…), not a secret key';
  if (!key.startsWith('rk_test_') && !key.startsWith('rk_live_')) return 'STRIPE_SECRET_KEY is not a Stripe restricted key';
  if (key.startsWith('rk_live_') && !onFly) return 'A live Stripe key is only allowed on Fly';
  return null;
}

let client: Stripe | undefined;

/** Process-wide Stripe client. Throws if the key is missing or not allowed here. */
export function stripe(): Stripe {
  if (!client) {
    const key = process.env.STRIPE_SECRET_KEY?.trim();
    const problem = keyProblem(key, !!process.env.FLY_APP_NAME);
    if (problem) throw new Error(`[billing] ${problem}`);
    client = new Stripe(key!, {
      apiVersion: STRIPE_API_VERSION,
      // A webhook syncs inline; a slow Stripe should fail the delivery (and
      // Stripe retries it) rather than hold the request open.
      timeout: 10_000,
      maxNetworkRetries: 1,
      appInfo: { name: 'practice-portal' },
    });
  }
  return client;
}

/** For tests: use this client instead of building one from the environment. */
export function setStripeForTests(c: Stripe | undefined): void {
  client = c;
}

/** Every webhook secret currently accepted. */
export function webhookSecrets(): string[] {
  return (process.env.STRIPE_WEBHOOK_SECRET ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * Check at startup, so a bad configuration stops the deploy instead of the
 * first checkout. Does nothing while billing is off.
 */
export function assertBillingConfig(): void {
  if (!billingEnabled()) return;
  const problem = keyProblem(process.env.STRIPE_SECRET_KEY?.trim(), !!process.env.FLY_APP_NAME);
  if (problem) throw new Error(`[billing] BILLING=on but ${problem}`);
  if (!webhookSecrets().length) throw new Error('[billing] BILLING=on but STRIPE_WEBHOOK_SECRET is not set');
}
