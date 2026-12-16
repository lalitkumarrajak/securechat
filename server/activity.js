// What happens on each account, for the admin's Activity page (admin.js): signing up, signing in (and
// wrong passwords), signing out, password and email changes, and opening Sanga. Only when, from where
// (IP address, browser and device) and which sign-in: never anything anyone wrote, which the server
// can't read anyway. Kept for ACTIVITY_DAYS (90) days.
import { ctx } from './context.js';
import { clientIp } from './http.js';

export const KINDS = new Set(['signup', 'signin', 'signin_failed', 'signout', 'signout_all', 'signout_device', 'closed', 'password', 'email', 'open']);

const ua = (req) => String(req?.headers?.['user-agent'] || '').slice(0, 300);

/**
 * Notes one thing `username` did. `from` is the request it came with, and/or what's known already:
 * { ip, ua, device (JSON text), session (the sign-in's public id) }. Never fails the request it's part of.
 */
export function logActivity(username, kind, from = {}) {
  const { req } = from;
  const row = [username, kind, Date.now(), from.ip ?? (req ? clientIp(req) : ''), from.ua ?? ua(req), from.device ?? '', from.session ?? ''];
  ctx.db.run('insertActivity', ...row).catch((err) => console.error('activity: not saved', kind, err.message));
}

// Opening Sanga: noted when a sign-in's tab or app comes on screen, at most once every half hour for
// each sign-in, so a phone that reconnects all day doesn't fill the list.
const OPEN_EVERY = 30 * 60e3;
const opened = new Map(); // token hash -> when its last open was noted
export function noteOpen(ws) {
  if (!ws.user || !ws.active) return;
  const now = Date.now();
  if (now - (opened.get(ws.tokenHash) || 0) < OPEN_EVERY) return;
  opened.set(ws.tokenHash, now);
  if (opened.size > 20000) opened.clear();
  logActivity(ws.user, 'open', { ip: ws.ip, ua: ws.ua || '', session: ws.tokenHash.slice(0, 16) });
}
