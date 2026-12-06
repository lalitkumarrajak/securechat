// Google Drive, for Drive's sealed file pieces: each piece is a file in "Sanga Drive/<username>" of the
// Google account that signed in with `npm run google-drive-login`. The app only asks for the drive.file
// permission, so it can see and change only the files it made itself, nothing else in that Drive.
//
//   GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET   the Google Cloud OAuth client (type: Desktop app)
//   GDRIVE_REFRESH_TOKEN                     printed by `npm run google-drive-login`
//   GDRIVE_FOLDER                            the folder's name (default "Sanga Drive"; made if missing)
//   GDRIVE_FOLDER_ID                         or an exact folder id instead
//   GDRIVE_SONGS_FOLDER                      the songs everyone can put on a story, inside it (default "Sanga Songs")
//
// Tests point GDRIVE_TOKEN_URL / GDRIVE_API_URL / GDRIVE_UPLOAD_URL at a fake Google.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function gdriveFromEnv(env = process.env) {
  const clientId = env.GDRIVE_CLIENT_ID?.trim(), clientSecret = env.GDRIVE_CLIENT_SECRET?.trim(), refresh = env.GDRIVE_REFRESH_TOKEN?.trim();
  if (!clientId || !clientSecret || !refresh) return null;
  const TOKEN = env.GDRIVE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
  const API = (env.GDRIVE_API_URL || 'https://www.googleapis.com/drive/v3').replace(/\/+$/, '');
  const UPLOAD = (env.GDRIVE_UPLOAD_URL || 'https://www.googleapis.com/upload/drive/v3').replace(/\/+$/, '');
  const folderName = env.GDRIVE_FOLDER?.trim() || 'Sanga Drive';

  // ---------- access ----------
  let token = null; // { value, exp, scope }
  async function accessToken(fresh = false) {
    if (!fresh && token && token.exp > Date.now()) return token.value;
    const res = await fetch(TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refresh, grant_type: 'refresh_token' }),
      signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      // invalid_grant: the sign-in was withdrawn or expired (e.g. the consent screen left in "Testing").
      throw new Error(`Google sign-in failed (${data.error || res.status}): run npm run google-drive-login again`);
    }
    token = { value: data.access_token, exp: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 60_000, scope: String(data.scope ?? '') };
    return token.value;
  }

  /** A signed-in request; tries again when Google says slow down or has a hiccup, and once with a new token on 401. */
  async function call(method, url, { body, headers = {}, ok404 = false } = {}) {
    let renewed = false;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method, body,
        headers: { ...headers, Authorization: `Bearer ${await accessToken(renewed)}` },
        signal: AbortSignal.timeout(120_000),
      }).catch((e) => ({ status: 0, ok: false, err: e }));
      if (res.ok) return res;
      if (res.status === 404 && ok404) return null;
      if (res.status === 401 && !renewed) { renewed = true; continue; }
      const text = res.text ? await res.text().catch(() => '') : String(res.err?.message ?? '');
      const busy = res.status === 0 || res.status === 429 || res.status >= 500 || (res.status === 403 && /rate|limit/i.test(text));
      if (busy && attempt < 4) { await sleep(500 * 2 ** attempt + Math.random() * 250); continue; }
      throw new Error(`Google Drive ${method} ${res.status}: ${text.slice(0, 200)}`);
    }
  }

  // ---------- the folders: "Sanga Drive", and in it one per person ----------
  const FOLDER = 'application/vnd.google-apps.folder';
  const quote = (v) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  async function findOrMake(name, parent) {
    const q = `name = ${quote(name)} and mimeType = '${FOLDER}' and trashed = false${parent ? ` and ${quote(parent)} in parents` : ''}`;
    const found = await (await call('GET', `${API}/files?${new URLSearchParams({ q, spaces: 'drive', fields: 'files(id)', pageSize: '1' })}`)).json();
    if (found.files?.[0]?.id) return found.files[0].id;
    const made = await (await call('POST', `${API}/files?fields=id`, {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }),
    })).json();
    return made.id;
  }
  let folderP = env.GDRIVE_FOLDER_ID?.trim() ? Promise.resolve(env.GDRIVE_FOLDER_ID.trim()) : null;
  function folder() {
    return (folderP ??= findOrMake(folderName).catch((e) => { folderP = null; throw e; }));
  }
  const users = new Map(); // username -> Promise<folder id>
  function userFolder(u) {
    let p = users.get(u);
    if (!p) {
      p = folder().then((root) => findOrMake(u, root)).catch((e) => { users.delete(u); throw e; });
      users.set(u, p);
    }
    return p;
  }

  // The shared songs: "Sanga Drive/Sanga Songs". Only songs uploaded through Sanga (npm run songs-upload)
  // are seen there: with drive.file, files put in by hand on drive.google.com stay invisible to it.
  const songsName = env.GDRIVE_SONGS_FOLDER?.trim() || 'Sanga Songs';
  let songsP = null;
  function songsFolder() {
    return (songsP ??= folder().then((root) => findOrMake(songsName, root)).catch((e) => { songsP = null; throw e; }));
  }
  /** The files (not folders) in a folder: id, name, size, type. */
  async function list(parent) {
    const out = [];
    let pageToken = '';
    do {
      const q = `${quote(parent)} in parents and mimeType != '${FOLDER}' and trashed = false`;
      const page = await (await call('GET', `${API}/files?${new URLSearchParams({ q, spaces: 'drive', fields: 'nextPageToken,files(id,name,size,mimeType)', pageSize: '1000', ...(pageToken ? { pageToken } : {}) })}`)).json();
      out.push(...(page.files ?? []).map((f) => ({ id: f.id, name: String(f.name ?? ''), size: Number(f.size) || 0, mime: f.mimeType || '' })));
      pageToken = page.nextPageToken || '';
    } while (pageToken);
    return out;
  }
  async function upload(name, buf, parent, mime = 'application/octet-stream') {
    const boundary = 'sanga' + Math.random().toString(36).slice(2);
    const meta = JSON.stringify({ name, parents: [parent], mimeType: mime });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
      buf,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const res = await call('POST', `${UPLOAD}/files?uploadType=multipart&fields=id`, { body, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` } });
    const { id } = await res.json();
    if (!id) throw new Error('Google Drive gave no file id');
    return id;
  }

  /** Pieces saved straight in "Sanga Drive" before there were folders per person ("<user>-<file>-<i>"):
   *  each moves into its owner's folder. Returns how many moved. */
  async function tidy() {
    const root = await folder();
    let moved = 0, pageToken = '';
    const loose = [];
    do {
      const q = `${quote(root)} in parents and mimeType != '${FOLDER}' and trashed = false`;
      const page = await (await call('GET', `${API}/files?${new URLSearchParams({ q, spaces: 'drive', fields: 'nextPageToken,files(id,name)', pageSize: '1000', ...(pageToken ? { pageToken } : {}) })}`)).json();
      loose.push(...(page.files ?? []));
      pageToken = page.nextPageToken || '';
    } while (pageToken);
    for (const f of loose) {
      const u = /^([a-z0-9_.]{3,24})-/.exec(f.name ?? '')?.[1];
      if (!u) continue;
      const to = await userFolder(u);
      await call('PATCH', `${API}/files/${encodeURIComponent(f.id)}?${new URLSearchParams({ addParents: to, removeParents: root, fields: 'id' })}`, {
        headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      moved++;
    }
    return moved;
  }

  return {
    name: 'Google Drive', where: folderName, folder, userFolder, tidy,
    /** Saves the bytes as a new file, in `user`'s folder (or "Sanga Drive" itself); its Google Drive id. */
    async put(name, buf, user) { return upload(name, buf, user ? await userFolder(user) : await folder()); },
    songsFolder, songsWhere: `${folderName}/${songsName}`, list, upload,
    async get(id) {
      const res = await call('GET', `${API}/files/${encodeURIComponent(id)}?alt=media`, { ok404: true });
      return res ? Buffer.from(await res.arrayBuffer()) : null;
    },
    async del(id) { await call('DELETE', `${API}/files/${encodeURIComponent(id)}`, { ok404: true }); },
    /** Whether the sign-in may read the whole Drive (drive.readonly or drive), not only Sanga's own files. */
    async canBrowse() {
      await accessToken();
      return token.scope.split(/\s+/).some((s) => s === 'https://www.googleapis.com/auth/drive.readonly' || s === 'https://www.googleapis.com/auth/drive');
    },
    /** One page of the Drive, folders first: what's in `folder` ('root': My Drive), or what matches `q`. */
    async browse({ folder = 'root', q = '', pageToken = '' } = {}) {
      const query = q ? `name contains ${quote(q)} and trashed = false` : `${quote(folder)} in parents and trashed = false`;
      const page = await (await call('GET', `${API}/files?${new URLSearchParams({
        q: query, spaces: 'drive', orderBy: 'folder,name_natural', pageSize: '200',
        fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,parents)', ...(pageToken ? { pageToken } : {}),
      })}`)).json();
      return {
        next: page.nextPageToken || '',
        files: (page.files ?? []).map((f) => ({ id: f.id, name: String(f.name ?? ''), mime: f.mimeType || '', size: Number(f.size) || 0, modified: Date.parse(f.modifiedTime) || 0, folder: f.mimeType === FOLDER })),
      };
    },
    /** A file's or folder's name, type, size and parent; null if there's none. */
    async meta(id) {
      const res = await call('GET', `${API}/files/${encodeURIComponent(id)}?fields=id,name,mimeType,size,parents,trashed`, { ok404: true });
      if (!res) return null;
      const f = await res.json();
      return { id: f.id, name: String(f.name ?? ''), mime: f.mimeType || '', size: Number(f.size) || 0, parent: f.parents?.[0] ?? '', folder: f.mimeType === FOLDER };
    },
    /** The file's bytes as Google sends them (a Response to pipe on), as `exportAs` for a Google Doc;
     *  `range` passed on for video. No overall time limit: big files take as long as they take. */
    async stream(id, { exportAs = '', range = '', signal } = {}) {
      const url = exportAs
        ? `${API}/files/${encodeURIComponent(id)}/export?${new URLSearchParams({ mimeType: exportAs })}`
        : `${API}/files/${encodeURIComponent(id)}?alt=media`;
      const go = async (fresh) => fetch(url, { signal, headers: { Authorization: `Bearer ${await accessToken(fresh)}`, ...(range ? { Range: range } : {}) } });
      let res = await go(false);
      if (res.status === 401) res = await go(true);
      return res;
    },
    /** The Google account's space: its plan's limit (null when unlimited) and what's used, in bytes. */
    async quota() {
      const { storageQuota: q = {} } = await (await call('GET', `${API}/about?fields=storageQuota`)).json();
      const n = (v) => (v == null || v === '' ? null : Number(v));
      return { limit: n(q.limit), usage: n(q.usage) ?? 0, inDrive: n(q.usageInDrive) ?? 0, trash: n(q.usageInDriveTrash) ?? 0 };
    },
  };
}
