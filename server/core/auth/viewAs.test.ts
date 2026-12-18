// @vitest-environment node
/**
 * "View as": only a site admin's cookie counts, only known roles parse, and
 * the chosen role is the one permission checks use in that band.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { effectiveRole, type BandRef } from './can';
import { parseViewAs, VIEW_AS_COOKIE, withViewAs } from './viewAs';
import type { Actor } from '../types';

const user = (email: string): Actor => ({ kind: 'user', userId: '00000000-0000-0000-0000-000000000001', email, sessionHash: 'h' });

beforeEach(() => { process.env.ADMIN_EMAILS = 'admin@example.com'; });
afterEach(() => { delete process.env.ADMIN_EMAILS; });

describe('parseViewAs', () => {
  it('reads a band and a role', () => {
    expect(parseViewAs('my-band:member')).toEqual({ bandId: 'my-band', role: 'member' });
    expect(parseViewAs('my-band:guest')).toEqual({ bandId: 'my-band', role: 'guest' });
  });

  it('refuses anything else', () => {
    expect(parseViewAs(undefined)).toBeUndefined();
    expect(parseViewAs('')).toBeUndefined();
    expect(parseViewAs('my-band')).toBeUndefined();
    expect(parseViewAs(':member')).toBeUndefined();
    expect(parseViewAs('my-band:superuser')).toBeUndefined();
  });
});

describe('withViewAs', () => {
  const cookies = { [VIEW_AS_COOKIE]: 'my-band:member' };

  it('attaches the role for a site admin', () => {
    expect(withViewAs(user('admin@example.com'), cookies)?.viewAs).toEqual({ bandId: 'my-band', role: 'member' });
  });

  it('ignores the cookie for everyone else', () => {
    expect(withViewAs(user('someone@example.com'), { [VIEW_AS_COOKIE]: 'my-band:owner' })?.viewAs).toBeUndefined();
    expect(withViewAs(undefined, cookies)).toBeUndefined();
  });
});

describe('effectiveRole', () => {
  const band: BandRef = {
    id: 'b1', legacyId: 'my-band', slug: 'my-band', name: 'My Band', ownerUserId: 'someone-else', visibility: 'members',
  };

  it('is the role being viewed as, in that band', async () => {
    const admin = withViewAs(user('admin@example.com'), { [VIEW_AS_COOKIE]: 'my-band:editor' })!;
    expect(await effectiveRole(admin, band)).toBe('editor');
  });

  it('is the role being viewed as even for the band’s Owner', async () => {
    const owner = { ...withViewAs(user('admin@example.com'), { [VIEW_AS_COOKIE]: 'my-band:guest' })!, userId: 'someone-else' };
    expect(await effectiveRole(owner, band)).toBe('guest');
  });
});
