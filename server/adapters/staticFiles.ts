/**
 * Serves the built SPA (`vite build` output) with a client-side routing
 * fallback, so a deep link like `/my-band/admin/...` loads `index.html` and
 * React Router takes it from there.
 *
 * Media never comes through here — audio, scores and JSON configs are read
 * straight from the R2 public URL by the browser. This is ~2 MB of HTML, JS
 * and CSS, so files are read per request and only the gzip output is cached.
 *
 * `index.html` is served with per-page changes: every page gets its canonical
 * URL, and pages that aren't the portal's own (bands, admin, invites) get
 * `noindex`. `ireal.html` gets the shared song's title for link previews.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  // The sheet music engine's fonts and MuseScore style files (about 12 MB).
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mss': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

// TrueType/OpenType fonts aren't compressed inside (unlike woff/woff2), so
// gzip roughly halves them; each is compressed once, then kept in memory.
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.xml', '.map', '.ttf', '.otf', '.mss']);

/** Vite fingerprints everything under `assets/`, so it never changes in place. */
const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Everything else (index.html, public/ files) must revalidate on each load. */
const REVALIDATE = 'no-cache';

interface Resolved {
  filePath: string;
  stat: fs.Stats;
}

function resolveFile(root: string, pathname: string): Resolved | null {
  const filePath = path.join(root, pathname);
  // path.join normalizes `..`; anything that still lands outside root is refused.
  if (filePath !== root && !filePath.startsWith(root + path.sep)) return null;
  try {
    let stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      const index = path.join(filePath, 'index.html');
      stat = fs.statSync(index);
      return { filePath: index, stat };
    }
    return stat.isFile() ? { filePath, stat } : null;
  } catch {
    return null;
  }
}

/**
 * Whether a missing path was a request for a static file rather than a client
 * route. A bare dot isn't enough: band routes can contain one (`zenzi.music`),
 * so only Vite's output directory and extensions we actually serve count.
 */
function looksLikeFile(pathname: string): boolean {
  if (pathname.startsWith('/assets/') || pathname.startsWith(`/${SCORE_EDITOR_DIR}`)) return true;
  return path.extname(pathname).toLowerCase() in CONTENT_TYPES;
}

/** Presigned R2 URLs: media redirects and direct uploads land here. */
const R2_HOSTS = 'https://*.r2.cloudflarestorage.com';

/**
 * Where the SPA may load things from. Scripts only from us and YouTube's
 * player API, so an injected <script> or `javascript:` link can't run.
 * Inline styles stay allowed: React's `style` props are inline styles.
 *
 * Sent as Report-Only until a pass through the live app shows no
 * violations in the console; then it moves into `Content-Security-Policy`.
 */
export const CONTENT_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://www.youtube.com https://s.ytimg.com",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https://img.youtube.com https://i.ytimg.com https://*.googleusercontent.com ${R2_HOSTS}`,
  `media-src 'self' blob: ${R2_HOSTS}`,
  `connect-src 'self' https://www.youtube.com ${R2_HOSTS}`,
  "frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

/**
 * The score editor (dist/score-editor, MuseEncore's editor): the app opens it
 * in an iframe, so only our own pages may frame it. Its playback downloads
 * MuseScore's soundfont from GitHub on first use.
 */
const SCORE_EDITOR_DIR = 'score-editor/';
export const SCORE_EDITOR_POLICY = CONTENT_POLICY
  .replace(/connect-src [^;]*/, (d) => `${d} https://raw.githubusercontent.com`)
  .replace("frame-ancestors 'none'", "frame-ancestors 'self'");

/** HTTPS only, here and on every subdomain, once a browser has seen us over it. */
export const HSTS = 'max-age=31536000; includeSubDomains';

/**
 * On every file: no framing by other sites (clickjacking), no <base> or
 * plugin tricks, referrers cut to the origin across sites, and HTTPS only
 * (on Fly, where TLS is guaranteed).
 */
