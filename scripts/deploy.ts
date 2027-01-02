/**
 * Deploy to Fly with the build's identity, for the site admin dashboard:
 *
 *   npm run deploy                 # fly deploy --ha=false, plus the build args below
 *   npm run deploy -- --remote-only
 *   npm run deploy -- --dry-run    # print the fly command, don't run it
 *
 * The image is built without `.git`, so this passes what it can't read itself:
 * the commit, its subject, whether the tree had uncommitted changes, the Fly
 * release number this deploy will get, and the build time
 * (server/core/version.ts reads them). A plain `fly deploy` still works; the
 * dashboard then says it doesn't know the commit.
 */
import { execFileSync, spawnSync } from 'node:child_process';

const APP = 'practice-portal';

function run(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

const commit = run('git', ['rev-parse', 'HEAD']);
const subject = run('git', ['log', '-1', '--format=%s']);
const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
// The engine submodule's patch is applied in place, and .gitmodules ignores
// that, so this only sees changes of our own.
const dirty = run('git', ['status', '--porcelain']) !== '';

let pushed = false;
try {
  pushed = run('git', ['branch', '-r', '--contains', commit]) !== '';
} catch { /* no remotes */ }

// The release this deploy will create: one past the latest. Every release
// (a deploy or a secrets change) takes the next number, failed ones included.
let release: number | null = null;
try {
  const releases = JSON.parse(run('fly', ['releases', '-a', APP, '--json'])) as { Version: number }[];
  release = Math.max(0, ...releases.map((r) => r.Version)) + 1;
} catch (err) {
  console.warn(`! Couldn't read Fly releases, so the dashboard won't show the release number: ${(err as Error).message}`);
}

console.log(`Deploying ${commit.slice(0, 7)} "${subject}" from ${branch}${release ? ` as v${release}` : ''}`);
if (dirty) console.warn('! The working tree has uncommitted changes: they go out too, and the dashboard will say so.');
if (!pushed) console.warn("! This commit isn't on GitHub yet: the dashboard's link to it will 404 until it's pushed.");

const dryRun = process.argv.includes('--dry-run');
const extra = process.argv.slice(2).filter((a) => a !== '--dry-run');
const args = [
  'deploy',
  ...(extra.some((a) => a.startsWith('--ha')) ? [] : ['--ha=false']),
  '--build-arg', `GIT_COMMIT=${commit}`,
  '--build-arg', `GIT_SUBJECT=${subject}`,
  '--build-arg', `GIT_DIRTY=${dirty ? '1' : ''}`,
  '--build-arg', `FLY_RELEASE=${release ?? ''}`,
  '--build-arg', `BUILT_AT=${new Date().toISOString()}`,
  ...extra,
];
if (dryRun) {
  console.log(['fly', ...args.map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a))].join(' '));
  process.exit(0);
}
const result = spawnSync('fly', args, { stdio: 'inherit' });
process.exit(result.status ?? 1);
