/**
 * Node `http` adapter for the API core, shared by every Node host: the Vite
 * dev middleware and the standalone server in `server/main.ts`.
 *
 * It does one job: turn an `IncomingMessage` into a `CoreRequest`, hand it to
 * the matched route, and write the `CoreResponse` back.
 */
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseCookies } from '../core/auth/cookies';
import { GUEST_COOKIE, guestTokens, resolveGuests, type GuestGrant } from '../core/auth/guests';
import { hashToken, resolveSession, SESSION_COOKIE } from '../core/auth/sessions';
import { asRead, clearCache, memo } from '../core/cache';
import { maybeFlushUptime } from '../core/costs/uptime';
import { matchRoute, runRoute } from '../core/router';
import { clientIp, hit, limitFor } from '../core/rateLimit';
import { HttpError } from '../core/http';
import { withViewAs } from '../core/auth/viewAs';
import { HSTS } from './staticFiles';
import type { Actor, CoreResponse, RequestBody, RouteDef } from '../core/types';
import {
  makeScratchDir,
  readBody,
  readBodyBytes,
  readMultipart,
  removeScratchDir,
} from './nodeRequest';

function setHeaders(res: ServerResponse, headers: CoreResponse['headers']): void {
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (Array.isArray(value) && value.length === 0) continue;
    res.setHeader(name, value);
  }
}

export function sendJson(res: ServerResponse, { status, body, headers }: CoreResponse): void {
  res.statusCode = status;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (process.env.FLY_APP_NAME) res.setHeader('Strict-Transport-Security', HSTS);
  setHeaders(res, headers);
  if (status >= 300 && status < 400) {
    res.end();
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

/**
 * `https://host[:port]` as the browser addressed us. Fly terminates TLS and
 * says so in X-Forwarded-Proto; the Vite dev server serves HTTPS itself —
 * over HTTP/2, which has no Host header, only the `:authority` pseudo-header.
 * Missing that once turned `https://localhost:5173` into `https://localhost`.
 */
export function requestOrigin(req: Pick<IncomingMessage, 'headers' | 'socket'>): string {
  const forwarded = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  const proto = forwarded || ((req.socket as { encrypted?: boolean } | undefined)?.encrypted ? 'https' : 'http');
  const host = req.headers.host ?? req.headers[':authority'];
  return `${proto}://${typeof host === 'string' && host ? host : 'localhost'}`;
}

async function resolveGuestCookie(cookies: Record<string, string>): Promise<GuestGrant[]> {
  const tokens = guestTokens(cookies[GUEST_COOKIE]);
  if (!tokens.length || !process.env.DATABASE_URL) return [];
  try {
    // Cached briefly (server/core/cache.ts): every request carries the cookie.
    // A link can reach its expiry while its lookup is cached, and nothing
    // clears the cache then, so drop expired grants from the cached answer.
    const key = `guests:${tokens.map(hashToken).sort().join(',')}`;
    const grants = await memo(key, () => resolveGuests(tokens));
    const now = Date.now();
    return grants.filter((g) => !g.expiresAt || g.expiresAt.getTime() > now);
  } catch (err) {
    console.error('[auth] guest link lookup failed:', err);
    throw new IdentityUnavailable();
  }
}

async function resolveActor(cookies: Record<string, string>): Promise<Actor | undefined> {
  const token = cookies[SESSION_COOKIE];
  if (!token || !process.env.DATABASE_URL) return undefined;
  try {
    // Cached briefly (server/core/cache.ts): every request carries the cookie.
    // Signing out is a write, which clears the cache.
    return await memo(`session:${hashToken(token)}`, () => resolveSession(token));
  } catch (err) {
    // Not "signed out": answering anonymously here would show a signed-in
    // person as signed out, and the offline cache would keep that answer.
    console.error('[auth] session lookup failed:', err);
    throw new IdentityUnavailable();
  }
}

/** GET routes that write: the sign-in routes, except `/api/me`, which only reads. */
export function writesOnGet(routeName: string): boolean {
  return routeName.startsWith('auth.') && routeName !== 'auth.me';
}

/** The session or guest link couldn't be checked (the database is unreachable). */
class IdentityUnavailable extends Error {}

/**
 * A successful read, revalidated on every use — the same `no-cache` R2 sets
 * on its JSON — with an ETag so an unchanged document costs a 304, not a body.
 */
function sendCacheableJson(req: IncomingMessage, res: ServerResponse, { status, body, headers }: CoreResponse, personal: boolean): void {
  const text = JSON.stringify(body);
  // The document's revision is part of its identity: saving the same content
  // again bumps it, and a 304 would hand back the old one.
  const rev = headers?.['X-Doc-Rev'];
  const etag = `"${createHash('sha1').update(rev ? `${rev}:${text}` : text).digest('base64url')}"`;
  setHeaders(res, headers);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // A signed-in or guest response may differ per person, so no shared cache may keep it.
  res.setHeader('Cache-Control', personal ? 'private, no-cache' : 'no-cache');
  res.setHeader('ETag', etag);
  res.setHeader('Vary', 'Accept-Encoding');
  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    res.end();
    return;
  }
  res.statusCode = status;
  // A song config with its tapMap runs to tens of KB of very repetitive JSON.
  // Compressed off the event loop, so one big response doesn't hold up others.
  // Brotli where the browser takes it (smaller), else gzip.
  const accept = String(req.headers['accept-encoding'] ?? '');
  if (text.length > 1024 && /\b(br|gzip)\b/.test(accept)) {
    const br = /\bbr\b/.test(accept);
    const done = (err: Error | null, out: Buffer) => {
      if (err) {
        res.end(text);
        return;
      }
      res.setHeader('Content-Encoding', br ? 'br' : 'gzip');
      res.end(out);
    };
    if (br) {
      zlib.brotliCompress(text, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }, done);
    } else {
      zlib.gzip(text, done);
    }
    return;
  }
  res.end(text);
}

