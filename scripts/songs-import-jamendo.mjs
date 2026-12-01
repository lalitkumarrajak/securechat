// Fills Sanga Songs with royalty-free music from Jamendo (jamendo.com), through its official API. Its
// track search returns nothing for new apps, so the songs come from the playlists people made for each
// mood (named "birthday", "party", "romantic", "bollywood", …), taken in turns from each playlist so no
// single one fills a mood. Only tracks their artists allow to be downloaded, under a Creative Commons
// licence that allows sharing and cutting a part of them (no "NoDerivatives"). Each goes into
// "Sanga Drive/Sanga Songs" as "Title - Artist.mp3"; songs already there are skipped, so it can be run
// again. The credits (title, artist, licence, link), which the licences ask for, go to jamendo-credits.csv.
//
//   npm run songs-import-jamendo                  (asks for the Jamendo client id)
//   JAMENDO_CLIENT_ID=… npm run songs-import-jamendo -- romantic=60 birthday=20
//
// A free client id: devportal.jamendo.com → sign up → "Create an application". Google Drive settings
// as for `npm run songs-upload` (GDRIVE_* from the environment, or asked for).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { MAX_SONG_BYTES, songStore } from '../server/songLibrary.js';

/** Mood → how many tracks, and the playlist names searched for it. */
export const MOODS = {
  birthday: { n: 25, names: ['birthday'] },
  celebration: { n: 25, names: ['party', 'celebration', 'happy'] },
  romantic: { n: 40, names: ['romantic', 'love'] },
  bollywood: { n: 20, names: ['bollywood', 'hindi', 'indian', 'desi', 'punjabi', 'bhangra'] },
};
/** Playlists looked at per name. */
const PLAYLISTS_PER_NAME = 50;

/** A licence that lets everyone share the song and use a part of it: any Creative Commons one but ND. */
export const okLicence = (url) => /creativecommons\.org\/licenses\/(by|by-sa|by-nc|by-nc-sa)\//.test(String(url || ''));
/** A file name that works everywhere, as "Title - Artist.mp3". */
export const fileName = (title, artist) => `${String(title).trim()} - ${String(artist).trim()}`
  .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) + '.mp3';

/** What went wrong, with the network's own reason ("ECONNRESET", "ETIMEDOUT", …) rather than "fetch failed". */
export const reason = (e) => {
  const c = e?.cause;
  const why = c?.code || c?.message;
  return why && why !== e.message ? `${e.message} (${why})` : String(e?.message || e);
};

/** Jamendo's answer that trying again won't change (a wrong client id, a suspended app). */
class JamendoRefused extends Error {}

/**
 * Fetches, trying again after a short pause when the connection breaks, times out, or Jamendo is
 * briefly overloaded (429, 5xx). Other answers come back at once.
 */
export async function fetchRetrying(url, { timeout, pauseMs = 1000, tries = 3 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
      if ((r.status === 429 || r.status >= 500) && attempt < tries) { await r.body?.cancel(); throw new Error(`HTTP ${r.status}`); }
      return r;
    } catch (e) {
      if (attempt >= tries) throw e;
      await new Promise((ok) => setTimeout(ok, pauseMs * attempt));
    }
  }
}

async function getJson(url, pauseMs) {
  const r = await fetchRetrying(url, { timeout: 20_000, pauseMs });
  if (!r.ok) throw new Error(`Jamendo ${r.status}`);
  const body = await r.json();
  if (body?.headers?.status && body.headers.status !== 'success') throw new JamendoRefused(`Jamendo: ${body.headers.error_message || body.headers.status}`);
  return body;
}

/** Why a track can't be brought in, or '' when it can. */
export const unusable = (t) => (t.audiodownload_allowed === false || !t.audiodownload ? 'no download' : !okLicence(t.license_ccurl) ? 'licence' : '');

/**
 * The tracks for a mood that can be imported: from the playlists named for it, one from each playlist
 * in turn. Also says how many were found and why the others were left out. A search or playlist that
 * still can't be read after trying again is skipped and counted; Jamendo refusing the client id stops.
 */
export async function tracksFor(mood, { clientId, api, n, names, pauseMs }) {
  const base = { client_id: clientId, format: 'json' };
  const ids = [], unread = { count: 0, why: '' };
  const tryRead = async (url) => {
    try { return await getJson(url, pauseMs); }
    catch (e) {
      if (e instanceof JamendoRefused) throw e;
      unread.count++; unread.why ||= reason(e);
      return { results: [] };
    }
  };
  for (const name of names) {
    const { results = [] } = await tryRead(`${api}/playlists/?${new URLSearchParams({ ...base, limit: String(PLAYLISTS_PER_NAME), namesearch: name })}`);
    for (const p of results) if (!ids.includes(String(p.id))) ids.push(String(p.id));
  }

  // Each playlist's usable tracks, a few playlists at a time, until there are plenty to choose from.
  const lists = [], why = { 'no download': 0, licence: 0 }, seen = new Set();
  let found = 0, usable = 0, next = 0;
  await Promise.all([0, 1, 2, 3].map(async () => {
    while (next < ids.length && usable < n * 3) {
      const i = next++;
      const { results = [] } = await tryRead(`${api}/playlists/tracks/?${new URLSearchParams({ ...base, id: ids[i], audiodlformat: 'mp32' })}`);
      const list = [];
      for (const t of results[0]?.tracks || []) {
        const id = String(t.id);
        if (seen.has(id)) continue;
        seen.add(id); found++;
        const no = unusable(t);
        if (no) { why[no]++; continue; }
        list.push({ mood, id, title: t.name, artist: t.artist_name, licence: t.license_ccurl, page: t.shareurl || `https://www.jamendo.com/track/${id}`, url: t.audiodownload });
      }
      lists[i] = list; usable += list.length;
    }
  }));

  const tracks = [];
  for (let round = 0; tracks.length < n; round++) {
    const row = lists.filter(Boolean).map((l) => l[round]).filter(Boolean);
    if (!row.length) break;
    tracks.push(...row.slice(0, n - tracks.length));
  }
  return { tracks, playlists: ids.length, found, why, unread };
}

