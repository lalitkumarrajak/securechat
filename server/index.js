// Sanga server: relays end-to-end encrypted messages. It never sees plaintext,
// passwords, or private keys — only ciphertext blobs and public keys.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { WebSocketServer } from 'ws';
import { config, MAX_BODY } from './config.js';
import { ctx } from './context.js';
import { openDatabase } from './db.js';
import { enableParts, receivePart } from './parts.js';
import { clientIp, installedApps, loadStatic, rateLimited, sendJson, serveStatic, sha256 } from './http.js';
import { addSocket, removeSocket, refreshPresence, send, startPresenceSweep } from './hub.js';
import { PUBLIC_ROUTES, routes as authRoutes, touchSession, userFromToken } from './auth.js';
import { routes as profileRoutes, avatarVersion } from './profiles.js';
import { routes as friendRoutes, migrateFriends } from './friends.js';
import { routes as pushRoutes, initPush } from './push.js';
import { checkMailSetup } from './mail.js';
import { routes as gifRoutes } from './gifs.js';
import { routes as songRoutes } from './songs.js';
import { routes as songLibraryRoutes } from './songLibrary.js';
import { routes as previewRoutes } from './preview.js';
import { routes as groupRoutes } from './groups.js';
import { routes as noteRoutes } from './notes.js';
import { routes as itemRoutes } from './items.js';
import { routes as splitRoutes } from './split.js';
import { moveDriveOut, tidyDrive, PUBLIC as DRIVE_PUBLIC, storage as driveStorage, routes as driveRoutes } from './drive.js';
import { routes as reminderRoutes, startReminders } from './reminders.js';
import { routes as adminRoutes } from './admin.js';
import { noteOpen } from './activity.js';
import { PUBLIC as GDRIVE_PUBLIC, routes as gdriveRoutes } from './gdriveBrowse.js';
import { purgeStories, routes as storyRoutes } from './stories.js';
import { handlers as callHandlers, onClose as callClosed, onConnect as callConnected, PUBLIC as CALL_PUBLIC, routes as callRoutes } from './calls.js';
import { handlers as messageHandlers } from './messages.js';
import { handlers as gameHandlers, loadGames, purgeGames } from './games.js';
import { EMOJI_RE, serveEmoji } from './emoji.js';

// ---------- database ----------
ctx.db = await openDatabase({ mongoUri: config.mongoUri, url: config.databaseUrl, dataDir: config.dataDir });
ctx.seq = (await ctx.db.get('maxSeq')).s;

async function cleanup() {
  const cutoff = Date.now() - config.retentionDays * 864e5;
  await ctx.db.run('purgeMsgs', cutoff);
  await ctx.db.run('purgeHidden', cutoff);
  await ctx.db.run('purgeSessions', Date.now());
  await ctx.db.run('purgeSessionInfo');
  await ctx.db.run('purgeActivity', Date.now() - config.activityDays * 864e5);
  await purgeGames();
  await purgeStories();
}
// Not awaited: purging old rows must not delay the first connection after a cold start.
cleanup().catch((e) => console.error('cleanup failed', e.message));
setInterval(() => cleanup().catch((e) => console.error('cleanup failed', e.message)), 3600e3).unref();

const [migrated] = await Promise.all([migrateFriends(), initPush(), loadGames()]);
if (migrated) console.log(`made ${migrated} existing chat pair(s) friends`);
startReminders();
if (driveStorage) {
  console.log(`drive: files kept in ${driveStorage.name}`);
  // Not awaited: files uploaded before this was set up move there in the background.
  moveDriveOut().then((n) => n && console.log(`drive: moved ${n} piece(s) out of the database`), (e) => console.error('drive: moving files out failed (tried again next start):', e.message))
    .then(() => tidyDrive())
    .then((n) => n && console.log(`drive: moved ${n} piece(s) into a folder per person in Google Drive`), (e) => console.error('drive: sorting files into folders failed (tried again next start):', e.message));
}
loadStatic();

for (const r of DRIVE_PUBLIC) PUBLIC_ROUTES.add(r); // a Drive share link opens without signing in
for (const r of GDRIVE_PUBLIC) PUBLIC_ROUTES.add(r); // the admin's Google Drive file links (the link is the key)
for (const r of CALL_PUBLIC) PUBLIC_ROUTES.add(r); // Decline, on a call's notification
const handlers = { ...messageHandlers, ...gameHandlers, ...callHandlers };

// ---------- HTTP ----------
const routes = { ...authRoutes, ...profileRoutes, ...friendRoutes, ...pushRoutes, ...gifRoutes, ...songRoutes, ...songLibraryRoutes, ...previewRoutes, ...groupRoutes, ...noteRoutes, ...itemRoutes, ...splitRoutes, ...driveRoutes, ...reminderRoutes, ...storyRoutes, ...callRoutes, ...adminRoutes, ...gdriveRoutes };

