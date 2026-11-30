/**
 * Whether `text` could be a real email address: one @, something before it,
 * and a domain with a dot and a top-level part of at least two letters. It
 * can't tell whether the mailbox exists, only that the address isn't
 * plainly mistyped. The server makes its own (looser) check.
 */
export function looksLikeEmail(text: string): boolean {
  const email = text.trim();
  if (email.length > 254 || /\s/.test(email)) return false;
  const at = email.lastIndexOf('@');
  if (at < 1 || email.indexOf('@') !== at) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();
  if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  if (!labels.every((l) => /^[a-z0-9-]+$/.test(l) && !l.startsWith('-') && !l.endsWith('-'))) return false;
  return /^[a-z]{2,}$/.test(labels[labels.length - 1]);
}
