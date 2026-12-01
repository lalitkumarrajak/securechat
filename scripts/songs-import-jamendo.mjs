// Fills Sanga Songs with royalty-free music from Jamendo (jamendo.com), through its official API: the
// most popular tracks for each mood (birthday, celebration, romantic, Bollywood), only ones their
// artists allow to be downloaded, under a Creative Commons licence that allows sharing and cutting a
// part of them (no "NoDerivatives"). Each goes into "Sanga Drive/Sanga Songs" as "Title - Artist.mp3";
// songs already there are skipped, so it can be run again. The credits (title, artist, licence, link),
// which the licences ask for, are written to jamendo-credits.csv.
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

/** Mood → how many tracks, and the Jamendo tags searched for it. */
export const MOODS = {
  birthday: { n: 25, tags: 'birthday' },
  celebration: { n: 25, tags: 'party celebration happy' },
  romantic: { n: 40, tags: 'romantic love' },
  bollywood: { n: 20, tags: 'bollywood indian' },
};

/** A licence that lets everyone share the song and use a part of it: any Creative Commons one but ND. */
export const okLicence = (url) => /creativecommons\.org\/licenses\/(by|by-sa|by-nc|by-nc-sa)\//.test(String(url || ''));
/** A file name that works everywhere, as "Title - Artist.mp3". */
export const fileName = (title, artist) => `${String(title).trim()} - ${String(artist).trim()}`
  .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) + '.mp3';

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`Jamendo ${r.status}`);
  const body = await r.json();
  if (body?.headers?.status && body.headers.status !== 'success') throw new Error(`Jamendo: ${body.headers.error_message || body.headers.status}`);
  return body;
}

/** The top tracks for a mood that can be imported, most popular first. */
export async function tracksFor(mood, { clientId, api, n, tags }) {
  const out = [];
  for (let offset = 0; out.length < n && offset < n * 4; offset += 50) {
    const params = new URLSearchParams({
      client_id: clientId, format: 'json', limit: '50', offset: String(offset), fuzzytags: tags,
      order: 'popularity_total', audiodlformat: 'mp32', include: 'licenses',
    });
    const { results = [] } = await getJson(`${api}/tracks/?${params}`);
    for (const t of results) {
      if (out.length >= n) break;
      if (t.audiodownload_allowed === false || !t.audiodownload || !okLicence(t.license_ccurl)) continue;
      out.push({ mood, id: String(t.id), title: t.name, artist: t.artist_name, licence: t.license_ccurl, page: t.shareurl || `https://www.jamendo.com/track/${t.id}`, url: t.audiodownload });
    }
    if (results.length < 50) break;
  }
  return out;
}

export async function importJamendo(env, { counts = {}, creditsFile = 'jamendo-credits.csv', log = console.log } = {}) {
  const clientId = env.JAMENDO_CLIENT_ID?.trim();
  if (!clientId) throw new Error('missing JAMENDO_CLIENT_ID');
  const api = (env.JAMENDO_API_URL || 'https://api.jamendo.com/v3.0').replace(/\/+$/, '');
  const store = songStore(env);
  log(`Sanga Songs: ${store.where}\n`);
  const have = new Set((await store.list()).map((f) => f.name));

  // What to bring in: each mood's top tracks, each song once.
  const picked = [], names = new Set();
  for (const [mood, m] of Object.entries(MOODS)) {
    const n = counts[mood] ?? m.n;
    if (!n) continue;
    const list = await tracksFor(mood, { clientId, api, n, tags: m.tags });
    let fresh = 0;
    for (const t of list) {
      const name = fileName(t.title, t.artist);
      if (names.has(name)) continue;
      names.add(name); picked.push({ ...t, name }); fresh++;
    }
    log(`  ${mood}: ${fresh} tracks`);
  }
  log('');

  let added = 0, skipped = 0, failed = 0, next = 0;
  await Promise.all([0, 1, 2].map(async () => {
    while (next < picked.length) {
      const t = picked[next++];
      if (have.has(t.name)) { skipped++; continue; }
      try {
        const r = await fetch(t.url, { signal: AbortSignal.timeout(120_000) });
        if (!r.ok) throw new Error(`download ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        if (!buf.length || buf.length > MAX_SONG_BYTES) throw new Error(`size ${buf.length}`);
        await store.put(t.name, buf);
        added++; log(`  ✔ ${t.name}`);
      } catch (e) { failed++; t.failed = true; log(`  ✘ ${t.name}: ${e.message}`); }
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
  catch (e) { console.error('\n' + e.message); process.exit(1); }
}
