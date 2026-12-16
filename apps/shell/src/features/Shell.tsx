import { lazy, Suspense, useEffect, useState } from 'react';
import { handleInvite } from '../lib/invite';
import { chatSynced } from '../lib/engine';
import { DiaryPage } from './notes/DiaryPage';
import { CalendarPage } from './calendar/CalendarPage';
import { SplitPage } from './split/SplitPage';
import { AccountsPage } from './accounts/AccountsPage';
import { PasswordsPage } from './passwords/PasswordsPage';
import { DrivePage } from './drive/DrivePage';
import { StoragePage } from './admin/StoragePage';
import { ActivityPage } from './admin/ActivityPage';
import { ProfilePage } from './profile/ProfilePage';
import { useApp } from '../state/app';
import { MorePage } from './nav/MorePage';
import { GamesSkeleton } from './games/GamesSkeleton';
import { Overlays } from './shell/Overlays';
import { Shell } from './shell/Shell';
import { ShareSheet } from './share/ShareSheet';

const GamesHub = lazy(() => import('./games/GamesHub').then((m) => ({ default: m.GamesHub })));

/** Signed in: Chat (Chats and Stories) or Games, with everything that can open over any of them. */
export function Main() {
  const section = useApp((s) => s.section);
  useEffect(() => { handleInvite(); }, []); // opened from someone's invite link
  const [sharing, setSharing] = useState(takeShare); // opened by Share → Sanga
  usePrefetch();
  useKeyboardHeight();
  return (
    <>
      {section === 'chat' && <Shell />}
      {section === 'diary' && <DiaryPage />}
      {section === 'calendar' && <CalendarPage />}
      {section === 'split' && <SplitPage />}
      {section === 'accounts' && <AccountsPage />}
      {section === 'passwords' && <PasswordsPage />}
      {section === 'drive' && <DrivePage />}
      {section === 'storage' && <StoragePage />}
      {section === 'activity' && <ActivityPage />}
      {section === 'profile' && <ProfilePage />}
      {section === 'more' && <MorePage />}
      {section === 'games' && <Suspense fallback={<GamesSkeleton />}><GamesHub /></Suspense>}
      <Overlays />
      {sharing && <ShareSheet onDone={() => setSharing(false)} />}
    </>
  );
}

// Share → Sanga with a receipt, a photo, a PDF or a message: the service worker kept it and opened
// /?share=1. The share sheet asks where it goes; the address goes back to plain.
function takeShare() {
  if (new URLSearchParams(location.search).get('share') !== '1') return false;
  history.replaceState(null, '', location.pathname + location.hash);
  return true;
}

// Nothing is downloaded ahead of use: Settings, Friends, Stories, Games and the other apps load when
// you open them. Only apps you've already used and that work in the background (the calendar's
// reminders) start once Sanga has settled; nothing is downloaded for the others.
function usePrefetch() {
  useEffect(() => {
    // Once Chat has caught up (and a little after), so it never competes with the messages.
    let bg = 0, gone = false;
    void chatSynced().then(() => { if (!gone) bg = window.setTimeout(() => void import('../lib/apps').then((m) => m.runBackgrounds()), 3000); });
    return () => { gone = true; clearTimeout(bg); };
  }, []);
}

// iPhones don't shrink the page when the keyboard opens (Android does, see index.html); they slide
// the page up instead, hiding the header and the newest messages. Size the app to the part of the
// screen above the keyboard, so the chat shrinks like it does on Android.
function useKeyboardHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => {
      if (vv.scale > 1.05) return; // zoomed in with two fingers: leave the page alone
      document.documentElement.style.setProperty('--app-h', `${vv.height}px`);
      if (window.scrollY) window.scrollTo(0, 0);
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); document.documentElement.style.removeProperty('--app-h'); };
  }, []);
}
