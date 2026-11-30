import { describe, expect, it } from 'vitest';
import { looksLikeEmail } from './email';

describe('looksLikeEmail', () => {
  it.each([
    'name@gmail.com',
    'first.last+band@example.co.uk',
    '  padded@example.org  ',
    'NAME@Example.COM',
    'a@b-c.io',
  ])('accepts %s', (email) => expect(looksLikeEmail(email)).toBe(true));

  it.each([
    '',
    'name',
    'name@',
    '@gmail.com',
    'name@gmail',
    'name@gmail.c',
    'name@@gmail.com',
    'na me@gmail.com',
    'name@gmail..com',
    '.name@gmail.com',
    'name.@gmail.com',
    'na..me@gmail.com',
    'name@-gmail.com',
    'name@gmail.com.',
    'name@gmail.123',
  ])('rejects %j', (email) => expect(looksLikeEmail(email)).toBe(false));
});