function securityHeaders(res: ServerResponse, framedBySelf = false): void {
  const ancestors = framedBySelf ? "'self'" : "'none'";
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', `frame-ancestors ${ancestors}; base-uri 'self'; object-src 'none'`);
  res.setHeader('Content-Security-Policy-Report-Only', framedBySelf ? SCORE_EDITOR_POLICY : CONTENT_POLICY);
  res.setHeader('X-Frame-Options', framedBySelf ? 'SAMEORIGIN' : 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (process.env.FLY_APP_NAME) res.setHeader('Strict-Transport-Security', HSTS);
}

const gzipCache = new Map<string, Buffer>();

function gzipped(filePath: string, stat: fs.Stats): Buffer {
  const key = `${filePath}:${stat.mtimeMs}:${stat.size}`;
  let buf = gzipCache.get(key);
  if (!buf) {
    buf = zlib.gzipSync(fs.readFileSync(filePath));
    gzipCache.set(key, buf);
  }
  return buf;
}

function send(req: IncomingMessage, res: ServerResponse, root: string, file: Resolved): void {
  const { filePath, stat } = file;
  const ext = path.extname(filePath).toLowerCase();
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const rel = path.relative(root, filePath).split(path.sep).join('/');

  res.setHeader('Content-Type', CONTENT_TYPES[ext] ?? 'application/octet-stream');
  const fingerprinted = rel.startsWith('assets/') || rel.startsWith(`${SCORE_EDITOR_DIR}assets/`);
  res.setHeader('Cache-Control', fingerprinted ? IMMUTABLE : REVALIDATE);
  res.setHeader('ETag', etag);
  securityHeaders(res, rel.startsWith(SCORE_EDITOR_DIR));

  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    res.end();
    return;
  }

  let body: Buffer = fs.readFileSync(filePath);
  if (COMPRESSIBLE.has(ext) && body.length > 1024) {
    res.setHeader('Vary', 'Accept-Encoding');
    if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
      body = gzipped(filePath, stat);
      res.setHeader('Content-Encoding', 'gzip');
    }
  }

  res.statusCode = 200;
  res.setHeader('Content-Length', body.length);
  res.end(req.method === 'HEAD' ? undefined : body);
}

/** Where the site lives, for canonical URLs. */
const SITE_URL = (process.env.SITE_URL ?? 'https://practiceportal.app').replace(/\/$/, '');

/** The placeholder in index.html's <head> that `sendIndex` fills in. */
const SEO_PLACEHOLDER = '<!-- seo -->';

/** The portal's own pages; everything else (bands, admin, invites) stays out of search. */
function indexable(pathname: string): boolean {
  return pathname === '/' || pathname.startsWith('/legal/') || pathname === '/help' || pathname.startsWith('/help/');
}

const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const text = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Works out a page's title from its path and query (server/core/pageTitles.ts). */
export type PageTitler = (pathname: string, query: URLSearchParams) => Promise<string>;

/**
 * index.html, with this page's title (tab and link previews), its canonical
 * URL, and, off the portal's own pages, noindex.
 */
async function sendIndex(
  req: IncomingMessage, res: ServerResponse, indexHtml: string, pathname: string, query: URLSearchParams, titler?: PageTitler,
): Promise<void> {
  const title = titler ? await titler(pathname, query) : null;
  // The URL a preview links back to keeps what picks the song, setlist or collection.
  const kept = new URLSearchParams([...query].filter(([k]) => k === 'setlist' || k === 'song' || k === 'tag'));
  const pageUrl = SITE_URL + encodeURI(pathname) + (kept.size ? `?${kept}` : '');
  const tags = [`<link rel="canonical" href="${attr(SITE_URL + encodeURI(pathname))}" />`];
  if (!indexable(pathname)) tags.push('<meta name="robots" content="noindex" />');
  let html = fs.readFileSync(indexHtml, 'utf8').replace(SEO_PLACEHOLDER, tags.join('\n    '));
  html = html.replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${attr(pageUrl)}$2`);
  if (title) {
    html = html
      .replace(/<title>[^<]*<\/title>/, `<title>${text(title)}</title>`)
      .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${attr(title)}$2`);
  }
  sendHtml(req, res, html);
}

