import * as D from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { ZoomImage } from '@sanga/ui/viewer';
import { setChatUi, useChatUi } from './chatUi';
import { t } from '@sanga/i18n';

/** Full-screen photo (profile photos, a file's preview): pinch, double tap or the wheel to zoom. Rendered once, in the Shell. */
export function PhotoViewer() {
  const src = useChatUi((s) => s.viewer);
  return (
    <D.Root open={!!src} onOpenChange={(o) => !o && setChatUi({ viewer: null })}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/90 animate-fade-in" />
        <D.Content className="fixed inset-0 z-50 outline-none">
          <D.Title className="sr-only">{t('Photo')}</D.Title>
          <D.Description className="sr-only">{t('Full-size photo')}</D.Description>
          {src && <ZoomImage key={src} url={src} alt="" />}
          <D.Close className="absolute top-4 right-4 z-10 grid size-10 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25" aria-label={t('Close')}>
            <X className="size-5" />
          </D.Close>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
