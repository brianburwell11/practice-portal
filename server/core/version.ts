/**
 * Which build is running, for the site admin dashboard.
 *
 * The commit, its subject, the Fly release number and the build time are
 * passed in by `npm run deploy` (scripts/deploy.ts) as Docker build args,
 * since the image is built without `.git`. A plain `fly deploy` leaves them
 * unset, and the dashboard says so.
 *
 * When it was deployed comes from Fly itself: `FLY_MACHINE_VERSION` is a ULID
 * made when the machine took its current config, which a deploy (or a secrets
 * change, which is also a release) replaces.
 */

export const REPO_URL = 'https://github.com/brianburwell11/practice-portal';

export interface ServerVersion {
  /** Full commit hash, or null if the build wasn't told. */
  commit: string | null;
  commitUrl: string | null;
  /** The commit's first line. */
  subject: string | null;
  /** The deploy held changes not in that commit. */
  dirty: boolean;
  /** Fly release number, e.g. 89 for v89. */
  release: number | null;
  /** When the image was built (ISO). */
  builtAt: string | null;
  /** When this machine took the current release (ISO). */
  deployedAt: string | null;
  /** When this process started: machines stop when idle, so later than the deploy. */
  startedAt: string;
  machine: { id: string; region: string | null } | null;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** The time a ULID was made (its first 10 characters, ms since the epoch), or null. */
export function ulidTime(ulid: string | undefined): Date | null {
  if (!ulid || !/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(ulid)) return null;
  let ms = 0;
  for (const c of ulid.slice(0, 10).toUpperCase()) ms = ms * 32 + CROCKFORD.indexOf(c);
  return new Date(ms);
}

const startedAt = new Date().toISOString();

function isoOrNull(s: string | undefined): string | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function serverVersion(env: NodeJS.ProcessEnv = process.env): ServerVersion {
  const commit = env.GIT_COMMIT && /^[0-9a-f]{7,40}$/i.test(env.GIT_COMMIT) ? env.GIT_COMMIT.toLowerCase() : null;
  const release = Number(env.FLY_RELEASE);
  return {
    commit,
    commitUrl: commit ? `${REPO_URL}/commit/${commit}` : null,
    subject: env.GIT_SUBJECT || null,
    dirty: env.GIT_DIRTY === '1',
    release: Number.isInteger(release) && release > 0 ? release : null,
    builtAt: isoOrNull(env.BUILT_AT),
    deployedAt: ulidTime(env.FLY_MACHINE_VERSION)?.toISOString() ?? null,
    startedAt,
    machine: env.FLY_MACHINE_ID ? { id: env.FLY_MACHINE_ID, region: env.FLY_REGION ?? null } : null,
  };
}
