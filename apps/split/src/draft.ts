import { locale } from '@sanga/i18n';
import { parseDay, validDay, today, type Expense } from './model';
import { blankExpense } from './blankExpense';

/** A bill another app sent to Split (the Calendar's credit card bills): checked, since it arrives as text.
 *  Or a receipt shared to Sanga: `file` is attached to the expense, and it's shared the group's usual way.
 *  `cur` is '' when the receipt didn't say (any group will do). */
export interface Draft { desc: string; amount: number; cur: string; date: string; cat: string; file?: File; receipt?: boolean }

export function parseDraft(text: string | undefined): Draft | null {
  if (!text) return null;
  try {
    const d = JSON.parse(text);
    if (typeof d?.desc !== 'string' || !Number.isSafeInteger(d.amount) || d.amount <= 0 || d.amount > 1e12 || !/^[A-Z]{3}$/.test(d.cur)) return null;
    return { desc: d.desc.slice(0, 120), amount: d.amount, cur: d.cur, date: validDay(d.date) && d.date <= today() ? d.date : today(), cat: typeof d.cat === 'string' ? d.cat.slice(0, 40) : 'other' };
  } catch { return null; }
}

/** The expense to start the editor with: you paid. A bill from another app is all yours (nothing is
 *  split with anyone); a shared receipt is split the group's usual way. */
export function expenseFromDraft(d: Draft, me: string): Expense {
  return { ...blankExpense(me), desc: d.desc, amount: d.amount, cat: d.cat, date: d.date, owed: d.receipt ? {} : { [me]: d.amount } };
}

/** A shared receipt as a draft: its text (the message shared with it, the PDF's, or the screenshot's,
 *  read on this device) gives the amount, who was paid and the day. */
export async function draftFromShare(file: File | undefined, text: string | undefined): Promise<Draft> {
  const { readReceipt } = await import('./receipt');
  let r = readReceipt(text ?? '');
  if (file && (!r.amount || !r.payee)) {
    let more = '';
    if (/pdf/i.test(file.type) || /\.pdf$/i.test(file.name)) {
      try { const { readPdf } = await import('@sanga/ledger/pdf'); more = (await readPdf(await file.arrayBuffer())).map((l) => l.map((g) => g.s).join('  ')).join('\n'); } catch { /* locked or unreadable */ }
    } else if (file.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(file.name)) {
      more = await (await import('./ocr')).ocr(file);
    }
    if (more) {
      const o = readReceipt(more);
      // What the shared message said comes first; the picture fills in the rest.
      r = { amount: r.amount || o.amount, cur: r.cur || o.cur, payee: r.payee || o.payee, date: r.date !== today() ? r.date : o.date, cat: r.payee ? r.cat : o.cat };
    }
  }
  return { desc: r.payee, amount: r.amount, cur: r.cur, date: r.date, cat: r.cat, file, receipt: true };
}
export const dayLabel = (d: string) => parseDay(d).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
