/**
 * The Terms of Service in force. Bump both when the terms change: the
 * version is what a user's sign-up records as the terms they agreed to, and
 * what each `billing_consent` row records for a plan bought under them.
 *
 * Bumping it doesn't ask anyone to agree again: an existing user's
 * `terms_version` stays as it was until they next sign in from a button
 * shown with the terms notice.
 */
export const TERMS_VERSION = '2026-12-10';
export const TERMS_EFFECTIVE = 'December 10, 2026';
