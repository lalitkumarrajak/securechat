// The admin's pages (who the admin is: isAdmin.js). Every admin route checks it again on the server,
// from the database, whatever the app shows.
//
// Storage: how much space the Google Drive (or R2, or the database) has and uses, how much each person
// uses, and changing how much one person may use.
// Activity: who is on Sanga now, when each person last signed in and used it, and each one's sign-ins,
// sign-outs and app opens with where from (activity.js notes them).
import { USER_RE } from './config.js';
import { ctx } from './context.js';
import { getProfile } from './profiles.js';
import { rateLimited, readJson, sendJson } from './http.js';
import { defaultLimit, driveQuotas, driveSetup, saveDefaultLimit, saveDriveQuotas, saveTotalLimit, totalLimit } from './drive.js';
import { isAdmin } from './isAdmin.js';
import { isActive, online } from './hub.js';
import { locate } from './geo.js';

/** Answers 403 and returns false unless `me` is the admin. */
async function admin(res, me) {
  if (await isAdmin(me)) return true;
  sendJson(res, 403, { error: 'Only the admin can do that' });
  return false;
}

const MAX_USERS_SHOWN = 2000;
const PB = 1024 ** 5; // the most the total may be set to when the store's own size isn't known
const custom = (q) => Number.isSafeInteger(q) && q >= 0;

/** The Google Drive's own space, or null (no Google Drive) or { error } (couldn't ask). */
async function driveSpace() {
  if (!driveSetup.gd) return null;
  try { return await driveSetup.gd.quota(); }
  catch (e) { console.error('admin: Google Drive space', e.message); return { error: true }; }
}

const PAGE = 100; // activity entries per page
const parseJson = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const nameOf = async (u) => (await getProfile(u).catch(() => null))?.name || '';

