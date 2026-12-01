// The engine: connection, sync, encryption, sending and every message action.
// It writes to the zustand store (state/app.ts); React components only read and call these functions.
import { toast } from 'sonner';
import * as C from '@sanga/crypto';
import * as db from './db';
import { applyEdit, applyPin, applyReact, senderOf } from './controls';
import { compressImage, squarePhoto, type Crop } from './image';
import type { CallLog, Chat, Content, Friend, Topic, GifItem, Group, LinkPreview, Me, Msg, Request, SearchHit, Session, SysEvent } from './types';
import { groupIdOf, isGroup } from './types';
import { prepareFile } from './files';
import type { LocationContent } from './location';
import { getApp, setApp } from '../state/app';
import { go, openSharedNotes } from './nav';
import { deviceHints, deviceName, placeName } from './device';
import { setSettings, useSettings } from '../state/settings';
import './swLang'; // push notifications in the language now on
import { lang, t } from '@sanga/i18n';

// Big frames in pieces (see piecesOut below).
const PART = 8192;
const WINDOW = 32768;
const MAX_WINDOW = 1 << 20;
const QUEUED = 250; // ms of waiting on top of the quickest round trip before the window shrinks

const S = {
  token: null as string | null,
  me: '',
  priv: null as CryptoKey | null,
  pub: '',
  ws: null as WebSocket | null,
  ready: false,
  synced: false,
  lastSeq: 0,
  // Parts of the history not downloaded yet: messages with lo < seq < hi. A device gets the newest
  // messages first and fills these in behind them, newest part first (fillNext).
  gaps: [] as { lo: number; hi: number }[],
  fillingGap: null as { lo: number; hi: number } | null, // asked for, not answered yet
  hiddenTs: 0,
  backoff: 1000,
  reconnectTimer: 0,
  pingTimer: 0,
  pongTimer: 0,
  convKeys: new Map<string, CryptoKey>(),
  groupKeys: new Map<string, { key: CryptoKey; from: string }>(), // "<sender>/<key id>" -> key and whose it is
  inbox: Promise.resolve() as Promise<unknown>,
  inflight: new Set<string>(),
  attempts: 0, // connection tries since the last one that worked (a weak signal gets more time each try)
  // Big frames in pieces (server/parts.js): what the server reads, what's still to go, and what's coming in.
  parts: newParts(),
  goneEarly: new Set<number>(), // deleted for everyone before the (big) message itself came in
  rcpt: { 1: new Set<number>(), 2: new Set<number>() } as Record<1 | 2, Set<number>>,
  rcptTimer: 0,
  lastTypingSent: 0,
  typingTimers: new Map<string, number>(),
  draftTimers: new Map<string, number>(),
};

const visible = () => document.visibilityState === 'visible';
const CONTROL = new Set(['react', 'edit', 'pin', 'gkey', 'topic']);
// Cid prefix of group key handovers; the server keeps it out of ordinary messages.
const GKEY_CID = 'gk.';

// ---------- HTTP ----------
/** A file from the server (signed in), as a Blob. */
export async function apiBlob(path: string): Promise<Blob> {
  let res: Response;
  try { res = await fetch(path, { headers: S.token ? { Authorization: 'Bearer ' + S.token } : {} }); }
  catch { throw new Error(t('No connection. Check your internet and try again.')); }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(typeof data.error === 'string' && data.error ? t(data.error) : t('Something went wrong'));
  }
  return res.blob();
}

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (S.token) headers.Authorization = 'Bearer ' + S.token;
  let res: Response;
  try {
    res = await fetch(path, body !== undefined ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
  } catch {
    const e = new Error(t('No connection. Check your internet and try again.'));
    e.name = 'NetworkError'; // so callers can tell it apart whatever the language
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && S.token && path !== '/api/password') { sessionExpired(); throw new Error(t('Session expired')); }
  // The server answers in English (the messages are listed in serverText.ts): shown in the language now on.
  if (!res.ok) throw new Error(typeof data.error === 'string' && data.error ? t(data.error) : t('Something went wrong'));
  return data;
}

// ---------- boot & accounts ----------
export async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  fetch('/api/config').then((r) => r.json()).then((c) => setApp({ signupOpen: !!c.signup, gifsEnabled: !!c.gifs, emailRequired: !!c.email })).catch(() => {});
  const sess = await db.get('kv', 'session');
  if (!sess) return setApp({ status: 'auth' });
  if (useSettings.getState().signOutOnClose && await tabWasClosed()) {
    await wipe(sess.token);
    return setApp({ status: 'auth' });
  }
  markAlive();
  Object.assign(S, { token: sess.token, me: sess.u, priv: sess.priv, pub: sess.pub });
  S.lastSeq = (await db.get('kv', 'lastSeq')) || 0;
  S.gaps = (await db.get('kv', 'gaps')) || [];
  S.hiddenTs = (await db.get('kv', 'hiddenTs')) || 0;
  const me: Me = (await db.get('kv', 'me')) || { u: sess.u, name: '', about: '', privacy: { lastSeen: true, receipts: true }, mutes: {}, av: 0 };
  const fr = (await db.get('kv', 'friends')) || {};
  const groups: Record<string, Group> | undefined = await db.get('kv', 'groups');
  setApp({ status: 'app', me, groups: groups || {}, groupsLoaded: !!groups, friendsLoaded: !!fr.friends, friends: fr.friends || {}, incoming: fr.incoming || [], outgoing: fr.outgoing || [], blocked: fr.blocked || [], chats: sortChats(await db.all('chats')) });
  connect();
  void relabelChats(); // the language may have changed since they were written
  refreshMe().catch(() => {});
  refreshFriends().catch(() => setApp({ friendsLoaded: true }));
  if (useSettings.getState().push && 'Notification' in window && Notification.permission === 'granted') enablePush(true).catch(() => {});
}

const normalize = (u: string) => u.trim().toLowerCase();

/** Sign in with a username or an email. With an email the server says whose it is first: the
 *  password's keys are derived with the username. */
export async function login(userOrEmail: string, password: string) {
  let u = normalize(userOrEmail);
  if (u.includes('@')) u = (await api<{ u: string }>('/api/login/lookup', { email: u })).u;
  const { auth, wrapKey } = await C.deriveFromPassword(u, password);
  const res = await api('/api/login', { u, auth, dev: await deviceHints() });
  const priv = await C.unwrapIdentity(res.encPriv, wrapKey);
  await startSession(u, res.token, priv, res.pub);
}

/** Sign-up: whether a username is still free (asked while it's typed). */
export const usernameFree = async (username: string) => (await api<{ free: boolean }>('/api/register/check', { u: normalize(username) })).free;

/** Sign-up, step 1 when an email is needed: checks the username and email are free and emails a code. */
export const sendSignupCode = (username: string, email: string) =>
  api('/api/register/code', { u: normalize(username), email: email.trim(), lang: lang() });

export async function register(username: string, password: string, email?: string, code?: string) {
  const u = normalize(username);
  const { auth, wrapKey } = await C.deriveFromPassword(u, password);
  const id = await C.generateIdentity(wrapKey);
  const { token } = await api('/api/register', { u, auth, pub: id.pub, encPriv: id.encPriv, dev: await deviceHints(), email: email?.trim() || undefined, code });
  await startSession(u, token, id.priv, id.pub);
}

async function startSession(u: string, token: string, priv: CryptoKey, pub: string) {
  const prev = await db.get('kv', 'session-user');
  if (prev && prev !== u) await db.clearAll();
  await db.put('kv', u, 'session-user');
  await db.put('kv', { u, token, priv, pub }, 'session');
  markAlive();
  await boot();
}

export async function logout(everywhere = false) {
  await disablePush().catch(() => {});
  await api(everywhere ? '/api/logout-all' : '/api/logout', {}).catch(() => {});
  teardown();
  setSettings({ appLock: null }); // the next person to sign in here sets their own
  await db.clearAll();
  location.reload();
}

// ---------- "sign out when I close the tab" (Settings → Privacy, this device only) ----------
// sessionStorage survives a reload but not closing the tab, so a tab that opens without our
// marker was closed, unless another Sanga tab is still open (asked over a BroadcastChannel).
// A tab restored after being closed for a while ("reopen closed tab" brings sessionStorage back)
// is caught by the time of the last close. Closing also tells the server to end the sign-in,
// unless a tab with it reconnects within a few seconds (a reload).
const ALIVE = 'chattrix-alive';
const CLOSED_AT = 'chattrix-closed-at';
const RELOAD_MS = 10_000;
const tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('chattrix-tabs') : null;
tabs?.addEventListener('message', (e) => { if (e.data === 'ping' && S.token) tabs.postMessage('pong'); });

const ss = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* storage blocked */ } },
  del: (k: string) => { try { sessionStorage.removeItem(k); } catch { /* storage blocked */ } },
};
const markAlive = () => { ss.set(ALIVE, '1'); ss.del(CLOSED_AT); };

async function tabWasClosed() {
  const closedAt = Number(ss.get(CLOSED_AT) || 0);
  if (ss.get(ALIVE) && (!closedAt || Date.now() - closedAt < RELOAD_MS)) return false; // a reload
  if (!tabs) return true;
  return new Promise<boolean>((resolve) => {
    const onMsg = (e: MessageEvent) => { if (e.data === 'pong') { tabs.removeEventListener('message', onMsg); resolve(false); } };
    tabs.addEventListener('message', onMsg);
    tabs.postMessage('ping');
    setTimeout(() => { tabs.removeEventListener('message', onMsg); resolve(true); }, 250);
  });
}

// Sign out and erase everything this device holds, without reloading.
async function wipe(token: string) {
  S.token = token;
  await disablePush().catch(() => {});
  await api('/api/logout', {}).catch(() => {});
  S.token = null;
  setSettings({ appLock: null });
  await db.clearAll();
  ss.del(ALIVE);
}

window.addEventListener('pagehide', (e) => {
  if (e.persisted || !S.token || !useSettings.getState().signOutOnClose) return;
  ss.set(CLOSED_AT, String(Date.now()));
  navigator.sendBeacon?.('/api/session/closing', JSON.stringify({ token: S.token }));
});

function teardown() {
  S.token = null;
  clearTimeout(S.reconnectTimer);
  if (S.ws) { S.ws.onclose = null; S.ws.close(); }
}

async function sessionExpired() {
  teardown();
  setSettings({ appLock: null });
  await db.clearAll();
  location.reload();
}

// ---------- email (Settings → Account) ----------
export const sendEmailCode = (email: string) => api('/api/email/code', { email: email.trim(), lang: lang() });
export async function verifyEmail(email: string, code: string) {
  const res = await api<{ email: string }>('/api/email/verify', { email: email.trim(), code: code.trim() });
  const me = getApp().me;
  if (me) setApp({ me: { ...me, email: res.email } });
  return res.email;
}

