// The admin's Activity page (activity.js, admin.js): sign-ups, sign-ins, wrong passwords, sign-outs and
// app opens are noted with where from, only the admin sees them, and everyone is listed by last activity.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { C, connect, name, register, sleep, startServer } from './helpers.js';

let srv, brevo;
const mails = [];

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
    REQUIRE_EMAIL: '0', ADMIN_EMAILS: 'chief@example.com', GEOIP_URL: '',
  });
});
after(async () => { await srv.stop(); brevo.close(); });

const lastCode = (to) => mails.filter((m) => m.to[0].email === to).at(-1)?.textContent.match(/\b\d{6}\b/)?.[0];
const login = async (a, pw = a.pw) => srv.api('/api/login', { u: a.u, auth: (await C.deriveFromPassword(a.u, pw)).auth });
const kinds = async (token, u) => (await srv.api(`/api/admin/activity?u=${u}`, undefined, token)).data.items.map((i) => i.kind);

describe('activity', () => {
  let chief;
  before(async () => {
    chief = await register(srv, name('chief'));
    assert.equal((await srv.api('/api/email/code', { email: 'chief@example.com' }, chief.token)).status, 200);
    assert.equal((await srv.api('/api/email/verify', { email: 'chief@example.com', code: lastCode('chief@example.com') }, chief.token)).status, 200);
  });

  it('is only for the admin', async () => {
    const plain = await register(srv, name('plain'));
    for (const p of ['/api/admin/people', '/api/admin/activity', `/api/admin/activity?u=${plain.u}`]) {
      assert.equal((await srv.api(p, undefined, plain.token)).status, 403);
      assert.equal((await srv.api(p)).status, 401);
    }
    assert.equal((await srv.api('/api/admin/activity?u=../x', undefined, chief.token)).status, 400);
  });

  it('notes sign-up, sign-in, a wrong password, opening Sanga and signing out, newest first', async () => {
    const a = await register(srv, name('watched'));
    assert.equal((await login(a, 'not the password')).status, 401);
    const s = await login(a);
    assert.equal(s.status, 200);
    const ws = await connect(srv, s.data.token); // on screen: opened Sanga
    await sleep(100);
    ws.close();
    assert.equal((await srv.api('/api/logout', {}, s.data.token)).status, 200);
    await sleep(100);
    assert.deepEqual(await kinds(chief.token, a.u), ['signout', 'open', 'signin', 'signin_failed', 'signup']);

    const { items, names } = (await srv.api(`/api/admin/activity?u=${a.u}`, undefined, chief.token)).data;
    const signin = items.find((i) => i.kind === 'signin');
    assert.equal(signin.u, a.u);
    assert.ok(signin.ip && signin.at > 0 && /^[0-9a-f]{16}$/.test(signin.session));
    assert.equal(items.find((i) => i.kind === 'signout').session, signin.session); // the same sign-in
    assert.ok(a.u in names);

    // Made-up usernames aren't noted; everyone's list has this person's too.
    await srv.api('/api/login', { u: name('nobody'), auth: (await C.deriveFromPassword(name('nobody'), 'x')).auth });
    const all = (await srv.api('/api/admin/activity', undefined, chief.token)).data.items;
    assert.ok(all.some((i) => i.u === a.u && i.kind === 'signin'));
    assert.ok(!all.some((i) => i.u === name('nobody')));
  });

  it('notes opening Sanga at most every half hour per sign-in, and only on screen', async () => {
    const a = await register(srv, name('opens'));
    const hidden = await connect(srv, a.token, { act: false });
    await sleep(100);
    assert.deepEqual(await kinds(chief.token, a.u), ['signup']);
    hidden.sendJson({ t: 'act', on: true });
    hidden.sendJson({ t: 'act', on: false });
    hidden.sendJson({ t: 'act', on: true });
    const again = await connect(srv, a.token);
    await sleep(100);
    assert.deepEqual(await kinds(chief.token, a.u), ['open', 'signup']);
    hidden.close(); again.close();
  });

  it('notes password changes, signing out another device and everywhere', async () => {
    const a = await register(srv, name('changes'));
    const other = (await login(a)).data.token;
    const { sessions } = (await srv.api('/api/sessions', undefined, a.token)).data;
    const theirs = sessions.find((x) => !x.current);
    assert.equal((await srv.api('/api/sessions/revoke', { id: theirs.id }, a.token)).status, 200);
    const { auth } = await C.deriveFromPassword(a.u, a.pw);
    const next = await C.deriveFromPassword(a.u, 'a new password 456');
    assert.equal((await srv.api('/api/password', { auth, newAuth: next.auth, encPriv: a.encPriv }, a.token)).status, 200);
    assert.equal((await srv.api('/api/logout-all', {}, a.token)).status, 200);
    await sleep(100);
    assert.deepEqual(await kinds(chief.token, a.u), ['signout_all', 'password', 'signout_device', 'signin', 'signup']);
    const items = (await srv.api(`/api/admin/activity?u=${a.u}`, undefined, chief.token)).data.items;
    assert.equal(items.find((i) => i.kind === 'signout_device').session, theirs.id);
    assert.equal((await srv.api('/api/me', undefined, other)).status, 401);
  });

  it('lists everyone: on Sanga now first, with last sign-in and devices', async () => {
    const a = await register(srv, name('listed'));
    await login(a);
    const ws = await connect(srv, a.token);
    await sleep(100);
    const { people, total, online } = (await srv.api('/api/admin/people', undefined, chief.token)).data;
    assert.ok(total >= people.length && online >= 1);
    const me = people.find((p) => p.u === a.u);
    assert.equal(me.online, true);
    assert.equal(me.devices, 2);
    assert.ok(me.lastSignin > 0 && me.created > 0);
    assert.ok(people.findIndex((p) => !p.online) === -1 || people.findIndex((p) => p.u === a.u) < people.findIndex((p) => !p.online));
    ws.close();
  });

  it('pages back through older entries', async () => {
    // 105 quick sign-ups (one made-up key pair for all), so everyone's list has more than a page.
    const id = await register(srv, name('pagesbase'));
    const auth = C.b64(crypto.getRandomValues(new Uint8Array(32)));
    const made = [];
    for (let i = 0; i < 105; i++) {
      const u = name(`p${i}`);
      assert.equal((await srv.api('/api/register', { u, auth, pub: id.pub, encPriv: id.encPriv })).status, 200);
      made.push(u);
    }
    await sleep(100);
    const first = (await srv.api('/api/admin/activity', undefined, chief.token)).data;
    assert.equal(first.items.length, 100);
    assert.ok(first.next);
    const rest = (await srv.api(`/api/admin/activity?before=${first.next}`, undefined, chief.token)).data;
    assert.ok(rest.items.every((i) => i.at < first.next));
    const seen = new Set([...first.items, ...rest.items].map((i) => i.u));
    // Entries in the very millisecond the page ends on may fall between pages; nearly all are there.
    assert.ok(made.filter((u) => seen.has(u)).length >= 100);
    assert.equal(first.items[0].u, made.at(-1)); // newest first
  });
});