export const routes = {
  // Whether you're the admin (apps ask, to show admin-only parts; every admin route checks again).
  'GET /api/admin': async (req, res, me) => sendJson(res, 200, { admin: await isAdmin(me) }),

  'GET /api/admin/storage': async (req, res, me) => {
    if (!(await admin(res, me))) return;
    if (rateLimited('admin-storage:' + me, 60, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    const { maxEach, maxAll, asFiles, kind } = driveSetup;
    const [usage, names, quotas, { bytes: total }, totalMax, each, drive] = await Promise.all([
      ctx.db.all('driveUsageAll'), ctx.db.all('allUsernames'), driveQuotas(), ctx.db.get('driveTotal'), totalLimit(), defaultLimit(), driveSpace(),
    ]);
    // Given out: everyone's limit added up (what they could use if each filled their own).
    const given = names.reduce((sum, { username }) => sum + (custom(quotas[username]) ? quotas[username] : each), 0);
    const used = new Map(usage.map((r) => [r.username, r]));
    // People using space first, most first; then everyone else by name.
    const all = [...new Set([...usage.map((r) => r.username), ...names.map((r) => r.username)])]
      .sort((a, b) => Number(used.get(b)?.bytes ?? 0) - Number(used.get(a)?.bytes ?? 0) || a.localeCompare(b))
      .slice(0, MAX_USERS_SHOWN);
    const users = await Promise.all(all.map(async (u) => {
      const r = used.get(u), q = quotas[u];
      return { u, name: (await getProfile(u).catch(() => null))?.name || '', used: asFiles(r?.bytes ?? 0), files: Number(r?.files ?? 0), max: asFiles(custom(q) ? q : each), custom: custom(q) };
    }));
    sendJson(res, 200, {
      kind, drive, used: asFiles(total), totalMax: asFiles(totalMax), totalDefault: asFiles(maxAll), totalCustom: totalMax !== maxAll,
      given: asFiles(given), defaultMax: asFiles(each), defaultDefault: asFiles(maxEach), defaultCustom: each !== maxEach, users, people: names.length,
    });
  },

  // One person's space: `max` in bytes of files, or null to go back to everyone's default.
  'POST /api/admin/storage': async (req, res, me) => {
    if (!(await admin(res, me))) return;
    if (rateLimited('admin-storage-set:' + me, 60, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    const { u, max } = await readJson(req, 500);
    if (typeof u !== 'string' || !USER_RE.test(u) || !(await ctx.db.get('getUser', u))) return sendJson(res, 400, { error: 'No such user' });
    const { ratio } = driveSetup;
    if (max !== null && (typeof max !== 'number' || !Number.isFinite(max) || max < 0 || Math.round(max * ratio) > await totalLimit())) {
      return sendJson(res, 400, { error: 'That’s more than all of Drive has' });
    }
    const quotas = await driveQuotas();
    if (max === null) delete quotas[u];
    else quotas[u] = Math.round(max * ratio);
    await saveDriveQuotas(quotas);
    console.log(`admin: ${me} set ${u}'s Drive space to ${max === null ? 'the default' : `${max} bytes`}`);
    sendJson(res, 200, {});
  },

  // The space each person gets unless you gave them their own: `max` in bytes of files, up to the total;
  // or null to go back to the server's (DRIVE_MAX_BYTES, or 50 GB with Google Drive).
  'POST /api/admin/storage/default': async (req, res, me) => {
    if (!(await admin(res, me))) return;
    if (rateLimited('admin-storage-set:' + me, 60, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    const { max } = await readJson(req, 200);
    const { ratio } = driveSetup;
    if (max !== null && (typeof max !== 'number' || !Number.isFinite(max) || max < 0)) return sendJson(res, 400, { error: 'Bad request' });
    if (max !== null && Math.round(max * ratio) > await totalLimit()) return sendJson(res, 400, { error: 'That’s more than all of Drive has' });
    await saveDefaultLimit(max === null ? null : Math.round(max * ratio));
    console.log(`admin: ${me} set everyone's default Drive space to ${max === null ? 'the default' : `${max} bytes`}`);
    sendJson(res, 200, {});
  },

  // Space for everyone together: `max` in bytes of files, up to what the Google Drive itself holds;
  // or null to go back to the default (DRIVE_TOTAL_MAX_BYTES, or 1 TB with Google Drive).
  'POST /api/admin/storage/total': async (req, res, me) => {
    if (!(await admin(res, me))) return;
    if (rateLimited('admin-storage-set:' + me, 60, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    const { max } = await readJson(req, 200);
    const { ratio } = driveSetup;
    if (max !== null) {
      const space = await driveSpace();
      const cap = space && !space.error && space.limit ? space.limit : PB; // a Google Drive with no limit: up to 1 PB
      if (typeof max !== 'number' || !Number.isFinite(max) || max < 0) return sendJson(res, 400, { error: 'Bad request' });
      if (max > cap) return sendJson(res, 400, { error: 'That’s more than the Google Drive has' });
    }
    await saveTotalLimit(max === null ? null : Math.round(max * ratio));
    console.log(`admin: ${me} set Drive's total space to ${max === null ? 'the default' : `${max} bytes`}`);
    sendJson(res, 200, {});
  },

  // Everyone, those on Sanga now first, then whoever was last active: when they joined, last signed in
  // and were last active, and on how many devices they're signed in.
  'GET /api/admin/people': async (req, res, me) => {
    if (!(await admin(res, me))) return;
    if (rateLimited('admin-activity:' + me, 60, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    const now = Date.now();
    const [users, last, counts] = await Promise.all([ctx.db.all('usersSeen'), ctx.db.all('activityLast'), ctx.db.all('sessionCounts', now)]);
    const acts = new Map(last.map((r) => [r.username, r]));
    const devices = new Map(counts.map((r) => [r.username, Number(r.n)]));
    const people = users.map(({ username: u, created, last_seen: seen }) => {
      const on = isActive(u), a = acts.get(u);
      return {
        u, created: Number(created) || 0, online: on, connected: online.has(u),
        lastActive: on ? now : Math.max(Number(seen) || 0, Number(a?.last) || 0),
        lastSignin: Number(a?.signin) || 0, devices: devices.get(u) ?? 0,
      };
    }).sort((a, b) => Number(b.online) - Number(a.online) || b.lastActive - a.lastActive || a.u.localeCompare(b.u))
      .slice(0, MAX_USERS_SHOWN);
    await Promise.all(people.map(async (p) => { p.name = await nameOf(p.u); }));
    sendJson(res, 200, { people, total: users.length, online: people.filter((p) => p.online).length, now });
  },

  // What happened, newest first: one person's (?u=) or everyone's, a page at a time (?before= the last
  // page's `next`). Each with the device and the place its IP address is near.
  'GET /api/admin/activity': async (req, res, me, _token, url) => {
    if (!(await admin(res, me))) return;
    if (rateLimited('admin-activity:' + me, 60, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    const u = url.searchParams.get('u');
    const b = Number(url.searchParams.get('before'));
    const before = Number.isSafeInteger(b) && b > 0 ? b : Number.MAX_SAFE_INTEGER;
    if (u !== null && !USER_RE.test(u)) return sendJson(res, 400, { error: 'No such user' });
    const rows = u !== null ? await ctx.db.all('activityFor', u, before, PAGE) : await ctx.db.all('activityAll', before, PAGE);
    const ips = [...new Set(rows.map((r) => r.ip).filter(Boolean))];
    const users = [...new Set(rows.map((r) => r.username))];
    const [places, names] = await Promise.all([
      Promise.all(ips.map(locate)).then((l) => new Map(ips.map((ip, i) => [ip, l[i]]))),
      Promise.all(users.map(nameOf)).then((n) => Object.fromEntries(users.map((x, i) => [x, n[i]]))),
    ]);
    const items = rows.map((r) => ({
      id: String(r.id), u: r.username, kind: r.kind, at: Number(r.at), ip: r.ip || '', ua: r.ua || '',
      device: parseJson(r.device), session: r.session || '', loc: places.get(r.ip) ?? null,
    }));
    sendJson(res, 200, { items, names, next: items.length === PAGE ? items.at(-1).at : null });
  },
};
