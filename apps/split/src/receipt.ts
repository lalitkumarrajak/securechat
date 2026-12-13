// A payment receipt shared to Sanga (a UPI app's "Share receipt", a bank's PDF, or the message it
// shares with it): the amount, who was paid and the day, read from its text. The text comes from the
// share itself, from the PDF, or from the screenshot read on this device (ocr.ts), so it can be messy:
// "₹" often comes out of a screenshot as "%", "&" or "?".
import { categorize, findAmounts, findDates } from '@sanga/ledger/statement';
import { today } from './model';

export interface Receipt { amount: number; cur: string; payee: string; date: string; cat: string }

const KEYWORD = /\b(paid|sent|amount|amt|total|debited|transferred|payment\s+of|you\s+paid|money\s+sent|grand\s+total)\b/i;
// Words just before an amount that make it something else: a balance, a limit, cashback, a reference.
const NOT_IT = /(\bbal(ance)?\b|\bavl\b|\bavailable\b|\blimit\b|\bcash\s*back\b|\bcashback\b|\breward\w*|\bfee\b|\bsaved\b|\bdiscount\b|\bref\w*|\btxn\b|\btransaction\s*id\b|\bid\b|\bno\.?)[^\d]{0,12}$/i;
const CURRENCY = /₹|\brs\.?(?=\s*\d)|\binr\b/i;
// A line that is only an amount, maybe after one stray symbol: the big "₹500" at the top of a UPI receipt.
const ALONE = /^\s*(₹|rs\.?|inr|[%&?$€£¥*#=~<«])?\s*(\d{1,3}(?:,\d{2,3})+|\d{1,7})(\.\d{1,2})?\s*(\/-)?\s*$/i;

/** The amount in paise (0 when none was found). */
export function findAmount(lines: string[]): { amount: number; cur: boolean } {
  let best = { score: 0, amount: 0, cur: false };
  lines.forEach((line, i) => {
    const label = (i > 0 && KEYWORD.test(lines[i - 1]) && !/\d/.test(lines[i - 1])) ? 3 : 0;
    const alone = ALONE.exec(line);
    if (alone) {
      const minor = Number(alone[2].replace(/,/g, '')) * 100 + Number(((alone[3] ?? '').slice(1) + '00').slice(0, 2));
      const sym = !!alone[1];
      // A bare number on its own line is only taken after a label ("Amount" / "Total"), never a year or a PIN.
      const score = (sym ? 4 : 0) + label + (alone[3] || alone[2].includes(',') ? 1 : 0);
      if (minor > 0 && score >= 3 && score > best.score) best = { score, amount: minor, cur: !!alone[1] && /₹|rs|inr/i.test(alone[1]) };
      return;
    }
    for (const a of findAmounts(line)) {
      if (a.credit || a.minor <= 0 || NOT_IT.test(line.slice(Math.max(0, a.index - 30), a.index))) continue;
      const raw = line.slice(a.index, a.end);
      const money = a.currency || a.decimals || raw.includes(',');
      const score = (a.currency ? 3 : 0) + (KEYWORD.test(line) ? 2 : 0) + label + (money ? 1 : 0);
      if (!money && !KEYWORD.test(line) && !label) continue;
      if (score >= 3 && score > best.score) best = { score, amount: a.minor, cur: a.currency };
    }
  });
  return { amount: best.amount, cur: best.cur };
}

const TO_LINE = /^(?:paid|sent|payment|money\s+sent|transferred)?\s*(?:successfully\s+)?to\s*:?\s*(.*)$/i;
const TO_IN = /\b(?:paid|sent|transferred|payment\s+of)\b[^\n]*?\bto\s+(.+?)(?=\s+(?:on|via|using|through|from|for|at|upi|ref)\b|[.,!|]|$)/i;
const NAME_LINE = /^(?:banking\s+name|beneficiary(?:\s+name)?|payee(?:\s+name)?|merchant(?:\s+name)?|name)\s*:?\s*(.+)$/i;

/** Who was paid, from "Paid to Ravi Kumar", "To: Swiggy", "Paid ₹500 to Ravi using …", "Banking name: …". */
export function findPayee(lines: string[]): string {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const own = NAME_LINE.exec(l)?.[1] ?? TO_IN.exec(l)?.[1] ?? /\bto\s+(?:vpa\s+)?(\S+@\S+)/i.exec(l)?.[1];
    if (own && clean(own)) return clean(own);
    // Only a UPI id ("to VPA uber.rides@hdfcbank", a bank SMS): its name part.
    const id = own && /([a-z][a-z._-]{2,})\d*@/i.exec(own)?.[1];
    if (id && clean(id.replace(/[._-]+/g, ' '))) return clean(id.replace(/[._-]+/g, ' '));
    const m = TO_LINE.exec(l);
    if (!m || !/^(?:paid|sent|payment|money|transferred|to\b)/i.test(l.trim())) continue;
    const rest = clean(m[1]);
    if (rest) return rest;
    // "Paid to" on its own line: the name is on the next one.
    const next = lines.slice(i + 1).map(clean).find((x) => x);
    if (next) return next;
  }
  return '';
}

function clean(s: string): string {
  const name = s
    .replace(/^\s*(vpa|a\/c|upi(\s*id)?)\b\s*:?/i, ' ')
    .replace(/\S*@\S*/g, ' ')                // a UPI id (ravi@okaxis) or an email
    .replace(/[+]?\d[\d\s-]{7,}\d/g, ' ')     // a phone or account number
    .replace(/[^\p{L}\p{N} .&'()-]/gu, ' ')   // ticks, arrows and stray symbols
    .replace(/\s+/g, ' ').trim().replace(/^[-.&' ]+|[-.&' ]+$/g, '');
  // Too short or just a number, or a word from the receipt rather than a name.
  if (name.length < 2 || !/\p{L}{2}/u.test(name) || /^(upi|bank|account|you|me|self|successful(ly)?|completed?)$/i.test(name)) return '';
  return name.slice(0, 60);
}

/** Split's category for a payee, from the same guesses the statements use. */
export function catFor(payee: string): string {
  const p = payee.toLowerCase();
  if (/\buber|\bola\b|rapido|namma\s*yatri|blusmart|bluesmart|\bauto\b|\bcab\b|taxi/.test(p)) return 'cab';
  if (/\bmetro\b/.test(p)) return 'metro';
  if (/irctc|railway/.test(p)) return 'train';
  if (/redbus|\bbus\b/.test(p)) return 'bus';
  if (/indigo|air\s*india|vistara|akasa|spicejet|airline/.test(p)) return 'flight';
  if (/hotel|\boyo\b|airbnb|agoda|booking\.com/.test(p)) return 'stay';
  if (/parking|fastag|toll/.test(p)) return 'parking';
  if (/starbucks|\bcafe|coffee|chaayos|bakery/.test(p)) return 'cafe';
  if (/airtel|\bjio\b|vodafone|\bvi\b|bsnl|broadband|fibernet|recharge/.test(p)) return 'internet';
  if (/netflix|spotify|hotstar|prime\s*video|youtube|sonyliv|zee5/.test(p)) return 'subscriptions';
  if (/gym|cult\.?fit|cultfit|fitness/.test(p)) return 'gym';
  const c = categorize(payee);
  return ({ food: 'food', groceries: 'groceries', fuel: 'fuel', travel: 'trip', bills: 'utilities', entertainment: 'entertainment', health: 'health', education: 'education', shopping: 'shopping' } as Record<string, string>)[c] ?? 'other';
}

/** What a receipt says. Nothing found leaves the amount at 0, the payee empty and the day today. */
export function readReceipt(text: string, now = today()): Receipt {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const { amount, cur } = findAmount(lines);
  const payee = findPayee(lines);
  const date = findDates(text, now).map((d) => d.date).find((d) => d <= now) ?? now;
  return { amount, cur: cur || CURRENCY.test(text) ? 'INR' : '', payee, date, cat: payee ? catFor(payee) : 'other' };
}
