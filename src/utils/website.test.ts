import { describe, expect, it } from 'vitest';
import { joinWebsite, normalizeWebsite, splitWebsite } from './website';

describe('band website', () => {
  it('assumes https for a bare address', () => {
    expect(normalizeWebsite('example.com')).toBe('https://example.com');
    expect(normalizeWebsite(' www.example.com/tour ')).toBe('https://www.example.com/tour');
  });

  it('keeps a whole link as pasted, http included', () => {
    expect(normalizeWebsite('https://example.com')).toBe('https://example.com');
    expect(normalizeWebsite('http://example.com')).toBe('http://example.com');
    expect(normalizeWebsite('HTTPS://Example.com')).toBe('https://Example.com');
  });

  it('saves nothing for an empty field', () => {
    expect(normalizeWebsite('')).toBeUndefined();
    expect(normalizeWebsite('   ')).toBeUndefined();
    expect(normalizeWebsite('https://')).toBeUndefined();
  });

  it('splits a link for the field', () => {
    expect(splitWebsite('https://www.example.com')).toEqual({ scheme: 'https://', rest: 'www.example.com' });
    expect(splitWebsite('http://example.com')).toEqual({ scheme: 'http://', rest: 'example.com' });
    expect(splitWebsite(undefined)).toEqual({ scheme: 'https://', rest: '' });
  });

  it('takes a pasted link over the field’s scheme', () => {
    expect(joinWebsite('https://', 'http://example.com')).toBe('http://example.com');
    expect(joinWebsite('http://', 'example.com')).toBe('http://example.com');
    expect(joinWebsite('https://', '//example.com')).toBe('https://example.com');
    expect(joinWebsite('https://', '')).toBe('');
  });
});
