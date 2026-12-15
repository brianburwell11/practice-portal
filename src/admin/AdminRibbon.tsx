import { useState, useRef, useEffect, useCallback, useId, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useBandStore } from '../store/bandStore';
import { useSessionStore } from '../store/sessionStore';
import { safeHref } from '../utils/url';
import { ChordsIcon } from '../components/chords/ChordsIcon';
import { LyricsIcon } from '../components/lyrics/LyricsIcon';
import { SheetMusicIcon } from '../components/sheet/SheetMusicIcon';
import { LinkIcon } from '../components/ui/LinkIcon';

/**
 * The admin ribbon: what you can do here, in three scopes, each named for
 * what it acts on. The setlist and song menus carry the loaded setlist's and
 * song's names (and their links, for everyone), and start with adding a new
 * one, so they're there with nothing loaded too; the Band menu holds the
 * band's own settings, members and billing.
 * Each action appears once. Destructive ones come last, after a divider,
 * with a trash icon and an ellipsis (a confirmation follows), so they read
 * as dangerous on any band's accent, red ones included.
 *
 * Desktop: a strip under the header, in the band's accent. Phones: a
 * labeled button in the header that opens the same menus as one sheet.
 */

type MenuId = 'setlist' | 'song' | 'band';

interface Props {
  setlistNavLinks?: { title: string; url: string }[];
  songNavLinks?: { title: string; url: string }[];
  hasBand?: boolean;
  hasSong?: boolean;
  hasSetlist?: boolean;
  /** The loaded song's title, which names the song menu. */
  songTitle?: string;
  /** The loaded setlist's name, which names the setlist menu. */
  setlistName?: string;
  onManageMembers?: () => void;
  onEditBand?: () => void;
  onDeleteBand?: () => void;
  onAddSong?: () => void;
  onEditSong?: () => void;
  onTapMapEditor?: () => void;
  onLyricsEditor?: () => void;
  onChordsEditor?: () => void;
  /** Desktop only: the score editor is too much for a phone. */
  onSheetMusicEditor?: () => void;
  onDeleteSong?: () => void;
  onAddSetlist?: () => void;
  onEditSetlist?: () => void;
  onCopySetlist?: () => void;
  onDeleteSetlist?: () => void;
  onViewAllSetlists?: () => void;
  /** Copy the band's guest link, opening on the current setlist. */
  onCopyGuestLink?: () => void;
  /** `ribbon`: the strip under the header (desktop). `menu`: a button for
   *  the header that opens everything in one sheet (phones). */
  variant?: 'ribbon' | 'menu';
}

type Entry =
  | { kind: 'action'; label: string; show: boolean; enabled: boolean; danger?: boolean; icon?: ReactNode; onClick?: () => void }
  | { kind: 'link'; label: string; url: string };

interface Menu {
  id: MenuId;
  /** What kind of thing it acts on: Setlist, Song, Band. */
  kind: string;
  /** Which one: the setlist's or song's name. */
  name?: string;
  /** Groups of entries, shown with dividers between them. */
  groups: Entry[][];
  /** Shown under the entries (then only its `always` ones) when nothing is loaded for it to act on. */
  empty?: string;
}

// ---------- icons (drawn, one stroke) ----------