export async function importJamendo(env, { counts = {}, creditsFile = 'jamendo-credits.csv', log = console.log, pauseMs = 1000 } = {}) {
  const clientId = env.JAMENDO_CLIENT_ID?.trim();
  if (!clientId) throw new Error('missing JAMENDO_CLIENT_ID');
  const api = (env.JAMENDO_API_URL || 'https://api.jamendo.com/v3.0').replace(/\/+$/, '');
  const store = songStore(env);
  log(`Sanga Songs: ${store.where}\n`);
  const have = new Set((await store.list()).map((f) => f.name));

  // What to bring in: each mood's tracks, each song once.
  const picked = [], names = new Set();
  for (const [mood, m] of Object.entries(MOODS)) {
    const n = counts[mood] ?? m.n;
    if (!n) continue;
    const { tracks, playlists, found, why, unread } = await tracksFor(mood, { clientId, api, n, names: m.names, pauseMs });
    let fresh = 0;
    for (const t of tracks) {
      const name = fileName(t.title, t.artist);
      if (names.has(name)) continue;
      names.add(name); picked.push({ ...t, name }); fresh++;
    }
    const left = Object.entries(why).filter(([, k]) => k).map(([w, k]) => `${k} ${w === 'licence' ? 'licence not allowed' : 'not downloadable'}`);
    if (unread.count) left.push(`${unread.count} ${unread.count === 1 ? 'search or playlist' : 'searches or playlists'} could not be read: ${unread.why}`);
    log(`  ${mood}: ${fresh} tracks (${playlists} playlists, ${found} tracks found${left.length ? `; left out: ${left.join(', ')}` : ''})`);
  }
  log('');

  let added = 0, skipped = 0, failed = 0, next = 0;
  await Promise.all([0, 1, 2].map(async () => {
    while (next < picked.length) {
      const t = picked[next++];
      if (have.has(t.name)) { skipped++; continue; }
      try {
        const r = await fetchRetrying(t.url, { timeout: 120_000, pauseMs });
        if (!r.ok) throw new Error(`download ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        if (!buf.length || buf.length > MAX_SONG_BYTES) throw new Error(`size ${buf.length}`);
        await store.put(t.name, buf);
        added++; log(`  ✔ ${t.name}`);
      } catch (e) { failed++; t.failed = true; log(`  ✘ ${t.name}: ${reason(e)}`); }
    }
  }));

  // The credits the licences ask for (kept with what was there before).
  const csv = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const old = fs.existsSync(creditsFile) ? fs.readFileSync(creditsFile, 'utf8').split('\n').slice(1).filter(Boolean) : [];
  const rows = new Map(old.map((l) => [l.split('","')[0].replace(/^"/, ''), l]));
  for (const t of picked) if (!t.failed) rows.set(t.name, [t.name, t.title, t.artist, t.mood, t.licence, t.page].map(csv).join(','));
  fs.writeFileSync(creditsFile, ['file,title,artist,mood,licence,page', ...rows.values()].join('\n') + '\n');

  log(`\n${added} added, ${skipped} already there, ${failed} failed. ${have.size + added} songs in Sanga Songs.`);
  log(`Credits: ${path.resolve(creditsFile)}`);
  return { added, skipped, failed, picked: picked.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const counts = {};
  for (const a of process.argv.slice(2)) {
    const m = /^([a-z]+)=(\d+)$/.exec(a);
    if (!m || !Object.hasOwn(MOODS, m[1])) { console.error(`Usage: npm run songs-import-jamendo -- [${Object.keys(MOODS).map((k) => `${k}=N`).join(' ')}]`); process.exit(1); }
    counts[m[1]] = Number(m[2]);
  }
  const env = { ...process.env };
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q, v) => v?.trim() || (await rl.question(q)).trim();
  env.JAMENDO_CLIENT_ID = await ask('Jamendo client ID: ', env.JAMENDO_CLIENT_ID);
  if (!env.SONGS_DIR) {
    env.GDRIVE_CLIENT_ID = await ask('Google OAuth client ID: ', env.GDRIVE_CLIENT_ID);
    env.GDRIVE_CLIENT_SECRET = await ask('Google OAuth client secret: ', env.GDRIVE_CLIENT_SECRET);
    env.GDRIVE_REFRESH_TOKEN = await ask('Google refresh token: ', env.GDRIVE_REFRESH_TOKEN);
  }
  rl.close();
  try { const r = await importJamendo(env, { counts }); process.exit(r.failed && !r.added ? 1 : 0); }
  catch (e) { console.error('\n' + reason(e)); process.exit(1); }
}