export async function changePassword(current: string, next: string) {
  const me = await api<Me>('/api/me');
  const [old, fresh] = await Promise.all([C.deriveFromPassword(S.me, current), C.deriveFromPassword(S.me, next)]);
  let encPriv: string;
  // If the current password is wrong, its key can't decrypt the backup.
  try { encPriv = await C.rewrapIdentity(me.encPriv!, old.wrapKey, fresh.wrapKey); }
  catch { throw new Error(t('Current password is wrong')); }
  await api('/api/password', { auth: old.auth, newAuth: fresh.auth, encPriv });
}

// ---------- connection ----------
const setConn = (conn: 'online' | 'connecting' | 'offline') => setApp({ conn });

function connect() {
  clearTimeout(S.reconnectTimer);
  if (!S.token) return;
  if (!navigator.onLine) return setConn('offline');
  if (S.ws && S.ws.readyState <= 1) return;
  setConn('connecting');
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  S.ws = ws;
  S.parts = newParts();
  // A handshake that never completes (a stale network after the phone wakes) would otherwise hang for
  // minutes with no retry: give up soon and try again. A weak signal gets longer, and more on each try,
  // since opening a secure connection there takes several slow round trips.
  const stalled = window.setTimeout(() => { if (ws.readyState === 0) ws.close(); }, Math.min(30_000, (slowLink() ? 20_000 : 8_000) + S.attempts * 4_000));
  S.attempts++;
  ws.onopen = () => { clearTimeout(stalled); ws.send(JSON.stringify({ t: 'auth', token: S.token, act: visible(), ch: 1 })); };
  ws.onmessage = (e) => {
    resetPong();
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m?.t === '~' || m?.t === '~a') { m = pieceIn(ws, m); if (!m) return; }
    // One frame at a time, in order: a message and the key that opens it may arrive back to back.
    const at = Date.now();
    S.inbox = S.inbox.then(() => { frameAt = at; return handle(m); }).catch((err) => console.error(err));
  };
  ws.onclose = (e) => {
    clearTimeout(stalled);
    lost(ws, e.code);
  };
}

/** The socket is gone (or given up on): clean up and try again shortly. */
function lost(ws: WebSocket, code: number) {
  if (S.ws !== ws) return;
  S.ready = false;
  S.synced = false;
  S.inflight.clear();
  S.parts.queue = [];
  clearInterval(S.pingTimer);
  clearTimeout(S.pongTimer);
  if (code === 4001) { sessionExpired(); return; }
  setApp({ conn: navigator.onLine ? 'connecting' : 'offline', syncing: false });
  // Exponential backoff with jitter so many clients don't reconnect in lockstep.
  S.reconnectTimer = window.setTimeout(connect, S.backoff * (0.5 + Math.random()));
  S.backoff = Math.min(S.backoff * 2, 8000);
}

/** A socket that stopped answering: don't wait for the browser to notice (that can take a minute). */
function dropDead() {
  const ws = S.ws;
  if (!ws || !visible()) return;
  lost(ws, 1006);
  S.ws = null;
  ws.onclose = ws.onmessage = null;
  ws.close();
}

// While visible, a missing heartbeat reply means the connection is dead: reconnect.
function resetPong() {
  clearTimeout(S.pongTimer);
  S.pongTimer = window.setTimeout(dropDead, 50000);
}

// Only once signed in: before that the server accepts nothing but the (small) sign-in frame.
function wsSend(obj: unknown) {
  if (!S.ready || S.ws?.readyState !== 1) return false;
  const s = JSON.stringify(obj);
  if (S.parts.on && s.length > PART) piecesOut(s);
  else S.ws.send(s);
  return true;
}

// ---------- big frames in pieces (server/parts.js) ----------
// A photo or a voice note goes in pieces, only a window of them on their way at a time, so a text
// sent meanwhile goes straight out instead of waiting behind it on a weak signal. The window grows while
// pieces come back quickly (a good connection is used in full) and shrinks once they queue up. The same
// for what comes in: the server sends big frames in pieces, and each one is answered as it arrives.
// (PART, WINDOW, MAX_WINDOW and QUEUED are at the top: the connection state starts with them.)
let pieceId = 0;
function piecesOut(s: string) {
  const id = 'c' + (++pieceId).toString(36);
  const n = Math.ceil(s.length / PART);
  for (let i = 0; i < n; i++) S.parts.queue.push(JSON.stringify({ t: '~', id, i, n, d: s.slice(i * PART, (i + 1) * PART) }));
  pump();
}
function pump() {
  const p = S.parts;
  while (p.queue.length && p.inflight < p.win && S.ws?.readyState === 1) {
    const part = p.queue.shift()!;
    p.sizes.push([part.length, Date.now()]);
    p.inflight += part.length;
    S.ws.send(part);
  }
}
function newParts() {
  return { on: false, queue: [] as string[], sizes: [] as [number, number][], inflight: 0, win: WINDOW, minRtt: Infinity, cut: 0, incoming: new Map<string, string[]>() };
}
/** Something big is still going out: reactions, edits and group keys wait behind it (they may be about it). */
const sendingBig = () => S.parts.queue.length > 0;
/** Something big is still coming in. */
const receivingBig = () => S.parts.incoming.size > 0;
function pieceIn(ws: WebSocket, m: any) {
  const p = S.parts;
  if (m.t === '~a') {
    const sent = p.sizes.shift();
    if (sent) {
      const now = Date.now(), rtt = now - sent[1];
      p.inflight -= sent[0];
      p.minRtt = Math.min(p.minRtt, rtt);
      if (rtt <= p.minRtt + QUEUED) p.win = Math.min(MAX_WINDOW, p.win + PART);
      else if (now - p.cut > rtt) { p.win = Math.max(WINDOW, Math.floor(p.win / 2)); p.cut = now; }
    }
    const was = p.queue.length;
    pump();
    if (was && !p.queue.length) void flushOutbox(); // what waited behind it can go now
    return null;
  }
  if (typeof m.id !== 'string' || typeof m.d !== 'string') return null;
  ws.send('{"t":"~a"}');
  const got = p.incoming.get(m.id) ?? [];
  got.push(m.d);
  if (got.length < m.n) { p.incoming.set(m.id, got); return null; }
  p.incoming.delete(m.id);
  try { return JSON.parse(got.join('')); } catch { return null; }
}

/** A weak or metered connection (as far as the phone can tell). */
export function slowLink() {
  const c = (navigator as Navigator & { connection?: { effectiveType?: string; rtt?: number; saveData?: boolean } }).connection;
  return !!c && (c.saveData === true || c.effectiveType === '2g' || c.effectiveType === 'slow-2g' || (c.rtt ?? 0) >= 1000);
}
export { wsSend as sendFrame };

/** Other modules (games) handle their own frame types; registered by type, e.g. frameHooks.g = fn. */
let frameAt = 0;
/** When the frame being handled arrived (it may have waited behind others): a game's turn clock counts from then. */
export const frameArrived = () => frameAt || Date.now();
export const frameHooks: Record<string, (m: any) => void> = {};
/** Run each time the connection is up again (notes sync their changes then). */
export const readyHooks: (() => void)[] = [];
/** Run each time Chat has caught up after connecting: stories and the other apps sync then, so on a
 *  weak signal they don't hold up the messages. */
export const syncedHooks: (() => void)[] = [];
let syncedWaiters: (() => void)[] = [];
/** Resolves once Chat has caught up on this connection (at once if it already has). */
export const chatSynced = () => (S.synced ? Promise.resolve() : new Promise<void>((r) => syncedWaiters.push(r)));
export const myName = () => S.me;
/** This account's own keys, for data only its devices may read (notes). */
export const ownIdentity = () => ({ me: S.me, priv: S.priv, pub: S.pub });
/** The key shared with one friend (stories wrap their keys with it; calls seal their setup with it). */
export const peerKey = (u: string) => convKey(u);

// Presence: tell the server when this tab is hidden or closed, so friends don't see you
// "online" after you leave. The server also times out tabs whose heartbeats stop.
window.addEventListener('online', () => { S.backoff = 1000; connect(); });
window.addEventListener('offline', () => setConn('offline'));
document.addEventListener('visibilitychange', () => {
  wsSend({ t: 'act', on: visible() });
  if (visible()) {
    S.backoff = 1000;
    connect();
    // After the phone slept the socket can look open but be dead: if nothing answers soon, start over.
    if (wsSend({ t: 'p' })) {
      clearTimeout(S.pongTimer);
      S.pongTimer = window.setTimeout(dropDead, slowLink() ? 15_000 : 6_000);
    }
    const active = getApp().active;
    if (active) markRead(active);
  }
});
window.addEventListener('pagehide', () => {
  wsSend({ t: 'act', on: false });
  S.ws?.close(1000);
});
window.addEventListener('pageshow', (e) => { if (e.persisted) connect(); });

