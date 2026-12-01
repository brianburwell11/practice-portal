/**
 * Phase 6's guard against drift: every route declares who may call it, and
 * the declarations make sense. Offline — no database, no server.
 *
 *   npx tsx scripts/verify-access.ts
 *
 * Fails when a route is added without `access`, names a capability that
 * doesn't exist, checks a capability without a band in its path, or makes a
 * write public. Also pins how a song config save maps what changed to the
 * capabilities it needs.
 */
import fs from 'node:fs';
import dotenv from 'dotenv';
import { IN_USE_ROUTES, isReservedRoute } from '../src/config/reservedRoutes';
import { CAPABILITIES, type Capability } from '../server/db/capabilities';
import { configSaveCapabilities, isCapabilityAccess } from '../server/core/access';
import { routes } from '../server/core/routes';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok || !detail ? '' : `  — ${detail}`}`);
  if (!ok) failures++;
}

/**
 * Writes allowed without signing in. Sign-out has to work for anyone holding a
 * cookie, and a sub opens or leaves a guest link with no account — both only
 * set or clear the caller's own cookie. Opting an address out of email takes
 * the invite token that was emailed to it. The home screen app starts and
 * collects a sign-in before it has an account, holding the secret that
 * authorizes it (auth/handoff.ts).
 */
const PUBLIC_WRITES = new Set([
  'auth.logout', 'auth.handoff.start', 'auth.handoff.claim', 'guest.open', 'guest.leave', 'email.block',
  // No session: the Stripe-Signature header over the raw body is its authentication.
  'stripe.webhook',
]);

console.log(`--- route table (${routes.length} routes)`);
for (const r of routes) {
  const access = (r as { access?: unknown }).access;
  if (access === undefined) {
    check(`${r.name} declares access`, false, 'no access — the router would refuse it, and it must be declared');
    continue;
  }
  if (isCapabilityAccess(r.access)) {
    check(`${r.name}: ${r.access} is a real capability`, r.access in CAPABILITIES);
    check(`${r.name}: has a band in its path to check ${r.access} against`, r.pattern.source.includes('(?<bandId>'));
  }
  if (r.method !== 'GET') {
    check(`${r.name}: declares what it writes`, !!r.writes, 'non-GET route without `writes`');
  }
  if (r.method === 'GET') {
    check(`${r.name}: a GET writes nothing`, !r.writes);
  }
  if (r.method !== 'GET' && r.access === 'public') {
    check(`${r.name}: public write is allowlisted`, PUBLIC_WRITES.has(r.name));
  }
}
const names = routes.map((r) => r.name);
check('route names are unique', new Set(names).size === names.length);
const signedInOnly = routes.filter((r) => r.access === 'signedIn' && !r.authorizePath && !r.authorizeBody).map((r) => r.name);
check('signedIn-only routes are the expected few (their handlers check the rest)',
  // Asking to join is open to anyone signed in: that's who asks. The account
  // routes act only on the caller's own account, and so does confirming a
  // home screen sign-in: it signs that app in as you.
  JSON.stringify(signedInOnly.sort()) === JSON.stringify(['access.request', 'account.delete', 'account.export', 'auth.handoff.approve', 'invite.accept', 'member.remove']),
  signedInOnly.join(', '));

console.log('\n--- what a song config save needs');
const base = {
  id: 's1', title: 'T', artist: 'A', key: 'C', durationSeconds: 10, beatOffset: 0,
  stems: [{ id: 's' }], tempoMap: [{ beat: 0, bpm: 120 }], timeSignatureMap: [{ beat: 0, numerator: 4, denominator: 4 }],
  metronome: {}, markers: [], tapMap: [{ time: 1, type: 'measure' }],
};
const caps = (after: Record<string, unknown>, before: Record<string, unknown> | null = base) =>
  configSaveCapabilities(before, after).sort().join(',');
const same = (a: string, b: Capability[]) => a === [...b].sort().join(',');

check('new song → song.create only', same(caps(base, null), ['song.create']));
check('unchanged save → song.content.write', same(caps({ ...base }), ['song.content.write']));
check('title change → content', same(caps({ ...base, title: 'New' }), ['song.content.write']));
check('tapMap change → timing', same(caps({ ...base, tapMap: [{ time: 2, type: 'measure' }] }), ['song.timing.write']));
check('tempoMap change → timing', same(caps({ ...base, tempoMap: [{ beat: 0, bpm: 99 }] }), ['song.timing.write']));
check('markers change → timing', same(caps({ ...base, markers: [{ name: 'A', beat: 0, color: '#f00' }] }), ['song.timing.write']));
check('stems change (mixer defaults) → audio', same(caps({ ...base, stems: [{ id: 's', defaultVolume: 0.5 }] }), ['song.audio.write']));
check('score change → score', same(caps({ ...base, sheetMusicUrl: 'a.mxl' }), ['song.score.write']));
check('videos added → content', same(caps({ ...base, videos: [{ id: 'v' }] }), ['song.content.write']));
check('title + tapMap → content and timing', same(caps({ ...base, title: 'X', tapMap: [] }), ['song.content.write', 'song.timing.write']));
check('key order alone is not a change', same(caps(JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(base).reverse())))), ['song.content.write']));
check('removing a field counts', same(caps(Object.fromEntries(Object.entries(base).filter(([k]) => k !== 'tapMap'))), ['song.timing.write']));

console.log('\n--- reserved band routes');
// Every top-level path the site serves must be reserved, or a band could take it.
const spaPaths = [...fs.readFileSync('src/main.tsx', 'utf8').matchAll(/path="\/([^/":]+)/g)].map((m) => m[1]);
const serverPaths = [...fs.readFileSync('server/main.ts', 'utf8').matchAll(/pathname === '\/([^/']+)'/g)].map((m) => m[1]);
const publicFiles = fs.readdirSync('public');
for (const p of new Set([...spaPaths, ...serverPaths, ...publicFiles, ...IN_USE_ROUTES])) {
  check(`/${p} is reserved`, isReservedRoute(p));
}
check('the SPA router was actually read', spaPaths.includes('invite') && spaPaths.includes('admin'), spaPaths.join(','));
check('matching ignores case', isReservedRoute('API') && isReservedRoute(' Privacy '));
check('dot- and underscore-prefixed routes are reserved', isReservedRoute('.well-known') && isReservedRoute('_next'));
check('a dotted band route is fine', !isReservedRoute('zenzi.music'));
check('an empty route is not "reserved" (it\'s invalid, separately)', !isReservedRoute(''));

// …and no band already uses one. Reads the live band list when it can.
dotenv.config({ quiet: true } as dotenv.DotenvConfigOptions);
const r2 = (process.env.VITE_R2_PUBLIC_URL ?? process.env.R2_PUBLIC_URL)?.replace(/\/$/, '');
const registry = r2
  ? await fetch(`${r2}/registry.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { bands: { route: string }[] } | null
  : null;
if (registry) {
  const clash = registry.bands.map((b) => b.route).filter(isReservedRoute);
  check(`no current band route is reserved (${registry.bands.length} bands)`, clash.length === 0, clash.join(', '));
} else {
  console.log('skip  current band routes (no R2 URL or offline)');
}

console.log(`\n===== ${failures} failure(s) =====`);
process.exit(failures ? 1 : 0);
