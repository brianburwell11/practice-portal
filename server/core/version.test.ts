// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { REPO_URL, serverVersion, ulidTime } from './version';

describe('ulidTime', () => {
  it('reads the time a Fly machine version was made', () => {
    // v89's machine version; Fly's release record says 2026-12-25T22:31:45Z.
    expect(ulidTime('01MAQN9SWHB9JZDS1GXV1X9E1T')?.toISOString()).toBe('2026-12-25T22:31:46.833Z');
  });

  it('is null for anything that isn’t a ULID', () => {
    expect(ulidTime(undefined)).toBeNull();
    expect(ulidTime('')).toBeNull();
    expect(ulidTime('not-a-ulid')).toBeNull();
    expect(ulidTime('01MAQN9SWHB9JZDS1GXV1X9E1U'.replace('U', 'I'))).toBeNull(); // I isn't Crockford base32
  });
});

describe('serverVersion', () => {
  it('reports what npm run deploy passed in, and when Fly deployed it', () => {
    const v = serverVersion({
      GIT_COMMIT: '7D13EA2AF6B1E8C6A5F0D9A3E2C1B0A9F8E7D6C5',
      GIT_SUBJECT: 'perf(server): cache rarely changing data',
      GIT_DIRTY: '',
      FLY_RELEASE: '90',
      BUILT_AT: '2026-12-25T23:00:00Z',
      FLY_MACHINE_VERSION: '01MAQN9SWHB9JZDS1GXV1X9E1T',
      FLY_MACHINE_ID: '28706e7f907968',
      FLY_REGION: 'ord',
    });
    expect(v).toMatchObject({
      commit: '7d13ea2af6b1e8c6a5f0d9a3e2c1b0a9f8e7d6c5',
      commitUrl: `${REPO_URL}/commit/7d13ea2af6b1e8c6a5f0d9a3e2c1b0a9f8e7d6c5`,
      subject: 'perf(server): cache rarely changing data',
      dirty: false,
      release: 90,
      builtAt: '2026-12-25T23:00:00.000Z',
      deployedAt: '2026-12-25T22:31:46.833Z',
      machine: { id: '28706e7f907968', region: 'ord' },
    });
    expect(Date.parse(v.startedAt)).not.toBeNaN();
  });

  it('says it doesn’t know rather than guessing, after a plain fly deploy or locally', () => {
    expect(serverVersion({})).toMatchObject({
      commit: null, commitUrl: null, subject: null, dirty: false, release: null,
      builtAt: null, deployedAt: null, machine: null,
    });
    expect(serverVersion({ GIT_COMMIT: 'main; rm -rf /', FLY_RELEASE: 'v89', BUILT_AT: 'yesterday' }))
      .toMatchObject({ commit: null, commitUrl: null, release: null, builtAt: null });
  });

  it('flags a deploy with uncommitted changes', () => {
    expect(serverVersion({ GIT_COMMIT: 'abc1234', GIT_DIRTY: '1' }).dirty).toBe(true);
  });
});
