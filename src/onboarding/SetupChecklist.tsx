import { useContext, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBandStore } from '../store/bandStore';
import { useSessionStore } from '../store/sessionStore';
import { useSongStore } from '../store/songStore';
import { toast } from '../store/dialogStore';
import { useSongLoader } from '../components/song-select/SongList';
import { useOnboardingStore } from './onboardingStore';
import { HelpIcon } from './HelpIcon';
import { SetupActionsContext } from './setupActions';
import { useSetupStore, writeSetupState } from './setupStore';
import { SETUP_ORDER, useSetupProgress, type SetupProgress, type SetupStepId } from './useSetupProgress';

const STEPS: Record<SetupStepId, { title: string; why: string }> = {
  song: { title: 'Add your first song', why: 'Upload its stems, one audio file per part.' },
  tapmap: { title: 'Tap a beat map', why: 'Tap along once so loops, the count-in and chords land on the beat.' },
  charts: { title: 'Add chords and lyrics', why: 'They scroll with the music while the band plays along.' },
  setlist: { title: 'Build a setlist', why: 'Put songs in show order so the band can practice the set.' },
  invite: { title: 'Invite your band', why: 'Send a link. Members can practice as soon as they join.' },
};

const primary =
  'inline-flex items-center justify-center rounded-lg px-3 py-1.5 text-sm font-medium bg-blue-600 hover:bg-blue-500 text-accent-ink transition-colors';
const quiet =
  'inline-flex items-center justify-center rounded-lg px-3 py-1.5 text-sm text-gray-200 bg-gray-800 hover:bg-gray-700 transition-colors';
const ghost = 'rounded px-2 py-1 text-sm text-gray-400 hover:text-gray-200 transition-colors';

const PANEL = 'w-full rounded-xl border border-gray-700 bg-gray-900 p-4 text-left shadow-[0_12px_32px_rgba(0,0,0,0.45)]';

/**
 * The owner's setup checklist, opened from the header's Setup pill. Each step
 * opens the real screen for it and ticks itself off from the band's data, in
 * any order.
 */
export function SetupChecklist() {
  const progress = useSetupProgress();
  const name = useBandStore((s) => s.currentBand?.name);
  const bandName = name ?? 'your band';
  const titleId = useId();

  if (!progress.next) return <ReadyState bandName={bandName} />;

  return (
    <section aria-labelledby={titleId} className={PANEL}>
      <header className="flex items-baseline justify-between gap-3">
        <h2 id={titleId} className="text-base font-semibold text-gray-100 truncate">
          Set up {bandName}
        </h2>
        <span className="shrink-0 text-sm text-gray-400 tabular-nums">
          {progress.doneCount} of {SETUP_ORDER.length}
        </span>
      </header>
      {/* The welcome, until the first step is done. */}
      {progress.doneCount === 0 && (
        <p className="mt-1 text-sm text-gray-300 text-pretty">
          {name ? `${name}’s` : 'Your band’s'} practice portal is live! Follow these steps to get your portal set up and
          get to practicing.
        </p>
      )}
      <ProgressRail progress={progress} />
      <ol className="mt-2">
        {SETUP_ORDER.map((id, i) => (
          <StepRow key={id} id={id} n={i + 1} progress={progress} />
        ))}
      </ol>
      <DismissButton />
    </section>
  );
}

/** One segment per step, filled as it's done: how far along, at a glance. */
function ProgressRail({ progress }: { progress: SetupProgress }) {
  return (
    <div className="mt-3 flex gap-1" aria-hidden>
      {SETUP_ORDER.map((id) => (
        <span
          key={id}
          className={`h-1 flex-1 rounded-full transition-colors duration-300 ${progress.done[id] ? 'bg-blue-500' : 'bg-gray-700'}`}
        />
      ))}
    </div>
  );
}

function StepRow({ id, n, progress }: { id: SetupStepId; n: number; progress: SetupProgress }) {
  const done = progress.done[id];
  const isNext = progress.next === id;
  // The beat map and the charts belong to a song.
  const locked = (id === 'tapmap' || id === 'charts') && !progress.hasSong;
  const step = STEPS[id];

  return (
    <li className="flex items-start gap-3 border-t border-gray-800 py-3 first:border-t-0">
      <StepMarker n={n} done={done} />
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-medium ${done ? 'text-gray-400' : 'text-gray-100'}`}>{step.title}</p>
        {!done && <p className="mt-0.5 text-sm text-gray-400">{locked ? 'Add a song first.' : step.why}</p>}
        {id === 'charts' && !locked && (progress.hasChords || progress.hasLyrics) && !done && (
          <p className="mt-1 flex gap-3 text-xs text-gray-400">
            <PartTick label="Chords" done={progress.hasChords} />
            <PartTick label="Lyrics" done={progress.hasLyrics} />
          </p>
        )}
      </div>
      {!done && !locked && (
        <div className="shrink-0 flex flex-col gap-1.5 self-center sm:flex-row">
          <StepActions id={id} isNext={isNext} progress={progress} />
        </div>
      )}
    </li>
  );
}

function StepMarker({ n, done }: { n: number; done: boolean }) {
  // Pops only as it's ticked, not every time the list opens.
  const [doneAtMount] = useState(done);
  return done ? (
    <span
      className={`mt-px size-6 shrink-0 rounded-full bg-blue-600 text-accent-ink flex items-center justify-center ${
        doneAtMount ? '' : 'motion-safe:animate-pop'
      }`}
    >
      <Check className="size-3.5" />
      <span className="sr-only">Done:</span>
    </span>
  ) : (
    <span className="mt-px size-6 shrink-0 rounded-full border border-gray-600 text-xs text-gray-300 tabular-nums flex items-center justify-center">
      {n}
    </span>
  );
}

function PartTick({ label, done }: { label: string; done: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1 ${done ? 'text-gray-200' : ''}`}>
      {done ? <Check className="size-3 text-blue-400" /> : <span className="size-3 rounded-full border border-gray-600" aria-hidden />}
      {label}
      <span className="sr-only">{done ? ' added' : ' not yet'}</span>
    </span>
  );
}

