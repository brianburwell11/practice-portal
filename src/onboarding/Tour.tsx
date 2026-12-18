import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { withKeys } from '../components/ui/Kbd';
import { usePhonePanelStore, type PhonePanel } from '../store/phonePanelStore';
import { useSongStore } from '../store/songStore';
import { firstVisible, isShown, isTyping, useOnboardingStore } from './onboardingStore';

interface StepView {
  title: string;
  body: string;
  /** A short list under the body: what each of several buttons is for. */
  points?: { name: string; what: string }[];
}

/**
 * Where a step points: every visible element tagged `data-tour="<tour>"`,
 * spotlit together. With `opens`, the step opens that phone panel and
 * spotlights `spot` in it instead (saying `view` there), putting it away
 * again after; until the panel has drawn, or if it never does, the button.
 */
interface Target {
  tour: string;
  view: (touch: boolean) => StepView;
  opens?: { panel: PhonePanel; spot: string; view: (touch: boolean) => StepView };
}

/** A tour step: the first of its targets that's on the page, and what to say about it. */
interface Step {
  targets: Target[];
}

/**
 * The stops, in the order a first practice goes: load a song or setlist,
 * find the hard part, play, loop it, (on phones) jump around and read along,
 * slow it down, hear your own part, and where help lives. A step whose
 * controls aren't on the page (the phone buttons on a computer, the mixer
 * closed on a phone) is left out, or uses the phone's own target.
 */
