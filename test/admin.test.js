// The admin (ADMIN_EMAILS): only an account whose verified email is on the list sees and changes Drive
// space, and a person's own limit then counts on upload. Against a fake Brevo to get the email codes.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { C, name, register, startServer } from './helpers.js';

let srv, brevo;
const mails = [];
const piece = (n) => C.b64(crypto.getRandomValues(new Uint8Array(n)));

before(async () => {
  brevo = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url === '/v3/account') return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"email":"owner@example.com"}');
      if (req.url === '/v3/senders') return res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"senders":[{"email":"sanga@example.com","active":true}]}');
      mails.push(JSON.parse(body));
      res.writeHead(201, { 'Content-Type': 'application/json' }).end('{"messageId":"x"}');
    });
  });
  await new Promise((r) => brevo.listen(0, r));
  srv = await startServer({
    BREVO_API_KEY: 'xkeysib-test', MAIL_FROM: 'sanga@example.com', BREVO_BASE_URL: `http://localhost:${brevo.address().port}`,
    REQUIRE_EMAIL: '0', ADMIN_EMAILS: 'Boss@Example.com', DRIVE_MAX_BYTES: '3000', DRIVE_TOTAL_MAX_BYTES: '9000',
  });
});
after(async () => { await srv.stop(); brevo.close(); });

const lastCode = (to) => mails.filter((m) => m.to[0].email === to).at(-1)?.textContent.match(/\b\d{6}\b/)?.[0];
async function withEmail(email, n) {
  const a = await register(srv, name(n));
  assert.equal((await srv.api('/api/email/code', { email }, a.token)).status, 200);
  assert.equal((await srv.api('/api/email/verify', { email, code: lastCode(email) }, a.token)).status, 200);
  return a;
}

