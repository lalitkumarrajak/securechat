// A document sent in a chat, opened full screen: PDFs page by page, photos sent as files, both zoomable.
import { useMemo } from 'react';
import { FullScreen, PdfView, ZoomImage } from '@sanga/ui/viewer';
import { dataUrlBlob, downloadDataUrl, fmtSize } from '../../lib/files';
import { setChatUi, useChatUi } from './chatUi';

export function DocViewer() {
  const doc = useChatUi((s) => s.doc);
  const blob = useMemo(() => (doc && !doc.mime.startsWith('image/') ? dataUrlBlob(doc.src) : null), [doc]);
  return (
    <FullScreen open={!!doc} onClose={() => setChatUi({ doc: null })} title={doc?.name ?? ''} subtitle={doc ? fmtSize(doc.size) : undefined}
      onDownload={doc ? () => downloadDataUrl(doc.src, doc.name) : undefined}>
      {doc && (blob ? <PdfView blob={blob} /> : <ZoomImage url={doc.src} alt={doc.name} />)}
    </FullScreen>
  );
}