/** The words a song's iReal Pro share page shows in the tab and in link previews. */
export function irealPageMeta(query: URLSearchParams): { title: string; description: string } | null {
  const clip = (v: string | null) => (v ?? '').trim().slice(0, 200);
  const song = clip(query.get('title'));
  if (!song) return null;
  const artist = clip(query.get('artist'));
  return {
    title: `“${song}” Chord Chart for iReal Pro`,
    description: `The chord chart for ${song}${artist ? ` by ${artist}` : ''}, from Practice Portal. Opens in the iReal Pro app.`,
  };
}

/**
 * The iReal Pro share page. The chart rides after the #, which never reaches
 * the server, so the link also carries the song's title and artist in its
 * query for the tab and link previews.
 */
function sendIreal(req: IncomingMessage, res: ServerResponse, filePath: string, query: URLSearchParams): void {
  let html = fs.readFileSync(filePath, 'utf8');
  const meta = irealPageMeta(query);
  if (meta) {
    html = html
      .replace(/<title>[^<]*<\/title>/, `<title>${text(meta.title)}</title>`)
      .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${attr(meta.title)}$2`)
      .replace(/(<meta name="description" content=")[^"]*(")/, `$1${attr(meta.description)}$2`)
      .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${attr(meta.description)}$2`);
  }
  sendHtml(req, res, html);
}

/** A page made per request: its ETag comes from what it says. */
function sendHtml(req: IncomingMessage, res: ServerResponse, html: string): void {
  let body = Buffer.from(html);
  const etag = `W/"${createHash('sha1').update(body).digest('base64url').slice(0, 16)}"`;
  res.setHeader('Content-Type', CONTENT_TYPES['.html']);
  res.setHeader('Cache-Control', REVALIDATE);
  res.setHeader('ETag', etag);
  securityHeaders(res);
  res.setHeader('Vary', 'Accept-Encoding');
  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    res.end();
    return;
  }
  if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    body = zlib.gzipSync(body);
    res.setHeader('Content-Encoding', 'gzip');
  }
  res.statusCode = 200;
  res.setHeader('Content-Length', body.length);
  res.end(req.method === 'HEAD' ? undefined : body);
}

export function createStaticHandler(root: string, opts: { pageTitle?: PageTitler } = {}) {
  const absRoot = path.resolve(root);
  const indexHtml = path.join(absRoot, 'index.html');
  const irealHtml = path.join(absRoot, 'ireal.html');
  if (!fs.existsSync(indexHtml)) {
    throw new Error(`No SPA build at ${indexHtml} — run \`npm run build\` first`);
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET, HEAD');
      res.end();
      return;
    }

    let pathname: string;
    const query = new URLSearchParams((req.url ?? '').split('?')[1]?.split('#')[0] ?? '');
    try {
      pathname = decodeURIComponent((req.url ?? '/').split('?')[0]);
    } catch {
      res.statusCode = 400;
      res.end();
      return;
    }

    const file = resolveFile(absRoot, pathname);
    if (file?.filePath === indexHtml) return sendIndex(req, res, indexHtml, pathname, query, opts.pageTitle);
    if (file?.filePath === irealHtml) return sendIreal(req, res, irealHtml, query);
    if (file) return send(req, res, absRoot, file);

    // A missing script or stylesheet must 404 — answering with index.html
    // would hand the browser HTML where it expects JS.
    if (looksLikeFile(pathname)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not found');
      return;
    }

    await sendIndex(req, res, indexHtml, pathname, query, opts.pageTitle);
  };
}