describe('admin', () => {
  it('is only the account with the admin email, checked on the server', async () => {
    const boss = await withEmail('boss@example.com', 'boss');
    const other = await withEmail(`${name('x')}@example.com`, 'notboss');
    const plain = await register(srv, name('plain'));
    assert.equal((await srv.api('/api/me', undefined, boss.token)).data.admin, true);
    assert.equal((await srv.api('/api/me', undefined, other.token)).data.admin, undefined);
    for (const who of [other, plain]) {
      assert.equal((await srv.api('/api/admin/storage', undefined, who.token)).status, 403);
      assert.equal((await srv.api('/api/admin/storage', { u: who.u, max: 1e9 }, who.token)).status, 403);
    }
    assert.equal((await srv.api('/api/admin/storage')).status, 401); // not signed in
    // An unverified email can't be claimed: the code goes to the admin's inbox, and it's already taken.
    assert.equal((await srv.api('/api/email/code', { email: 'boss@example.com' }, plain.token)).status, 409);
  });

  it('sees everyone’s space and changes one person’s limit, which uploads then keep to', async () => {
    const boss = (await srv.api('/api/login/lookup', { email: 'boss@example.com' })).data.u;
    const { auth } = await C.deriveFromPassword(boss, 'test password 123');
    const token = (await srv.api('/api/login', { u: boss, auth })).data.token;
    const a = await register(srv, name('quota'));
    const file = C.randomId(12);
    assert.equal((await srv.api(`/api/drive/chunk?file=${file}&i=0`, { body: piece(900) }, a.token)).status, 200); // 1200 stored

    const s = (await srv.api('/api/admin/storage', undefined, token)).data;
    assert.equal(s.kind, 'db');
    const row = s.users.find((p) => p.u === a.u);
    assert.deepEqual({ used: row.used, files: row.files, max: row.max, custom: row.custom }, { used: 900, files: 1, max: 2250, custom: false });
    assert.ok(s.users.some((p) => p.u === boss && p.used === 0)); // people without files are listed too

    // Lowered below what they use: the next piece is refused; raised again, it goes in.
    assert.equal((await srv.api('/api/admin/storage', { u: a.u, max: 600 }, token)).status, 200);
    assert.equal((await srv.api('/api/drive/usage', undefined, a.token)).data.max, 600);
    assert.equal((await srv.api(`/api/drive/chunk?file=${file}&i=1`, { body: piece(300) }, a.token)).status, 400);
    assert.equal((await srv.api('/api/admin/storage', { u: a.u, max: 6000 }, token)).status, 200);
    assert.equal((await srv.api(`/api/drive/chunk?file=${file}&i=1`, { body: piece(900) }, a.token)).status, 200); // past the 3000 default
    assert.equal((await srv.api('/api/admin/storage', undefined, token)).data.users.find((p) => p.u === a.u).custom, true);

    // Back to the default; and nonsense is refused.
    assert.equal((await srv.api('/api/admin/storage', { u: a.u, max: null }, token)).status, 200);
    assert.equal((await srv.api('/api/drive/usage', undefined, a.token)).data.max, 2250);
    for (const bad of [{ u: a.u, max: -1 }, { u: a.u, max: '5' }, { u: a.u, max: 1e12 }, { u: 'nobody_here', max: 10 }, { u: '../x', max: 10 }]) {
      assert.equal((await srv.api('/api/admin/storage', bad, token)).status, 400, JSON.stringify(bad));
    }
  });

  it('shows how much space is given out, and changes the total for everyone', async () => {
    const boss = (await srv.api('/api/login/lookup', { email: 'boss@example.com' })).data.u;
    const { auth } = await C.deriveFromPassword(boss, 'test password 123');
    const token = (await srv.api('/api/login', { u: boss, auth })).data.token;
    const a = await register(srv, name('total'));
    const get = async () => (await srv.api('/api/admin/storage', undefined, token)).data;

    const before = await get();
    assert.equal(before.totalMax, 6750); // DRIVE_TOTAL_MAX_BYTES 9000 stored, in bytes of files
    assert.equal(before.totalCustom, false);
    assert.equal(before.given, before.people * 2250); // everyone on the default
    assert.equal((await srv.api('/api/admin/storage', { u: a.u, max: 4500 }, token)).status, 200);
    assert.equal((await get()).given, before.given + 2250);
    assert.equal((await srv.api('/api/admin/storage', { u: a.u, max: null }, token)).status, 200);

    // A smaller total: uploads past it are refused for everyone; a person's limit can't go past it.
    assert.equal((await srv.api('/api/admin/storage/total', { max: 3 }, token)).status, 200);
    const s = await get();
    assert.deepEqual([s.totalMax, s.totalCustom, s.totalDefault], [3, true, 6750]);
    assert.equal((await srv.api(`/api/drive/chunk?file=${C.randomId(12)}&i=0`, { body: piece(30) }, a.token)).status, 400);
    assert.equal((await srv.api('/api/admin/storage', { u: a.u, max: 10 }, token)).status, 400);
    // Bigger: room again. Back to the default, and nonsense refused.
    assert.equal((await srv.api('/api/admin/storage/total', { max: 1e6 }, token)).status, 200);
    assert.equal((await srv.api(`/api/drive/chunk?file=${C.randomId(12)}&i=0`, { body: piece(30) }, a.token)).status, 200);
    assert.equal((await srv.api('/api/admin/storage/total', { max: null }, token)).status, 200);
    assert.equal((await get()).totalMax, 6750);
    for (const max of [-1, '5', 1024 ** 5 + 1]) assert.equal((await srv.api('/api/admin/storage/total', { max }, token)).status, 400);
    // Not the admin: refused.
    assert.equal((await srv.api('/api/admin/storage/total', { max: 1e9 }, a.token)).status, 403);

    // Everyone's default: changes what people without their own space get, and what's given out.
    assert.equal((await srv.api('/api/admin/storage/default', { max: 900 }, token)).status, 200);
    const d = await get();
    assert.deepEqual([d.defaultMax, d.defaultCustom, d.defaultDefault], [900, true, 2250]);
    assert.equal(d.given, d.people * 900);
    assert.equal((await srv.api('/api/drive/usage', undefined, a.token)).data.max, 900);
    assert.equal((await srv.api('/api/admin/storage/default', { max: 7000 }, token)).status, 400); // more than the total
    assert.equal((await srv.api('/api/admin/storage/default', { max: -5 }, token)).status, 400);
    assert.equal((await srv.api('/api/admin/storage/default', { max: 900 }, a.token)).status, 403);
    assert.equal((await srv.api('/api/admin/storage/default', { max: null }, token)).status, 200);
    assert.equal((await srv.api('/api/drive/usage', undefined, a.token)).data.max, 2250);
  });
});