function StepActions({ id, isNext, progress }: { id: SetupStepId; isNext: boolean; progress: SetupProgress }) {
  const bandRoute = useBandStore((s) => s.currentBand?.route);
  const actions = useContext(SetupActionsContext);
  const request = useSetupStore((s) => s.request);
  const closeChecklist = useSetupStore((s) => s.closeChecklist);
  const cls = isNext ? primary : quiet;

  switch (id) {
    case 'song':
      return (
        <Link to={`/${bandRoute}/admin/add-song`} onClick={closeChecklist} className={cls}>
          Add song
        </Link>
      );
    case 'tapmap':
      return (
        <button type="button" className={cls} onClick={() => request('tapmap')}>
          Tap it
        </button>
      );
    case 'charts':
      // Whichever is still missing leads; both stay reachable.
      return (
        <>
          {!progress.hasChords && (
            <button type="button" className={cls} onClick={() => request('chords')}>
              Chords
            </button>
          )}
          {!progress.hasLyrics && (
            <button type="button" className={progress.hasChords ? cls : quiet} onClick={() => request('lyrics')}>
              Lyrics
            </button>
          )}
        </>
      );
    case 'setlist':
      return actions ? (
        <button type="button" className={cls} onClick={() => { closeChecklist(); actions.onAddSetlist(); }}>
          New setlist
        </button>
      ) : null;
    case 'invite':
      return actions ? (
        <button type="button" className={cls} onClick={() => { closeChecklist(); actions.onInvite(); }}>
          Invite
        </button>
      ) : null;
  }
}

function DismissButton() {
  const bandId = useBandStore((s) => s.currentBand?.id);
  const userId = useSessionStore((s) => s.user?.id);
  const closeChecklist = useSetupStore((s) => s.closeChecklist);
  return (
    <div className="mt-2 flex justify-end">
      <button
        type="button"
        className={ghost}
        onClick={() => {
          if (!bandId || !userId) return;
          closeChecklist();
          writeSetupState(userId, bandId, 'dismissed');
          toast(
            <>
              Setup is put away. Find it again under{' '}
              <HelpIcon className="inline-block size-4 align-[-0.2em]" />
              <span className="sr-only">Help</span> in the header.
            </>,
          );
        }}
      >
        I’ll explore on my own
      </button>
    </div>
  );
}

/** Every step done: one quiet moment, the player tour, and away. */
function ReadyState({ bandName }: { bandName: string }) {
  const bandId = useBandStore((s) => s.currentBand?.id);
  const userId = useSessionStore((s) => s.user?.id);
  const startTour = useOnboardingStore((s) => s.startTour);
  const closeChecklist = useSetupStore((s) => s.closeChecklist);
  const { handleSelect } = useSongLoader();
  const [starting, setStarting] = useState(false);
  const titleId = useId();

  const finish = () => {
    closeChecklist();
    if (bandId && userId) writeSetupState(userId, bandId, 'done');
  };

  const takeTour = async () => {
    setStarting(true);
    // The tour is about playing a song, so one has to be open.
    const { selectedSong, manifest } = useSongStore.getState();
    if (!selectedSong && manifest?.songs[0]) await handleSelect(manifest.songs[0]);
    finish();
    // A beat for the player to settle into its layout first, as the tour's own start does.
    window.setTimeout(startTour, 600);
  };

  return (
    <section
      aria-labelledby={titleId}
      className={`${PANEL} motion-safe:animate-ready-in`}
    >
      <div className="flex items-center gap-3">
        <span className="size-8 shrink-0 rounded-full bg-blue-600 text-accent-ink flex items-center justify-center motion-safe:animate-pop">
          <Check className="size-4" />
        </span>
        <h2 id={titleId} className="text-base font-semibold text-gray-100">
          {bandName} is ready to practice
        </h2>
      </div>
      <p className="mt-2 text-sm text-gray-400">
        Songs, beat map, charts, a setlist and your band are all in. The player tour shows the rest in a minute.
      </p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" className={ghost} onClick={finish}>
          Done
        </button>
        <button type="button" className={primary} onClick={takeTour} disabled={starting}>
          {starting ? 'Opening a song…' : 'Take the player tour'}
        </button>
      </div>
    </section>
  );
}

function Check({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}