async function handle(m: any) {
  if (Object.hasOwn(frameHooks, m.t)) return frameHooks[m.t](m);
  switch (m.t) {
    case 'ok':
      S.ready = true;
      S.backoff = 1000;
      S.attempts = 0;
      S.parts.on = !!m.ch; // this server reads big frames in pieces
      setApp({ conn: 'online', syncing: true }); // what came in while away is on its way
      clearInterval(S.pingTimer);
      S.pingTimer = window.setInterval(() => wsSend({ t: 'p' }), 20000);
      // Newest first: the chat list and the latest messages show at once; older ones fill in after.
      S.fillingGap = null;
      // A small first page: on a weak signal the newest messages show in seconds; the rest fills in behind.
      wsSend({ t: 'sync', after: S.lastSeq, before: Number.MAX_SAFE_INTEGER, tag: 'head', max: 48_000 });
      wsSend({ t: 'hidden', since: S.hiddenTs });
      watchFriends();
      syncAvatar(S.me, m.av || 0).catch(() => {});
      flushOutbox();
      flushHides();
      wsSend({ t: 'glist' });
      refreshGroups().catch(() => {});
      for (const f of readyHooks) f();
      break;
    case 'batch': {
      if (m.tag === 'head') { await syncedHead(m); break; }
      if (m.tag === 'fill') { await filledGap(m); break; }
      for (const row of m.msgs) await ingest(row, true);
      if (m.msgs.length) await saveSeq(m.msgs[m.msgs.length - 1].seq, true);
      // A long backlog: the list catches up a page at a time instead of after the very last one.
      if (m.more) { wsSend({ t: 'sync', after: S.lastSeq }); await reloadChats(); break; }
      S.synced = true;
      await reloadChats();
      setApp({ syncing: false });
      const active = getApp().active;
      if (active) { await loadMessages(active); markRead(active); }
      break;
    }
    case 'm':
      await ingest(m, false);
      await saveSeq(m.seq);
      break;
    case 'ack': {
      S.inflight.delete(m.cid);
      await db.del('outbox', m.cid);
      const msg = await db.getMsg(S.me + '/' + m.cid);
      if (msg) await updateStatus({ ...msg, id: m.id, s: Math.max(msg.s, m.s) });
      await saveSeq(m.seq);
      break;
    }
    case 'st':
      for (const it of m.items) {
        const msg = await db.msgById(it.id);
        if (msg && it.s > msg.s) await updateStatus({ ...msg, s: it.s });
      }
      await saveSeq(Math.max(...m.items.map((i: any) => i.seq)));
      break;
    case 'gone':
      for (const it of m.items) {
        const msg = await db.msgById(it.id);
        if (msg) await markDeleted(msg);
        else if (receivingBig()) S.goneEarly.add(it.id); // it may be the photo still coming in
      }
      await saveSeq(Math.max(...m.items.map((i: any) => i.seq)));
      break;
    case 'delr':
      if (m.failed.length) toast.error(t("Couldn't delete for everyone"), { description: t('The 5-minute limit has passed.') });
      break;
    case 'hid':
      for (const id of m.ids) {
        const msg = await db.msgById(id);
        if (msg) await removeLocal(msg);
      }
      if (m.ts > S.hiddenTs) { S.hiddenTs = m.ts; await db.put('kv', m.ts, 'hiddenTs'); }
      break;
    case 'typ':
      if (isGroup(m.g)) { setApp((s) => ({ typingWho: { ...s.typingWho, [m.g]: m.f } })); showTyping(m.g, m.r ? 'recording' : 'typing'); }
      else showTyping(m.f, m.r ? 'recording' : 'typing');
      break;
    case 'grp': // a group I'm in (or was in) changed
      refreshGroups().catch(() => {});
      break;
    case 'gkeyok':
      if (m.ref) { S.inflight.delete(m.ref); await db.del('outbox', m.ref); }
      break;
    case 'pres':
      setApp((s) => ({ presence: { ...s.presence, [m.u]: { on: m.on, ls: m.ls, hid: m.hid } } }));
      syncAvatar(m.u, m.av || 0).catch(() => {});
      break;
    case 'fr': {
      await refreshFriends();
      if (m.req) {
        const who = getApp().incoming.find((r) => r.u === m.u);
        toast(t('{name} sent you a friend request', { name: who?.name || m.u }), {
          action: { label: t('View'), onClick: () => setApp({ panel: 'friends', friendsTab: 'requests' }) },
        });
      }
      break;
    }
    case 'signin': { // someone signed in to this account on another device
      const where = placeName(m.loc);
      toast.warning(t('New sign-in: {device}', { device: deviceName(m.ua, m.device) }), {
        description: where ? t('{place} · IP {ip}. If this wasn’t you, sign it out and change your password.', { place: where, ip: m.ip })
          : t('IP {ip}. If this wasn’t you, sign it out and change your password.', { ip: m.ip }),
        duration: 30_000,
        action: { label: t('Review'), onClick: () => setApp({ panel: 'settings', settingsPage: 'sessions' }) },
      });
      break;
    }
    case 'prof':
      if (m.u === S.me) await refreshMe(); else await refreshFriends();
      break;
    case 'err':
      if (m.cid) {
        S.inflight.delete(m.cid);
        await db.del('outbox', m.cid);
        const msg = await db.getMsg(S.me + '/' + m.cid);
        if (msg) await updateStatus({ ...msg, s: -2 });
        if (m.e === 'not-friends') toast.error(t('Message not sent'), { description: t('You can only message friends who haven’t blocked you.') });
        if (m.e === 'not-member') toast.error(t('Message not sent'), { description: t('You’re no longer in this group.') });
        if (m.e === 'admins-only') toast.error(t('Message not sent'), { description: t('Only admins can send messages in this group.') });
      }
      break;
  }
}

// What came in while away, newest first (sent on connecting). The page is stored oldest first, like
// live messages; if there was more, the rest is a gap to fill in behind it.
async function syncedHead(m: { msgs: any[]; more: boolean }) {
  const rows = [...m.msgs].reverse();
  // The gap is known before the page is stored, so edits and reactions to messages in it wait for them.
  if (rows.length && m.more) await saveGaps([{ lo: S.lastSeq, hi: rows[0].seq }, ...S.gaps]);
  for (const row of rows) await ingest(row, true);
  if (rows.length) await saveSeq(rows[rows.length - 1].seq, true);
  S.synced = true;
  await reloadChats();
  setApp({ syncing: false });
  const active = getApp().active;
  if (active) { await loadMessages(active); markRead(active); }
  fillNext();
  const waiting = syncedWaiters;
  syncedWaiters = [];
  for (const r of waiting) r();
  for (const f of syncedHooks) f();
}

/** Ask for the next page of the newest gap, if any. */
function fillNext() {
  const g = S.gaps[0];
  setApp({ filling: !!g });
  if (!g || !S.ready || S.fillingGap) return;
  S.fillingGap = g;
  wsSend({ t: 'sync', after: g.lo, before: g.hi, tag: 'fill', max: 256_000 });
}

async function filledGap(m: { msgs: any[]; more: boolean }) {
  const g = S.fillingGap;
  S.fillingGap = null;
  if (!g) return;
  const rows = [...m.msgs].reverse();
  for (const row of rows) await ingest(row, true);
  const rest = m.more && rows.length ? { lo: g.lo, hi: rows[0].seq } : null;
  await saveGaps(S.gaps.flatMap((x) => (x === g ? (rest ? [rest] : []) : [x])));
  await reloadChats();
  // The open chat got older messages: show them (a short chat reloads; a long one loads them on scrolling up).
  const active = getApp().active;
  if (active && rows.some((r) => rowPeer(r) === active)) {
    if (getApp().messages.length < PAGE) await loadMessages(active, true);
    else setApp({ olderLeft: true });
  }
  fillNext();
}

async function saveGaps(gaps: { lo: number; hi: number }[]) {
  S.gaps = gaps.filter((x) => x.hi - x.lo > 1);
  await db.put('kv', S.gaps, 'gaps');
}

const rowPeer = (row: any) => (isGroup(row.to) || row.f === S.me ? row.to : row.f);

// Only advance the sync cursor from live events once the initial sync finished,
// otherwise a live event could skip us past rows we haven't fetched yet.
async function saveSeq(seq: number, fromSync = false) {
  if (!(fromSync || S.synced) || !(seq > S.lastSeq)) return;
  S.lastSeq = seq;
  await db.put('kv', seq, 'lastSeq');
}

// ---------- profile & friends ----------
export async function refreshMe() {
  const me = await api<Me>('/api/me');
  delete me.encPriv;
  await db.put('kv', me, 'me');
  setApp({ me });
}

export async function refreshFriends() {
  const r = await api<{ friends: Friend[]; incoming: Request[]; outgoing: Request[]; blocked: string[] }>('/api/friends');
  const friends = Object.fromEntries(r.friends.map((f) => [f.u, f]));
  const before = getApp().friends;
  setApp({ friends, incoming: r.incoming, outgoing: r.outgoing, blocked: r.blocked, friendsLoaded: true });
  await db.put('kv', { friends, incoming: r.incoming, outgoing: r.outgoing, blocked: r.blocked }, 'friends');
  // Pin each friend's key on first sight; flag a change instead of silently accepting it.
  const changed: Record<string, boolean> = {};
  for (const f of r.friends) {
    const p = await db.get('peers', f.u);
    if (!p) await db.put('peers', { u: f.u, pub: f.pub });
    else if (p.pub !== f.pub) { await db.put('peers', { ...p, newPub: f.pub, changed: true }); changed[f.u] = true; }
    if (!before[f.u]) wsSend({ t: 'watch', u: f.u }); // new friend: start getting their presence
  }
  setApp({ keyChanged: changed });
}

function watchFriends() {
  for (const u of Object.keys(getApp().friends)) wsSend({ t: 'watch', u });
}

export const searchUsers = (q: string) => api<{ users: SearchHit[] }>('/api/users?q=' + encodeURIComponent(q)).then((r) => r.users);

async function friendAction(action: string, u: string) {
  const r = await api('/api/friends/' + action, { u });
  await refreshFriends();
  return r;
}
export const sendRequest = (u: string) => friendAction('request', u);
export const acceptRequest = (u: string) => friendAction('accept', u);
export const declineRequest = (u: string) => friendAction('decline', u);
export const removeFriend = (u: string) => friendAction('remove', u);
export const blockUser = (u: string) => friendAction('block', u);
export const unblockUser = (u: string) => friendAction('unblock', u);

export async function updateProfile(p: Partial<Pick<Me, 'name' | 'about'>> & { privacy?: Partial<Me['privacy']> }) {
  await api('/api/profile', p);
  await refreshMe();
}

export async function mute(peer: string, until: number) {
  const { mutes } = await api('/api/mute', { u: peer, until });
  setApp((s) => ({ me: s.me && { ...s.me, mutes } }));
}

export const isMuted = (peer: string) => {
  const until = getApp().me?.mutes[peer];
  return until === -1 || (typeof until === 'number' && until > Date.now());
};

// ---------- profile photos ----------
// Photos are cached in IndexedDB by version, so they show instantly and offline.
const loadingAvatars = new Set<string>();
export async function loadAvatar(u: string) {
  if (u in getApp().avatars || loadingAvatars.has(u)) return;
  loadingAvatars.add(u);
  const rec = await db.get('avatars', u);
  setApp((s) => ({ avatars: { ...s.avatars, [u]: rec ? URL.createObjectURL(rec.blob) : null } }));
  loadingAvatars.delete(u);
}

async function syncAvatar(u: string, ver: number) {
  const rec = await db.get('avatars', u);
  if ((rec?.ver || 0) === ver) return;
  if (!ver) await db.del('avatars', u);
  else {
    const url = isGroup(u) ? '/api/groups/photo?id=' + groupIdOf(u) : '/api/avatar?u=' + encodeURIComponent(u);
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + S.token } });
    if (!res.ok) return;
    await db.put('avatars', { u, ver, blob: await res.blob() });
  }
  const old = getApp().avatars[u];
  if (old) URL.revokeObjectURL(old);
  setApp((s) => { const avatars = { ...s.avatars }; delete avatars[u]; return { avatars }; });
  await loadAvatar(u);
}

export async function setAvatar(file: File, crop?: Crop) {
  const { av } = await api('/api/avatar', { img: await squarePhoto(file, crop) });
  await syncAvatar(S.me, av);
}
export async function removeAvatar() {
  await api('/api/avatar', { img: null });
  await syncAvatar(S.me, 0);
}

