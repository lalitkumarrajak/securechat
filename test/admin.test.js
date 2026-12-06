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
});