async function handleHttp(req, res) {
  const url = new URL(req.url, 'http://x');
  const key = `${req.method} ${url.pathname}`;
  const route = routes[key];
  if (!route) {
    if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not found' });
    // Share → Sanga lands here only when the service worker isn't running (it takes the shared file
    // itself, see sw.js): open Accounts, where the statement can be chosen again.
    if (req.method === 'POST' && url.pathname === '/share') { res.writeHead(303, { location: '/#accounts' }); return res.end(); }
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method not allowed' });
    if (url.pathname === '/apps.json') return sendJson(res, 200, installedApps());
    const emoji = EMOJI_RE.exec(url.pathname);
    if (emoji) return serveEmoji(req, res, emoji[1]);
    return serveStatic(req, res, url.pathname);
  }
  try {
    let me = null, token = null;
    if (!PUBLIC_ROUTES.has(key)) {
      token = String(req.headers.authorization || '').replace(/^Bearer /, '');
      me = await userFromToken(token);
      if (!me) return sendJson(res, 401, { error: 'Not logged in' });
      touchSession(sha256(token), clientIp(req));
      if (rateLimited('api:' + me, 240, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    }
    await route(req, res, me, token, url);
  } catch (err) {
    if (!res.headersSent) sendJson(res, 400, { error: err.message === 'too large' ? 'Request too large' : 'Bad request' });
  }
}

const server = config.tlsCert && config.tlsKey
  ? https.createServer({ cert: fs.readFileSync(config.tlsCert), key: fs.readFileSync(config.tlsKey) }, handleHttp)
  : http.createServer(handleHttp);
// Long enough for a phone on a weak signal to upload a story or a voice note (Node's default).
server.headersTimeout = 30e3;
server.requestTimeout = 300e3;

// ---------- WebSocket ----------
// Before auth a socket may only send its small 'auth' frame, so a stranger can't make us buffer
// and parse megabytes; the full limit applies once signed in.
const PRE_AUTH_MAX = 4096;
const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: MAX_BODY + 4096, // after auth; see PRE_AUTH_MAX
  // Compress only larger frames; saves bandwidth on slow links without wasting CPU on tiny ones.
  perMessageDeflate: { threshold: 512, zlibDeflateOptions: { level: 6 } },
  verifyClient: ({ req }) => {
    const origin = req.headers.origin;
    if (!origin) return true; // non-browser clients
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
  },
});

wss.on('connection', (ws, req) => {
  ws.user = null;
  ws.alive = true;
  ws.active = false;
  ws.beat = Date.now();
  ws.watching = new Set();
  ws.ip = clientIp(req);
  ws.ua = String(req.headers['user-agent'] || '').slice(0, 300);
  // Generous: on a weak phone signal the sign-in frame can take several seconds after the socket opens.
  const authTimer = setTimeout(() => ws.close(4000, 'auth timeout'), 30e3);
  // ws has no public per-socket limit; lowering its receiver's one refuses (1009) a big frame from
  // its header instead of after buffering it. The size check below still holds if ws changes.
  if (ws._receiver) ws._receiver._maxPayload = PRE_AUTH_MAX;

  ws.on('pong', () => { ws.alive = true; });
  // A bad or oversized frame is emitted here before ws closes the socket; unhandled, it would crash the server.
  ws.on('error', () => {});

  // Handle each socket's frames one at a time, in order: the database calls are async,
  // and e.g. a 'sync' sent right after 'auth' must not run before auth has finished.
  let queue = Promise.resolve();
  ws.on('message', (data, isBinary) => {
    ws.alive = true;
    if (!ws.user && data.length > PRE_AUTH_MAX) return ws.close(1009, 'too big');
    if (isBinary) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    // A piece of a big frame (parts.js): the frame is handled once its last piece is in.
    if (ws.user && ws.parts) {
      const whole = receivePart(ws, m, MAX_BODY + 4096);
      if (whole === null) return;
      if (whole !== undefined) {
        try { m = JSON.parse(whole); } catch { return; }
        if (!m || typeof m.t !== 'string' || m.t === '~' || m.t === '~a') return;
      }
    }
    queue = queue.then(() => onMessage(m)).catch((err) => console.error('handler error', m.t, err));
  });

  async function onMessage(m) {
    if (!ws.user) {
      if (m.t !== 'auth') return;
      if (rateLimited('wsauth:' + ws.ip, 60, 60e3)) return ws.close(4029, 'rate limited');
      const user = await userFromToken(m.token);
      if (!user) return ws.close(4001, 'unauthorized');
      clearTimeout(authTimer);
      if (ws._receiver) ws._receiver._maxPayload = MAX_BODY + 4096;
      ws.user = user;
      ws.tokenHash = sha256(m.token);
      touchSession(ws.tokenHash, ws.ip);
      ws.active = m.act !== false;
      ws.beat = Date.now();
      if (m.ch === 1) enableParts(ws); // it reads big frames in pieces
      addSocket(ws);
      noteOpen(ws);
      send(ws, { t: 'ok', u: user, av: await avatarVersion(user), ch: 1 });
      callConnected(ws);
      await refreshPresence(user);
      return;
    }
    // Any frame from the client proves its JavaScript is running (not frozen in the background).
    ws.beat = Date.now();
    if (rateLimited('ws:' + ws.user, 300, 10e3)) return send(ws, { t: 'err', e: 'Slow down' });
    const h = Object.hasOwn(handlers, m.t) ? handlers[m.t] : null;
    if (h) await h(ws, m);
  }

  ws.on('close', () => {
    clearTimeout(authTimer);
    if (!ws.user) return;
    removeSocket(ws);
    callClosed(ws);
    refreshPresence(ws.user).catch((err) => console.error('presence update failed', err.message));
  });
});

// Drop dead TCP connections (common on flaky mobile networks).
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 30e3).unref();
startPresenceSweep();

server.listen(config.port, config.host, () => {
  const proto = config.tlsCert ? 'https' : 'http';
  console.log(`Sanga running at ${proto}://localhost:${config.port} (${ctx.db.kind})`);
  checkMailSetup(); // says in the log whether email (Brevo) is set up right
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const ws of wss.clients) ws.close(1001, 'server shutting down');
    server.close(() => { ctx.db.close(); process.exit(0); });
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
