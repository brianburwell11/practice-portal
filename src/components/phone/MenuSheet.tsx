import { isValidElement, cloneElement, type ReactElement, type ReactNode } from 'react';
import { ExternalIcon, TrashIcon, type Entry, type Menu } from '../../admin/AdminRibbon';
import { safeHref } from '../../utils/url';
import { Sheet, SheetDivider, SHEET_ROW } from './Sheet';

/** The ribbon's small icons, at the size a phone row wants. */
function RowIcon({ icon }: { icon: ReactNode }) {
  return (
    <span aria-hidden="true" className="flex w-[22px] shrink-0 justify-center">
      {isValidElement(icon) ? cloneElement(icon as ReactElement<{ className?: string }>, { className: 'w-[22px] h-[22px]' }) : icon}
    </span>
  );
}

/** A menu's entries as phone rows, groups apart. Shared by the sheets and the main menu. */
export function MenuRows({ groups, onDone }: { groups: Entry[][]; onDone: () => void }) {
  return (
    <>
      {groups.map((group, gi) => (
        <div key={gi} className="flex flex-col gap-0.5">
          {gi > 0 && <SheetDivider />}
          {group.map((entry) => (entry.kind === 'link' ? (
            <a key={entry.label} href={safeHref(entry.url)} target="_blank" rel="noopener noreferrer" onClick={onDone} className={SHEET_ROW}>
              <RowIcon icon={<ExternalIcon />} />
              <span className="min-w-0 truncate">{entry.label}</span>
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : (
            <button
              key={entry.label}
              type="button"
              disabled={!entry.enabled}
              onClick={() => { onDone(); entry.onClick?.(); }}
              className={`${SHEET_ROW} disabled:text-gray-500 ${entry.danger ? 'font-semibold text-red-400' : ''}`}
            >
              <RowIcon icon={entry.danger ? <TrashIcon /> : entry.icon} />
              <span className="min-w-0 truncate">{entry.label}</span>
            </button>
          )))}
        </div>
      ))}
    </>
  );
}

/**
 * The sheet behind a ⋯ button: what you can do with this song or setlist.
 * `extra` goes above the last group (deleting), for what isn't in the ribbon.
 */
export function MenuSheet({ menu, kind, name, extra, onClose }: {
  /** Missing when you may only use `extra`. */
  menu?: Menu;
  kind: string;
  name: string;
  extra?: ReactNode;
  onClose: () => void;
}) {
  const groups = menu?.groups ?? [];
  const danger = groups.filter((g) => g.some((e) => e.kind === 'action' && e.danger));
  const rest = groups.filter((g) => !danger.includes(g));
  return (
    <Sheet label={`${kind} options`} onClose={onClose}>
      {(close) => (
        <>
          <div className="px-3 pb-2.5 pt-1">
            <div className="text-[13px] font-semibold uppercase tracking-[0.06em] text-gray-400">{kind}</div>
            <h2 className="mt-0.5 text-xl font-bold leading-tight">{name}</h2>
          </div>
          <MenuRows groups={rest} onDone={() => close(false)} />
          {extra}
          {danger.length > 0 && (
            <>
              {(rest.length > 0 || extra) && <SheetDivider />}
              <MenuRows groups={danger} onDone={() => close(false)} />
            </>
          )}
        </>
      )}
    </Sheet>
  );
}
