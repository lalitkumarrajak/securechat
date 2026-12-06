// Who the admin is: whoever's account has one of ADMIN_EMAILS as its verified email (an email is saved on
// an account only after the code sent to it was typed in, see auth.js, and no two accounts share one).
// Kept apart from admin.js, so profiles.js can tell the app without importing Drive.
import { ctx } from './context.js';

const ADMIN_EMAILS = new Set((process.env.ADMIN_EMAILS ?? 'lalitrajak312@gmail.com')
  .split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));

/** Whether `u` is the admin, from their verified email in the database. */
export async function isAdmin(u) {
  if (!u || !ADMIN_EMAILS.size) return false;
  const email = (await ctx.db.get('getUser', u))?.email;
  return typeof email === 'string' && ADMIN_EMAILS.has(email.toLowerCase());
}
