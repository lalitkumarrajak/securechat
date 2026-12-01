// Sanga Songs: the shared song library (here in a folder on disk; Google Drive works the same way
// through server/gdrive.js), and `npm run songs-upload` adding a folder of songs to it.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { name, register, startServer } from './helpers.js';
import { uploadSongs } from '../scripts/songs-upload.mjs';
import { songName } from '../server/songLibrary.js';

let srv, songsDir, from;

before(async () => {
  songsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'songs-'));
  from = fs.mkdtempSync(path.join(os.tmpdir(), 'songs-from-'));
  fs.writeFileSync(path.join(from, 'Kesariya - Arijit Singh.mp3'), Buffer.from('mp3 bytes'));
  fs.writeFileSync(path.join(from, 'Baar_Baar_Din_Yeh_Aaye.m4a'), Buffer.from('m4a bytes'));
  fs.writeFileSync(path.join(from, 'notes.txt'), 'not a song');
  srv = await startServer({ SONGS_DIR: songsDir });
});
after(async () => { await srv.stop(); });

describe('song library', () => {
  it('names songs from their files', () => {
    assert.deepEqual(songName('Kesariya - Arijit Singh.mp3'), { title: 'Kesariya', artist: 'Arijit Singh' });
    assert.deepEqual(songName('Baar_Baar_Din_Yeh_Aaye.m4a'), { title: 'Baar Baar Din Yeh Aaye', artist: '' });
  });

  it('songs-upload adds a folder’s songs once, skipping what is there and what is not a song', async () => {
    const logs = [];
    assert.deepEqual(await uploadSongs(from, { SONGS_DIR: songsDir }, (l) => logs.push(l)), { added: 2, skipped: 0, failed: 0 });
    assert.deepEqual(await uploadSongs(from, { SONGS_DIR: songsDir }, () => {}), { added: 0, skipped: 2, failed: 0 });
    assert.deepEqual(fs.readdirSync(songsDir).sort(), ['Baar_Baar_Din_Yeh_Aaye.m4a', 'Kesariya - Arijit Singh.mp3']);
  });

  it('lists them for everyone signed in, and hands out a song’s file', async () => {
    const a = await register(srv, name('lib'));
    assert.equal((await srv.api('/api/songs/library')).status, 401);
    const r = await srv.api('/api/songs/library', undefined, a.token);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.songs.map((s) => [s.title, s.artist]), [['Baar Baar Din Yeh Aaye', ''], ['Kesariya', 'Arijit Singh']]);
    const k = r.data.songs[1];
    const f = await fetch(`${srv.base}/api/songs/library/file?id=${encodeURIComponent(k.id)}`, { headers: { Authorization: 'Bearer ' + a.token } });
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('content-type'), 'audio/mpeg');
    assert.equal(Buffer.from(await f.arrayBuffer()).toString(), 'mp3 bytes');
    // Only songs in the list: nothing else on the disk
    const sneaky = Buffer.from('../../etc/passwd').toString('base64url');
    for (const id of [sneaky, 'nope', '']) {
      const x = await fetch(`${srv.base}/api/songs/library/file?id=${id}`, { headers: { Authorization: 'Bearer ' + a.token } });
      assert.equal(x.status, 404);
    }
  });
});
