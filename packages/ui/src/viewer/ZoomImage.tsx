// A photo you can zoom: pinch, double tap (or double click), the mouse wheel or trackpad pinch, and
// the − / + buttons. Zoomed in, drag to look around; tap the percentage to fit it again.
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { t } from '@sanga/i18n';
import { IconButton } from '../button';
import { cn } from '../utils';

interface View { s: number; x: number; y: number }
const MAX_ZOOM = 8;
export const viewerDark = 'text-white/80 hover:bg-white/10 hover:text-white';

export function ZoomImage({ url, alt, onZoom, controls = true }: {
  url: string; alt: string;
  /** Told when it's zoomed in (so a swipe between photos can wait), and back to fit. */
  onZoom?: (zoomed: boolean) => void;
  controls?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [v, setV] = useState<View>({ s: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; v: View; cx: number; cy: number } | null>(null);
  const lastTap = useRef(0);
  const zoomed = v.s > 1.01;

  useEffect(() => { onZoom?.(zoomed); }, [zoomed, onZoom]);

  /** Zoom to `s`, keeping the point (cx, cy) (relative to the centre) where it is. */
  const zoomAt = useCallback((s: number, cx: number, cy: number, from: View): View => {
    s = Math.min(MAX_ZOOM, Math.max(1, s));
    if (s === 1) return { s: 1, x: 0, y: 0 };
    const r = s / from.s;
    return { s, x: cx - (cx - from.x) * r, y: cy - (cy - from.y) * r };
  }, []);
  const rel = (cx: number, cy: number) => {
    const b = box.current!.getBoundingClientRect();
    return [cx - b.left - b.width / 2, cy - b.top - b.height / 2] as const;
  };

  useEffect(() => {
    const el = box.current!;
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const [cx, cy] = rel(ev.clientX, ev.clientY);
      setV((cur) => zoomAt(cur.s * Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0018)), cx, cy, cur));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt]);

  const toggle = (cx: number, cy: number) => {
    const [x, y] = rel(cx, cy);
    setV((cur) => (cur.s > 1.01 ? { s: 1, x: 0, y: 0 } : zoomAt(2.5, x, y, cur)));
  };

  const down = (ev: RPointerEvent) => {
    pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const [cx, cy] = rel((a.x + b.x) / 2, (a.y + b.y) / 2);
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, v, cx, cy };
    } else if (ev.pointerType !== 'mouse') {
      const t0 = Date.now();
      if (t0 - lastTap.current < 300) { toggle(ev.clientX, ev.clientY); lastTap.current = 0; } else lastTap.current = t0;
    }
    // Zoomed in, a drag looks around the photo instead of swiping to the next one.
    if (zoomed) ev.stopPropagation();
    if (zoomed || pointers.current.size === 2) (ev.currentTarget as Element).setPointerCapture?.(ev.pointerId);
  };
  const move = (ev: RPointerEvent) => {
    const p = pointers.current.get(ev.pointerId);
    if (!p) return;
    const dx = ev.clientX - p.x, dy = ev.clientY - p.y;
    pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinch.current && pointers.current.size === 2) {
      ev.stopPropagation();
      const [a, b] = [...pointers.current.values()];
      const pc = pinch.current;
      setV(zoomAt(pc.v.s * (Math.hypot(a.x - b.x, a.y - b.y) / pc.d), pc.cx, pc.cy, pc.v));
    } else if (zoomed) {
      ev.stopPropagation();
      setV((cur) => ({ ...cur, x: cur.x + dx, y: cur.y + dy }));
    }
  };
  const up = (ev: RPointerEvent) => {
    pointers.current.delete(ev.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const step = (f: number) => setV((cur) => zoomAt(cur.s * f, 0, 0, cur));

  return (
    <>
      <div ref={box} className={cn('absolute inset-0 touch-none overflow-hidden select-none', zoomed ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in')}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onDoubleClick={(ev) => toggle(ev.clientX, ev.clientY)}>
        <img src={url} alt={alt} draggable={false}
          className="absolute inset-0 m-auto max-h-full max-w-full object-contain transition-transform duration-75 ease-out will-change-transform"
          style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.s})` }} />
      </div>
      {controls && (
        <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/55 p-1 text-white backdrop-blur">
          <IconButton label={t('Zoom out')} size="icon-sm" className={viewerDark} disabled={!zoomed} onClick={() => step(1 / 1.5)}><ZoomOut /></IconButton>
          <button type="button" className="min-w-14 rounded-full px-2 text-sm tabular-nums text-white/85 hover:text-white" onClick={() => setV({ s: 1, x: 0, y: 0 })} title={t('Fit to screen')}>{Math.round(v.s * 100)}%</button>
          <IconButton label={t('Zoom in')} size="icon-sm" className={viewerDark} disabled={v.s >= MAX_ZOOM} onClick={() => step(1.5)}><ZoomIn /></IconButton>
        </div>
      )}
    </>
  );
}