/** JSON bodies past this are refused (413). A long song's config with its tapMap is well under. */
const MAX_JSON_BYTES = 2 * 1024 * 1024;
/** A multipart route that doesn't set its own limits: one file, 10 MB. */
const DEFAULT_UPLOAD_LIMITS = { files: 1, fileSize: 10 * 1024 * 1024 };

/**
 * Read the body in whatever shape the route declared. Multipart routes stream
 * into `tmpDir`, which the caller removes once the response is written.
 */
async function loadBody(
  req: IncomingMessage,
  route: RouteDef,
  tmpDir: string | undefined,
): Promise<RequestBody> {
  switch (route.body) {
    case 'json': {
      const text = await readBody(req, route.maxBodyBytes ?? MAX_JSON_BYTES);
      try {
        return { body: JSON.parse(text) };
      } catch {
        throw new HttpError(400, 'Malformed JSON');
      }
    }
    case 'multipart':
      return { files: await readMultipart(req, tmpDir!, route.limits ?? DEFAULT_UPLOAD_LIMITS), tmpDir };
    case 'raw':
      return { rawBody: await readBodyBytes(req, route.maxBodyBytes ?? MAX_JSON_BYTES) };
    default:
      return {};
  }
}

/**
 * Returns a handler that resolves `true` if it answered the request, or
 * `false` if no route matched and the caller should fall through.
 */
export function createApiHandler() {
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const [pathname, search = ''] = (req.url ?? '').split('?');
    const matched = matchRoute(req.method ?? '', pathname);
    if (!matched) return false;

    const { route, params } = matched;
    const cookies = parseCookies(req.headers.cookie);
    const origin = requestOrigin(req);

    // Rate limits (server/core/rateLimit.ts), before any work is done.
    const limit = limitFor(route.name, route.method);
    const ip = clientIp(req);
    const { allowed, retryAfter } = hit(limit.name, limit.bucket, ip);
    if (!allowed) {
      res.setHeader('Retry-After', String(retryAfter));
      if (limit.name === 'auth') {
        // Sign-in is a page navigation: back to the home page, where the
        // account menu shows `signin_error` as a banner.
        const minutes = Math.ceil(retryAfter / 60);
        const message = `Too many sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
        sendJson(res, { status: 302, body: null, headers: { Location: `/?signin_error=${encodeURIComponent(message)}` } });
      } else {
        sendJson(res, { status: 429, body: { error: 'Too many requests. Wait a moment and try again.' } });
      }
      return true;
    }

    // Cross-site request forgery: a state-changing request that carries our
    // session cookie must come from our own pages. SameSite=Lax already stops
    // browsers attaching the cookie cross-site; this closes the gap for
    // same-site-but-other-origin requests and older browsers.
    if (req.method !== 'GET' && req.method !== 'HEAD' && cookies[SESSION_COOKIE]
        && req.headers.origin !== origin) {
      sendJson(res, { status: 403, body: { error: 'Cross-origin request refused' } });
      return true;
    }

    let actor: Actor | undefined;
    let guests: GuestGrant[];
    try {
      // Attached outside the session cache: it changes without signing in again.
      actor = withViewAs(await resolveActor(cookies), cookies);
      guests = await resolveGuestCookie(cookies);
    } catch (err) {
      if (!(err instanceof IdentityUnavailable)) throw err;
      // A failure, so the app (and its offline cache) keeps what it knew.
      res.setHeader('Retry-After', '5');
      sendJson(res, { status: 503, body: { error: 'Can’t reach the server’s database right now. Try again in a moment.' } });
      return true;
    }

    const query = new URLSearchParams(search);
    const tmpDir = route.body === 'multipart'
      ? makeScratchDir(`pp-${route.name}-`)
      : undefined;

    try {
      const run = () => runRoute(route, { params, query, cookies, origin, actor, guests, headers: req.headers, ip }, () =>
        loadBody(req, route, tmpDir),
      );
      // A read may take rarely changing rows from the cache (memoOnRead).
      const reads = (req.method === 'GET' || req.method === 'HEAD') && !writesOnGet(route.name);
      const response = reads ? await asRead(run) : await run();
      if (route.method === 'GET' && response.status === 200) {
        sendCacheableJson(req, res, response, !!(cookies[SESSION_COOKIE] || cookies[GUEST_COOKIE]));
      } else {
        sendJson(res, response);
      }
    } finally {
      if (tmpDir) removeScratchDir(tmpDir);
      // Anything that may have written makes every cached read stale: every
      // non-GET request, and the sign-in routes, which create sessions and
      // accept invites on GET. Not `auth.me` (GET /api/me), which only reads:
      // the app calls it on every load, and clearing there emptied the cache
      // for everyone each time anyone opened the app.
      if ((req.method !== 'GET' && req.method !== 'HEAD') || writesOnGet(route.name)) clearCache();
      // The database is awake now, so it's a cheap moment to record uptime.
      maybeFlushUptime();
    }
    return true;
  };
}
