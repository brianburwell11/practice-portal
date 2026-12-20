/**
 * A band's website, as typed: "example.com", "www.example.com/tour", or a
 * whole link pasted in. Only http and https links are kept.
 */

const SCHEME = /^(https?):\/\//i;

/** The link's scheme ("https://" unless it says http://) and the rest, for the field. */
export function splitWebsite(url: string | undefined): { scheme: 'http://' | 'https://'; rest: string } {
  const m = (url ?? '').match(SCHEME);
  return {
    scheme: m?.[1].toLowerCase() === 'http' ? 'http://' : 'https://',
    rest: m ? url!.slice(m[0].length) : url ?? '',
  };
}

/**
 * What's typed after the scheme, made a link. A whole link pasted in brings
 * its own scheme; anything else gets `scheme`.
 */
export function joinWebsite(scheme: string, typed: string): string {
  const t = typed.replace(/\s+/g, '');
  if (!t) return '';
  const m = t.match(SCHEME);
  if (m) return `${m[1].toLowerCase()}://${t.slice(m[0].length)}`;
  // "//example.com", or another scheme's leftovers: just the address.
  return scheme + t.replace(/^\/+/, '');
}

/** The link to save: https:// when it has no scheme, nothing when it's empty. */
export function normalizeWebsite(input: string | undefined): string | undefined {
  const t = (input ?? '').trim();
  if (!t) return undefined;
  const { scheme, rest } = splitWebsite(t);
  const link = joinWebsite(scheme, rest);
  return link && SCHEME.test(link) && link.length > scheme.length ? link : undefined;
}
