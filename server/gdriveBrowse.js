// The admin's own Google Drive, read-only, inside Sanga Drive: list folders, search, open or download a
// file. Only for the admin (isAdmin.js, checked on every request), and only once Sanga signed in to
// Google with read access to the whole Drive (`npm run google-drive-login` asks for drive.readonly).
// Nothing here can change or delete anything in the Google Drive.
//
// A file is fetched through a link that works for an hour and only for that one file: the browser opens
// it straight (a video asks for parts of it as it plays), which an Authorization header can't do.
// Kinds a browser could run as a page (HTML, SVG, …) are only ever downloaded, never shown, and each
// file is sent with a sandboxing Content-Security-Policy, so nothing in the Drive runs on Sanga's site.
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { clientIp, rateLimited, readJson, SECURITY_HEADERS, sendJson, sha256 } from './http.js';
import { driveSetup } from './drive.js';
import { isAdmin } from './isAdmin.js';

const ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
const LINK_MS = 3600e3;
const MAX_LINKS = 500;

// Google's own documents have no bytes of their own: shown as PDF, downloaded as Office files.
const G = 'application/vnd.google-apps.';
const EXPORTS = {
  [G + 'document']: { open: 'application/pdf', download: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'] },
  [G + 'spreadsheet']: { open: 'application/pdf', download: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx'] },
  [G + 'presentation']: { open: 'application/pdf', download: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', '.pptx'] },
  [G + 'drawing']: { open: 'application/pdf', download: ['application/pdf', '.pdf'] },
};
// What may be shown in the browser rather than downloaded: nothing that can hold script.
const SHOWABLE = /^(image\/(png|jpeg|gif|webp|avif|bmp)|application\/pdf|video\/(mp4|webm|ogg|quicktime)|audio\/(mpeg|mp4|ogg|wav|webm|aac|flac|x-m4a)|text\/plain)$/;

const links = new Map(); // sha256(token) -> { u, id, mode, name, mime, exportAs, exp }
setInterval(() => { const now = Date.now(); for (const [k, l] of links) if (l.exp < now) links.delete(k); }, 60e3).unref();

const gd = () => driveSetup.gd;
/** Answers and returns null unless `me` is the admin and the Google Drive can be read; else the client. */
async function ready(res, me) {
  if (!(await isAdmin(me))) { sendJson(res, 403, { error: 'Only the admin can do that' }); return null; }
  if (rateLimited('admin-gd:' + me, 120, 60e3)) { sendJson(res, 429, { error: 'Slow down' }); return null; }
  const g = gd();
  if (!g) { sendJson(res, 200, { ready: false, reason: 'none' }); return null; }
  try {
    if (!(await g.canBrowse())) { sendJson(res, 200, { ready: false, reason: 'scope' }); return null; }
  } catch (e) { console.error('google drive:', e.message); sendJson(res, 502, { error: 'Couldn’t reach Google Drive' }); return null; }
  return g;
}

/** A file name safe for Content-Disposition. */
const disposition = (kind, name) => {
  const clean = name.replace(/[\x00-\x1f\x7f"\\/]/g, '_').slice(0, 200) || 'file';
  return `${kind}; filename="${clean.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
};

export const PUBLIC = ['GET /api/gdrive/file'];

export const routes = {
  // What's in a folder of the Google Drive ('root': My Drive), or what matches a search.
  'GET /api/admin/gdrive': async (req, res, me, token, url) => {
    const g = await ready(res, me);
    if (!g) return;
    const folder = url.searchParams.get('folder') || 'root';
    const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
    const page = url.searchParams.get('page') || '';
    if (folder !== 'root' && !ID_RE.test(folder)) return sendJson(res, 400, { error: 'Bad request' });
    if (page && (page.length > 500 || !/^[\w\-.~]+$/.test(page))) return sendJson(res, 400, { error: 'Bad request' });
    try { sendJson(res, 200, { ready: true, ...(await g.browse({ folder, q, pageToken: page })) }); }
    catch (e) { console.error('google drive:', e.message); sendJson(res, 502, { error: 'Couldn’t reach Google Drive' }); }
  },

  // A link to open (shown in the browser where that's safe) or download one file, for an hour.
  'POST /api/admin/gdrive/link': async (req, res, me) => {
    const g = await ready(res, me);
    if (!g) return;
    const { id, mode } = await readJson(req, 500);
    if (typeof id !== 'string' || !ID_RE.test(id) || (mode !== 'open' && mode !== 'download')) return sendJson(res, 400, { error: 'Bad request' });
    let f;
    try { f = await g.meta(id); } catch (e) { console.error('google drive:', e.message); return sendJson(res, 502, { error: 'Couldn’t reach Google Drive' }); }
    if (!f || f.folder) return sendJson(res, 404, { error: 'File not found' });
    let exportAs = '', name = f.name, mime = f.mime;
    if (mime.startsWith(G)) {
      const ex = EXPORTS[mime];
      if (!ex) return sendJson(res, 400, { error: 'This kind of Google file can’t be opened here' });
      if (mode === 'open') { exportAs = mime = ex.open; }
      else {
        const [type, ext] = ex.download;
        exportAs = mime = type;
        if (!name.toLowerCase().endsWith(ext)) name += ext;
      }
    }
    if (links.size >= MAX_LINKS) links.delete(links.keys().next().value);
    const t = crypto.randomBytes(32).toString('base64url');
    links.set(sha256(t), { u: me, id, mode: mode === 'open' && SHOWABLE.test(mime) ? 'open' : 'download', name, mime, exportAs, exp: Date.now() + LINK_MS });
    sendJson(res, 200, { url: `/api/gdrive/file?t=${t}`, shown: mode === 'open' && SHOWABLE.test(mime) });
  },

  // The file itself, through the link (no sign-in header: the link is the key, and it's the admin's).
  'GET /api/gdrive/file': async (req, res, me, token, url) => {
    if (rateLimited('gdfile:' + clientIp(req), 600, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    const t = url.searchParams.get('t');
    const l = typeof t === 'string' && t.length < 100 ? links.get(sha256(t)) : null;
    if (!l || l.exp < Date.now() || !gd() || !(await isAdmin(l.u))) return sendJson(res, 404, { error: 'This link doesn’t work any more' });
    const range = /^bytes=\d*-\d*$/.test(String(req.headers.range ?? '')) && !l.exportAs ? String(req.headers.range) : '';
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    let up;
    try { up = await gd().stream(l.id, { exportAs: l.exportAs, range, signal: abort.signal }); }
    catch (e) { if (!abort.signal.aborted) console.error('google drive:', e.message); return res.headersSent || sendJson(res, 502, { error: 'Couldn’t reach Google Drive' }); }
    if (!up.ok || !up.body) {
      await up.body?.cancel().catch(() => {});
      return sendJson(res, up.status === 404 ? 404 : up.status === 416 ? 416 : 502, { error: up.status === 404 ? 'File not found' : 'Couldn’t reach Google Drive' });
    }
    const shown = l.mode === 'open';
    const headers = {
      ...SECURITY_HEADERS,
      // Nothing from the Drive runs here; a PDF needs the browser's own viewer, which a sandbox would stop.
      'Content-Security-Policy': l.mime === 'application/pdf' && shown
        ? "default-src 'none'; object-src 'self'; frame-ancestors 'none'"
        : "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox",
      'Content-Type': shown ? l.mime : (l.exportAs || 'application/octet-stream'),
      'Content-Disposition': disposition(shown ? 'inline' : 'attachment', l.name),
      'Cache-Control': 'private, no-store',
    };
    for (const h of ['content-length', 'content-range', 'accept-ranges']) { const v = up.headers.get(h); if (v) headers[h] = v; }
    res.writeHead(up.status === 206 ? 206 : 200, headers);
    Readable.fromWeb(up.body).on('error', () => res.destroy()).pipe(res);
  },
};
