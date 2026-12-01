// `npm run songs-import-jamendo`, against a fake Jamendo API: the moods' top tracks, only downloadable
// ones under a licence that allows sharing a part, each once, into Sanga Songs, with the credits.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileName, importJamendo, okLicence } from '../scripts/songs-import-jamendo.mjs';

let api, base, songsDir, credits;
const asked = [];
const BY = 'http://creativecommons.org/licenses/by/3.0/', NC_SA = 'https://creativecommons.org/licenses/by-nc-sa/4.0/', ND = 'http://creativecommons.org/licenses/by-nd/3.0/';
const track = (id, name, artist, license_ccurl, extra = {}) => ({ id, name, artist_name: artist, license_ccurl, audiodownload_allowed: true, audiodownload: `${base}/dl/${id}.mp3`, shareurl: `https://www.jamendo.com/track/${id}`, ...extra });

before(async () => {
  api = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    asked.push(u);
    if (u.pathname.startsWith('/dl/')) return res.writeHead(200, { 'Content-Type': 'audio/mpeg' }).end('mp3 ' + u.pathname);
    if (u.searchParams.get('client_id') !== 'test-client') return res.writeHead(200).end(JSON.stringify({ headers: { status: 'failed', error_message: 'Your credential is not authorized.' }, results: [] }));
    const tags = u.searchParams.get('fuzzytags');
    const results = tags === 'birthday' ? [
      track(1, 'Happy Day', 'Ana', BY),
      track(2, 'No Changes', 'Ben', ND),                                       // ND: can't cut a part
      track(3, 'Locked', 'Cy', BY, { audiodownload_allowed: false }),          // artist said no downloads
      track(4, 'Cake/Time: "Party"', 'Di', NC_SA),
      track(5, 'Extra', 'Ed', BY),
    ] : tags === 'romantic love' ? [track(1, 'Happy Day', 'Ana', BY), track(6, 'Moonlight', 'Fa', NC_SA)] : [];
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ headers: { status: 'success' }, results }));
  });
  await new Promise((r) => api.listen(0, r));
  base = `http://localhost:${api.address().port}`;
  songsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jamendo-'));
  credits = path.join(songsDir, '..', `credits-${Date.now()}.csv`);
});
after(() => { api.close(); fs.rmSync(songsDir, { recursive: true, force: true }); fs.rmSync(credits, { force: true }); });

describe('jamendo import', () => {
  it('knows which licences allow it, and makes safe file names', () => {
    assert.ok(okLicence(BY) && okLicence(NC_SA) && okLicence('http://creativecommons.org/licenses/by-sa/3.0/') && okLicence('http://creativecommons.org/licenses/by-nc/3.0/'));
    assert.ok(!okLicence(ND) && !okLicence('http://creativecommons.org/licenses/by-nc-nd/3.0/') && !okLicence('') && !okLicence(undefined));
    assert.equal(fileName('Cake/Time: "Party"', 'Di'), 'Cake Time Party - Di.mp3');
  });

  it('brings in each mood’s allowed tracks once, writes the credits, and skips them the next time', async () => {
    const env = { JAMENDO_CLIENT_ID: 'test-client', JAMENDO_API_URL: base, SONGS_DIR: songsDir };
    const counts = { birthday: 2, celebration: 5, romantic: 5, bollywood: 0 };
    const r = await importJamendo(env, { counts, creditsFile: credits, log: () => {} });
    assert.deepEqual(r, { added: 3, skipped: 0, failed: 0, picked: 3 });
    // birthday: the first two allowed (1 and 4, not ND 2 nor locked 3, and 5 is past the count); romantic: 6 (1 is there already)
    assert.deepEqual(fs.readdirSync(songsDir).sort(), ['Cake Time Party - Di.mp3', 'Happy Day - Ana.mp3', 'Moonlight - Fa.mp3']);
    assert.equal(fs.readFileSync(path.join(songsDir, 'Moonlight - Fa.mp3'), 'utf8'), 'mp3 /dl/6.mp3');
    const q = asked.find((u) => u.searchParams.get('fuzzytags') === 'birthday');
    assert.equal(q.pathname, '/tracks/');
    assert.equal(q.searchParams.get('order'), 'popularity_total');
    assert.equal(q.searchParams.get('audiodlformat'), 'mp32');
    assert.ok(!asked.some((u) => u.searchParams.get('fuzzytags') === 'bollywood indian')); // 0 asked for: not looked up

    const csv = fs.readFileSync(credits, 'utf8').trim().split('\n');
    assert.equal(csv[0], 'file,title,artist,mood,licence,page');
    assert.equal(csv.length, 4);
    assert.ok(csv.some((l) => l.includes('"Moonlight"') && l.includes('"Fa"') && l.includes(NC_SA) && l.includes('https://www.jamendo.com/track/6')));

    const again = await importJamendo(env, { counts, creditsFile: credits, log: () => {} });
    assert.deepEqual(again, { added: 0, skipped: 3, failed: 0, picked: 3 });
    assert.equal(fs.readFileSync(credits, 'utf8').trim().split('\n').length, 4); // credits not doubled
  });

  it('says so when Jamendo turns the client id down', async () => {
    await assert.rejects(importJamendo({ JAMENDO_CLIENT_ID: 'wrong', JAMENDO_API_URL: base, SONGS_DIR: songsDir }, { log: () => {}, creditsFile: credits }), /not authorized/);
    await assert.rejects(importJamendo({ JAMENDO_API_URL: base, SONGS_DIR: songsDir }, { log: () => {} }), /JAMENDO_CLIENT_ID/);
  });
});