const STEPS: Step[] = [
  {
    targets: [{
      tour: 'pick',
      // A link that opened a song has already done the loading: say how to switch instead.
      view: () => (useSongStore.getState().selectedSong
        ? {
          title: 'Switch songs or setlists',
          body: 'Your song is loaded and ready. Pick another one from this menu, or load a setlist from the setlist menu to practice a set in order.',
        }
        : {
          title: 'Load a song or a setlist',
          body: 'Pick any song from this menu. To practice a set in order, load a setlist from the setlist menu instead.',
        }),
    }, {
      tour: 'setlist-title',
      view: () => ({
        title: 'Songs and setlists',
        body: 'Tap a song in the list to play it. Tap this title to switch to a setlist, or back to all songs.',
      }),
    }, {
      tour: 'phone-songs',
      view: () => ({
        title: 'Songs and setlists',
        body: 'Tap Songs to choose another song or setlist. Your lyrics and chords stay put.',
      }),
      opens: {
        panel: 'songs',
        spot: '[data-tour="setlist-title"]',
        view: () => ({
          title: 'Songs and setlists',
          body: 'Tap a song to play it. Tap this title to switch to a setlist, or back to all songs. Your lyrics and chords stay put underneath.',
        }),
      },
    }],
  },
  {
    targets: [{
      tour: 'waveform',
      view: (touch) => ({
        title: 'The whole song',
        body: touch
          ? 'Tap anywhere to jump there. To loop over a difficult passage, press and hold, then drag over it in the timeline.'
          : 'Click anywhere to jump there. To loop over a difficult passage, click and drag over it in the timeline.',
      }),
    }],
  },
  {
    targets: [{
      tour: 'play',
      view: (touch) => ({
        title: 'Play and pause',
        body: touch
          ? 'Tap to play or pause. Press and hold to stop and go back to the start.'
          : 'Click to play or pause, or press {Space}. The square button beside it stops and goes back to the start.',
      }),
    }],
  },
  {
    targets: [{
      tour: 'loop',
      view: (touch) => ({
        title: 'Loop a passage',
        body: touch
          ? 'Tap where the loop should start, then tap again where it should end. Tap to turn it off and on, press and hold to clear it.'
          : 'Click where the loop should start, then click again where it should end. Click to turn it off and on, {Shift} + click to clear it.',
      }),
    }],
  },
  {
    targets: [{
      tour: 'phone-position',
      view: () => ({
        title: 'Jump to a spot',
        body: 'Tap here to go to a time, a measure or a section of the song.',
      }),
      opens: {
        panel: 'jump',
        spot: '[role="dialog"][aria-label="Jump to a spot"]',
        view: () => ({
          title: 'Jump to a spot',
          body: 'Type a time or a measure, or tap a section to go straight there. The music keeps playing.',
        }),
      },
    }],
  },
  {
    targets: [{
      tour: 'phone-reading',
      view: () => {
        // Each shows only when the song has it.
        const has = (label: string) => !!firstVisible(`[data-tour="phone-reading"][aria-label="${label}"]`);
        const points = [
          has('Chords') && { name: 'Chords', what: 'the whole chart, in place of the song list' },
          has('Lyrics') && { name: 'Lyrics', what: 'in place of the song list' },
          has('Sheet music') && { name: 'Sheet music', what: 'full screen' },
        ].filter((p): p is { name: string; what: string } => !!p);
        return points.length > 0
          ? { title: 'Read along', body: 'Change songs from the Songs button at the top, or tap again to go back to the list.', points }
          : { title: 'Read along', body: 'This opens the song’s chart in a new tab.' };
      },
    }],
  },
  {
    targets: [{
      tour: 'speed',
      view: () => ({
        title: 'Slow it down',
        body: 'Speed goes as low as 25% and the song stays in key, so a fast part can be learned slowly. Double-click a slider to reset it.',
      }),
    }, {
      tour: 'phone-speed',
      view: () => ({
        title: 'Slow it down',
        body: 'Tap here to slow the song down, and it stays in key. The button stays lit until you’re back at 100%.',
      }),
      opens: {
        panel: 'speed',
        spot: 'section[aria-label="Speed"]',
        view: () => ({
          title: 'Slow it down',
          body: 'Drag the slider, or tap the minus and plus buttons to change it by 1%. It goes as low as 25% and the song stays in key, so a fast part can be learned slowly.',
        }),
      },
    }],
  },
  {
    targets: [{
      tour: 'mixer',
      view: (touch) => ({
        title: 'Hear your part',
        body: `Every stem has its own mixing controls. {S} solos a stem so you hear just it, {M} mutes it so you can play it yourself. ${
          touch ? 'Slide Vol' : 'Drag a fader'
        } to set its level.`,
      }),
    }, {
      tour: 'phone-mixer',
      view: () => ({
        title: 'Hear your part',
        body: 'Tap here to open the mixer, where every part has its own level.',
      }),
      opens: {
        panel: 'mixer',
        // The whole song's volume and the first part: the rest work the same.
        spot: '[role="dialog"] [data-tour="mixer"] > :nth-child(-n+2)',
        view: () => ({
          title: 'Hear your part',
          body: 'The volume of the whole song is at the top, then a row for every part. {S} solos a part so you hear just it, {M} mutes it so you can play it yourself. Slide Vol to set its level.',
        }),
      },
    }],
  },
  {
    targets: [{
      tour: 'help',
      view: (touch) => ({
        title: 'Help is always here',
        body: touch
          ? 'Tap {?} any time to take this tour again or open the Help guides.'
          : 'Press {?} any time to label every control, take this tour again, or see the keyboard shortcuts.',
      }),
    }, {
      tour: 'phone-menu',
      view: () => ({
        title: 'Everything else is in here',
        body: 'Tap here for your other bands, songs kept offline, your account and Help.',
      }),
      opens: {
        panel: 'menu',
        spot: '[data-tour="phone-help"]',
        view: () => ({
          title: 'Everything else is in here',
          body: 'Your other bands, songs kept offline and your account. Tap Help any time to take this tour again or open the Help guides.',
        }),
      },
    }],
  },
];

/** Where the spotlight is, and whether that's inside the step's opened panel. */
interface Spot {
  rect: DOMRect;
  opened: boolean;
  target: Target;
}

const shownAll = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => isShown(el, false));

/** The step's first target that's on the page. */
function pick(step: Step): Target | null {
  return step.targets.find((t) => shownAll(`[data-tour="${t.tour}"]`).length > 0) ?? null;
}

