import { useEffect, useState } from 'react';
import * as D from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import { Spinner } from '@sanga/ui/button';
import { ZoomImage } from '@sanga/ui/viewer';
import { senderOf } from '../../lib/controls';
import { findMessage, photoKeys } from '../../lib/engine';
import { savePhotos } from '../../lib/files';
import { fmtClock, fmtDay } from '@sanga/ui/format';
import { useSwipe } from '../../lib/swipe';
import { displayName, groupIdOf, isGroup, type Msg } from '../../lib/types';
import { useApp } from '../../state/app';
import { useMemberName } from './useMemberName';
import { t } from '@sanga/i18n';

export function Gallery({ peer, start }: { peer: string; start: string }) {
  const [keys, setKeys] = useState<string[]>([start]);
  const [i, setI] = useState(0);
  const [msgs, setMsgs] = useState<Record<string, Msg>>({});
  useEffect(() => {
    photoKeys(peer).then((ks) => {
      const at = ks.indexOf(start);
      if (at >= 0) { setKeys(ks); setI(at); }
    });
  }, [peer, start]);

  // Only this photo and its neighbours are kept in memory.
  useEffect(() => {
    const near = keys.slice(Math.max(0, i - 2), i + 3);
    for (const k of near) if (!msgs[k]) findMessage(k).then((m) => m && setMsgs((x) => ({ ...x, [k]: m })));
    setMsgs((x) => Object.fromEntries(Object.entries(x).filter(([k]) => near.includes(k))));
  }, [i, keys]);

  const prev = i > 0 ? () => setI(i - 1) : null;
  const next = i < keys.length - 1 ? () => setI(i + 1) : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') prev?.();
      if (e.key === 'ArrowRight') next?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => setZoomed(false), [i]);
  // Zoomed in, a drag looks around the photo; only at full view does it swipe to the next one.
  const { dx, dragging, handlers } = useSwipe(zoomed ? null : prev, zoomed ? null : next);

  const cur = msgs[keys[i]];
  const group = useApp((s) => (isGroup(peer) ? s.groups[groupIdOf(peer)] : undefined));
  const friend = useApp((s) => s.friends[peer]);
  const memberName = useMemberName();
  const who = !cur ? '' : cur.out ? t('You') : group ? memberName(senderOf(cur), group) : displayName(friend, peer);

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-2 px-2">
        <D.Close className="grid size-10 place-items-center rounded-full hover:bg-white/15" aria-label={t('Close')}><X className="size-5" /></D.Close>
        <span className="min-w-0 flex-1">
          <D.Title className="block truncate font-semibold">{who || t('Photo')}</D.Title>
          {cur && <span className="block truncate text-xs text-white/70">{fmtDay(cur.ts)}, {fmtClock(cur.ts)}</span>}
        </span>
        {keys.length > 1 && <span className="px-2 text-sm text-white/80 tabular-nums" aria-live="polite">{t('{n} of {total}', { n: i + 1, total: keys.length })}</span>}
        {cur?.src && (
          <button onClick={() => savePhotos([{ src: cur.src!, ts: cur.ts }])} aria-label={t('Save photo')} className="grid size-10 place-items-center rounded-full hover:bg-white/15">
            <Download className="size-5" />
          </button>
        )}
      </header>

      <div className="relative min-h-0 flex-1 touch-none overflow-hidden select-none" {...handlers}>
        {/* the previous, current and next photo side by side; the strip follows your finger */}
        <div className={`flex h-full ${dragging ? '' : 'transition-transform duration-200 ease-out'}`}
          style={{ transform: `translateX(calc(${-100 * i}% + ${dx}px))` }}>
          {keys.map((k, n) => (
            <div key={k} className="relative grid h-full w-full shrink-0 place-items-center p-2" aria-hidden={n !== i}>
              {Math.abs(n - i) <= 2 && (msgs[k]
                ? n === i
                  ? <ZoomImage url={msgs[k].src!} alt={t('Photo {n} of {total}', { n: i + 1, total: keys.length })} onZoom={setZoomed} />
                  : <img src={msgs[k].src} alt={n === i ? t('Photo {n} of {total}', { n: i + 1, total: keys.length }) : ''} draggable={false} className="max-h-full max-w-full object-contain" />
                : <Spinner className="size-8" />)}
            </div>
          ))}
        </div>
        {prev && (
          <button onClick={prev} aria-label={t('Previous photo')} className="absolute top-1/2 left-3 hidden size-11 -translate-y-1/2 place-items-center rounded-full bg-white/15 hover:bg-white/25 md:grid">
            <ChevronLeft className="size-6" />
          </button>
        )}
        {next && (
          <button onClick={next} aria-label={t('Next photo')} className="absolute top-1/2 right-3 hidden size-11 -translate-y-1/2 place-items-center rounded-full bg-white/15 hover:bg-white/25 md:grid">
            <ChevronRight className="size-6" />
          </button>
        )}
      </div>

      <footer className="min-h-12 shrink-0 px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center">
        {cur?.text && <p className="mx-auto line-clamp-4 max-w-xl whitespace-pre-wrap [overflow-wrap:anywhere]">{cur.text}</p>}
      </footer>
    </>
  );
}