/** A stand-in for Google: sign-in (with the permissions the refresh token was given), the Drive's space,
 *  listing, a file's details, its bytes, and Google Docs exported. */
function fakeGoogle() {
  const READ = 'https://www.googleapis.com/auth/drive.readonly', OWN = 'https://www.googleapis.com/auth/drive.file';
  const files = {
    pic1234567: { name: 'Goa.png', mimeType: 'image/png', data: 'PNGDATA', parents: ['root'] },
    page123456: { name: 'evil.html', mimeType: 'text/html', data: '<script>alert(1)</script>', parents: ['root'] },
    doc1234567: { name: 'Plan', mimeType: 'application/vnd.google-apps.document', parents: ['root'] },
    form123456: { name: 'Survey', mimeType: 'application/vnd.google-apps.form', parents: ['root'] },
    dir1234567: { name: 'Trips', mimeType: 'application/vnd.google-apps.folder', parents: ['root'] },
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const json = (code, o) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
      if (u.pathname === '/token') {
        const r = new URLSearchParams(body).get('refresh_token');
        return json(200, { access_token: 'tok-' + r, expires_in: 3600, scope: r === 'wide' ? `${OWN} ${READ}` : OWN });
      }
      if (!/^Bearer tok-/.test(req.headers.authorization ?? '')) return json(401, {});
      if (u.pathname === '/drive/v3/about') return json(200, { storageQuota: { limit: String(5 * 1024 ** 4), usage: '1000', usageInDrive: '900', usageInDriveTrash: '50' } });
      if (u.pathname === '/drive/v3/files') {
        const parent = /'([^']+)' in parents/.exec(u.searchParams.get('q'))?.[1];
        return json(200, { files: Object.entries(files).filter(([, f]) => f.parents.includes(parent)).map(([id, f]) => ({ id, name: f.name, mimeType: f.mimeType, size: f.data ? String(f.data.length) : undefined })) });
      }
      const m = /^\/drive\/v3\/files\/([^/]+)(\/export)?$/.exec(u.pathname);
      const f = m && files[m[1]];
      if (!f) return json(404, {});
      if (m[2]) return res.writeHead(200, { 'Content-Type': u.searchParams.get('mimeType') }).end('EXPORTED:' + u.searchParams.get('mimeType'));
      if (u.searchParams.get('alt') === 'media') return res.writeHead(200, { 'Content-Type': f.mimeType, 'Content-Length': f.data.length }).end(f.data);
      json(200, { id: m[1], name: f.name, mimeType: f.mimeType, parents: f.parents });
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({ url: `http://localhost:${server.address().port}`, close: () => server.close() })));
}