// ---------- chats & messages (local) ----------
const sortChats = (chats: Chat[]) => [...chats].sort((a, b) => b.ts - a.ts);
const newChat = (peer: string): Chat => ({ peer, ts: 0, last: '', lastOut: false, unread: 0, pins: [] });

async function reloadChats() {
  setApp({ chats: sortChats(await db.all('chats')) });
}

async function saveChat(chat: Chat) {
  await db.putChat(chat);
  setApp((s) => ({ chats: sortChats([...s.chats.filter((c) => c.peer !== chat.peer), chat]) }));
}

// A chat opens with its newest messages; older ones load as you scroll up (loadOlder).
const PAGE = 150;

async function loadMessages(peer: string, fresh = false) {
  const s = getApp();
  // Reloading the open chat (after syncing or reconnecting): keep the older messages you scrolled
  // up to, instead of going back to the newest page and making the list jump.
  if (!fresh && s.active === peer && s.messages[0]?.peer === peer) {
    const from = s.messages[0].ts;
    const msgs = await db.olderMessages(peer, Infinity, Infinity, from, inTab(s.topic));
    if (getApp().active === peer) setApp((st) => ({ messages: [...st.messages.filter((m) => m.ts < from), ...msgs] }));
    return;
  }
  const unread = getApp().chats.find((c) => c.peer === peer)?.unread || 0;
  const limit = Math.max(PAGE, unread + 30); // always include the first unread message
  const topic = getApp().topic;
  const msgs = await db.recentMessages(peer, limit, inTab(topic));
  if (getApp().active === peer && getApp().topic === topic) setApp({ messages: msgs, olderLeft: msgs.length >= limit });
}

/** Messages of one tab of a chat ('' = the main chat). */
const inTab = (topic: string) => (m: Msg) => (m.tp || '') === topic;

let loadingOlder: Promise<number> | null = null;
/** Loads the next older page of the open chat (or back to `from`, for jumps). Returns how many were added. */
export function loadOlder(from?: number): Promise<number> {
  return (loadingOlder ??= (async () => {
    const s = getApp();
    const peer = s.active;
    if (!peer || !s.olderLeft || !s.messages.length) return 0;
    // Messages sent in the same millisecond as the oldest loaded one come back too; those we have are skipped.
    const oldest = s.messages[0].ts;
    const same = s.messages.filter((m) => m.ts === oldest).length;
    const limit = from !== undefined ? Infinity : PAGE + same;
    const got = await db.olderMessages(peer, oldest, limit, from, inTab(s.topic));
    const have = new Set(s.messages.map((m) => m.k));
    const add = got.filter((m) => !have.has(m.k));
    if (getApp().active !== peer || getApp().topic !== s.topic) return 0;
    setApp((st) => ({ messages: [...add, ...st.messages], olderLeft: from !== undefined || got.length >= limit }));
    return add.length;
  })().finally(() => { loadingOlder = null; }));
}

/** Makes sure a message is in the open chat's list (for jumping to a reply, a pin or a search hit). */
export async function loadUntil(k: string) {
  if (getApp().messages.some((m) => m.k === k)) return true;
  const target = await db.getMsg(k);
  if (!target || target.peer !== getApp().active) return false;
  if ((target.tp || '') !== getApp().topic) await openTopic(target.peer, target.tp || ''); // it's in another tab
  for (let i = 0; i < 2 && !getApp().messages.some((m) => m.k === k); i++) await loadOlder(target.ts); // twice: a page may be loading already
  return getApp().messages.some((m) => m.k === k);
}

/** The text of every message in a chat on this device, for searching it (no photos or files, so it stays small). */
export const messageTexts = (peer: string) => db.messageTexts(peer);

/** A message from this device, loaded or not (pinned messages far up the chat). */
export const findMessage = (k: string) => db.getMsg(k);

/** Every photo in a chat, oldest first, for swiping through them. */
export const photoKeys = (peer: string) => db.photoKeys(peer);
/** A chat's photos (keys, oldest first), files and links, for its "Media, links and docs". */
export const countOfType = (peer: string, type: string) => db.countOfType(peer, type);
export const fileMessages = (peer: string) => db.lightOfType(peer, 'file');
export const LINK_RE = /https?:\/\/[^\s<]+[^\s<.,;:!?)"'\]]/; // i18n-ok
export const linkMessages = (peer: string) => db.lightOfType(peer, 'text', (m) => !!m.lp || LINK_RE.test(m.text ?? ''));

/** Insert or replace a message in the open chat's list. */
function showMessage(m: Msg) {
  setApp((s) => {
    if (s.active !== m.peer) return {};
    const i = s.messages.findIndex((x) => x.k === m.k);
    if (i >= 0) { const messages = s.messages.slice(); messages[i] = m; return { messages }; }
    if ((m.tp || '') !== s.topic) return {}; // sent in another tab of this chat
    // An edit or reaction to a message further up than what's loaded: it shows when you scroll there.
    if (s.olderLeft && s.messages.length && m.ts < s.messages[0].ts) return {};
    const messages = [...s.messages, m];
    if (messages.length > 1 && messages[messages.length - 2].ts > m.ts) messages.sort((a, b) => a.ts - b.ts);
    return { messages };
  });
}

/** Keep the chat list's ticks in step when the last message's status changes. */
async function updateStatus(m: Msg) {
  await db.putMsg(m);
  showMessage(m);
  const chat = await db.getChat(m.peer);
  if (chat?.lastK === m.k && chat.lastS !== m.s) await saveChat({ ...chat, lastS: m.s });
}

/** "Missed voice call", "Outgoing video call", … */
export function callText(c: CallLog, out: boolean) {
  const v = !!c.v;
  if (c.st === 'ok') return out ? (v ? t('Outgoing video call') : t('Outgoing voice call')) : v ? t('Incoming video call') : t('Incoming voice call');
  if (c.st === 'failed') return v ? t('Video call failed') : t('Voice call failed');
  if (out) return c.st === 'declined' ? (v ? t('Video call declined') : t('Voice call declined'))
    : c.st === 'busy' ? (v ? t('Video call · busy') : t('Voice call · busy')) : v ? t('Video call · no answer') : t('Voice call · no answer');
  return c.st === 'declined' ? (v ? t('Declined video call') : t('Declined voice call')) : v ? t('Missed video call') : t('Missed voice call');
}

export const preview = (m: Pick<Msg, 'type' | 'text' | 'dur' | 'file' | 'call'> & Partial<Pick<Msg, 'sys' | 'pending' | 'peer' | 'out'>>): string =>
  m.type === 'sys' && m.sys ? sysText(m.sys, m.peer ? getApp().groups[groupIdOf(m.peer)] : undefined)
    : m.pending ? t('🔒 Waiting for this message')
    : m.type === 'img' ? t('📷 Photo') + (m.text ? ': ' + m.text : '')
    : m.type === 'voice' ? t('🎤 Voice message')
    : m.type === 'gif' ? 'GIF'
    : m.type === 'file' ? '📄 ' + (m.file?.name || t('File'))
    : m.type === 'location' ? t('📍 Location')
    : m.type === 'call' && m.call ? (m.call.v ? '🎥 ' : '📞 ') + callText(m.call, !!m.out)
    : m.type === 'sticker' ? t('Sticker')
    : m.type === 'deleted' ? t('🚫 This message was deleted')
    : m.type === 'err' ? t('🔒 Unable to decrypt')
    : (m.text || '').slice(0, 100);

export const KLIPY_MEDIA = 'https://static.klipy.com/';