function Icon({ children, className = 'w-4 h-4' }: { children: ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}
const ExternalIcon = () => (
  <Icon className="w-3.5 h-3.5"><path d="M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" /></Icon>
);
const TrashIcon = () => (
  <Icon className="w-3.5 h-3.5"><path d="M2.5 4.5h11M6.5 4.5V3a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1.5M4 4.5l.6 8.6a1 1 0 0 0 1 .9h4.8a1 1 0 0 0 1-.9l.6-8.6M6.75 7v4.5M9.25 7v4.5" /></Icon>
);
const Chevron = ({ open }: { open: boolean }) => (
  <Icon className={`w-3 h-3 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}><path d="m4 6 4 4 4-4" /></Icon>
);
const MenuIcon = () => (
  <Icon className="w-[18px] h-[18px]"><path d="M2.5 4h11M2.5 8h11M2.5 12h11" strokeWidth="1.6" /></Icon>
);
const CloseIcon = () => (
  <Icon className="w-5 h-5"><path d="m4 4 8 8M12 4l-8 8" /></Icon>
);

/** One icon per menu action, drawn at the trailing edge like the link and trash icons. */
const sm = 'w-3.5 h-3.5';
const MENU_ICONS = {
  // Setlist
  list: <Icon className={sm}><path d="M6 4h7.5M6 8h7.5M6 12h7.5M2.75 4h.01M2.75 8h.01M2.75 12h.01" strokeWidth="1.75" /></Icon>,
  duplicate: <Icon className={sm}><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5" /></Icon>,
  link: <LinkIcon className={sm} />,
  // Song
  lyrics: <LyricsIcon className={sm} />,
  chords: <ChordsIcon className={sm} />,
  metronome: <Icon className={sm}><path d="M5.5 2.5h4l2.5 11.5H3zM7.5 11l6-9.5" /></Icon>,
  // The clef needs more room than the line icons to read.
  score: <SheetMusicIcon className="w-5 h-5" />,
  details: <Icon className={sm}><circle cx="8" cy="8" r="6" /><path d="M8 7.25v4M8 4.75h.01" strokeWidth="1.75" /></Icon>,
  // Band
  addSong: (
    <Icon className={sm}>
      <path d="M6.25 12V3l5-1v3.5" />
      <circle cx="4.5" cy="12" r="1.75" />
      <path d="M12 9.5v5M9.5 12h5" />
    </Icon>
  ),
  newSetlist: <Icon className={sm}><path d="M2.5 4h9M2.5 7.5h9M2.5 11h5M12 9.5v5M9.5 12h5" /></Icon>,
  setlists: <Icon className={sm}><rect x="5" y="5" width="9" height="9" rx="1.5" /><path d="M7.5 8h4M7.5 11h4M2.5 11V3.5a1 1 0 0 1 1-1H11" /></Icon>,
  // A gear: the band's own settings, weightier than the line icons around it.
  settings: (
    <Icon className={sm}>
      <path d="M6.68 3.07L6.94 1.33L9.06 1.33L9.32 3.07L10.55 3.58L11.97 2.54L13.46 4.03L12.42 5.45L12.93 6.68L14.67 6.94L14.67 9.06L12.93 9.32L12.42 10.55L13.46 11.97L11.97 13.46L10.55 12.42L9.32 12.93L9.06 14.67L6.94 14.67L6.68 12.93L5.45 12.42L4.03 13.46L2.54 11.97L3.58 10.55L3.07 9.32L1.33 9.06L1.33 6.94L3.07 6.68L3.58 5.45L2.54 4.03L4.03 2.54L5.45 3.58z" fill="currentColor" fillOpacity="0.25" />
      <circle cx="8" cy="8" r="2.1" />
    </Icon>
  ),
  members: (
    <Icon className={sm}>
      <circle cx="6" cy="5.5" r="2.25" />
      <path d="M2 13.5c.4-2.2 1.9-3.5 4-3.5s3.6 1.3 4 3.5M10.75 3.4a2.25 2.25 0 0 1 0 4.2M12.25 10.4c1 .5 1.6 1.5 1.85 3.1" />
    </Icon>
  ),
  billing: <Icon className={sm}><rect x="1.5" y="3.5" width="13" height="9" rx="1.5" /><path d="M1.5 6.5h13M4 10h3" /></Icon>,
};

// ---------- menus ----------

function useMenus(props: Props): Menu[] {
  const {
    setlistNavLinks, songNavLinks, hasBand, hasSong, hasSetlist, songTitle, setlistName,
    onManageMembers, onEditBand, onDeleteBand, onAddSong, onEditSong, onTapMapEditor, onLyricsEditor,
    onChordsEditor, onSheetMusicEditor, onDeleteSong, onAddSetlist, onEditSetlist, onCopySetlist,
    onDeleteSetlist, onViewAllSetlists, onCopyGuestLink, variant = 'ribbon',
  } = props;

  // What you can do here, from the session. Hiding a control is UX only:
  // the server checks every request on its own.
  const bandId = useBandStore((st) => st.currentBand?.id);
  const caps = useSessionStore((st) => st.capabilitiesIn(bandId));
  const can = (c: string) => !!caps?.includes(c);
  const billingEnabled = useSessionStore((st) => st.billingEnabled);
  const bandRoute = useBandStore((st) => st.currentBand?.route);
  const navigate = useNavigate();
  const phone = variant === 'menu';

  const links = (list?: { title: string; url: string }[]): Entry[] =>
    (list ?? []).map((l) => ({ kind: 'link', label: l.title, url: l.url }));

  const all: (Menu & { scoped: boolean; loaded: boolean; always?: Entry[] })[] = [
    {
      id: 'setlist',
      kind: 'Setlist',
      name: hasSetlist ? setlistName : undefined,
      scoped: true,
      loaded: !!hasSetlist,
      empty: 'Pick a setlist to edit or share it.',
      always: [
        { kind: 'action', label: 'New setlist', icon: MENU_ICONS.newSetlist, show: can('setlist.write'), enabled: true, onClick: onAddSetlist },
        { kind: 'action', label: 'Manage setlists', icon: MENU_ICONS.setlists, show: can('setlist.write'), enabled: true, onClick: onViewAllSetlists },
      ],
      groups: [
        links(setlistNavLinks),
        [
          { kind: 'action', label: 'Edit setlist', icon: MENU_ICONS.list, show: can('setlist.write'), enabled: !!hasSetlist, onClick: onEditSetlist },
          { kind: 'action', label: 'Duplicate setlist', icon: MENU_ICONS.duplicate, show: can('setlist.write'), enabled: !!hasSetlist, onClick: onCopySetlist },
          // The guest link opens on a setlist, so this is its one home.
          { kind: 'action', label: 'Copy guest link', icon: MENU_ICONS.link, show: can('member.invite'), enabled: !!hasSetlist, onClick: onCopyGuestLink },
        ],
        [{ kind: 'action', label: 'Delete setlist…', show: can('setlist.write'), enabled: !!hasSetlist, danger: true, onClick: onDeleteSetlist }],
      ],
    },
    {
      id: 'song',
      kind: 'Song',
      name: hasSong ? songTitle : undefined,
      scoped: true,
      loaded: !!hasSong,
      empty: 'Pick a song to edit its lyrics, chords and more.',
      always: [
        { kind: 'action', label: 'Add song', icon: MENU_ICONS.addSong, show: can('song.create'), enabled: true, onClick: onAddSong },
      ],
      groups: [
        links(songNavLinks),
        [
          { kind: 'action', label: 'Edit song details', icon: MENU_ICONS.details, show: can('song.content.write'), enabled: !!hasSong, onClick: onEditSong },
          { kind: 'action', label: 'Edit beat map', icon: MENU_ICONS.metronome, show: can('song.timing.write'), enabled: !!hasSong, onClick: onTapMapEditor },
          { kind: 'action', label: 'Edit lyrics', icon: MENU_ICONS.lyrics, show: can('song.content.write'), enabled: !!hasSong, onClick: onLyricsEditor },
          { kind: 'action', label: 'Edit chords', icon: MENU_ICONS.chords, show: can('song.content.write'), enabled: !!hasSong, onClick: onChordsEditor },
          // Desktop only: the score editor is too much for a phone.
          {
            kind: 'action',
            label: 'Edit sheet music',
            icon: MENU_ICONS.score,
            show: can('song.score.write') && !phone,
            enabled: !!hasSong,
            onClick: onSheetMusicEditor,
          },
        ],
        [{ kind: 'action', label: 'Delete song…', show: can('song.delete'), enabled: !!hasSong, danger: true, onClick: onDeleteSong }],
      ],
    },
    {
      id: 'band',
      kind: 'Band',
      scoped: false,
      loaded: true,
      groups: [
        [
          { kind: 'action', label: 'Edit band', icon: MENU_ICONS.settings, show: can('band.settings'), enabled: !!hasBand, onClick: onEditBand },
          // These two keep their capitals: they're the names of the places
          // they open, as the rest of the app and the help call them.
          { kind: 'action', label: 'Members & sharing', icon: MENU_ICONS.members, show: can('member.invite'), enabled: !!hasBand, onClick: onManageMembers },
          {
            kind: 'action',
            label: 'Plan & billing',
            icon: MENU_ICONS.billing,
            show: billingEnabled && can('band.billing'),
            enabled: !!hasBand && !!bandRoute,
            onClick: () => navigate(`/${bandRoute}/billing`),
          },
        ],
        [{ kind: 'action', label: 'Delete band…', show: can('band.delete'), enabled: !!hasBand, danger: true, onClick: onDeleteBand }],
      ],
    },
  ];

  // Controls you can't use are hidden, not greyed out; a menu with nothing
  // in it goes too. `always` comes first, loaded or not. A scoped menu with
  // nothing loaded then says what to pick, if there's something you could do with it.
  const usable = (groups: Entry[][]) =>
    groups.map((g) => g.filter((e) => e.kind === 'link' || e.show)).filter((g) => g.length > 0);
  return all
    .map(({ scoped, loaded, always = [], groups, empty, ...m }) => {
      const own = usable(groups);
      const waiting = scoped && !loaded;
      return {
        ...m,
        groups: [...usable([always]), ...(waiting ? [] : own)],
        empty: waiting && own.length > 0 ? empty : undefined,
      };
    })
    .filter((m) => m.groups.length > 0 || m.empty);
}

// ---------- desktop ribbon ----------

/** Hover and open: the fill pushed toward the deep end, so text only gains contrast. */
const PRESSED = 'color-mix(in srgb, var(--color-accent-deep) 70%, var(--color-accent-surface))';
const RULE = 'color-mix(in srgb, var(--color-on-accent) 28%, var(--color-accent-surface))';
/** Unavailable text: toward the fill, not with opacity, so it stays the chosen hue (about 3:1). */
const MUTED = 'color-mix(in srgb, var(--color-on-accent) 72%, var(--color-accent-surface))';

function DesktopRibbon({ menus }: { menus: Menu[] }) {
  const [open, setOpen] = useState<MenuId | null>(null);
  const ribbonRef = useRef<HTMLDivElement>(null);
  const triggers = useRef<Partial<Record<MenuId, HTMLButtonElement | null>>>({});
  const popups = useRef<Partial<Record<MenuId, HTMLDivElement | null>>>({});
  const pendingFocus = useRef<'first' | 'last' | null>(null);
  const baseId = useId();

  // A press anywhere else (mouse, touch or pen) closes the open menu.
  useEffect(() => {
    if (!open) return;
    function handlePointer(e: PointerEvent) {
      if (ribbonRef.current && !ribbonRef.current.contains(e.target as Node)) setOpen(null);
    }
    document.addEventListener('pointerdown', handlePointer);
    return () => document.removeEventListener('pointerdown', handlePointer);
  }, [open]);

  const itemsOf = (id: MenuId) =>
    [...(popups.current[id]?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  // Opened from the keyboard: focus lands in the menu.
  useEffect(() => {
    if (!open || !pendingFocus.current) return;
    const items = [...(popups.current[open]?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    (pendingFocus.current === 'first' ? items[0] : items[items.length - 1])?.focus();
    pendingFocus.current = null;
  }, [open]);

  const openWith = (id: MenuId, focus: 'first' | 'last' | null) => {
    pendingFocus.current = focus;
    setOpen(id);
  };

  const neighbor = (id: MenuId, step: 1 | -1) => {
    const i = menus.findIndex((m) => m.id === id);
    return menus[(i + step + menus.length) % menus.length].id;
  };

  const closeTo = (id: MenuId) => {
    setOpen(null);
    triggers.current[id]?.focus();
  };

  function onTriggerKey(e: ReactKeyboardEvent, id: MenuId) {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openWith(id, 'first');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      openWith(id, 'last');
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = neighbor(id, e.key === 'ArrowRight' ? 1 : -1);
      if (open) openWith(next, null);
      triggers.current[next]?.focus();
    } else if (e.key === 'Escape' && open) {
      setOpen(null);
    }
  }

  function onMenuKey(e: ReactKeyboardEvent, id: MenuId) {
    const items = itemsOf(id);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => items[(i + items.length) % items.length]?.focus();
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); go(at + 1); break;
      case 'ArrowUp': e.preventDefault(); go(at - 1); break;
      case 'Home': e.preventDefault(); go(0); break;
      case 'End': e.preventDefault(); go(items.length - 1); break;
      case 'Escape': e.preventDefault(); closeTo(id); break;
      case 'Tab': setOpen(null); break;
      case 'ArrowRight':
      case 'ArrowLeft': {
        e.preventDefault();
        const next = neighbor(id, e.key === 'ArrowRight' ? 1 : -1);
        triggers.current[next]?.focus();
        openWith(next, 'first');
        break;
      }
    }
  }

  const chip = 'h-7 px-2.5 rounded-md inline-flex items-center gap-1.5 text-[13px] leading-none whitespace-nowrap transition-[background-color,box-shadow] duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-on-accent';

  const renderMenu = (menu: Menu) => {
    const isOpen = open === menu.id;
    const menuDomId = `${baseId}-${menu.id}`;
    return (
      <div key={menu.id} className={`relative min-w-0 ${menu.id === 'band' ? 'ml-auto' : ''}`}>
        <button
          ref={(el) => { triggers.current[menu.id] = el; }}
          onClick={() => setOpen((prev) => (prev === menu.id ? null : menu.id))}
          onKeyDown={(e) => onTriggerKey(e, menu.id)}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          aria-controls={isOpen ? menuDomId : undefined}
          className={`${chip} max-w-full hover:[background-color:var(--pressed)] hover:shadow-[inset_0_0_0_1px_var(--rule)]`}
          style={{
            '--pressed': PRESSED,
            '--rule': RULE,
            ...(isOpen ? { backgroundColor: PRESSED, boxShadow: `inset 0 0 0 1px ${RULE}` } : {}),
          } as CSSProperties}
        >
          <span>{menu.kind}</span>
          {menu.name && <span className="font-semibold truncate max-w-[16rem]">{menu.name}</span>}
          <Chevron open={isOpen} />
        </button>
        {isOpen && (
          <div
            id={menuDomId}
            ref={(el) => { popups.current[menu.id] = el; }}
            role="menu"
            aria-label={menu.name ? `${menu.kind}: ${menu.name}` : menu.kind}
            onKeyDown={(e) => onMenuKey(e, menu.id)}
            className={`absolute top-full mt-1.5 min-w-[13rem] rounded-lg py-1 z-50 shadow-[0_8px_24px_rgb(0_0_0/0.35)] ${menu.id === 'band' ? 'right-0' : 'left-0'}`}
            style={{ backgroundColor: 'var(--color-accent-surface)', border: `1px solid ${RULE}`, color: 'var(--color-on-accent)' }}
          >
            {menu.groups.map((group, gi) => (
              <div key={gi} role="group">
                {gi > 0 && <div role="separator" className="my-1 h-px" style={{ backgroundColor: RULE }} />}
                {group.map((entry) => (
                  <DesktopItem key={entry.label} entry={entry} onDone={() => setOpen(null)} />
                ))}
              </div>
            ))}
            {menu.empty && (
              <>
                {menu.groups.length > 0 && <div role="separator" className="my-1 h-px" style={{ backgroundColor: RULE }} />}
                <div role="menuitem" aria-disabled="true" tabIndex={-1} className="w-0 min-w-full px-3 py-2 text-[13px] leading-snug whitespace-normal focus:outline-none" style={{ color: MUTED }}>
                  {menu.empty}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    // Filled with the band's accent (deepened only as far as its text needs),
    // deeper on the left, in the text color that reads on it.
    <nav
      ref={ribbonRef}
      aria-label="Setlist, song and band actions"
      className="relative px-3 h-9 flex items-center gap-1"
      style={{
        color: 'var(--color-on-accent)',
        backgroundColor: 'var(--color-accent-surface)',
        backgroundImage: 'linear-gradient(90deg, var(--color-accent-deep), var(--color-accent-surface) 45%)',
        boxShadow: 'inset 0 1px 0 color-mix(in srgb, var(--color-on-accent) 22%, transparent), inset 0 -1px 0 rgb(0 0 0 / 0.18)',
      }}
    >
      {menus.map(renderMenu)}
    </nav>
  );
}

function DesktopItem({ entry, onDone }: { entry: Entry; onDone: () => void }) {
  const row = 'w-full h-8 px-3 flex items-center justify-between gap-6 text-left text-[13px] whitespace-nowrap focus:outline-none';
  const active = 'hover:[background-color:var(--pressed)] focus:[background-color:var(--pressed)]';
  const style = { '--pressed': PRESSED } as CSSProperties;
  if (entry.kind === 'link') {
    return (
      <a role="menuitem" tabIndex={-1} href={safeHref(entry.url)} target="_blank" rel="noopener noreferrer" onClick={onDone} className={`${row} ${active}`} style={style}>
        <span className="truncate max-w-[18rem]">{entry.label}</span>
        <span className="w-5 flex justify-center"><ExternalIcon /></span>
        <span className="sr-only">(opens in a new tab)</span>
      </a>
    );
  }
  return (
    <button
      role="menuitem"
      tabIndex={-1}
      aria-disabled={!entry.enabled}
      onClick={entry.enabled ? () => { onDone(); entry.onClick?.(); } : undefined}
      className={`${row} ${entry.enabled ? active : 'cursor-default'} ${entry.danger ? 'font-medium' : ''}`}
      style={entry.enabled ? style : { color: MUTED }}
    >
      <span>{entry.label}</span>
      <span className="w-5 -my-1 flex justify-center">{entry.danger ? <TrashIcon /> : entry.icon}</span>
    </button>
  );
}

// ---------- phone sheet ----------

function PhoneMenu({ menus }: { menus: Menu[] }) {
  const [sheetOpen, setSheetOpen] = useState(false);
  // Closing: the sheet slides back down before it goes.
  const [closing, setClosing] = useState(false);
  const refocusTrigger = useRef(true);
  // Each section folds to its heading; all start folded every time the sheet opens.
  const [openIds, setOpenIds] = useState<Set<MenuId>>(new Set());
  const toggleSection = (id: MenuId) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  // The sheet is the band's menu, so it carries the band's name.
  const title = useBandStore((st) => st.currentBand?.name) ?? 'Menu';

  // Song first on a phone: it's what you came to change. Then the setlist, then the band.
  const order: MenuId[] = ['song', 'setlist', 'band'];
  const sections = [...menus].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  // A lone section is shown open: folding it would only add a tap.
  const foldable = sections.length > 1;

  // `refocus` is false when an item was chosen: focus goes wherever its action takes it.
  const close = (refocus = true) => {
    refocusTrigger.current = refocus;
    setClosing(true);
  };
  const finishClose = useCallback(() => {
    setSheetOpen(false);
    setClosing(false);
    if (refocusTrigger.current) triggerRef.current?.focus();
  }, []);
  // Gone once everything inside has finished leaving (the sheet and its
  // backdrop, whichever is longer), or at once if nothing is animating.
  useEffect(() => {
    if (!closing) return;
    const leaving = (backdropRef.current?.getAnimations({ subtree: true }) ?? [])
      .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime));
    let live = true;
    // allSettled: a cancelled animation still lets the sheet go.
    Promise.allSettled(leaving.map((a) => a.finished)).then(() => { if (live) finishClose(); });
    return () => { live = false; };
  }, [closing, finishClose]);

  // Focus moves into the sheet, stays there, and Escape closes it.
  useEffect(() => {
    if (!sheetOpen) return;
    closeRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'Tab' && sheetRef.current) {
        const focusable = [...sheetRef.current.querySelectorAll<HTMLElement>('button, a[href]')];
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sheetOpen]);

  const row = 'w-full min-h-12 px-4 py-3 flex items-center justify-between gap-4 text-left text-base';
  // Entries sit in from their section heading, so each reads as part of it.
  const entryRow = 'w-full min-h-12 pl-8 pr-4 py-3 flex items-center justify-between gap-4 text-left text-base';

  const renderEntry = (entry: Entry) => {
    if (entry.kind === 'link') {
      return (
        <a key={entry.label} href={safeHref(entry.url)} target="_blank" rel="noopener noreferrer" className={`${entryRow} text-gray-200 active:bg-gray-800`}>
          <span className="truncate">{entry.label}</span>
          <span className="w-5 flex justify-center text-gray-400"><ExternalIcon /></span>
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      );
    }
    return (
      <button
        key={entry.label}
        aria-disabled={!entry.enabled}
        onClick={entry.enabled ? () => { close(false); entry.onClick?.(); } : undefined}
        className={`${entryRow} ${
          entry.enabled
            ? entry.danger ? 'text-red-300 active:bg-gray-800' : 'text-gray-200 active:bg-gray-800'
            : 'text-gray-500 cursor-default'
        }`}
      >
        <span>{entry.label}</span>
        <span className="flex items-center gap-3">
          <span className={`w-5 -my-1 flex justify-center ${entry.danger || !entry.enabled ? '' : 'text-gray-400'}`}>
            {entry.danger ? <TrashIcon /> : entry.icon}
          </span>
        </span>
      </button>
    );
  };

  const divider = <div aria-hidden="true" className="ml-8 mr-4 my-1 border-t border-gray-800" />;
  const renderGroups = (menu: Menu) => (
    <>
      {menu.groups.map((group, gi) => (
        <div key={gi}>
          {gi > 0 && divider}
          {group.map(renderEntry)}
        </div>
      ))}
      {menu.empty && (
        <>
          {menu.groups.length > 0 && divider}
          <p className="pl-8 pr-4 pb-3 pt-1 text-sm text-gray-400">{menu.empty}</p>
        </>
      )}
    </>
  );

  return (
    <>
      <button
        ref={triggerRef}
        // Ignored while the sheet is still leaving, so it never snaps back mid-drop.
        onClick={() => { if (!closing) { setOpenIds(new Set()); setSheetOpen(true); } }}
        // The familiar "everything else" button, for owners and members alike:
        // the sheet holds the song's and setlist's links and actions, and the band's.
        className="size-9 shrink-0 inline-flex items-center justify-center rounded-full bg-gray-800 text-gray-300 hover:bg-gray-700 active:bg-gray-700 transition-[background-color,transform] duration-100 motion-safe:active:scale-90"
        aria-label="Menu"
        title="Song, setlist and band"
        aria-haspopup="dialog"
        aria-expanded={sheetOpen}
      >
        <MenuIcon />
      </button>
      {sheetOpen && (
        <div
          ref={backdropRef}
          className={`theme-default fixed inset-0 z-50 flex items-end bg-black/60 ${closing ? 'animate-backdrop-out pointer-events-none' : 'animate-backdrop-in'}`}
          onClick={() => close()}
        >
          <div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className={`w-full max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-2xl bg-gray-900 border-t border-gray-700 pb-[max(1rem,env(safe-area-inset-bottom))] ${closing ? 'animate-sheet-out' : 'animate-sheet-in'}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-gray-900 flex items-center justify-between pl-4 pr-1 pt-2 pb-1">
              <h2 id={titleId} className="min-w-0 truncate text-lg font-semibold text-gray-100">{title}</h2>
              <button ref={closeRef} onClick={() => close()} aria-label="Close" className="w-11 h-11 flex items-center justify-center rounded-lg text-gray-300 active:bg-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-400">
                <CloseIcon />
              </button>
            </div>
            {sections.map((menu, i) => {
              const open = !foldable || openIds.has(menu.id);
              const heading = (
                <>
                  <span className="text-gray-400">{menu.kind}</span>
                  {menu.name && <span className="text-gray-100 font-semibold truncate">{menu.name}</span>}
                </>
              );
              return (
                <section key={menu.id} className={`py-1 ${i > 0 ? 'border-t border-gray-800' : ''}`}>
                  {foldable ? (
                    <>
                      <button
                        onClick={() => toggleSection(menu.id)}
                        aria-expanded={open}
                        className={`${row} text-gray-200 active:bg-gray-800`}
                      >
                        <span className="flex items-center gap-2 min-w-0">{heading}</span>
                        <span className="text-gray-400"><Chevron open={open} /></span>
                      </button>
                      {open && <div className="motion-safe:animate-fade-in">{renderGroups(menu)}</div>}
                    </>
                  ) : (
                    <>
                      <h3 className="px-4 pt-2 pb-1 flex items-baseline gap-2 text-sm min-w-0">{heading}</h3>
                      {renderGroups(menu)}
                    </>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}

export function AdminRibbon(props: Props) {
  const menus = useMenus(props);
  if (menus.length === 0) return null;
  return props.variant === 'menu' ? <PhoneMenu menus={menus} /> : <DesktopRibbon menus={menus} />;
}
