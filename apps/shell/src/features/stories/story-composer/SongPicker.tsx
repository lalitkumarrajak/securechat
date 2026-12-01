import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { HardDrive, Music2, Search } from 'lucide-react';
import { Spinner } from '@sanga/ui/button';
import { Dialog } from '@sanga/ui/dialog';
import { Input } from '@sanga/ui/input';
import { decodeSong, librarySong, librarySongs, songTitle, type LibrarySong, type Song } from '../../../lib/songs';
import { SongRow } from './SongRow';
import { SongTrim } from './SongTrim';
import { DriveSongs } from './DriveSongs';
import { t } from '@sanga/i18n';

/** Add a song to a story, from Drive: Sanga Songs (the library everyone shares, in Sanga's Drive) or the
 *  songs in your own Drive. Hear it, then choose which part of it to use. */
export function SongPicker({ onPick, onClose }: { onPick: (song: Song) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [songs, setSongs] = useState<LibrarySong[] | null>(null);
  const [err, setErr] = useState('');
  const [playing, setPlaying] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null); // a song being fetched
  const [view, setView] = useState<'library' | 'drive'>('library');
  const [trim, setTrim] = useState<{ song: AudioBuffer; title: string; artist: string; from: 'library' | 'drive' } | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const files = useRef(new Map<string, { blob: Blob; url: string }>()); // songs already fetched

  useEffect(() => {
    let live = true;
    librarySongs().then((r) => live && setSongs(r), (e) => live && setErr((e as Error).message));
    const urls = files.current;
    return () => { live = false; for (const f of urls.values()) URL.revokeObjectURL(f.url); };
  }, []);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (songs ?? []).filter((x) => !s || x.title.toLowerCase().includes(s) || x.artist.toLowerCase().includes(s));
  }, [songs, q]);

  const stop = () => { audio.current?.pause(); audio.current = null; setPlaying(null); };
  useEffect(() => stop, []);

  /** The song's file (fetched once). */
  const fileOf = async (s: LibrarySong) => {
    let f = files.current.get(s.id);
    if (!f) {
      setLoading(s.id);
      try { const blob = await librarySong(s.id); f = { blob, url: URL.createObjectURL(blob) }; files.current.set(s.id, f); }
      finally { setLoading(null); }
    }
    return f;
  };

  const preview = async (s: LibrarySong) => {
    if (playing === s.id) return stop();
    stop();
    try {
      const a = new Audio((await fileOf(s)).url);
      a.onended = () => setPlaying(null);
      audio.current = a;
      await a.play();
      setPlaying(s.id);
    } catch (e) { toast.error((e as Error).message || t('That song can’t be played')); }
  };

  const choose = async (s: LibrarySong) => {
    stop();
    try {
      const { blob } = await fileOf(s);
      setLoading(s.id);
      setTrim({ song: await decodeSong(blob), title: s.title, artist: s.artist, from: 'library' });
    } catch (e) { toast.error((e as Error).message); }
    finally { setLoading(null); }
  };

  const fromDrive = async (f: File) => {
    try { setTrim({ song: await decodeSong(f), title: songTitle(f.name), artist: '', from: 'drive' }); }
    catch (e) { toast.error((e as Error).message); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && (stop(), onClose())} title={trim ? t('Choose the part') : view === 'drive' ? t('Songs in your Drive') : t('Add a song')}
      description={trim || view === 'drive' ? undefined : t('Pick a song from Sanga Songs, then choose the part you like.')}>
      {trim ? <SongTrim song={trim.song} title={trim.title} artist={trim.artist} onPick={(s) => { stop(); onPick(s); }} onBack={() => { setView(trim.from); setTrim(null); }} />
      : view === 'drive' ? <DriveSongs onOpen={(f) => void fromDrive(f)} onBack={() => setView('library')} />
      : <>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search songs or artists')} aria-label={t('Search songs')} className="pl-10" autoFocus />
      </div>

      <div className="mt-3 min-h-40">
        {err ? <p className="py-10 text-center text-sm text-muted">{err}</p> // i18n-ok
          : !songs ? <div className="grid place-items-center py-10"><Spinner /></div>
          : !songs.length ? (
            <div className="py-8 text-center text-sm text-muted">
              <Music2 className="mx-auto mb-2 size-8" />{t('No songs in Sanga Songs yet.')}
            </div>
          )
          : !shown.length ? <p className="py-10 text-center text-sm text-muted">{t('No songs found.')}</p>
          : (
            <ul className="-mx-1 max-h-[45dvh] overflow-y-auto" aria-label={t('Sanga Songs')}>
              {shown.map((s) => (
                <SongRow key={s.id} song={{ ...s, src: '' }} playing={playing === s.id} busy={loading === s.id}
                  onPlay={() => void preview(s)} onPick={() => void choose(s)} />
              ))}
            </ul>
          )}
      </div>

      <button onClick={() => { stop(); setView('drive'); }}
        className="mt-3 flex w-full items-center gap-3 rounded-xl border border-line p-3 text-left hover:bg-hover">
        <HardDrive className="size-6 text-muted" />
        <span>
          <span className="block font-medium">{t('From my Drive')}</span>
          <span className="block text-sm text-muted">{t('Search the songs you keep in Drive, and pick the part you like.')}</span>
        </span>
      </button>
      </>}
    </Dialog>
  );
}
