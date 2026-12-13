// Share → Sanga: a payment receipt, a photo, a PDF or a message from another app. Tick where it goes:
// to chats (up to 5), to Split (an expense filled in from the receipt, with the receipt attached), or,
// for a statement or a bank SMS, to Accounts. Chats and an app can both be ticked; Split and Accounts
// can't (each takes the shared file and deletes it).
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Check, FileText, Landmark, MessageCircle, Receipt, Search } from 'lucide-react';
import { peekShared, dropShared, type Shared } from '@sanga/ledger/share';
import { t, tn } from '@sanga/i18n';
import { Button } from '@sanga/ui/button';
import { Dialog } from '@sanga/ui/dialog';
import { cn } from '@sanga/ui/utils';
import { Avatar } from '../../components/Avatar';
import { openChat, sendFile, sendPhoto, sendText } from '../../lib/engine';
import { displayName } from '../../lib/types';
import { go } from '../../lib/nav';
import { getApp, setApp, useApp } from '../../state/app';

type App = 'split' | 'accounts' | null;
const MAX_CHATS = 5;

const isImage = (f?: File) => !!f && (f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(f.name));
const isPdf = (f?: File) => !!f && (/pdf/i.test(f.type) || /\.pdf$/i.test(f.name));

/** Where it starts: a statement PDF to Accounts, anything else (a receipt, a payment message) to Split. */
function firstApp(s: Shared): App {
  if (isPdf(s.file) && /statement|estatement|e-statement/i.test(s.file!.name)) return 'accounts';
  return 'split';
}

function Row({ on, onClick, icon: Icon, title, sub }: { on: boolean; onClick: () => void; icon: typeof Receipt; title: string; sub: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} onClick={onClick}
      className={cn('flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition', on ? 'border-accent bg-accent/5' : 'border-line hover:bg-hover')}>
      <Icon className="size-5 shrink-0 text-accent" aria-hidden />
      <span className="min-w-0 flex-1"><span className="block font-medium">{title}</span><span className="block text-xs text-muted">{sub}</span></span>
      <span className={cn('grid size-6 shrink-0 place-items-center rounded-md border-2', on ? 'border-accent bg-accent text-white' : 'border-line')}>
        {on && <Check className="size-4" strokeWidth={3} />}
      </span>
    </button>
  );
}

export function ShareSheet({ onDone }: { onDone: () => void }) {
  const [shared, setShared] = useState<Shared | null>(null);
  const [gone, setGone] = useState(false);
  const [toChat, setToChat] = useState(false);
  const [app, setAppPick] = useState<App>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const preview = useMemo(() => (isImage(shared?.file) ? URL.createObjectURL(shared!.file!) : ''), [shared]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  useEffect(() => {
    void peekShared().then((s) => {
      if (!s || (!s.file && !s.text)) { setGone(true); onDone(); return; }
      setShared(s); setAppPick(firstApp(s));
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const friends = useApp((s) => s.friends);
  const groups = useApp((s) => s.groups);
  const list = useMemo(() => [
    ...Object.values(friends).map((f) => ({ u: f.u, name: displayName(f, f.u) })),
    ...Object.values(groups).filter((g) => !g.adminsOnly || g.admin).map((g) => ({ u: 'g:' + g.id, name: g.name })),
  ].filter((f) => !q || f.u.includes(q.toLowerCase()) || f.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name)), [friends, groups, q]);
  const toggle = (u: string) => setPicked((p) => (p.includes(u) ? p.filter((x) => x !== u) : p.length >= MAX_CHATS ? p : [...p, u]));

  const close = () => { void dropShared(); onDone(); };
  const ready = (toChat && picked.length > 0) || (!!app && (!toChat || picked.length > 0));

  const send = async () => {
    if (!shared || !ready) return;
    setBusy(true);
    const chats = toChat ? picked : [];
    let sent = 0;
    for (const peer of chats) {
      try {
        const f = shared.file, text = shared.text?.trim() ?? '';
        if (f && isImage(f)) await sendPhoto(peer, f, null, text.slice(0, 1000));
        else if (f) { await sendFile(peer, f); if (text) await sendText(peer, text.slice(0, 4000)); }
        else if (text) await sendText(peer, text.slice(0, 4000));
        sent++;
      } catch (e) { toast.error((e as Error).message); }
    }
    if (sent) toast.success(tn(sent, 'Sent to {n} chat', 'Sent to {n} chats'));
    setBusy(false);
    onDone();
    if (app) {
      // The app takes the shared file (and deletes it) when it opens.
      setApp({ appParams: { ...getApp().appParams, [app]: { import: 'share' } } });
      setApp({ section: 'chat' });
      go(app);
    } else {
      void dropShared();
      if (chats.length === 1 && sent) void openChat(chats[0]);
    }
  };

  const canAccounts = !!shared && !isImage(shared.file);
  return (
    <Dialog open={!!shared && !gone} onOpenChange={(o) => { if (!o) close(); }} title={t('Share to Sanga')}>
      {shared && (
        <div className="space-y-3">
          <div className="flex items-center gap-3 rounded-xl bg-panel-2 p-2.5">
            {preview ? <img src={preview} alt="" className="size-14 shrink-0 rounded-lg object-cover" />
              : <span className="grid size-14 shrink-0 place-items-center rounded-lg bg-panel"><FileText className="size-6 text-muted" aria-hidden /></span>}
            <p className="line-clamp-3 min-w-0 flex-1 text-sm break-words">{shared.file && !preview ? shared.file.name : shared.text || (shared.file ? shared.file.name : '')}</p>
          </div>

          <Row on={app === 'split'} onClick={() => setAppPick(app === 'split' ? null : 'split')} icon={Receipt}
            title={t('Add to Split')} sub={t('An expense with the amount, who you paid and the date filled in, and the receipt attached')} />
          {canAccounts && (
            <Row on={app === 'accounts'} onClick={() => setAppPick(app === 'accounts' ? null : 'accounts')} icon={Landmark}
              title={t('Import into Accounts')} sub={t('A card statement or a bank SMS')} />
          )}
          <Row on={toChat} onClick={() => setToChat(!toChat)} icon={MessageCircle} title={t('Send in a chat')} sub={t('Choose up to 5 chats.')} />

          {toChat && (
            <div>
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search friends and groups')}
                  className="h-10 w-full rounded-xl bg-panel-2 pr-3 pl-9 text-sm outline-none focus:ring-2 focus:ring-accent/30" />
              </div>
              <ul className="-mx-2 max-h-60 overflow-y-auto">
                {list.map((f) => {
                  const on = picked.includes(f.u);
                  return (
                    <li key={f.u}>
                      <button type="button" onClick={() => toggle(f.u)} aria-pressed={on} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-hover">
                        <Avatar u={f.u} name={f.name} size={36} />
                        <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
                        <span className={cn('grid size-6 place-items-center rounded-full border-2', on ? 'border-accent bg-accent text-white' : 'border-line')}>
                          {on && <Check className="size-4" strokeWidth={3} />}
                        </span>
                      </button>
                    </li>
                  );
                })}
                {!list.length && <li className="py-6 text-center text-sm text-muted">{t('No friends to forward to.')}</li>}
              </ul>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <Button variant="secondary" className="flex-1" onClick={close}>{t('Cancel')}</Button>
            <Button className="flex-1" disabled={!ready} loading={busy} onClick={() => void send()}>{toChat && picked.length ? t('Send') : t('Continue')}</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
