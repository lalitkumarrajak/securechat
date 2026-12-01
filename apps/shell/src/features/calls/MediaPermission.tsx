// The camera or microphone was blocked when calling or answering. First it asks ("Allow camera and
// microphone?"); tapping Allow brings up the browser's own question, and the call goes on once it's
// allowed. If the browser won't ask any more (blocked before), it says where to turn it on, and
// carries on by itself as soon as it's allowed there.
import { useEffect, useState } from 'react';
import { Camera, Mic, Settings } from 'lucide-react';
import { Button } from '@sanga/ui/button';
import { Dialog } from '@sanga/ui/dialog';
import { t } from '@sanga/i18n';
import { decline, useCall } from '../../lib/calls';

type Mode = 'ask' | 'asking' | 'settings';
const platform = () => {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
};

/** What the browser says about each permission now ('granted', 'denied', 'prompt'), where it can say. */
async function states(video: boolean) {
  const q = async (name: string) => {
    try { return (await navigator.permissions.query({ name } as unknown as PermissionDescriptor)); } catch { return null; }
  };
  return Promise.all([q('microphone'), video ? q('camera') : Promise.resolve(null)]);
}

export function MediaPermission() {
  const blocked = useCall((s) => s.blocked);
  const [mode, setMode] = useState<Mode>('ask');

  // Already blocked in the browser: it won't ask again, so go straight to where to turn it on.
  // Once it's turned on there (or anywhere), carry on with the call.
  useEffect(() => {
    if (!blocked) return;
    setMode('ask');
    let gone = false;
    const watched: PermissionStatus[] = [];
    void states(blocked.video).then((list) => {
      if (gone) return;
      const ps = list.filter((p): p is PermissionStatus => !!p);
      if (ps.some((p) => p.state === 'denied')) setMode('settings');
      for (const p of ps) {
        watched.push(p);
        p.onchange = () => { if (!gone && ps.every((x) => x.state === 'granted')) done(); };
      }
    });
    return () => { gone = true; for (const p of watched) p.onchange = null; };
  }, [blocked]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!blocked) return null;
  const { video, incoming } = blocked;

  function done() {
    const b = useCall.getState().blocked;
    useCall.setState({ blocked: null });
    b?.retry();
  }
  function close() {
    useCall.setState({ blocked: null });
    if (incoming) decline();
  }
  /** Ask the browser (this has to happen right in the tap). */
  async function allow() {
    setMode('asking');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true, video });
      s.getTracks().forEach((tr) => tr.stop());
      done();
    } catch (e) {
      const name = (e as Error).name;
      setMode(name === 'NotAllowedError' || name === 'SecurityError' ? 'settings' : 'ask');
    }
  }

  const what = video ? t('camera and microphone') : t('microphone');
  const p = platform();
  const steps = p === 'ios'
    ? [t('Open the iPhone Settings app'), t('Go to Safari (or the browser you use) → Camera / Microphone'), t('Choose Allow, then come back here')]
    : p === 'android'
      ? [t('Tap the lock icon next to the address (in the Sanga app: ⋮ → Settings → Site settings)'), t('Tap Permissions, then Camera and Microphone'), t('Choose Allow, then come back here')]
      : [t('Click the lock or camera icon at the left of the address bar'), t('Turn on Camera and Microphone for Sanga'), t('Come back here')];

  return (
    <Dialog open onOpenChange={(o) => !o && close()} className="z-[70]"
      title={mode === 'settings' ? t('Turn on your {what}', { what }) : t('Allow your {what}?', { what })}
      description={mode === 'settings'
        ? t('Your browser has blocked it for Sanga, so it can’t ask again. Turn it on in settings:')
        : video ? t('Sanga needs your camera and microphone for video calls. Your browser will ask next: tap Allow.') : t('Sanga needs your microphone for calls. Your browser will ask next: tap Allow.')}>
      <div className="mb-5 flex justify-center gap-3" aria-hidden>
        <span className="grid size-14 place-items-center rounded-2xl bg-accent/15 text-accent"><Mic className="size-7" /></span>
        {video && <span className="grid size-14 place-items-center rounded-2xl bg-accent/15 text-accent"><Camera className="size-7" /></span>}
        {mode === 'settings' && <span className="grid size-14 place-items-center rounded-2xl bg-panel-2 text-muted"><Settings className="size-7" /></span>}
      </div>
      {mode === 'settings' && (
        <ol className="mb-5 list-decimal space-y-2 pl-5 text-sm">
          {steps.map((s) => <li key={s}>{s}</li>)}
        </ol>
      )}
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={close}>{incoming ? t('Decline') : t('Not now')}</Button>
        <Button className="flex-1" loading={mode === 'asking'} onClick={() => void allow()}>{mode === 'settings' ? t('Try again') : t('Allow')}</Button>
      </div>
    </Dialog>
  );
}
