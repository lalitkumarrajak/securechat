// End-to-end: a payment receipt shared to Sanga from another app (Share → Sanga). The share sheet lets
// you tick both "Send in a chat" and "Add to Split": the friend gets the screenshot in their chat, and
// Split opens an expense with the amount, who was paid and the day read from the screenshot (on the
// device), with the receipt attached.
import { test, expect } from '@playwright/test';
import { makeFriends, phone, signUp, tab, uname, type Phone } from './helpers';

test.describe.configure({ mode: 'serial' });
const LAPTOP = { viewport: { width: 1366, height: 860 }, locale: 'en-US', timezoneId: 'Asia/Kolkata' };
let A: Phone, B: Phone;
const split = (p: Phone) => p.page.getByRole('region', { name: 'Split' });

test.beforeAll(async ({ browser }) => {
  [A, B] = await Promise.all([phone(browser, uname('rca'), LAPTOP), phone(browser, uname('rcb'), LAPTOP)]);
});
test.afterAll(async () => { for (const p of [A, B]) await p?.ctx.close(); });

/** What another app does on Share → Sanga: a POST to /share, which the service worker keeps. */
async function shareReceipt(p: Phone, day: string) {
  await p.page.evaluate(async (day) => {
    await navigator.serviceWorker.ready;
    const c = document.createElement('canvas'); c.width = 720; c.height = 520;
    const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, 720, 520); x.fillStyle = '#111';
    x.font = 'bold 64px sans-serif'; x.fillText('₹1,250', 60, 100);
    x.font = '32px sans-serif'; x.fillText('Paid to Sharma Sweets', 60, 180); x.fillText('sharmasweets@okaxis', 60, 230);
    x.fillText('Completed', 60, 290); x.fillText(`${day}, 7:41 pm`, 60, 350); x.fillText('UPI transaction ID 634512345678', 60, 410);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
    const form = new FormData(); form.append('file', new File([blob], 'receipt.png', { type: 'image/png' }));
    await fetch('/share', { method: 'POST', body: form });
  }, day);
  await p.page.goto('/?share=1');
}

test('set up: two friends, and a Split group', async () => {
  await Promise.all([signUp(A), signUp(B)]);
  await makeFriends(A, B);
  await tab(A, 'Split').click();
  await split(A).getByRole('button', { name: 'New group' }).click();
  const d = A.page.getByRole('dialog', { name: 'New group' });
  await d.getByLabel('Name').fill('Flat');
  await d.getByRole('button', { name: 'Create group' }).click();
  await expect(split(A).getByRole('heading', { name: 'Flat' })).toBeVisible();
  await tab(A, 'Chats').click();
});

test('share a receipt: send it to a friend and add it to Split, read from the screenshot', async () => {
  const now = new Date(Date.now() - 864e5); // yesterday
  const day = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const iso = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  await shareReceipt(A, day);

  const sheet = A.page.getByRole('dialog', { name: 'Share to Sanga' });
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  await expect(sheet.getByRole('checkbox', { name: /Add to Split/ })).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByRole('checkbox', { name: /Import into Accounts/ })).toHaveCount(0); // a photo isn't a statement
  await sheet.getByRole('checkbox', { name: /Send in a chat/ }).click();
  await sheet.locator('li').filter({ hasText: B.u }).getByRole('button').click();
  await sheet.getByRole('button', { name: 'Send' }).click();

  const pick = A.page.getByRole('dialog', { name: 'Add this receipt to Split' });
  await expect(pick).toBeVisible({ timeout: 20_000 });
  await pick.getByRole('button', { name: /Flat/ }).click();
  const ed = A.page.getByRole('dialog', { name: 'Add expense' });
  await expect(ed.getByLabel(/^Amount/)).toHaveValue('1250.00', { timeout: 60_000 });
  await expect(ed.getByLabel('What was it for?')).toHaveValue('Sharma Sweets');
  await expect(ed.getByLabel('Date')).toHaveValue(iso);
  await expect(ed.getByText('Bill attached')).toBeVisible({ timeout: 15_000 });
  await ed.getByRole('button', { name: 'Add expense' }).click();
  await expect(split(A).getByText('Sharma Sweets')).toBeVisible();

  // The friend has the screenshot in their chat.
  await B.page.locator('li').filter({ hasText: A.u }).first().click();
  await expect(B.page.locator('img[alt="Photo"]').last()).toBeVisible({ timeout: 20_000 });
});