/** What to spotlight for `target` now: the spot in its opened panel once that's drawn, else its button. */
function locate(target: Target): { els: HTMLElement[]; opened: boolean } {
  const spot = target.opens ? shownAll(target.opens.spot) : [];
  return spot.length ? { els: spot, opened: true } : { els: shownAll(`[data-tour="${target.tour}"]`), opened: false };
}

/** The box around all of `els`. */
function unionRect(els: HTMLElement[]): DOMRect {
  const rs = els.map((el) => el.getBoundingClientRect());
  const l = Math.min(...rs.map((r) => r.left));
  const t = Math.min(...rs.map((r) => r.top));
  const r = Math.max(...rs.map((x) => x.right));
  const b = Math.max(...rs.map((x) => x.bottom));
  return new DOMRect(l, t, r - l, b - t);
}

export function Tour() {
  const open = useOnboardingStore((s) => s.tourOpen);
  return open ? <TourRun /> : null;
}

/** Room around the spotlit control, and the card's distance from it and from the screen's edges. */
const PAD = 6;
const GAP = 12;
const EDGE = 16;

function TourRun() {
  const endTour = useOnboardingStore((s) => s.endTour);
  const touch = useMemo(() => window.matchMedia('(pointer: coarse)').matches, []);
  const reduceMotion = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  // The steps this layout has, fixed when the tour starts so the count holds still.
  const [steps] = useState(() => STEPS.filter((s) => pick(s)));
  const [index, setIndex] = useState(0);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [cardSize, setCardSize] = useState({ w: 320, h: 170 });
  const card = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();

  const step = steps[index];
  // Chosen once per step: opening its panel can bring other targets on screen
  // (the phone mixer's rows are the mixer's), and the step mustn't switch to them.
  const target = useMemo(() => (step ? pick(step) : null), [step]);
  const last = index === steps.length - 1;

  // Past any step whose controls have gone since the tour started.
  const toward = (dir: 1 | -1) => {
    let i = index + dir;
    while (i >= 0 && i < steps.length && !pick(steps[i])) i += dir;
    return i;
  };
  const next = () => {
    const i = toward(1);
    if (i >= steps.length) endTour();
    else setIndex(i);
  };
  const previous = () => {
    const i = toward(-1);
    if (i >= 0) setIndex(i);
  };

  // A step that opens a panel goes in two beats: its button, which the person
  // can tap (or press Show me), then what's inside once it's open.
  const panel = target?.opens?.panel;
  const opened = !!spot && spot.target === target && spot.opened;
  const atButton = !!panel && !opened;
  // Whether the panel was open before this step: if so, it stays open after.
  const wasOpen = useRef(false);
  const forward = () => {
    if (atButton) usePhonePanelStore.getState().show(panel);
    else next();
  };
  // Back from inside the panel closes it, to show the button again.
  const back = () => {
    if (panel && opened && !wasOpen.current) usePhonePanelStore.getState().dismiss(panel);
    else previous();
  };

  // Nothing to show on this layout, or this step's controls went away: end it.
  useEffect(() => {
    if (steps.length === 0 || (step && !target)) endTour();
  });

  // The panel opened (from the card, or a tap on its button): the card takes
  // the focus back, so its buttons and the arrow keys carry on.
  useEffect(() => {
    if (opened) primary.current?.focus({ preventScroll: true });
  }, [opened]);

  // Put the step's panel away after it, unless it was open before the step.
  useEffect(() => {
    if (!panel) return;
    const was = usePhonePanelStore.getState().open[panel];
    wasOpen.current = was;
    if (was) return;
    return () => usePhonePanelStore.getState().dismiss(panel);
  }, [panel, target]);

  // Bring the controls into view, hand focus to the card, and keep the
  // spotlight on them as the page scrolls and shifts, and as the step's
  // panel slides in over its button.
  useEffect(() => {
    if (!target) return;
    const start = locate(target).els[0];
    start?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    primary.current?.focus({ preventScroll: true });
    let frame = 0;
    let prev: Spot | null = null;
    const track = () => {
      const { els, opened: isOpen } = locate(target);
      // Gone for a moment (a panel swapping in): hold where it was.
      if (els.length) {
        const r = unionRect(els);
        if (!prev || prev.opened !== isOpen || r.left !== prev.rect.left || r.top !== prev.rect.top || r.width !== prev.rect.width || r.height !== prev.rect.height) {
          prev = { rect: r, opened: isOpen, target };
          setSpot(prev);
        }
      }
      frame = requestAnimationFrame(track);
    };
    track();
    return () => cancelAnimationFrame(frame);
  }, [target, reduceMotion]);

  // The card's size, for placing it (it renders once the spotlight has a place).
  const shown = !!(target && spot);
  useLayoutEffect(() => {
    const node = card.current;
    if (!node) return;
    const measure = () => setCardSize({ w: node.offsetWidth, h: node.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [shown]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      // Arrows step the tour only from the card (or nothing focused): a focused
      // pan knob, say, keeps them.
      const free = e.target === document.body || !!card.current?.contains(e.target as Node);
      if (e.key === 'Escape') endTour();
      else if (!free) return;
      else if (e.key === 'ArrowRight') forward();
      else if (e.key === 'ArrowLeft') back();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!target || !spot) return null;
  const { rect } = spot;
  const view = opened && target.opens ? target.opens.view(touch) : target.view(touch);

  // The card goes below the control, else above it, else at the bottom of the screen.
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const below = rect.bottom + PAD + GAP;
  const above = rect.top - PAD - GAP - cardSize.h;
  const top = below + cardSize.h <= vh - EDGE ? below : above >= EDGE ? above : vh - EDGE - cardSize.h;
  const left = Math.min(Math.max(rect.left + rect.width / 2 - cardSize.w / 2, EDGE), vw - EDGE - cardSize.w);
  const glide = 'transition-[left,top,width,height] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none';

  return (
    <>
      <div
        aria-hidden
        className={`fixed z-[96] pointer-events-none rounded-lg outline-2 outline-solid outline-blue-500 ${glide}`}
        style={{
          left: rect.left - PAD,
          top: rect.top - PAD,
          width: rect.width + PAD * 2,
          height: rect.height + PAD * 2,
          boxShadow: '0 0 0 200vmax rgba(0, 0, 0, 0.55)',
        }}
      />
      <div
        ref={card}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        // Space and Enter belong to the card's buttons here, not to play/pause.
        onKeyDown={(e) => {
          if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
        }}
        className={`fixed z-[97] w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-gray-700 bg-gray-900 p-4 shadow-[0_12px_32px_rgba(0,0,0,0.45)] ${glide}`}
        style={{ left, top }}
      >
        <h2 id={titleId} className="text-[0.9375rem] font-semibold text-gray-50 text-balance">{view.title}</h2>
        <p id={bodyId} className="mt-1.5 text-sm leading-relaxed text-gray-300 text-pretty">{withKeys(view.body)}</p>
        {view.points && (
          <ul className="mt-2 space-y-1 text-sm leading-snug text-gray-300">
            {view.points.map((p) => (
              <li key={p.name}>
                <span className="font-medium text-gray-100">{p.name}</span>: {p.what}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex items-center gap-2">
          <span className="text-xs text-gray-500 tabular-nums" aria-label={`Step ${index + 1} of ${steps.length}`}>
            {index + 1} of {steps.length}
          </span>
          <div className="ml-auto flex items-center gap-1">
            {!last && (
              <button
                onClick={endTour}
                className="rounded-lg px-2.5 py-1.5 text-sm text-gray-400 hover:text-gray-200 focus-visible:outline-2 focus-visible:outline-blue-500"
              >
                Skip tour
              </button>
            )}
            {index > 0 && (
              <button
                onClick={back}
                className="rounded-lg px-3 py-1.5 text-sm text-gray-200 bg-gray-800 hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-blue-500"
              >
                Back
              </button>
            )}
            <button
              ref={primary}
              onClick={forward}
              className="rounded-lg px-3.5 py-1.5 text-sm font-medium bg-blue-600 hover:bg-blue-500 text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
            >
              {atButton ? 'Show me' : last ? 'Done' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