function linkPreviewOf(lp: any): LinkPreview | undefined {
  if (!lp || typeof lp.url !== 'string' || !/^https?:\/\//.test(lp.url) || typeof lp.title !== 'string') return undefined;
  const img = typeof lp.img === 'string' && /^data:image\/(webp|jpeg|png|gif);/.test(lp.img) ? lp.img : undefined;
  return { url: lp.url.slice(0, 2000), title: lp.title.slice(0, 200), desc: String(lp.desc || '').slice(0, 300), site: String(lp.site || '').slice(0, 80), ...(img && { img }) };
}

const replyOf = (r: any) =>
  r && typeof r.f === 'string' && typeof r.c === 'string' && typeof r.p === 'string'
    ? { f: r.f.slice(0, 24), c: r.c.slice(0, 40), p: r.p.slice(0, 120) } : undefined;

const PHOTO_SRC = /^data:image\/(webp|jpeg|png|gif|avif);base64,/;
const ALBUM_ID = /^[A-Za-z0-9_-]{6,32}$/; // photos sent together share one
const TOPIC_ID = /^[A-Za-z0-9_-]{6,32}$/; // a chat tab
const MAX_PHOTO_SRC = 3_000_000; // the app sends photos of at most ~1.4 MB; anything far bigger is refused

/** Validate decrypted content into the fields a Msg may carry. */
function pick(c: any): Partial<Msg> {
  const extra = { ...(replyOf(c.re) && { re: replyOf(c.re) }), ...(c.fwd === true && { fwd: true }), ...(typeof c.tp === 'string' && TOPIC_ID.test(c.tp) && { tp: c.tp }) };
  if (c.type === 'text' && typeof c.text === 'string') {
    const lp = linkPreviewOf(c.lp);
    return { type: 'text', text: c.text.slice(0, 8000), ...extra, ...(lp && { lp }) };
  }
  if (c.type === 'file' && typeof c.src === 'string' && c.src.startsWith('data:') && typeof c.name === 'string') {
    const thumb = typeof c.thumb === 'string' && /^data:image\/(webp|jpeg|png);/.test(c.thumb) ? c.thumb : undefined;
    return {
      type: 'file', src: c.src, ...extra,
      file: { name: c.name.slice(0, 200), size: +c.size || 0, mime: String(c.mime || '').slice(0, 100), ...(thumb && { thumb }),
        ...(typeof c.text === 'string' && { text: c.text.slice(0, 400) }), ...(Number.isInteger(c.pages) && { pages: c.pages }) },
    };
  }
  if (c.type === 'location' && Number.isFinite(c.lat) && Number.isFinite(c.lng) && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180) {
    return { type: 'location', loc: { lat: +c.lat, lng: +c.lng, acc: Math.max(0, +c.acc || 0) }, ...extra };
  }
  // Photos are always re-encoded by the sender's app, so only real photo formats are accepted (never SVG).
  if (c.type === 'img' && typeof c.src === 'string' && c.src.length <= MAX_PHOTO_SRC && PHOTO_SRC.test(c.src)) {
    return {
      type: 'img', src: c.src, w: c.w | 0, h: c.h | 0, text: typeof c.text === 'string' ? c.text.slice(0, 2000) : '', ...extra,
      ...(typeof c.al === 'string' && ALBUM_ID.test(c.al) && { al: c.al }),
    };
  }
  // GIFs and KLIPY stickers are only ever loaded from KLIPY's CDN; built-in stickers are "noto:<emoji>".
  if (c.type === 'gif' && typeof c.src === 'string' && c.src.startsWith(KLIPY_MEDIA)) {
    return { type: 'gif', src: c.src, w: c.w | 0, h: c.h | 0, ...extra };
  }
  if (c.type === 'sticker' && typeof c.src === 'string' && (c.src.startsWith(KLIPY_MEDIA) || /^noto:\S{1,16}$/u.test(c.src))) {
    return { type: 'sticker', src: c.src, w: c.w | 0, h: c.h | 0, ...extra };
  }
  if (c.type === 'call' && ['ok', 'missed', 'cancelled', 'declined', 'busy', 'failed'].includes(c.st)) {
    return { type: 'call', ...(extra.tp && { tp: extra.tp }), call: { v: !!c.v, dur: Math.max(0, Math.min(86400, +c.dur || 0)), st: c.st } };
  }
  if (c.type === 'voice' && typeof c.src === 'string' && c.src.startsWith('data:audio/') && Array.isArray(c.peaks)) {
    return { type: 'voice', src: c.src, dur: +c.dur || 0, peaks: c.peaks.slice(0, 64).map((v: unknown) => Math.min(1, Math.max(0, +(v as number) || 0))), ...extra };
  }
  return { type: 'err' };
}

async function convKey(peer: string) {
  if (!S.convKeys.has(peer)) {
    let p = await db.get('peers', peer);
    if (!p) {
      const f = getApp().friends[peer] || (await api('/api/key?u=' + encodeURIComponent(peer)).catch(() => null));
      if (!f) throw new Error(t('No key for {name}', { name: peer }));
      p = { u: peer, pub: f.pub };
      await db.put('peers', p);
    }
    S.convKeys.set(peer, await C.conversationKey(S.priv!, p.pub, S.me, peer));
  }
  return S.convKeys.get(peer)!;
}

async function ingest(row: any, fromSync: boolean): Promise<void> {
  const out = row.f === S.me;
  const group = isGroup(row.to);
  const peer = group ? row.to : out ? row.to : row.f;
  const k = row.f + '/' + row.cid;
  const existing = await db.getMsg(k);

  if (row.b === '' || S.goneEarly.delete(row.id)) { // deleted for everyone
    if (existing) await markDeleted(existing);
    else if (!(await db.get('kv', 'ctl/' + k))) {
      const msg: Msg = { k, cid: row.cid, id: row.id, peer, out, ts: row.ts, s: row.s, type: 'deleted' };
      await db.putMsg(msg);
      await bumpChat(peer, msg, false, fromSync);
    }
    return;
  }
  if (existing) {
    if (row.s > existing.s || existing.id == null) await updateStatus({ ...existing, id: row.id, s: Math.max(existing.s, row.s) });
    return;
  }

  if (group && row.b.startsWith('sys:')) return ingestSystem(row, peer, fromSync);

  let content: any;
  if (group) {
    const kid = C.bodyKeyId(row.b);
    const gk = await groupKey(row.f, kid);
    if (!gk) return holdForKey(row.f, kid, row, peer, fromSync);
    // Each member's key only opens that member's messages.
    try { content = gk.from === row.f ? await C.decryptGroup(gk.key, row.b, row.f, row.to, row.cid) : { type: 'err' }; }
    catch { content = { type: 'err' }; }
  } else {
    try { content = await C.decryptMessage(await convKey(peer), row.b, row.f, row.to, row.cid); }
    catch { content = { type: 'err' }; }
  }

  // A key handover row (and anything between my own devices) may only carry a group key, and
  // nothing from someone I blocked is shown: dropped, not shown or stored. The server already only
  // relays chats between friends and handovers to group-mates who haven't blocked each other; an
  // unfriended person's earlier messages stay (they were real).
  if (!group && content?.type !== 'gkey' && (row.cid.startsWith(GKEY_CID) || peer === S.me || (!out && getApp().blocked.includes(peer)))) return;
  // In an admins-only group, only admins' messages count (the server refuses the rest too).
  if (group && !CONTROL.has(content?.type) && await adminsOnlyBlocks(row)) return;

  if (CONTROL.has(content?.type)) {
    await db.put('kv', 1, 'ctl/' + k); // remember it was a control, not a message
    await applyControl(content, row.f, row.ts, peer);
    return;
  }

  const viewing = getApp().active === peer && visible();
  const mn = group && Array.isArray(content?.mn) ? content.mn.filter((u: unknown) => typeof u === 'string').slice(0, 50) : undefined;
  const msg: Msg = { k, cid: row.cid, id: row.id, peer, out, ts: row.ts, s: !out && viewing ? 2 : row.s, ...pick(content), ...(mn?.length && { mn }) } as Msg;
  await db.putMsg(msg);
  await applyWaiting(k);
  await bumpChat(peer, msg, !out && row.s < 2 && !viewing, fromSync, !out && row.s < 2 && !(viewing && (msg.tp || '') === getApp().topic));
  if (!out && row.s < 2 && !group) queueReceipt(row.id, viewing ? 2 : 1); // no read receipts in groups (yet)
  if (!out) clearTyping(peer);
  if (fromSync) return;
  showMessage(msg);
  if (!out) alertIncoming(peer, msg);
}

// A group message sent by a non-admin after the group became admins-only (per the system note,
// which arrives in order before it). Unknown group or member: can't tell, so it's let through.
async function adminsOnlyBlocks(row: any) {
  const ao: { on: boolean; ts: number } | undefined = await db.get('kv', 'ao/' + row.to);
  if (!ao?.on || row.ts < ao.ts) return false;
  const m = getApp().groups[groupIdOf(row.to)]?.members.find((x) => x.u === row.f);
  return !!m && !m.admin;
}

// ---------- groups: keys and system notes ----------
// Group keys are filed under sender and key id, so a member can only ever supply their own key:
// handing someone a bogus key under another member's id doesn't touch that member's messages.
// Older records sit at gk/<kid> and say whose they are.
async function groupKeyRec(from: string, kid: string) {
  const rec = await db.get('kv', 'gk/' + from + '/' + kid);
  if (rec) return rec;
  const old = await db.get('kv', 'gk/' + kid);
  return old?.from === from ? old : null;
}

async function groupKey(from: string, kid: string) {
  const id = from + '/' + kid;
  if (!S.groupKeys.has(id)) {
    const rec = await groupKeyRec(from, kid);
    if (!rec) return null;
    S.groupKeys.set(id, { key: await C.importGroupKey(rec.raw), from: rec.from });
  }
  return S.groupKeys.get(id)!;
}

// A group message whose key hasn't reached this device yet: show a placeholder, and decrypt it
// when the key arrives.
async function holdForKey(from: string, kid: string, row: any, peer: string, fromSync: boolean): Promise<void> {
  const at = 'pend/' + from + '/' + kid;
  const rows: any[] = (await db.get('kv', at)) || [];
  if (!rows.some((r) => r.cid === row.cid && r.f === row.f)) rows.push(row);
  await db.put('kv', rows.slice(-500), at);
  if (await groupKeyRec(from, kid)) { await db.del('kv', at); return ingest(row, fromSync); } // the key just arrived
  const msg: Msg = { k: row.f + '/' + row.cid, cid: row.cid, id: row.id, peer, out: row.f === S.me, ts: row.ts, s: row.s, type: 'err', pending: true };
  await db.putMsg(msg);
  await bumpChat(peer, msg, false, fromSync);
  if (!fromSync) showMessage(msg);
}

async function storeGroupKey(c: any, from: string) {
  if (typeof c.g !== 'string' || typeof c.kid !== 'string' || c.kid.length !== 16 || typeof c.key !== 'string' || c.key.length !== 44) return;
  if (await groupKeyRec(from, c.kid)) return; // first one wins, and it's only ever from its sender
  await db.put('kv', { gid: c.g, raw: c.key, from }, 'gk/' + from + '/' + c.kid);
  const rows: any[] = (await db.get('kv', 'pend/' + from + '/' + c.kid)) || [];
  await db.del('kv', 'pend/' + from + '/' + c.kid);
  // Rows held under the old key-id-only address: take this sender's, leave the rest waiting.
  const old: any[] = (await db.get('kv', 'pend/' + c.kid)) || [];
  if (old.length) {
    rows.push(...old.filter((r) => r.f === from));
    const rest = old.filter((r) => r.f !== from);
    if (rest.length) await db.put('kv', rest, 'pend/' + c.kid); else await db.del('kv', 'pend/' + c.kid);
  }
  for (const row of rows) {
    await db.del('msgs', row.f + '/' + row.cid);
    await ingest(row, true);
  }
  const active = getApp().active;
  if (rows.length && active) await loadMessages(active);
}

const nameOf = (u: string, group?: Group) =>
  u === S.me ? t('You') : getApp().friends[u]?.name || group?.members.find((m) => m.u === u)?.n || u;
const names = (us: string[] = [], g?: Group) => us.map((u) => nameOf(u, g)).join(', ');

/** "Lalit added Rakhi", "You changed the group name to …" */
export function sysText(ev: SysEvent, g?: Group) {
  const by = nameOf(ev.by, g);
  switch (ev.e) {
    case 'create': return t('{by} created the group “{name}”', { by, name: ev.name ?? '' });
    case 'add': return t('{by} added {names}', { by, names: names(ev.u, g) });
    case 'remove': return t('{by} removed {names}', { by, names: names(ev.u, g) });
    case 'left': return t('{by} left', { by });
    case 'joined': return t('{by} joined using the invite link', { by });
    case 'admin': return ev.auto ? (ev.u?.[0] === S.me ? t('{names} are now an admin', { names: names(ev.u, g) }) : t('{names} is now an admin', { names: names(ev.u, g) }))
      : t('{by} made {names} an admin', { by, names: names(ev.u, g) });
    case 'unadmin': return t('{by} dismissed {names} as admin', { by, names: names(ev.u, g) });
    case 'name': return t('{by} changed the group name to “{name}”', { by, name: ev.name ?? '' });
    case 'about': return t('{by} changed the group description', { by });
    case 'photo': return ev.on ? t('{by} changed the group photo', { by }) : t('{by} removed the group photo', { by });
    case 'adminsOnly': return ev.on ? t('{by} set it so only admins can send messages', { by }) : t('{by} let everyone send messages', { by });
    default: return t('Group updated');
  }
}

async function ingestSystem(row: any, peer: string, fromSync: boolean) {
  let ev: SysEvent;
  try { ev = { ...JSON.parse(row.b.slice(4)), by: row.f }; } catch { return; }
  if (ev.e === 'adminsOnly') { // when it turned on, for adminsOnlyBlocks
    const ao = await db.get('kv', 'ao/' + peer);
    if (!ao || row.ts >= ao.ts) await db.put('kv', { on: !!ev.on, ts: row.ts }, 'ao/' + peer);
  }
  const msg: Msg = { k: row.f + '/' + row.cid, cid: row.cid, id: row.id, peer, out: false, ts: row.ts, s: 2, type: 'sys', sys: ev };
  await db.putMsg(msg);
  await bumpChat(peer, msg, false, fromSync);
  if (!fromSync) showMessage(msg);
}

export async function refreshGroups() {
  const { groups } = await api<{ groups: Group[] }>('/api/groups');
  const map = Object.fromEntries(groups.map((g) => [g.id, g]));
  setApp({ groups: map, groupsLoaded: true });
  await db.put('kv', map, 'groups');
  const changed: Record<string, boolean> = {};
  for (const g of groups) {
    // Pin group-mates' keys on first sight, like friends'; a changed key pauses handing them group keys.
    for (const m of g.members) {
      if (m.u === S.me || getApp().friends[m.u]) continue;
      const p = await db.get('peers', m.u);
      if (!p) await db.put('peers', { u: m.u, pub: m.pub });
      else if (p.pub !== m.pub && !p.changed) { await db.put('peers', { ...p, newPub: m.pub, changed: true }); changed[m.u] = true; }
    }
    syncAvatar('g:' + g.id, g.photo).catch(() => {});
    if (!(await db.getChat('g:' + g.id))) {
      const joined = g.members.find((m) => m.u === S.me)?.joined || Date.now();
      await saveChat({ ...newChat('g:' + g.id), ts: joined, last: '' });
    }
  }
  if (Object.keys(changed).length) setApp((s) => ({ keyChanged: { ...s.keyChanged, ...changed } }));
}

// The key this device sends with in a group. Made fresh for every membership "epoch" (someone
// left or was removed) and handed to each member, and my other devices, who don't have it yet.
async function groupSendingKey(gid: string) {
  const g = getApp().groups[gid];
  if (!g) throw new Error(t('You’re no longer in this group'));
  let cur: { kid: string; raw: string; epoch: number; to: string[] } | undefined = await db.get('kv', 'gsend/' + gid);
  if (!cur || cur.epoch !== g.epoch) {
    const k = C.newGroupKey();
    cur = { kid: k.kid, raw: k.raw, epoch: g.epoch, to: [] };
    await db.put('kv', { gid: 'g:' + gid, raw: k.raw, from: S.me }, 'gk/' + S.me + '/' + k.kid);
  }
  const keys: { u: string; cid: string; b: string }[] = [];
  for (const m of g.members) {
    if (cur.to.includes(m.u) || (m.u !== S.me && await peerKeyChanged(m.u))) continue;
    try {
      const cid = GKEY_CID + C.randomId();
      keys.push({ u: m.u, cid, b: await C.encryptMessage(await convKey(m.u), { type: 'gkey', g: 'g:' + gid, kid: cur.kid, key: cur.raw }, S.me, m.u, cid) });
    } catch { /* their key isn't available yet: next time */ }
  }
  if (keys.length) {
    // Through the outbox, ahead of the message, so it goes out even if we're offline right now.
    await db.put('outbox', { cid: 'gk' + C.randomId(12), kind: 'gkey', g: 'g:' + gid, keys, ts: Date.now() - 1 });
    cur.to = [...cur.to, ...keys.map((k) => k.u)];
  }
  await db.put('kv', cur, 'gsend/' + gid);
  return { kid: cur.kid, key: (await groupKey(S.me, cur.kid))!.key };
}

/** The chat list's line for a message. In groups it says who said it: "Rakhi: see you". Messages in a
 *  tab say which: "🏠 House · Rent paid". */
function lineOf(chat: Chat, msg: Msg) {
  const who = isGroup(chat.peer) && !msg.out && msg.type !== 'sys' ? nameOf(senderOf(msg), getApp().groups[groupIdOf(chat.peer)]) + ': ' : '';
  const topic = msg.tp && chat.topics?.find((tp) => tp.id === msg.tp);
  return (topic ? `${topic.emoji} ${topic.name} · ` : '') + who + preview(msg);
}

/** The list keeps each chat's line as text, written in the language that was on then ("📷 Photo"):
 *  after a switch, they're written again from the messages, in the new one. */
// In line with the messages being handled, so a chat isn't written twice at once.
const relabelChats = () => (S.inbox = S.inbox.then(relabel).catch(() => {}));
async function relabel() {
  const now = lang();
  if ((await db.get('kv', 'chatsLang')) === now) return;
  for (const chat of await db.all('chats')) {
    const msg = chat.lastK && await db.getMsg(chat.lastK);
    if (msg) await db.putChat({ ...chat, last: lineOf(chat, msg) });
  }
  await db.put('kv', now, 'chatsLang');
  if (S.token) await reloadChats();
}
if (typeof MutationObserver !== 'undefined')
  new MutationObserver(() => { if (S.token) void relabelChats(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });

async function bumpChat(peer: string, msg: Msg, unread: boolean, fromSync: boolean, tabUnread = unread) {
  const chat = (await db.getChat(peer)) || newChat(peer);
  if (msg.ts >= chat.ts) Object.assign(chat, { ts: msg.ts, last: lineOf(chat, msg), lastOut: msg.out, lastK: msg.k, lastS: msg.s });
  if (unread) chat.unread++;
  if (tabUnread && chat.topics?.length) chat.tunread = { ...chat.tunread, [msg.tp || '']: (chat.tunread?.[msg.tp || ''] || 0) + 1 };
  if (!msg.out && chat.archived && !isMuted(peer)) chat.archived = false; // new message un-archives, like WhatsApp
  if (fromSync) await db.putChat(chat); else await saveChat(chat);
}

async function applyControl(c: any, from: string, ts: number, peer: string) {
  if (c.type === 'gkey') return storeGroupKey(c, from);
  if (c.type === 'topic') return applyTopic(c, from, ts, peer);
  if (typeof c.k !== 'string') return;
  if (c.type === 'pin') {
    const target = await db.getMsg(c.k);
    if (target && target.peer !== peer) return;
    const chat = (await db.getChat(peer)) || newChat(peer);
    chat.pins = applyPin(chat.pins || [], c.k, !!c.on, ts);
    await saveChat(chat);
    return;
  }
  const target = await db.getMsg(c.k);
  // An edit or reaction to a message from the part of the history still being filled in: kept until it comes.
  if (!target && (S.gaps.length || receivingBig()) && (c.type === 'edit' || c.type === 'react')) return waitFor(c.k, { c, from, ts, peer });
  if (!target || target.peer !== peer) return; // controls can only touch messages in this chat
  const next = c.type === 'edit' ? applyEdit(target, from, ts, c.text) : applyReact(target, from, typeof c.e === 'string' ? c.e : '');
  if (!next) return;
  await db.putMsg(next);
  showMessage(next);
  if (c.type === 'edit') {
    const chat = await db.getChat(peer);
    if (chat?.lastK === next.k) await saveChat({ ...chat, last: lineOf(chat, next) });
  }
}

type Waiting = { c: any; from: string; ts: number; peer: string };
async function waitFor(k: string, w: Waiting) {
  const list: Waiting[] = (await db.get('kv', 'ctlwait/' + k)) || [];
  await db.put('kv', [...list, w].slice(-50), 'ctlwait/' + k);
}
/** A message just arrived: the edits and reactions that came before it, in the order they were made. */
async function applyWaiting(k: string) {
  const list: Waiting[] | undefined = await db.get('kv', 'ctlwait/' + k);
  if (!list) return;
  await db.del('kv', 'ctlwait/' + k);
  for (const w of list.sort((a, b) => a.ts - b.ts)) await applyControl(w.c, w.from, w.ts, w.peer);
}

// ---------- tabs inside a chat ----------
const MAX_TOPICS = 12;

/** A tab added, renamed or removed, by anyone in the chat. The newest change to a tab wins. */
async function applyTopic(c: any, from: string, ts: number, peer: string) {
  if (typeof c.id !== 'string' || !TOPIC_ID.test(c.id)) return;
  const chat = (await db.getChat(peer)) || newChat(peer);
  const topics = chat.topics || [];
  const old = topics.find((tp) => tp.id === c.id);
  if (old && old.ts > ts) return;
  if (!c.on) {
    if (!old) return;
    // A tab's messages belong to it alone: they go with it, never into the main chat.
    const gone = await db.recentMessages(peer, Infinity, (m) => m.tp === c.id);
    for (const m of gone) await db.del('msgs', m.k);
    const keys = new Set(gone.map((m) => m.k));
    const tunread = { ...chat.tunread };
    delete tunread[c.id];
    await saveChat({ ...chat, topics: topics.filter((tp) => tp.id !== c.id), tunread, pins: (chat.pins || []).filter((p) => !keys.has(p.k)) });
    if (getApp().active === peer) await openTopic(peer, getApp().topic === c.id ? '' : getApp().topic, true);
    return;
  }
  const name = typeof c.name === 'string' ? c.name.trim().slice(0, 30) : '';
  const emoji = typeof c.emoji === 'string' ? [...c.emoji].slice(0, 4).join('') : '';
  if (!name || (!old && topics.length >= MAX_TOPICS)) return;
  const tp: Topic = { id: c.id, name, emoji, by: old?.by || from, ts };
  await saveChat({ ...chat, topics: old ? topics.map((x) => (x.id === c.id ? tp : x)) : [...topics, tp] });
}

/** Show one tab of the open chat ('' = the main chat). */
export async function openTopic(peer: string, topic: string, reload = false) {
  if (getApp().active !== peer) return;
  if (getApp().topic !== topic || reload) {
    setApp({ topic, messages: [], olderLeft: false, replyTo: null, editing: null, selection: null, highlight: null });
    await loadMessages(peer);
  }
  const chat = await db.getChat(peer);
  if (chat?.tunread?.[topic]) await saveChat({ ...chat, tunread: { ...chat.tunread, [topic]: 0 } });
}

/** Add a tab to a chat (or rename one): everyone in the chat gets it. Returns its id. */
export async function saveTopic(peer: string, name: string, emoji: string, id?: string) {
  const chat = await db.getChat(peer);
  if (!id && (chat?.topics?.length || 0) >= MAX_TOPICS) throw new Error(`A chat can have up to ${MAX_TOPICS} tabs`);
  id ||= C.randomId(9);
  await sendControl(peer, { type: 'topic', id, name: name.trim().slice(0, 30), emoji, on: true });
  return id;
}

/** Remove a tab and its messages, for everyone in the chat. */
export const deleteTopic = (peer: string, id: string) => sendControl(peer, { type: 'topic', id, name: '', emoji: '', on: false });

async function markDeleted(m: Msg) {
  const gone: Msg = { k: m.k, cid: m.cid, id: m.id, peer: m.peer, out: m.out, ts: m.ts, s: m.s, type: 'deleted' };
  await db.putMsg(gone);
  showMessage(gone);
  const chat = await db.getChat(m.peer);
  if (chat) {
    const pins = (chat.pins || []).filter((p) => p.k !== m.k);
    await saveChat({ ...chat, pins, ...(chat.lastK === m.k && { last: lineOf(chat, gone) }) });
  }
}

/** Remove a message from this device (delete for me). */
async function removeLocal(m: Msg) {
  await db.del('msgs', m.k);
  if (m.s === -1) { await db.del('outbox', m.cid); S.inflight.delete(m.cid); }
  setApp((s) => ({
    messages: s.messages.filter((x) => x.k !== m.k),
    selection: s.selection && s.selection.filter((k) => k !== m.k),
  }));
  const chat = await db.getChat(m.peer);
  if (!chat) return;
  const pins = (chat.pins || []).filter((p) => p.k !== m.k);
  if (chat.lastK === m.k) {
    const [prev] = (await db.recentMessages(m.peer, 1));
    await saveChat({ ...chat, pins, last: prev ? lineOf(chat, prev) : '', lastOut: !!prev?.out, lastK: prev?.k, ts: prev?.ts ?? chat.ts });
  } else await saveChat({ ...chat, pins });
}

// ---------- receipts ----------
function queueReceipt(id: number, s: 1 | 2) {
  S.rcpt[s].add(id);
  if (s === 2) S.rcpt[1].delete(id);
  clearTimeout(S.rcptTimer);
  S.rcptTimer = window.setTimeout(flushReceipts, 300); // batch receipts into one small frame
}

function flushReceipts() {
  for (const s of [1, 2] as const) {
    if (!S.rcpt[s].size) continue;
    if (wsSend({ t: 'rcpt', ids: [...S.rcpt[s]], s })) S.rcpt[s].clear();
  }
}

export async function markRead(peer: string) {
  if (!visible()) return;
  const msgs = isGroup(peer) ? [] : await db.recentMessages(peer, 500);
  for (const m of msgs) {
    if (!m.out && m.s < 2 && m.id != null) {
      m.s = 2;
      await db.putMsg(m);
      queueReceipt(m.id, 2);
    }
  }
  const chat = await db.getChat(peer);
  const tab = getApp().active === peer ? getApp().topic : null; // the tab on screen is read too
  if (chat?.unread || (tab !== null && chat?.tunread?.[tab])) {
    await saveChat({ ...chat!, unread: 0, ...(tab !== null && chat!.tunread && { tunread: { ...chat!.tunread, [tab]: 0 } }) });
  }
}

// ---------- sending ----------
export async function peerKeyChanged(peer: string) {
  const p = await db.get('peers', peer);
  return !!p?.changed;
}

async function encryptAndQueue(peer: string, content: Content, quiet: boolean, mn?: string[]) {
  const cid = C.randomId();
  let b: string;
  if (isGroup(peer)) {
    const { kid, key } = await groupSendingKey(groupIdOf(peer));
    b = await C.encryptGroup(key, kid, content, S.me, peer, cid);
  } else b = await C.encryptMessage(await convKey(peer), content, S.me, peer, cid);
  const ts = Date.now();
  await db.put('outbox', { cid, to: peer, b, ts, ...(quiet && { q: 1 }), ...(mn?.length && { mn }) });
  return { cid, ts };
}

/** Send a message bubble (text, photo or voice). */
export async function sendContent(peer: string, content: Extract<Content, { type: 'text' | 'img' | 'voice' | 'gif' | 'sticker' | 'file' | 'location' | 'call' }>, mn?: string[], quiet = false) {
  if (isGroup(peer)) {
    const g = getApp().groups[groupIdOf(peer)];
    if (!g) { toast.error(t('You’re no longer in this group')); return; }
    if (g.adminsOnly && !g.admin) { toast.error(t('Only admins can send messages in this group')); return; }
    // Who's @mentioned rides inside the encrypted message (for highlighting) and next to it (for their notification).
    if (mn?.length) (content as any).mn = mn;
  } else if (await peerKeyChanged(peer)) {
    setApp((s) => ({ keyChanged: { ...s.keyChanged, [peer]: true } }));
    toast.warning(t('Sending is paused'), { description: t('This contact’s security code changed. Verify it first.') });
    return;
  }
  // Sent from a tab: it goes in that tab. Call logs always go in the main chat.
  const { active, topic } = getApp();
  if (peer === active && topic && content.type !== 'call' && !(content as any).tp) (content as any).tp = topic;
  const { cid, ts } = await encryptAndQueue(peer, content, quiet, mn);
  const msg = { k: S.me + '/' + cid, cid, peer, out: true, ts, s: -1, ...pick(content), ...(mn?.length && { mn }) } as Msg;
  await db.putMsg(msg);
  await bumpChat(peer, msg, false, false);
  showMessage(msg);
  flushOutbox();
}

/** Reactions, edits and pins: encrypted like messages, applied locally right away. */
async function sendControl(peer: string, content: Extract<Content, { type: 'react' | 'edit' | 'pin' | 'topic' }>) {
  const { cid, ts } = await encryptAndQueue(peer, content, true);
  await db.put('kv', 1, 'ctl/' + S.me + '/' + cid);
  await applyControl(content, S.me, ts, peer);
  flushOutbox();
}

async function flushOutbox() {
  if (!S.ready) return;
  const items = (await db.all('outbox')).sort((a, b) => a.ts - b.ts);
  for (const o of items) {
    if (S.inflight.has(o.cid)) continue;
    // Texts go past a photo still going out; reactions, edits and group keys keep their place behind it.
    if ((o.q || o.kind === 'gkey') && sendingBig()) break;
    const frame = o.kind === 'gkey' ? { t: 'gkey', g: o.g, keys: o.keys, ref: o.cid }
      : { t: 'msg', cid: o.cid, to: o.to, b: o.b, ...(o.q && { q: 1 }), ...(o.mn && { mn: o.mn }) };
    if (!wsSend(frame)) break;
    S.inflight.add(o.cid);
    if (o.kind === 'gkey' && sendingBig()) break; // nothing may reach the group before its key
  }
}

export async function retry(m: Msg) {
  // A failed message is re-sent as a new one (the old ciphertext was refused).
  await removeLocal(m);
  const c = contentOf(m);
  if (c) await sendContent(m.peer, { ...c, ...(m.tp && { tp: m.tp }) } as typeof c);
}

function contentOf(m: Msg): Extract<Content, { type: 'text' | 'img' | 'voice' | 'gif' | 'sticker' | 'file' | 'location' }> | null {
  if (m.type === 'text') return { type: 'text', text: m.text || '', ...(m.re && { re: m.re }), ...(m.lp && { lp: m.lp }) };
  if (m.type === 'file') return { type: 'file', src: m.src!, ...m.file!, ...(m.re && { re: m.re }) };
  if (m.type === 'location') return { type: 'location', ...m.loc!, ...(m.re && { re: m.re }) };
  if (m.type === 'img') return { type: 'img', src: m.src!, w: m.w || 0, h: m.h || 0, text: m.text || '', ...(m.re && { re: m.re }) };
  if (m.type === 'voice') return { type: 'voice', src: m.src!, dur: m.dur || 0, peaks: m.peaks || [], ...(m.re && { re: m.re }) };
  if (m.type === 'gif') return { type: 'gif', src: m.src!, w: m.w || 0, h: m.h || 0, ...(m.re && { re: m.re }) };
  if (m.type === 'sticker') return { type: 'sticker', src: m.src!, w: m.w || 0, h: m.h || 0, ...(m.re && { re: m.re }) };
  return null;
}

export async function sendText(peer: string, text: string, re?: Msg | null, lp?: LinkPreview | null, mn?: string[]) {
  await sendContent(peer, { type: 'text', text, ...(re && { re: replyRef(re) }), ...(lp && { lp }) }, mn);
}

export async function sendFile(peer: string, file: File, re?: Msg | null) {
  const f = await prepareFile(file);
  await sendContent(peer, { type: 'file', ...f, ...(re && { re: replyRef(re) }) });
}

export async function sendLocation(peer: string, loc: LocationContent, re?: Msg | null) {
  await sendContent(peer, { type: 'location', ...loc, ...(re && { re: replyRef(re) }) });
}

/** Ask the server for a link's title/image. The preview travels inside the encrypted message. */
export async function fetchLinkPreview(url: string): Promise<LinkPreview | null> {
  try {
    const r = await api<{ url: string; title: string; desc: string; site: string; image: string }>('/api/preview?url=' + encodeURIComponent(url));
    let img: string | undefined;
    if (r.image) {
      try { img = (await compressImage(await (await fetch(r.image)).blob(), 400)).src; } catch { /* no image */ }
    }
    return { url: r.url, title: r.title, desc: r.desc, site: r.site, ...(img && { img }) };
  } catch { return null; }
}

export async function sendPhoto(peer: string, file: File, re?: Msg | null, caption = '', album?: string) {
  const img = await compressImage(file, slowLink() ? 1024 : 1280);
  await sendContent(peer, { type: 'img', ...img, text: caption.trim(), ...(re && { re: replyRef(re) }), ...(album && { al: album }) });
}

export async function sendVoice(peer: string, rec: { src: string; dur: number; peaks: number[] }, re?: Msg | null) {
  await sendContent(peer, { type: 'voice', ...rec, ...(re && { re: replyRef(re) }) });
}

export async function sendGif(peer: string, g: GifItem, re?: Msg | null) {
  await sendContent(peer, { type: 'gif', src: g.src, w: g.w, h: g.h, ...(re && { re: replyRef(re) }) });
}

/** A built-in animated sticker (an emoji) or a KLIPY sticker. */
export async function sendSticker(peer: string, s: string | GifItem, re?: Msg | null) {
  const c = typeof s === 'string' ? { src: 'noto:' + s } : { src: s.src, w: s.w, h: s.h };
  await sendContent(peer, { type: 'sticker', ...c, ...(re && { re: replyRef(re) }) });
}

export async function searchGifs(kind: 'gifs' | 'stickers', q: string, page = 1) {
  return api<{ items: GifItem[]; next: number | null }>(`/api/gifs?kind=${kind}&page=${page}&q=${encodeURIComponent(q)}`);
}

// ---------- active sessions ----------
export const listSessions = () => api<{ sessions: Session[] }>('/api/sessions').then((r) => r.sessions);
export const revokeSession = (id: string) => api('/api/sessions/revoke', { id });

const replyRef = (m: Msg) => ({ f: senderOf(m), c: m.cid, p: preview(m).slice(0, 120) });

// ---------- message actions ----------
export async function react(m: Msg, emoji: string) {
  const mine = m.reacts?.[S.me];
  await sendControl(m.peer, { type: 'react', k: m.k, e: mine === emoji ? '' : emoji });
}

export async function editMessage(m: Msg, text: string) {
  if (text.trim() === m.text) return;
  await sendControl(m.peer, { type: 'edit', k: m.k, text: text.trim() });
}

export async function togglePin(m: Msg) {
  const chat = getApp().chats.find((c) => c.peer === m.peer);
  const pinned = !!chat?.pins?.some((p) => p.k === m.k);
  await sendControl(m.peer, { type: 'pin', k: m.k, on: !pinned });
  toast.success(pinned ? t('Message unpinned') : t('Message pinned'));
}

export async function forward(msgs: Msg[], peers: string[]) {
  const ordered = [...msgs].sort((a, b) => a.ts - b.ts);
  for (const peer of peers) {
    for (const m of ordered) {
      const c = contentOf(m);
      if (!c) continue;
      delete (c as any).re;
      await sendContent(peer, { ...c, fwd: true });
    }
  }
}

export async function copyMessages(msgs: Msg[]) {
  const text = [...msgs].sort((a, b) => a.ts - b.ts).map((m) => m.text).filter(Boolean).join('\n');
  await navigator.clipboard.writeText(text);
}

/** Delete for me: gone from this device now, and from my other devices via the server. */
export async function deleteForMe(msgs: Msg[]) {
  const ids = msgs.map((m) => m.id).filter((id): id is number => id != null);
  for (const m of msgs) await removeLocal(m);
  if (ids.length) {
    const pending: number[] = (await db.get('kv', 'pendingHides')) || [];
    await db.put('kv', [...pending, ...ids], 'pendingHides');
    flushHides();
  }
}

async function flushHides() {
  const pending: number[] = (await db.get('kv', 'pendingHides')) || [];
  if (pending.length && wsSend({ t: 'hide', ids: pending.slice(0, 500) })) {
    await db.put('kv', pending.slice(500), 'pendingHides');
  }
}

/** Delete for everyone (server enforces: own messages, within 5 minutes). */
export function deleteForEveryone(msgs: Msg[]) {
  const ids = msgs.map((m) => m.id).filter((id): id is number => id != null);
  if (!wsSend({ t: 'del', ids })) throw new Error(t("You're offline. Try again when connected."));
}

// ---------- typing ----------
export function sendTyping(peer: string, recording = false) {
  const now = Date.now();
  if (now - S.lastTypingSent < 2500) return;
  S.lastTypingSent = now;
  wsSend({ t: 'typ', to: peer, ...(recording && { r: 1 }) });
}

function showTyping(peer: string, kind: 'typing' | 'recording') {
  clearTimeout(S.typingTimers.get(peer));
  S.typingTimers.set(peer, window.setTimeout(() => clearTyping(peer), 4000));
  setApp((s) => ({ typing: { ...s.typing, [peer]: kind } }));
}

function clearTyping(peer: string) {
  clearTimeout(S.typingTimers.get(peer));
  setApp((s) => { if (!s.typing[peer]) return {}; const typing = { ...s.typing }; delete typing[peer]; return { typing }; });
}

// ---------- open / close chats ----------
export async function openChat(peer: string) {
  const prev = getApp().active;
  go('chat');
  if (!history.state?.chat) history.pushState({ ...history.state, chat: true }, '');
  setApp({
    active: peer, panel: null,
    ...(prev !== peer && { topic: '', messages: [], olderLeft: false, replyTo: null, editing: null, selection: null, searchOpen: false, searchQuery: '', highlight: null }),
  });
  if (!(await db.getChat(peer))) await saveChat(newChat(peer));
  await loadMessages(peer);
  markRead(peer);
  if (!isGroup(peer)) wsSend({ t: 'watch', u: peer });
  askNotifyPermissionOnce();
}

const closedChat = { active: null, topic: '', messages: [], olderLeft: false, replyTo: null, editing: null, selection: null, searchOpen: false, searchQuery: '', highlight: null };

/** Remove a chat and its messages from this device (e.g. a group you left). */
export async function deleteChatHere(peer: string) {
  if (getApp().active === peer) closeChat();
  for (const m of await db.recentMessages(peer, 1_000_000)) await db.del('msgs', m.k);
  await db.del('chats', peer);
  setApp((s) => ({ chats: s.chats.filter((c) => c.peer !== peer) }));
}

export function closeChat() {
  setApp(closedChat);
  if (history.state?.chat) history.back(); // drop the entry openChat added (its popstate is then a no-op)
}

// Phones: the back button closes the open chat, like WhatsApp, instead of leaving the app.
// Opening a chat adds one history entry; going back removes it and closes the chat.
if (history.state?.chat) history.replaceState({ ...history.state, chat: undefined }, ''); // left over from before a reload
window.addEventListener('popstate', () => { if (getApp().active) setApp(closedChat); });

export async function setArchived(peer: string, archived: boolean) {
  const chat = (await db.getChat(peer)) || newChat(peer);
  await saveChat({ ...chat, archived });
  toast(archived ? t('Chat archived') : t('Chat unarchived'));
}

export function saveDraft(peer: string, text: string) {
  clearTimeout(S.draftTimers.get(peer));
  S.draftTimers.set(peer, window.setTimeout(async () => {
    const chat = await db.getChat(peer);
    if (chat && (chat.draft || '') !== text) await saveChat({ ...chat, draft: text });
  }, 400));
}

export async function verifyCodes(peer: string) {
  const p = await db.get('peers', peer);
  const current = await C.safetyNumber(S.me, S.pub, peer, p.pub);
  const next = p.changed ? await C.safetyNumber(S.me, S.pub, peer, p.newPub) : null;
  return { current, next };
}

export async function acceptNewKey(peer: string) {
  const p = await db.get('peers', peer);
  if (!p?.newPub) return;
  await db.put('peers', { u: peer, pub: p.newPub });
  S.convKeys.delete(peer);
  setApp((s) => { const keyChanged = { ...s.keyChanged }; delete keyChanged[peer]; return { keyChanged }; });
}

// ---------- notifications ----------
let audioCtx: AudioContext | null = null;
function playSound() {
  try {
    audioCtx ??= new AudioContext();
    const at = audioCtx.currentTime;
    for (const [i, f] of [880, 1320].entries()) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, at + i * 0.09);
      g.gain.exponentialRampToValueAtTime(0.12, at + i * 0.09 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, at + i * 0.09 + 0.16);
      o.connect(g).connect(audioCtx.destination);
      o.start(at + i * 0.09);
      o.stop(at + i * 0.09 + 0.18);
    }
  } catch { /* audio not available */ }
}

