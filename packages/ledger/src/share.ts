// What was shared to Sanga from another app (Share → Sanga on a payment receipt, a statement PDF or a
// bank SMS). The service worker keeps it in a cache of its own for the moment it takes Sanga to open.
// The share sheet looks at it (peekShared) to send it to chats; the app it's then sent to (Split or
// Accounts) takes it, which deletes it, so a receipt or statement never lingers there.
const CACHE = 'sanga-share';

export interface Shared { file?: File; text?: string }

async function read(): Promise<Shared | null> {
  if (typeof caches === 'undefined') return null;
  const c = await caches.open(CACHE);
  const meta = await c.match('/share/meta');
  if (!meta) return null;
  const m = (await meta.json()) as { name?: string; type?: string; text?: string };
  const f = await c.match('/share/file');
  const file = f ? new File([await f.blob()], m.name || 'shared', { type: m.type || 'application/octet-stream' }) : undefined;
  return { file, text: m.text || undefined };
}

/** What was shared, left in place for the app it goes to next. */
export async function peekShared(): Promise<Shared | null> {
  try { return await read(); } catch { return null; }
}

/** What was shared, deleted as it's read. */
export async function takeShared(): Promise<Shared | null> {
  try { return await read(); } catch { return null; } finally { void dropShared(); }
}

/** Nothing more will use it. */
export const dropShared = () => (typeof caches === 'undefined' ? Promise.resolve(false) : caches.delete(CACHE).catch(() => false));
