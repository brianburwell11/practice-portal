/**
 * End-to-end checks for personal practice snippets: anyone in the band keeps
 * their own on a song, nobody sees anyone else's, outsiders get nothing, and
 * a save leaves the rest of the person's song state alone.
 *
 *   npm run build:server && PORT=18565 node --env-file=.env dist-server/server.js &
 *   npx tsx scripts/verify-snippets.ts --url http://localhost:18565
 *
 * Run it on a scratch database with R2 blanked. Creates throwaway users and
 * a throwaway Public band, and deletes them in `finally`.
 */
import { createHash, randomBytes } from 'node:crypto';
import dotenv from 'dotenv';
import postgres from 'postgres';

dotenv.config({ quiet: true });

const urlFlag = process.argv.indexOf('--url');
const base = urlFlag === -1 ? undefined : process.argv[urlFlag + 1]?.replace(/\/$/, '');
if (!base || !process.env.DATABASE_URL) {
  console.error('Usage: verify-snippets.ts --url <server>   (DATABASE_URL from .env)');
  process.exit(2);
}

const sql = postgres(process.env.DATABASE_URL, { max: 1 });
const TAG = `vs-${randomBytes(3).toString('hex')}`;
const BAND = `${TAG}-band`;

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${ok || !detail ? '' : `  (${detail})`}`);
  if (!ok) failures++;
}

interface User { id: string; cookie: string }

async function makeUser(name: string): Promise<User> {
  const [u] = await sql`insert into app_user (email, display_name)
                        values (${`${TAG}-${name}@example.invalid`}, ${name}) returning id`;
  const token = randomBytes(32).toString('base64url');
  await sql`insert into session (token_hash, user_id, expires_at)
            values (${createHash('sha256').update(token).digest('hex')}, ${u.id}, now() + interval '10 minutes')`;
  return { id: u.id as string, cookie: `pp_session=${token}` };
}

async function call(cookie: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(method !== 'GET' ? { origin: base!, 'content-type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, json };
}

const config = (id: string) => ({
  id, title: `Song ${id}`, artist: 'Verify', key: 'C', durationSeconds: 100, beatOffset: 0,
  stems: [{ id: 'mix', label: 'Mix', file: 'mix.opus', defaultVolume: 1, defaultPan: 0, color: '#fff' }],
  tempoMap: [{ beat: 0, bpm: 120 }], timeSignatureMap: [{ beat: 0, numerator: 4, denominator: 4 }],
  metronome: { clickSound: 'click', accentPattern: [1, 0, 0, 0], subdivisions: 1 }, markers: [],
  tapMap: [{ time: 1, type: 'measure' }],
});

interface SnippetView { id: string; label: string; start: number; end: number; tempo: number | null; updatedAt: string }

async function main(): Promise<void> {
  const users: User[] = [];
  try {
    const owner = await makeUser('owner');
    const member = await makeUser('mia');
    const outsider = await makeUser('outsider');
    users.push(owner, member, outsider);
    const colors = '{"primary":"#000","accent":"#111","background":"#000","text":"#fff"}';
    await sql`insert into band (slug, legacy_id, name, colors, owner_user_id, visibility)
              values (${BAND}, ${BAND}, ${BAND}, ${colors}, ${owner.id}, 'public')`;
    await sql`insert into membership (user_id, band_id, role) select ${member.id}, id, 'member' from band where legacy_id = ${BAND}`;
    check('setup: a song', (await call(owner.cookie, 'POST', `/api/bands/${BAND}/songs/s1/config`, config('s1'))).status === 200);
    const path = `/api/bands/${BAND}/songs/s1/snippets`;
    const list = async (cookie: string) => ((await call(cookie, 'GET', path)).json.snippets ?? []) as SnippetView[];

    console.log('--- who may keep snippets');
    check('none to start with', (await list(member.cookie)).length === 0);
    const added = await call(member.cookie, 'POST', path, { label: 'Bridge, m. 33 to 40', start: 42.5, end: 58, tempo: 0.7 });
    const snip = added.json.snippet as SnippetView | undefined;
    check('a Member adds one', added.status === 200 && snip?.label === 'Bridge, m. 33 to 40' && snip.tempo === 0.7, JSON.stringify(added.json));
    check('signed out → 401', (await call(null, 'GET', path)).status === 401);
    check('a signed-in outsider can’t read → 403', (await call(outsider.cookie, 'GET', path)).status === 403);
    check('…or add → 403', (await call(outsider.cookie, 'POST', path, { label: 'x', start: 1, end: 2, tempo: null })).status === 403);
    check('an unknown song → 404', (await call(member.cookie, 'GET', `/api/bands/${BAND}/songs/nope/snippets`)).status === 404);

    console.log('\n--- what a snippet may be');
    check('ending before it starts → 400', (await call(member.cookie, 'POST', path, { label: 'x', start: 5, end: 4, tempo: null })).status === 400);
    check('no name → 400', (await call(member.cookie, 'POST', path, { label: '  ', start: 1, end: 2, tempo: null })).status === 400);
    check('a speed past 150% → 400', (await call(member.cookie, 'POST', path, { label: 'x', start: 1, end: 2, tempo: 2 })).status === 400);
    check('no speed yet is fine', (await call(member.cookie, 'POST', path, { label: 'Intro', start: 0, end: 8, tempo: null })).status === 200);

    console.log('\n--- private to each person');
    check('the Owner adds their own', (await call(owner.cookie, 'POST', path, { label: 'Owner’s', start: 10, end: 20, tempo: 1 })).status === 200);
    check('the Owner sees only theirs', (await list(owner.cookie)).map((s) => s.label).join() === 'Owner’s');
    check('the Member sees only theirs', (await list(member.cookie)).length === 2);
    check('the Owner can’t change the Member’s → 404', (await call(owner.cookie, 'PUT', `${path}/${snip!.id}`, { tempo: 1 })).status === 404);
    check('…or delete it → 404', (await call(owner.cookie, 'DELETE', `${path}/${snip!.id}`)).status === 404);

    console.log('\n--- changing and deleting');
    const faster = await call(member.cookie, 'PUT', `${path}/${snip!.id}`, { tempo: 0.85 });
    check('a new speed saves', faster.status === 200 && (faster.json.snippet as SnippetView).tempo === 0.85);
    check('…and keeps the name and range', (faster.json.snippet as SnippetView).label === 'Bridge, m. 33 to 40' && (faster.json.snippet as SnippetView).end === 58);
    check('moving the end before the start → 400', (await call(member.cookie, 'PUT', `${path}/${snip!.id}`, { end: 40 })).status === 400);
    check('a rename saves', (await call(member.cookie, 'PUT', `${path}/${snip!.id}`, { label: 'Bridge' })).status === 200
      && (await list(member.cookie)).some((s) => s.label === 'Bridge'));
    check('delete', (await call(member.cookie, 'DELETE', `${path}/${snip!.id}`)).status === 200
      && !(await list(member.cookie)).some((s) => s.id === snip!.id));
    check('an unknown snippet → 404', (await call(member.cookie, 'DELETE', `${path}/s_nope`)).status === 404);

    console.log('\n--- the rest of the song state');
    await sql`update user_song_state set state = state || ${sql.json({ mixer: { kept: true } })}
              where user_id = ${member.id}`;
    await call(member.cookie, 'POST', path, { label: 'Outro', start: 90, end: 99, tempo: 1 });
    const [row] = await sql`select state from user_song_state where user_id = ${member.id}`;
    check('other keys survive a save', (row.state as { mixer?: { kept?: boolean } }).mixer?.kept === true, JSON.stringify(row.state));

    console.log('\n--- many at once');
    const burst = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      call(member.cookie, 'POST', path, { label: `burst ${i}`, start: i, end: i + 1, tempo: null })));
    check('8 added at the same moment all land', burst.every((r) => r.status === 200)
      && (await list(member.cookie)).filter((s) => s.label.startsWith('burst')).length === 8, burst.map((r) => r.status).join(','));

    console.log('\n--- the account export');
    const exported = await call(member.cookie, 'GET', '/api/me/export');
    check('includes them', exported.status === 200 && JSON.stringify(exported.json).includes('Outro'), `status ${exported.status}`);
  } finally {
    const ids = users.map((u) => u.id);
    await sql`delete from audit_log where band_id in (select id from band where legacy_id like ${TAG + '%'}) or actor_id = any(${ids})`;
    await sql`delete from band where legacy_id like ${TAG + '%'}`;
    await sql`delete from app_user where id = any(${ids})`;
    await sql.end();
  }
  console.log(`\n===== ${failures} failure(s) =====`);
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