function alertIncoming(peer: string, msg: Msg) {
  if (msg.type === 'sys') return;
  const mentioned = !!msg.mn?.includes(S.me);
  if (isMuted(peer) && !mentioned) return; // an @mention gets through a muted group, like WhatsApp
  const viewingThis = getApp().active === peer && visible();
  if (viewingThis) return;
  if (useSettings.getState().sound && visible()) playSound();
  // Hidden tab: if push is on the server notifies; otherwise show a notification from the page.
  if (!visible() && !useSettings.getState().push && 'Notification' in window && Notification.permission === 'granted') {
    const group = isGroup(peer) ? getApp().groups[groupIdOf(peer)] : undefined;
    const hide = useSettings.getState().privacyScreen; // privacy screen: no names or text on the lock screen either
    const name = hide ? 'Sanga' : group?.name || getApp().friends[peer]?.name || peer;
    const body = hide ? t('New message') : !group ? preview(msg)
      : mentioned ? t('{name} mentioned you: {text}', { name: nameOf(senderOf(msg), group), text: preview(msg) }) : nameOf(senderOf(msg), group) + ': ' + preview(msg);
    navigator.serviceWorker?.ready.then((reg) => reg.showNotification(name, {
      body, icon: '/icon-192.png', tag: 'chat-' + peer, data: { peer },
    })).catch(() => {});
  }
}

