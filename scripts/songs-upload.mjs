// Adds songs to Sanga Songs, the library everyone picks story songs from: every audio file in a folder
// on this computer (MP3, M4A, WAV, …) goes into "Sanga Drive/Sanga Songs" in Sanga's Google Drive,
// using the same settings as the server. Songs already there (same file name) are skipped, so it can be
// run again after adding more. Name files "Title - Artist.mp3" to show both.
//
//   npm run songs-upload -- ~/Music/sanga-songs
//   (reads GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET and GDRIVE_REFRESH_TOKEN, or asks for them;
//    without Google Drive, SONGS_DIR=… puts them in the server's songs folder on disk instead)
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { MAX_SONG_BYTES, isSong, songStore } from '../server/songLibrary.js';

export async function uploadSongs(dir, env, log = console.log) {
  const store = songStore(env);
  log(`Sanga Songs: ${store.where}\n`);
  const have = new Set((await store.list()).map((f) => f.name));
  const files = fs.readdirSync(dir).filter(isSong).sort();
  let added = 0, skipped = 0, failed = 0;
  for (const name of files) {
    const full = path.join(dir, name);
    const size = fs.statSync(full).size;
    if (have.has(name)) { skipped++; continue; }
    if (size > MAX_SONG_BYTES) { log(`  ✘ ${name}: too big (${Math.round(size / 1e6)} MB, at most ${MAX_SONG_BYTES / 1e6} MB)`); failed++; continue; }
    try { await store.put(name, fs.readFileSync(full)); added++; log(`  ✔ ${name}`); }
    catch (e) { failed++; log(`  ✘ ${name}: ${e.message}`); }
  }
  log(`\n${added} added, ${skipped} already there, ${failed} failed. ${have.size + added} songs in Sanga Songs.`);
  return { added, skipped, failed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    console.error('Usage: npm run songs-upload -- <folder with the songs>');
    process.exit(1);
  }
  const env = { ...process.env };
  if (!env.SONGS_DIR && !env.GDRIVE_REFRESH_TOKEN) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = async (q, v) => v?.trim() || (await rl.question(q)).trim();
    env.GDRIVE_CLIENT_ID = await ask('OAuth client ID: ', env.GDRIVE_CLIENT_ID);
    env.GDRIVE_CLIENT_SECRET = await ask('OAuth client secret: ', env.GDRIVE_CLIENT_SECRET);
    env.GDRIVE_REFRESH_TOKEN = await ask('Refresh token: ', env.GDRIVE_REFRESH_TOKEN);
    rl.close();
  }
  try { const r = await uploadSongs(dir, env); process.exit(r.failed ? 1 : 0); }
  catch (e) { console.error('\n' + e.message); process.exit(1); }
}
