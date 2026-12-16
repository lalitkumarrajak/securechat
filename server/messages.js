// WebSocket handlers: relay encrypted messages, receipts, deletes, typing and presence.
// The server only ever sees ciphertext. Reactions, edits and pins are encrypted messages too;
// the client marks them "quiet" (q) so they don't trigger push notifications.
import { ctx, nextSeq } from './context.js';
import { B64_RE, CID_RE, MAX_BODY, USER_RE, config } from './config.js';
import { send, sendTo, watch, isActive, refreshPresence, hooks } from './hub.js';
import { canChat } from './friends.js';
import { receiptsHidden } from './profiles.js';
import { notifyMessage } from './push.js';
import { noteOpen } from './activity.js';
import { fanout, isGroupPeer, MAX_MEMBERS, memberNames, memberOf, notifyGroup } from './groups.js';

// A row as a client sees it. Read receipts are masked if either side turned them off.
async function rowOut(r, viewer) {
  let s = r.status;
  if (s === 2 && r.sender === viewer && await receiptsHidden(r.sender, r.recipient)) s = 1;
  return { id: r.id, cid: r.cid, f: r.sender, to: r.recipient, b: r.body, ts: r.ts, s, seq: r.seq };
}

// Group key handovers carry this cid prefix. The '.' is outside CID_RE, so an ordinary message
// can never be passed off as a handover (or the reverse); clients only accept these as keys.
const GKEY_CID_RE = /^gk\.[A-Za-z0-9_-]{8,37}$/;

const idList = (ids, max) => (Array.isArray(ids) && ids.length <= max ? ids.filter(Number.isSafeInteger) : null);

// A message to a group: one ciphertext for everyone, from a member allowed to send.
async function groupMsg(ws, m) {
  const gid = m.to.slice(2);
  const [g, me] = await Promise.all([ctx.db.get('getGroup', gid), memberOf(gid, ws.user)]);
  if (!g || !me) return send(ws, { t: 'err', cid: m.cid, e: 'not-member' });
  // Quiet (q) is client-set, so it can't exempt anything: in an admins-only group, members can't
  // send at all, reactions and edits included.
  if (g.admins_only && !me.admin) return send(ws, { t: 'err', cid: m.cid, e: 'admins-only' });
  if (typeof m.b !== 'string' || m.b.length > MAX_BODY || !B64_RE.test(m.b)) return send(ws, { t: 'err', cid: m.cid, e: 'Bad message' });
  const res = await ctx.db.run('insertMsg', nextSeq(), m.cid, ws.user, m.to, m.b, Date.now());
  const row = await ctx.db.get('getMsgByCid', ws.user, m.cid);
  send(ws, { t: 'ack', cid: row.cid, id: row.id, ts: row.ts, s: row.status, seq: row.seq });
  if (res.changes === 0) return;
  await fanout(row, ws);
  // Who was @mentioned travels next to the ciphertext, so their notification can say so.
  const mentioned = Array.isArray(m.mn) ? m.mn.filter((u) => typeof u === 'string').slice(0, MAX_MEMBERS) : [];
  if (!m.q) notifyGroup(gid, ws.user, mentioned).catch((err) => console.error('push', err.message));
}