describe('admin: your own Google Drive, read-only', () => {
  let google, wide, narrow, boss, other;
  const env = (refresh) => ({
    BREVO_API_KEY: 'xkeysib-test', MAIL_FROM: 'sanga@example.com', BREVO_BASE_URL: `http://localhost:${brevo.address().port}`, REQUIRE_EMAIL: '0', ADMIN_EMAILS: 'gboss@example.com',
    GDRIVE_CLIENT_ID: 'id', GDRIVE_CLIENT_SECRET: 'secret', GDRIVE_REFRESH_TOKEN: refresh,
    GDRIVE_TOKEN_URL: google.url + '/token', GDRIVE_API_URL: google.url + '/drive/v3', GDRIVE_UPLOAD_URL: google.url + '/upload/drive/v3',
  });
  before(async () => {
    google = await fakeGoogle();
    [wide, narrow] = await Promise.all([startServer(env('wide')), startServer(env('narrow'))]);
    const s = srv; srv = wide; // withEmail() talks to `srv`
    try { boss = await withEmail('gboss@example.com', 'gboss'); other = await register(wide, name('gother')); }
    finally { srv = s; }
  });
  after(async () => { await Promise.all([wide.stop(), narrow.stop()]); google.close(); });

  it('says when the sign-in can’t see the whole Drive, and is only for the admin', async () => {
    const s = srv; srv = narrow;
    try {
      const nb = await withEmail('gboss@example.com', 'gboss2');
      assert.deepEqual((await narrow.api('/api/admin/gdrive', undefined, nb.token)).data, { ready: false, reason: 'scope' });
    } finally { srv = s; }
    assert.equal((await wide.api('/api/admin/gdrive', undefined, other.token)).status, 403);
    assert.equal((await wide.api('/api/admin/gdrive/link', { id: 'pic1234567', mode: 'open' }, other.token)).status, 403);
    assert.deepEqual((await wide.api('/api/admin', undefined, other.token)).data, { admin: false });
    assert.deepEqual((await wide.api('/api/admin', undefined, boss.token)).data, { admin: true });
  });

  it('lists the Drive and shows its space', async () => {
    const r = (await wide.api('/api/admin/gdrive', undefined, boss.token)).data;
    assert.equal(r.ready, true);
    assert.deepEqual(r.files.map((f) => f.name).sort(), ['Goa.png', 'Plan', 'Survey', 'Trips', 'evil.html']);
    assert.equal(r.files.find((f) => f.name === 'Trips').folder, true);
    assert.equal((await wide.api('/api/admin/gdrive?folder=../../x', undefined, boss.token)).status, 400);
    const s = (await wide.api('/api/admin/storage', undefined, boss.token)).data;
    assert.deepEqual(s.drive, { limit: 5 * 1024 ** 4, usage: 1000, inDrive: 900, trash: 50 });
  });

  it('opens a photo, only downloads a page, exports Google Docs, and the link is the only key', async () => {
    const link = async (id, mode) => (await wide.api('/api/admin/gdrive/link', { id, mode }, boss.token));
    const pic = (await link('pic1234567', 'open')).data;
    assert.equal(pic.shown, true);
    const got = await fetch(wide.base + pic.url);
    assert.equal(got.status, 200);
    assert.equal(await got.text(), 'PNGDATA');
    assert.equal(got.headers.get('content-type'), 'image/png');
    assert.match(got.headers.get('content-disposition'), /^inline; filename="Goa.png"/);
    assert.match(got.headers.get('content-security-policy'), /sandbox/);

    const page = (await link('page123456', 'open')).data;
    assert.equal(page.shown, false); // could run script: never shown on Sanga's site
    const p = await fetch(wide.base + page.url);
    assert.equal(p.headers.get('content-type'), 'application/octet-stream');
    assert.match(p.headers.get('content-disposition'), /^attachment;/);

    const pdf = await fetch(wide.base + (await link('doc1234567', 'open')).data.url);
    assert.equal(await pdf.text(), 'EXPORTED:application/pdf');
    const docx = await fetch(wide.base + (await link('doc1234567', 'download')).data.url);
    assert.match(docx.headers.get('content-disposition'), /filename="Plan.docx"/);
    assert.match(await docx.text(), /^EXPORTED:application\/vnd.openxmlformats-officedocument.wordprocessingml.document$/);

    assert.equal((await link('form123456', 'open')).status, 400);
    assert.equal((await link('dir1234567', 'open')).status, 404); // a folder isn't a file
    assert.equal((await link('nothere123', 'open')).status, 404);
    assert.equal((await fetch(wide.base + '/api/gdrive/file?t=made-up-token')).status, 404);
    assert.equal((await fetch(wide.base + pic.url.slice(0, -2) + 'xx')).status, 404);
  });
});
