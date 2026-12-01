// Sanga Songs: one shared library of songs that everyone picks from for their stories. They live in
// "Sanga Drive/Sanga Songs" in Sanga's Google Drive (GDRIVE_*), or, without one, in a folder on this
// server's disk (SONGS_DIR, by default <data>/songs). Songs are added with `npm run songs-upload`.
// A song's title is its file name ("Kesariya - Arijit Singh.mp3" → title Kesariya, artist Arijit Singh).
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { gdriveFromEnv } from './gdrive.js';
import { rateLimited, sendJson, SECURITY_HEADERS } from './http.js';

export const AUDIO = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', webm: 'audio/webm' };
export const MAX_SONG_BYTES = 40_000_000;
const extOf = (name) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] || '').toLowerCase();
export const isSong = (name) => Object.hasOwn(AUDIO, extOf(name));

/** "Kesariya - Arijit Singh.mp3" → { title: 'Kesariya', artist: 'Arijit Singh' }. */
export function songName(file) {
  const base = file.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const at = base.indexOf(' - ');
  return at > 0 ? { title: base.slice(0, at).trim().slice(0, 100), artist: base.slice(at + 3).trim().slice(0, 100) } : { title: base.slice(0, 100), artist: '' };
}

/** Where the songs are: Google Drive, or a folder on disk. */
export function songStore(env = process.env) {
  const gd = gdriveFromEnv(env);
  if (gd) {
    return {
      where: `Google Drive, folder “${gd.songsWhere}”`,
      list: async () => (await gd.list(await gd.songsFolder())).filter((f) => isSong(f.name)),
      get: (id) => gd.get(id),
      put: async (name, buf) => gd.upload(name, buf, await gd.songsFolder(), AUDIO[extOf(name)]),
    };
  }
  const dir = env.SONGS_DIR || path.join(env.DATA_DIR || config.dataDir, 'songs');
  // On disk a song's id is its file name, encoded so it can't climb out of the folder.
  const idOf = (name) => Buffer.from(name).toString('base64url');
  const nameOf = (id) => { const n = Buffer.from(id, 'base64url').toString(); return n && !n.includes('/') && !n.includes('\\') && n !== '..' && isSong(n) ? n : null; };
  return {
    where: `folder ${dir}`,
    list: async () => {
      let names = [];
      try { names = await fs.promises.readdir(dir); } catch { return []; }
      const out = [];
      for (const name of names.filter(isSong)) {
        const st = await fs.promises.stat(path.join(dir, name)).catch(() => null);
        if (st?.isFile()) out.push({ id: idOf(name), name, size: st.size, mime: AUDIO[extOf(name)] });
      }
      return out;
    },
    get: async (id) => { const n = nameOf(id); return n ? fs.promises.readFile(path.join(dir, n)).catch(() => null) : null; },
    put: async (name, buf) => { await fs.promises.mkdir(dir, { recursive: true }); await fs.promises.writeFile(path.join(dir, name), buf); return idOf(name); },
  };
}

const store = songStore();
const LIST_MS = 5 * 60e3;
let listed = { at: 0, songs: [], byId: new Map() };
let listing = null;
async function library() {
  if (Date.now() - listed.at < LIST_MS) return listed;
  listing ??= store.list().then((files) => {
    const songs = files.filter((f) => f.size <= MAX_SONG_BYTES)
      .map((f) => ({ id: f.id, ...songName(f.name), size: f.size, type: AUDIO[extOf(f.name)] }))
      .sort((a, b) => a.title.localeCompare(b.title));
    listed = { at: Date.now(), songs, byId: new Map(songs.map((s) => [s.id, s])) };
    return listed;
  }).finally(() => { listing = null; });
  return listing;
}

export const routes = {
  // Every song in the library: id, title, artist, size.
  'GET /api/songs/library': async (req, res, me) => {
    if (rateLimited('songlib:' + me, 60, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    try { sendJson(res, 200, { songs: (await library()).songs }); }
    catch (err) {
      console.error('song library failed', err.message);
      if (listed.songs.length) return sendJson(res, 200, { songs: listed.songs }); // the last list
      sendJson(res, 502, { error: 'The songs can’t be opened right now' });
    }
  },
  // ?id= : one song's file, to hear it and pick the part.
  'GET /api/songs/library/file': async (req, res, me, token, url) => {
    if (rateLimited('songfile:' + me, 60, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    const id = String(url.searchParams.get('id') || '');
    let song;
    try { song = (await library()).byId.get(id); } catch { song = listed.byId.get(id); }
    if (!song) return sendJson(res, 404, { error: 'not found' });
    let buf;
    try { buf = await store.get(id); } catch (err) { console.error('song file failed', err.message); }
    if (!buf) return sendJson(res, 502, { error: 'The songs can’t be opened right now' });
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': song.type, 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=86400' });
    res.end(buf);
  },
};
