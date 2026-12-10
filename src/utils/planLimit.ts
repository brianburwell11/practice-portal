import { showOutOfRoom } from '../store/dialogStore';

/**
 * After a failed request: if the server refused because the band is out of
 * hours on its plan (402, `code: 'hours'`), say so in the out-of-room dialog,
 * which lets a member ask the Owner for more. The caller still throws or
 * shows the message as usual.
 *
 * `bandId` for routes that don't carry it in the path (`/api/r2/presign`).
 */
export function reportLimit(url: string, status: number, body: unknown, bandId?: string): void {
  if (status !== 402 || !body || typeof body !== 'object') return;
  const b = body as { code?: unknown; owner?: unknown };
  if (b.code !== 'hours') return;
  const id = bandId ?? /\/api\/bands\/([^/?#]+)/.exec(url)?.[1];
  if (!id) return;
  showOutOfRoom({ bandId: decodeURIComponent(id), owner: b.owner === true });
}