let askedNotify = false;
function askNotifyPermissionOnce() {
  if (askedNotify || !('Notification' in window) || Notification.permission !== 'default') return;
  askedNotify = true;
  Notification.requestPermission().catch(() => {});
}

// ---------- push ----------
const b64urlToBytes = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// Where to switch notifications back on depends on where Sanga runs: an installed app has no address bar
// (so no lock icon), and a phone browser keeps it in the site settings.
function blockedHelp(perm: NotificationPermission) {
  const ua = navigator.userAgent;
  const installed = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
  if (perm === 'default') return t('The notification prompt was closed without an answer. Tap the switch again and choose Allow.');
  if (/iPhone|iPad/.test(ua)) return t('Notifications are blocked. Open Settings → Notifications → Sanga and turn on Allow Notifications, then try again.');
  if (installed) return t('Notifications are blocked. Press and hold the Sanga icon → App info → Notifications, turn them on, then try again.');
  if (/Android/.test(ua)) return t('Notifications are blocked. In Chrome tap ⋮ → Settings → Site settings → Notifications, find this site and set it to Allow, then try again.');
  return t('Notifications are blocked. Tap the lock icon next to the address, allow Notifications, then try again.');
}

export async function enablePush(silent = false) {
  if (!pushSupported()) {
    throw new Error(/iPhone|iPad/.test(navigator.userAgent)
      ? t('On iPhone, add Sanga to your Home Screen first (Share → Add to Home Screen).')
      : t('This browser doesn’t support push notifications.'));
  }
  const perm = silent ? Notification.permission : await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(blockedHelp(perm));
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api('/api/push/key');
  const subscribe = () => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(key) })
    .catch(() => { throw new Error(t('Your browser couldn’t reach its push service. Check your internet connection (and any VPN or ad blocker), then try again.')); });
  let sub = (await reg.pushManager.getSubscription()) || (await subscribe());
  try {
    await api('/api/push/subscribe', { sub: sub.toJSON() });
  } catch (e) {
    // This browser still holds a subscription from another account (the server keeps it theirs), or one
    // the server no longer accepts: drop it and take a fresh one, which is ours.
    await sub.unsubscribe().catch(() => {});
    sub = await subscribe();
    await api('/api/push/subscribe', { sub: sub.toJSON() }).catch((e2) => { throw new Error(e2?.message || (e as Error).message); });
  }
  setSettings({ push: true });
}

export async function disablePush() {
  setSettings({ push: false });
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

// Clicking a notification opens that chat, or the calendar for a reminder (sent by the service worker).
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.t !== 'open' || getApp().status !== 'app') return;
  if (e.data.peer) openChat(e.data.peer);
  else if (e.data.section === 'calendar') go('calendar');
  else if (e.data.section === 'shared-notes') openSharedNotes();
});

export const me = () => S.me;
