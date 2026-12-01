import { t } from '@sanga/i18n';
import { useEffect, useState } from 'react';
import { FileText, ZoomIn } from 'lucide-react';
import { Spinner } from '@sanga/ui/button';
import { FullScreen, PdfView, ZoomImage } from '@sanga/ui/viewer';
import { billBlob } from './bills';
import { loadBill } from './store';

/** A bill, opened from its sealed copy when it's looked at. Tapped, it opens full screen, where it zooms. */
export function BillView({ gid, id }: { gid: string; id: string }) {
  const [state, setState] = useState<{ url: string; blob: Blob; pdf: boolean } | 'loading' | 'error'>('loading');
  const [big, setBig] = useState(false);
  useEffect(() => {
    let url = '';
    let live = true;
    loadBill(gid, id).then((b) => {
      const blob = billBlob(b);
      url = URL.createObjectURL(blob);
      if (live) setState({ url, blob, pdf: b.mime === 'application/pdf' });
    }).catch(() => live && setState('error'));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [gid, id]);

  if (state === 'loading') return <div className="grid h-32 place-items-center"><Spinner className="size-5 text-accent" /></div>;
  if (state === 'error') return <p className="rounded-xl bg-panel-2 p-4 text-sm text-muted">{t('The bill can’t be opened right now. Check your connection and try again.')}</p>;
  const save = () => { const a = document.createElement('a'); a.href = state.url; a.download = state.pdf ? 'bill.pdf' : 'bill.jpg'; a.click(); };
  return (
    <>
      {state.pdf
        ? <button type="button" onClick={() => setBig(true)} className="flex w-full items-center gap-2 rounded-xl border border-line p-3 text-sm font-medium text-accent"><FileText className="size-5" />{t('Open the PDF bill')}</button>
        : (
          <button type="button" onClick={() => setBig(true)} className="relative block w-full" aria-label={t('Bill')}>
            <img src={state.url} alt={t('Bill')} className="max-h-80 w-full rounded-xl border border-line object-contain" />
            <span className="absolute right-2 bottom-2 grid size-8 place-items-center rounded-full bg-black/55 text-white" aria-hidden><ZoomIn className="size-4" /></span>
          </button>
        )}
      <FullScreen open={big} onClose={() => setBig(false)} title={t('Bill')} onDownload={save}>
        {state.pdf ? <PdfView blob={state.blob} /> : <ZoomImage url={state.url} alt={t('Bill')} />}
      </FullScreen>
    </>
  );
}
