// A PDF page by page, drawn as it scrolls near. Zoom with a pinch, a double tap, ctrl + the mouse
// wheel (or a trackpad pinch), or the − / + buttons; zoomed in, scroll around the page.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Lock, ZoomIn, ZoomOut } from 'lucide-react';
import { t } from '@sanga/i18n';
import { Button, IconButton, Spinner } from '../button';
import { viewerDark } from './ZoomImage';

export async function loadPdf(data: ArrayBuffer, password?: string) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  return pdfjs.getDocument({ data: new Uint8Array(data), password });
}

type PdfDoc = Awaited<Awaited<ReturnType<typeof loadPdf>>['promise']>;
const MIN = 0.5, MAX = 4;
const clamp = (s: number) => Math.min(MAX, Math.max(MIN, s));

export function PdfView({ blob }: { blob: Blob }) {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [failed, setFailed] = useState(false);
  const [locked, setLocked] = useState<null | 'ask' | 'wrong'>(null);
  const [password, setPassword] = useState<string | undefined>();
  const [scale, setScale] = useState(1);
  const [page, setPage] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // Where the zoom was centred (in the scroller), so that spot stays under the fingers.
  const anchor = useRef<{ x: number; y: number; r: number } | null>(null);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  useEffect(() => {
    let task: Awaited<ReturnType<typeof loadPdf>> | null = null, gone = false;
    (async () => {
      task = await loadPdf(await blob.arrayBuffer(), password);
      const d = await task.promise;
      const p1 = await d.getPage(1);
      const vp = p1.getViewport({ scale: 1 });
      if (!gone) { setRatio(vp.height / vp.width); setDoc(d); setLocked(null); }
    })().catch((e) => {
      if (gone) return;
      if ((e as { name?: string })?.name === 'PasswordException') setLocked(password ? 'wrong' : 'ask');
      else setFailed(true);
    });
    return () => { gone = true; void task?.destroy(); };
  }, [blob, password]);

  /** Zoom to `s`, keeping the point (x, y) of the visible area where it is. */
  const zoomTo = (s: number, x?: number, y?: number) => {
    const el = scroller.current;
    const next = clamp(s), cur = scaleRef.current;
    if (!el || Math.abs(next - cur) < 0.001) return;
    anchor.current = { x: x ?? el.clientWidth / 2, y: y ?? el.clientHeight / 2, r: next / cur };
    scaleRef.current = next;
    setScale(next);
  };
  const zoomRef = useRef(zoomTo);
  zoomRef.current = zoomTo;

  useLayoutEffect(() => {
    const el = scroller.current, a = anchor.current;
    if (!el || !a) return;
    anchor.current = null;
    el.scrollLeft = (el.scrollLeft + a.x) * a.r - a.x;
    el.scrollTop = (el.scrollTop + a.y) * a.r - a.y;
  }, [scale]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    const at = (cx: number, cy: number) => { const b = el.getBoundingClientRect(); return [cx - b.left, cy - b.top] as const; };
    // ctrl + wheel, and a trackpad pinch (which the browser sends as one)
    const wheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      const [x, y] = at(ev.clientX, ev.clientY);
      zoomRef.current(scaleRef.current * Math.exp(-ev.deltaY * 0.01), x, y);
    };
    // two fingers: zoom (one finger still scrolls as usual)
    let pinch: { d: number; s: number } | null = null, lastTap = 0;
    const dist = (ev: TouchEvent) => Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX, ev.touches[0].clientY - ev.touches[1].clientY) || 1;
    const start = (ev: TouchEvent) => {
      if (ev.touches.length === 2) { pinch = { d: dist(ev), s: scaleRef.current }; return; }
      if (ev.touches.length !== 1) return;
      const now = Date.now();
      if (now - lastTap < 300) {
        lastTap = 0;
        ev.preventDefault();
        const [x, y] = at(ev.touches[0].clientX, ev.touches[0].clientY);
        zoomRef.current(scaleRef.current > 1.01 ? 1 : 2, x, y);
      } else lastTap = now;
    };
    const move = (ev: TouchEvent) => {
      if (!pinch || ev.touches.length !== 2) return;
      ev.preventDefault();
      const [x, y] = at((ev.touches[0].clientX + ev.touches[1].clientX) / 2, (ev.touches[0].clientY + ev.touches[1].clientY) / 2);
      zoomRef.current(pinch.s * (dist(ev) / pinch.d), x, y);
    };
    const end = (ev: TouchEvent) => { if (ev.touches.length < 2) pinch = null; };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('touchstart', start, { passive: false });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [doc]);

  if (failed) return <div className="absolute inset-0 grid place-items-center text-white/70">{t('This PDF can’t be shown. Download it to open it.')}</div>;
  if (locked) return <PdfPassword wrong={locked === 'wrong'} onTry={setPassword} />;
  if (!doc) return <div className="absolute inset-0 grid place-items-center text-white"><Spinner className="size-6" /></div>;
  const pageW = Math.max(120, Math.min(width - 24, 900) * scale);

  return (
    <>
      <div ref={scroller} className="absolute inset-0 overflow-auto px-3 pt-2 pb-20 [touch-action:pan-x_pan-y]"
        onDoubleClick={(ev) => { const b = ev.currentTarget.getBoundingClientRect(); zoomTo(scale > 1.01 ? 1 : 2, ev.clientX - b.left, ev.clientY - b.top); }}
        onScroll={(ev) => {
          const el = ev.currentTarget;
          const h = pageW * ratio + 12;
          setPage(Math.min(doc.numPages, Math.max(1, Math.round(el.scrollTop / h) + 1)));
        }}>
        <div className="mx-auto" style={{ width: pageW }}>
          {width > 0 && Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} width={pageW} ratio={ratio} />)}
        </div>
      </div>
      <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/60 p-1 text-white backdrop-blur">
        <span className="px-3 text-sm whitespace-nowrap tabular-nums text-white/85">{t('Page {i} of {n}', { i: page, n: doc.numPages })}</span>
        <IconButton label={t('Zoom out')} size="icon-sm" className={viewerDark} disabled={scale <= MIN} onClick={() => zoomTo(scale / 1.25)}><ZoomOut /></IconButton>
        <button type="button" className="min-w-12 rounded-full px-1 text-sm tabular-nums text-white/85 hover:text-white" onClick={() => zoomTo(1)} title={t('Fit to screen')}>{Math.round(scale * 100)}%</button>
        <IconButton label={t('Zoom in')} size="icon-sm" className={viewerDark} disabled={scale >= MAX} onClick={() => zoomTo(scale * 1.25)}><ZoomIn /></IconButton>
      </div>
    </>
  );
}

