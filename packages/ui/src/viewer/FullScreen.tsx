// A photo or document over everything, on black, with a close button (and Download, when given).
import * as D from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import { Download, X } from 'lucide-react';
import { t } from '@sanga/i18n';
import { IconButton } from '../button';
import { viewerDark } from './ZoomImage';

export function FullScreen({ open, onClose, title, subtitle, onDownload, children }: {
  open: boolean; onClose: () => void; title: string; subtitle?: string; onDownload?: () => void; children: ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black animate-fade-in" />
        <D.Content className="fixed inset-0 z-50 flex flex-col bg-[#0b0d10] text-white outline-none" aria-describedby={undefined}>
          <header className="flex h-14 shrink-0 items-center gap-2 px-2 pt-[env(safe-area-inset-top)]">
            <D.Close asChild><IconButton label={t('Close')} className={viewerDark}><X /></IconButton></D.Close>
            <div className="min-w-0 flex-1">
              <D.Title className="truncate font-medium">{title}</D.Title>
              {subtitle && <p className="truncate text-xs text-white/55">{subtitle}</p>}
            </div>
            {onDownload && <IconButton label={t('Download')} className={viewerDark} onClick={onDownload}><Download /></IconButton>}
          </header>
          <div className="relative min-h-0 flex-1">{open && children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
