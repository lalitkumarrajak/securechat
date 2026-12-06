// The admin's pages (who the admin is: isAdmin.js). Every admin route checks it again on the server,
// from the database, whatever the app shows.
//
// Storage: how much space the Google Drive (or R2, or the database) has and uses, how much each person
// uses, and changing how much one person may use.
import { USER_RE } from './config.js';
import { ctx } from './context.js';
import { getProfile } from './profiles.js';
import { rateLimited, readJson, sendJson } from './http.js';
import { driveQuotas, driveSetup, saveDriveQuotas } from './drive.js';
import { isAdmin } from './isAdmin.js';

/** Answers 403 and returns false unless `me` is the admin. */
async function admin(res, me) {
  if (await isAdmin(me)) return true;
  sendJson(res, 403, { error: 'Only the admin can do that' });
  return false;
}

const MAX_USERS_SHOWN = 2000;

export const routes = {
  'GET /api/admin/storage': async (req, res, me) => {
    if (!(await admin(res, me))) return;
    if (rateLimited('admin-storage:' + me, 60, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    const { gd, maxEach, maxAll, asFiles, kind } = driveSetup;
    const [usage, names, quotas, { bytes: total }] = await Promise.all([
      ctx.db.all('driveUsageAll'), ctx.db.all('allUsernames'), driveQuotas(), ctx.db.get('driveTotal'),
    ]);
    const used = new Map(usage.map((r) => [r.username, r]));
    // People using space first, most first; then everyone else by name.
    const all = [...new Set([...usage.map((r) => r.username), ...names.map((r) => r.username)])]
      .sort((a, b) => Number(used.get(b)?.bytes ?? 0) - Number(used.get(a)?.bytes ?? 0) || a.localeCompare(b))
      .slice(0, MAX_USERS_SHOWN);
    const users = await Promise.all(all.map(async (u) => {
      const r = used.get(u), q = quotas[u];
      const custom = Number.isSafeInteger(q) && q >= 0;
      return { u, name: (await getProfile(u).catch(() => null))?.name || '', used: asFiles(r?.bytes ?? 0), files: Number(r?.files ?? 0), max: asFiles(custom ? q : maxEach), custom };
    }));
    let drive = null;
    if (gd) {
      try { drive = await gd.quota(); }
      catch (e) { console.error('admin: Google Drive space', e.message); drive = { error: true }; }
    }
    sendJson(res, 200, { kind, drive, used: asFiles(total), totalMax: asFiles(maxAll), defaultMax: asFiles(maxEach), users, people: names.length });
  },

  // One person's space: `max` in bytes of files, or null to go back to everyone's default.
  'POST /api/admin/storage': async (req, res, me) => {
    if (!(await admin(res, me))) return;
    if (rateLimited('admin-storage-set:' + me, 60, 60e3)) return sendJson(res, 429, { error: 'Slow down' });
    const { u, max } = await readJson(req, 500);
    if (typeof u !== 'string' || !USER_RE.test(u) || !(await ctx.db.get('getUser', u))) return sendJson(res, 400, { error: 'No such user' });
    const { ratio, maxAll } = driveSetup;
    if (max !== null && (typeof max !== 'number' || !Number.isFinite(max) || max < 0 || Math.round(max * ratio) > maxAll)) {
      return sendJson(res, 400, { error: 'That’s more than all of Drive has' });
    }
    const quotas = await driveQuotas();
    if (max === null) delete quotas[u];
    else quotas[u] = Math.round(max * ratio);
    await saveDriveQuotas(quotas);
    console.log(`admin: ${me} set ${u}'s Drive space to ${max === null ? 'the default' : `${max} bytes`}`);
    sendJson(res, 200, {});
  },
};