export const handlers = {
  // Messages after `after`, oldest first; or, with `before`, those between the two newest first, so a
  // device shows the latest straight away and fills in the older ones behind it. `tag` comes back as is.
  async sync(ws, m) {
    const after = Number.isSafeInteger(m.after) ? m.after : 0;
    const desc = Number.isSafeInteger(m.before);
    const tag = typeof m.tag === 'string' ? m.tag.slice(0, 10) : undefined;
    // Page by row count and payload size so a slow link gets small, steady batches.
    const rows = desc
      ? await ctx.db.all('syncMsgsDesc', after, m.before, ws.user, ws.user, ws.user, ws.user, 200)
      : await ctx.db.all('syncMsgs', after, ws.user, ws.user, ws.user, ws.user, 200);
    // The client can ask for a small first page (the newest messages, shown at once on a weak signal).
    const cap = Number.isSafeInteger(m.max) ? Math.min(512_000, Math.max(16_000, m.max)) : 512_000;
    const msgs = [];
    let bytes = 0;
    for (const r of rows) {
      msgs.push(await rowOut(r, ws.user));
      bytes += r.body.length;
      if (bytes > cap) break;
    }
    send(ws, { t: 'batch', msgs, more: msgs.length < rows.length || rows.length === 200, ...(desc && { desc: true }), ...(tag && { tag }) });
  },

  async msg(ws, m) {
    if (typeof m.cid !== 'string' || !CID_RE.test(m.cid)) return send(ws, { t: 'err', e: 'bad cid' });
    if (isGroupPeer(m.to)) return groupMsg(ws, m);
    if (typeof m.to !== 'string' || !USER_RE.test(m.to) || !(await canChat(ws.user, m.to))) {
      return send(ws, { t: 'err', cid: m.cid, e: 'not-friends' });
    }
    if (typeof m.b !== 'string' || m.b.length > MAX_BODY || !B64_RE.test(m.b)) return send(ws, { t: 'err', cid: m.cid, e: 'Bad message' });
    const res = await ctx.db.run('insertMsg', nextSeq(), m.cid, ws.user, m.to, m.b, Date.now());
    const row = await ctx.db.get('getMsgByCid', ws.user, m.cid);
    send(ws, { t: 'ack', cid: row.cid, id: row.id, ts: row.ts, s: row.status, seq: row.seq });
    if (res.changes === 0) return; // retransmit of a message we already have
    sendTo(m.to, { t: 'm', ...(await rowOut(row, m.to)) });
    sendTo(ws.user, { t: 'm', ...(await rowOut(row, ws.user)) }, ws); // sender's other devices
    if (!m.q) notifyMessage(m.to, ws.user).catch((err) => console.error('push', err.message));
  },

  async rcpt(ws, m) {
    const s = m.s === 2 ? 2 : 1;
    const ids = idList(m.ids, 500);
    if (!ids) return;
    const bySender = new Map();
    await ctx.db.transaction(async (tx) => {
      for (const id of ids) {
        const r = await tx.get('setStatus', s, nextSeq(), id, ws.user, s);
        if (!r) continue;
        if (!bySender.has(r.sender)) bySender.set(r.sender, []);
        bySender.get(r.sender).push({ id: r.id, s: r.status, seq: r.seq });
      }
    });
    for (const [sender, items] of bySender) {
      const hide = s === 2 && await receiptsHidden(sender, ws.user);
      sendTo(sender, { t: 'st', items: hide ? items.map((i) => ({ ...i, s: 1 })) : items });
      sendTo(ws.user, { t: 'st', items }, ws);
    }
  },

  // A member hands their group sending key to other members (and their own other devices),
  // each copy encrypted pairwise. Stored as one-to-one rows with a gk. cid; no notifications.
  async gkey(ws, m) {
    const gid = isGroupPeer(m.g) ? m.g.slice(2) : null;
    const done = () => send(ws, { t: 'gkeyok', g: m.g, ...(typeof m.ref === 'string' && { ref: m.ref.slice(0, 40) }) });
    if (!gid || !Array.isArray(m.keys) || m.keys.length > MAX_MEMBERS || !(await memberOf(gid, ws.user))) return done(); // refused: don't retry
    for (const k of m.keys) {
      if (typeof k?.u !== 'string' || typeof k.cid !== 'string' || typeof k.b !== 'string' || k.b.length > 2000 || !B64_RE.test(k.b)) continue;
      if (k.u !== ws.user) {
        // Group-mates who aren't friends get keys, but never through a block, and only as rows
        // marked as handovers. Unmarked cids (older clients) only go where a message could.
        if (!(await memberOf(gid, k.u)) || await ctx.db.get('getBlock', ws.user, k.u, k.u, ws.user)) continue;
        if (!GKEY_CID_RE.test(k.cid) && !(CID_RE.test(k.cid) && await canChat(ws.user, k.u))) continue;
      } else if (!GKEY_CID_RE.test(k.cid) && !CID_RE.test(k.cid)) continue;
      const res = await ctx.db.run('insertMsg', nextSeq(), k.cid, ws.user, k.u, k.b, Date.now());
      if (res.changes === 0) continue;
      const row = await ctx.db.get('getMsgByCid', ws.user, k.cid);
      sendTo(k.u, { t: 'm', ...(await rowOut(row, k.u)) });
      if (k.u !== ws.user) sendTo(ws.user, { t: 'm', ...(await rowOut(row, ws.user)) });
    }
    done();
  },

  // Delete for everyone: only your own messages, only within the time limit.
  async del(ws, m) {
    const ids = idList(m.ids, 100);
    if (!ids) return;
    const minTs = Date.now() - config.deleteWindowMs;
    const done = [], failed = [];
    for (const id of ids) {
      const r = await ctx.db.get('deleteForAll', nextSeq(), id, ws.user, minTs);
      if (!r) { failed.push(id); continue; }
      done.push(r);
      const gone = { t: 'gone', items: [{ id: r.id, seq: r.seq }] };
      if (isGroupPeer(r.recipient)) for (const u of await memberNames(r.recipient.slice(2))) { if (u !== ws.user) sendTo(u, gone); }
      else sendTo(r.recipient, gone);
    }
    if (done.length) sendTo(ws.user, { t: 'gone', items: done.map((r) => ({ id: r.id, seq: r.seq })) });
    send(ws, { t: 'delr', ok: done.map((r) => r.id), failed });
  },

  // Delete for me: hidden for my devices only; the other person keeps it.
  async hide(ws, m) {
    const ids = idList(m.ids, 500);
    if (!ids) return;
    const ts = Date.now();
    const hidden = [];
    for (const id of ids) {
      const r = await ctx.db.get('getMsgById', id);
      const mine = r && (r.sender === ws.user || r.recipient === ws.user || (isGroupPeer(r.recipient) && await memberOf(r.recipient.slice(2), ws.user)));
      if (!mine) continue;
      await ctx.db.run('hideMsg', id, ws.user, ts);
      hidden.push(id);
    }
    if (hidden.length) sendTo(ws.user, { t: 'hid', ids: hidden, ts });
  },

  // Catch up on "delete for me" done on other devices while this one was offline.
  async hidden(ws, m) {
    const since = Number.isSafeInteger(m.since) ? m.since : 0;
    const rows = await ctx.db.all('hiddenSince', ws.user, since);
    send(ws, { t: 'hid', ids: rows.map((r) => Number(r.msg_id)), ts: rows.length ? rows[rows.length - 1].ts : since });
  },

  async typ(ws, m) {
    if (isGroupPeer(m.to)) {
      if (!(await memberOf(m.to.slice(2), ws.user))) return;
      for (const u of await memberNames(m.to.slice(2))) if (u !== ws.user && isActive(u)) sendTo(u, { t: 'typ', f: ws.user, g: m.to, r: m.r === 1 ? 1 : 0 });
      return;
    }
    if (typeof m.to === 'string' && isActive(m.to) && await canChat(ws.user, m.to)) {
      sendTo(m.to, { t: 'typ', f: ws.user, r: m.r === 1 ? 1 : 0 }); // r: recording a voice message
    }
  },

  async watch(ws, m) {
    if (typeof m.u !== 'string' || !USER_RE.test(m.u) || !(await canChat(ws.user, m.u))) return;
    watch(ws, m.u);
    const frame = await hooks.presenceFor(m.u, ws.user);
    if (frame) send(ws, frame);
  },

  // The tab became visible (on) or hidden (off).
  async act(ws, m) {
    ws.active = !!m.on;
    noteOpen(ws); // came on screen: the admin's Activity page notes it (at most every half hour)
    await refreshPresence(ws.user);
    if (ws.active) await hooks.back?.(ws.user); // a game whose turn is theirs gives them time to play
  },

  async p(ws) { send(ws, { t: 'P' }); },
};
