// The admin's pages (who the admin is: isAdmin.js). Every admin route checks it again on the server,
// from the database, whatever the app shows.
//
// Storage: how much space the Google Drive (or R2, or the database) has and uses, how much each person
// uses, and changing how much one person may use.
import { USER_RE } from './config.js';
import { ctx } from './context.js';
import { getProfile } from './profiles.js';
import { rateLimited, readJson, sendJson } from './http.js';
import { defaultLimit, driveQuotas, driveSetup, saveDefaultLimit, saveDriveQuotas, saveTotalLimit, totalLimit } from './drive.js';
import { isAdmin } from './isAdmin.js';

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
};