/** A locked PDF (bank statements often are): its password, used only here to open it, never saved. */
function PdfPassword({ wrong, onTry }: { wrong: boolean; onTry: (p: string) => void }) {
  const [p, setP] = useState('');
  return (
    <div className="absolute inset-0 grid place-items-center p-6 text-white">
      <form className="w-full max-w-sm rounded-3xl bg-white/[0.06] p-6 text-center ring-1 ring-white/10" onSubmit={(ev) => { ev.preventDefault(); if (p) onTry(p); }}>
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-white/10"><Lock className="size-7" /></span>
        <p className="mt-3 font-semibold">{t('This PDF is locked')}</p>
        <p className="mt-1 text-sm text-white/60">{t('Enter its password to open it.')}</p>
        <input type="password" autoFocus value={p} onChange={(ev) => setP(ev.target.value)} aria-label={t('PDF password')}
          className="mt-4 h-11 w-full rounded-xl border border-white/15 bg-black/30 px-3 text-white outline-none focus:border-accent" />
        {wrong && <p className="mt-2 text-sm text-red-300" role="alert">{t('That password didn’t open it.')}</p>}
        <Button type="submit" className="mt-4 w-full" disabled={!p}>{t('Open')}</Button>
      </form>
    </div>
  );
}

/** One page, drawn when it scrolls near the screen (and again, sharper, when zoomed). */
function PdfPage({ doc, n, width, ratio }: { doc: PdfDoc; n: number; width: number; ratio: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(n <= 2);
  const [pr, setPr] = useState(ratio); // this page's own shape

  useEffect(() => {
    const io = new IntersectionObserver(([en]) => { if (en.isIntersecting) setNear(true); }, { rootMargin: '800px 0px' }); // i18n-ok
    io.observe(holder.current!);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    let cancel: (() => void) | null = null, gone = false;
    const timer = setTimeout(async () => {
      try {
        const page = await doc.getPage(n);
        const vp1 = page.getViewport({ scale: 1 });
        const s = width / vp1.width;
        // Sharp enough for the screen, but not a canvas so big a phone gives up on it.
        const dpr = Math.min(3, devicePixelRatio || 1), cap = Math.sqrt(16_000_000 / (vp1.width * vp1.height * s * s));
        const vp = page.getViewport({ scale: s * Math.min(dpr, cap) });
        const c = canvas.current;
        if (!c || gone) return;
        c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        setPr(vp1.height / vp1.width);
        const task = page.render({ canvas: c, viewport: vp });
        cancel = () => task.cancel();
        await task.promise;
      } catch { /* cancelled, or a page that can't be drawn */ }
    }, 120);
    return () => { gone = true; clearTimeout(timer); cancel?.(); };
  }, [near, doc, n, width]);

  return (
    <div ref={holder} className="relative mb-3 overflow-hidden rounded-sm bg-white shadow-lg" style={{ width, height: width * pr }}>
      <canvas ref={canvas} className="block size-full" aria-label={t('Page {n}', { n })} />
    </div>
  );
}
