import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RESERVED_ROUTES, isReservedRoute } from '../config/reservedRoutes';
import { useBandStore } from '../store/bandStore';
import { dedupeSlug } from '../utils/dedupeSlug';
import { shrinkLogo } from '../utils/shrinkLogo';
import type { BandColors, BandConfig, BandIndexEntry } from '../audio/types';
import { autoInk } from '../utils/bandTheme';
import { useCan, useSessionStore } from '../store/sessionStore';
import { HoursBar, SongsBar } from '../components/billing/HoursBar';
import { musicLength, songsWord } from '../components/billing/musicLength';
import { SignInError } from '../components/account/AccountMenu';
import { CloseIcon } from '../components/phone/icons';
import { ROUND } from '../components/phone/PageBar';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { joinWebsite, normalizeWebsite, splitWebsite } from '../utils/website';

function nameToSlug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

interface Props {
  band: BandConfig;
  onClose: () => void;
  /** Opens the delete confirmation, over this. */
  onDeleteBand: () => void;
}

/** The band's music, and what its plan allows (null while billing is off). */
interface Music {
  seconds: number;
  songs: number;
  limit: { hours: number | null; songs: number | null } | null;
}

export function EditBandModal({ band, onClose, onDeleteBand }: Props) {
  const bandsManifest = useBandStore((s) => s.bandsManifest);
  const setBandsManifest = useBandStore((s) => s.setBandsManifest);
  const setCurrentBand = useBandStore((s) => s.setCurrentBand);
  const setPreviewColors = useBandStore((s) => s.setPreviewColors);
  const navigate = useNavigate();
  const phone = !useMediaQuery('(min-width: 768px)');

  const [draft, setDraft] = useState<BandConfig>({
    ...band,
    colors: { ...band.colors },
  });
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [music, setMusic] = useState<Music | null>(null);
  const canDelete = useCan('band.delete');
  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/bands/${band.id}/storage`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.music) setMusic(data.music);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [band.id]);

  // Live-preview draft colors on the page's CSS variables.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--band-accent', draft.colors.accent);
    root.style.setProperty('--band-bg', draft.colors.background);
    root.style.setProperty('--band-text', autoInk(draft.colors.background));
    setPreviewColors({ ...draft.colors });
  }, [draft.colors, setPreviewColors]);

  // On unmount, reapply colors from the (possibly updated) current band so a
  // cancelled edit reverts and a saved edit keeps the new colors.
  useEffect(() => {
    return () => {
      useBandStore.getState().setPreviewColors(null);
      const current = useBandStore.getState().currentBand;
      if (!current) return;
      const root = document.documentElement;
      root.style.setProperty('--band-accent', current.colors.accent);
      root.style.setProperty('--band-bg', current.colors.background);
      root.style.setProperty('--band-text', autoInk(current.colors.background));
    };
  }, []);

  const takenRoutes = useMemo(
    () =>
      new Set([
        ...(bandsManifest?.bands ?? []).filter((b) => b.id !== band.id).map((b) => b.route),
        ...RESERVED_ROUTES,
      ]),
    [bandsManifest, band.id],
  );
  // A band already on a reserved route keeps it; it just can't move to one.
  const routeReserved = !!draft.route && draft.route !== band.route && isReservedRoute(draft.route);
  const routeCollides = !!draft.route && draft.route !== band.route
    && (routeReserved || takenRoutes.has(nameToSlug(draft.route)));

  const updateDraft = (updates: Partial<BandConfig>) => {
    setDraft((d) => ({ ...d, ...updates }));
  };

  const updateColor = (key: keyof BandColors, value: string) => {
    setDraft((d) => ({ ...d, colors: { ...d.colors, [key]: value } }));
  };

  const addPaletteColor = (color: string) => {
    setDraft((d) => ({ ...d, palette: [...(d.palette ?? []), color] }));
  };

  const updatePaletteColor = (index: number, color: string) => {
    setDraft((d) => ({
      ...d,
      palette: (d.palette ?? []).map((c, i) => (i === index ? color : c)),
    }));
  };

  const removePaletteColor = (index: number) => {
    setDraft((d) => ({
      ...d,
      palette: (d.palette ?? []).filter((_, i) => i !== index),
    }));
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingLogo(true);
    setError(null);
    try {
      const formData = new FormData();
      const logo = await shrinkLogo(file);
      formData.append('logo', logo, logo.name);
      const res = await fetch(`/api/bands/${draft.id}/logo`, {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.error ?? 'Upload failed');
      }
      const { path: logoPath } = await res.json();
      updateDraft({ logo: logoPath });
    } catch (err: any) {
      setError(err.message ?? 'Logo upload failed');
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const removeLogo = () => updateDraft({ logo: undefined });

  const handleSave = async () => {
    if (!draft.name || !draft.route) {
      setError('Name and route are required');
      return;
    }
    if (!bandsManifest) {
      setError('Bands manifest not loaded');
      return;
    }

    const dupeRoute = bandsManifest.bands.some(
      (b) => b.route === draft.route && b.id !== draft.id,
    );
    if (dupeRoute) {
      setError(`Route "${draft.route}" is already taken`);
      return;
    }
    if (draft.route !== band.route && isReservedRoute(draft.route)) {
      setError(`Route "${draft.route}" is reserved for the site`);
      return;
    }

    setSaving(true);
    setError(null);

    // https:// when none was typed; nothing at all rather than "" in band.json.
    const website = normalizeWebsite(draft.website);
    const toSave: BandConfig = {
      ...draft,
      // Text color isn't a choice: it's whatever reads best on the background.
      colors: { ...draft.colors, text: autoInk(draft.colors.background) },
      website,
    };

    try {
      const res = await fetch(`/api/bands/${toSave.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toSave),
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.error ?? 'Save failed');
      }

      const indexEntry: BandIndexEntry = {
        id: toSave.id,
        name: toSave.name,
        route: toSave.route,
        background: toSave.colors.background,
        text: toSave.colors.text,
        ...(toSave.logo ? { logo: toSave.logo } : {}),
      };
      setBandsManifest({
        bands: bandsManifest.bands.map((b) => (b.id === toSave.id ? indexEntry : b)),
      });
      setCurrentBand(toSave);
      onClose();
      if (toSave.route !== band.route) {
        navigate(`/${toSave.route}`, { replace: true });
      }
    } catch (err: any) {
      setError(err.message ?? 'Save failed');
      setSaving(false);
    }
  };

  // No text color: the page picks whichever reads best on the background.
  const colorKeys: (keyof BandColors)[] = ['background', 'accent'];
  const ui = phone ? PHONE : DESKTOP;
  const saveDisabled = saving || !draft.name || !draft.route || routeCollides;
  const site = splitWebsite(draft.website);

  const body = (
    <>
      <div className={ui.pair}>
        <label className={ui.field}>
          <span className={ui.label}>Name</span>
          <input
            type="text"
            value={draft.name}
            onChange={(e) => updateDraft({ name: e.target.value })}
            autoComplete="off"
            className={ui.input}
          />
        </label>
        <label className="block space-y-1">
          {!phone && <span className={ui.label}>Route</span>}
          <span className={phone ? ui.field : `flex items-center bg-gray-800 border rounded focus-within:border-blue-500 ${routeCollides ? 'border-red-500' : 'border-gray-600'}`}>
            {phone && <span className={ui.label}>Route</span>}
            <span className="flex min-w-0 flex-1 items-center">
              <span className={phone ? 'text-[17px] text-gray-400' : 'text-gray-500 pl-3 text-sm'}>/</span>
              <input
                type="text"
                value={draft.route}
                onChange={(e) => updateDraft({ route: e.target.value })}
                aria-label="Route"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                className={phone ? `${ui.input} font-mono` : 'flex-1 bg-transparent px-1 py-2 text-gray-100 font-mono text-sm focus:outline-none'}
                placeholder={dedupeSlug(nameToSlug(draft.name) || 'myband', takenRoutes)}
              />
            </span>
          </span>
          {routeCollides && (
            <p className={phone ? 'px-3.5 text-sm text-red-400' : 'text-xs text-red-400'}>
              {routeReserved ? 'This route is reserved for the site.' : 'This route is already taken by another band.'}
            </p>
          )}
        </label>
      </div>

      <div className={phone ? 'space-y-3' : 'flex items-start gap-6'}>
        <div className={phone ? 'flex items-center gap-3.5 rounded-xl bg-gray-800 p-3' : 'space-y-2 shrink-0'}>
          {!phone && <span className="text-xs text-gray-400">Logo</span>}
          <div className={phone ? 'contents' : 'flex items-center gap-4'}>
            {draft.logo ? (
              <div className="relative group shrink-0">
                <img
                  src={draft.logo}
                  alt="Band logo"
                  className="w-16 h-16 rounded object-contain bg-gray-800 border border-gray-600"
                />
                {!phone && (
                  <button
                    onClick={removeLogo}
                    aria-label="Remove logo"
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-600 hover:bg-red-500 rounded-full text-xs text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                  >
                    &times;
                  </button>
                )}
              </div>
            ) : (
              <div className="w-16 h-16 shrink-0 rounded bg-gray-800 border border-dashed border-gray-600 flex items-center justify-center text-gray-500 text-xs">
                No logo
              </div>
            )}
            <div className={phone ? 'flex min-w-0 flex-1 flex-col gap-1' : 'flex flex-col gap-1'}>
              {phone && <span className={ui.label}>Logo · PNG, JPEG or SVG</span>}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  disabled={uploadingLogo}
                  className={phone
                    ? 'h-11 rounded-full bg-gray-700 px-4 text-[15px] font-semibold active:bg-gray-600 disabled:opacity-40'
                    : 'px-3 py-1.5 bg-gray-700 hover:bg-gray-600 disabled:bg-gray-800 disabled:text-gray-600 rounded text-sm'}
                >
                  {uploadingLogo ? 'Uploading…' : draft.logo ? 'Replace' + (phone ? '' : ' logo') : 'Upload logo'}
                </button>
                {/* Phones can't hover: removing it is a button of its own. */}
                {phone && draft.logo && (
                  <button type="button" onClick={removeLogo} className="h-11 rounded-full px-3 text-[15px] font-semibold text-red-400 active:bg-gray-700">
                    Remove
                  </button>
                )}
              </div>
              {!phone && <span className="text-xs text-gray-500">PNG, JPEG, or SVG</span>}
            </div>
            <input
              ref={logoInputRef}
              type="file"
              accept=".png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml"
              onChange={handleLogoUpload}
              className="hidden"
            />
          </div>
        </div>

        <label className={phone ? 'block space-y-1.5' : 'flex-1 min-w-0 space-y-1'}>
          {!phone && <span className={ui.label}>Website</span>}
          {/* The scheme is given: type the address, or paste a whole link. */}
          <span className={phone ? ui.field : 'flex items-center bg-gray-800 border border-gray-600 rounded focus-within:border-blue-500'}>
            {phone && <span className={ui.label}>Website</span>}
            <span className="flex min-w-0 flex-1 items-center">
              <span className={phone ? 'shrink-0 text-[17px] text-gray-400' : 'shrink-0 pl-3 text-sm text-gray-500'}>{site.scheme}</span>
              <input
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="url"
                spellCheck={false}
                aria-label="Website"
                value={site.rest}
                onChange={(e) => updateDraft({ website: joinWebsite(site.scheme, e.target.value) })}
                placeholder="example.com"
                className={phone ? ui.input : 'flex-1 min-w-0 bg-transparent py-2 pr-3 text-sm text-gray-100 focus:outline-none placeholder:text-gray-500'}
              />
            </span>
          </span>
          <span className={ui.hint}>The band’s logo (or its name, if there’s no logo) opens this in a new tab.</span>
        </label>
      </div>

      <div className="space-y-2">
        <h3 className={ui.heading}>Color scheme</h3>
        <div className={phone ? 'space-y-2' : 'grid grid-cols-2 gap-3'}>
          {colorKeys.map((key) => (
            <label key={key} className={phone ? 'flex items-center gap-3 rounded-xl bg-gray-800 py-2 pl-2 pr-3.5' : 'space-y-1'}>
              {!phone && <span className="text-xs text-gray-400 capitalize">{key}</span>}
              <div className={phone ? 'contents' : 'flex items-center gap-2'}>
                <input
                  type="color"
                  value={draft.colors[key]}
                  onChange={(e) => updateColor(key, e.target.value)}
                  aria-label={`${key[0].toUpperCase()}${key.slice(1)} color`}
                  className={phone ? 'h-11 w-11 shrink-0 rounded-lg cursor-pointer bg-transparent border-0' : 'w-10 h-10 shrink-0 rounded cursor-pointer bg-transparent border-0'}
                />
                {phone && <span className="flex-1 text-[17px] capitalize">{key}</span>}
                <input
                  type="text"
                  value={draft.colors[key]}
                  onChange={(e) => updateColor(key, e.target.value)}
                  aria-label={`${key[0].toUpperCase()}${key.slice(1)} hex`}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  className={phone
                    ? 'w-28 shrink-0 bg-transparent text-right font-mono text-base text-gray-300 outline-none'
                    : 'flex-1 min-w-0 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-xs font-mono text-gray-100 focus:outline-none focus:border-blue-500'}
                />
              </div>
            </label>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <h3 className={ui.heading}>Saved colors</h3>
        <div className={phone ? 'flex flex-wrap gap-4 items-start' : 'flex flex-wrap gap-3 items-start'}>
          {(draft.palette ?? []).map((color, i) => (
            <div key={i} className="relative group">
              <label className="flex flex-col items-center gap-1 cursor-pointer">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => updatePaletteColor(i, e.target.value)}
                  aria-label={`Saved color ${color}`}
                  className={`${phone ? 'w-11 h-11' : 'w-10 h-10'} rounded cursor-pointer bg-transparent border-0 block`}
                />
                <span className="text-[10px] font-mono text-gray-500 leading-none">
                  {color}
                </span>
              </label>
              <button
                onClick={() => removePaletteColor(i)}
                // Phones can't hover, so there it's always showing, and big enough to tap.
                className={phone
                  ? 'absolute -top-2.5 -right-2.5 w-7 h-7 bg-gray-600 active:bg-red-600 rounded-full text-sm text-white flex items-center justify-center'
                  : 'absolute -top-1 -right-1 w-4 h-4 bg-red-600 hover:bg-red-500 rounded-full text-xs text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity'}
                aria-label={`Remove ${color}`}
              >
                &times;
              </button>
            </div>
          ))}
          <div className="flex flex-col items-center gap-1">
            <label className={`relative ${phone ? 'w-11 h-11' : 'w-10 h-10'} rounded border-2 border-dashed border-gray-600 text-gray-500 hover:border-gray-400 hover:text-gray-300 flex items-center justify-center transition-colors cursor-pointer`}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
              <input
                key={(draft.palette ?? []).length}
                type="color"
                onChange={(e) => addPaletteColor(e.target.value)}
                className="absolute inset-0 opacity-0 cursor-pointer"
                aria-label="Add color"
              />
            </label>
            <span className="text-[10px] font-mono invisible leading-none">#000000</span>
          </div>
        </div>
      </div>

      <MusicSection music={music} bandRoute={band.route} phone={phone} />

      {canDelete && (
        <section aria-labelledby="danger-zone" className={`space-y-3 border border-red-900/60 ${phone ? 'rounded-xl p-3.5' : 'rounded-lg p-4'}`}>
          <h3 id="danger-zone" className={phone ? 'text-[13px] font-semibold text-red-400' : 'text-xs font-medium text-red-400'}>Danger zone</h3>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-prose text-sm text-gray-400">
              Delete the band and everything in it: songs, setlists, stems, lyrics and logo, for every member.
            </p>
            <button
              type="button"
              onClick={onDeleteBand}
              disabled={saving}
              className={phone
                ? 'h-11 w-full rounded-full border border-red-700 text-[15px] font-semibold text-red-300 active:bg-red-900/40 disabled:opacity-40'
                : 'shrink-0 rounded border border-red-700 px-3 py-1.5 text-sm text-red-300 transition-colors hover:bg-red-900/40 disabled:opacity-40'}
            >
              Delete band…
            </button>
          </div>
        </section>
      )}
    </>
  );

  if (phone) {
    // Laid out like the phone's other editors: one row on top, and the page under it.
    return (
      <main className="editor-slot flex min-h-0 flex-1 flex-col">
        <h1 className="sr-only">Edit band: {band.name}</h1>
        <header className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[max(0.875rem,env(safe-area-inset-top))]">
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close the band editor" className={ROUND}>
            <CloseIcon />
          </button>
          <span aria-hidden="true" className="min-w-0 flex-1 truncate text-center text-[17px] font-semibold">Edit band</span>
          <button type="button" onClick={handleSave} disabled={saveDisabled} className="h-11 shrink-0 rounded-full bg-blue-600 px-4 text-[15px] font-semibold text-accent-ink active:brightness-90 disabled:opacity-40">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </header>
        <SignInError />
        {error && <p role="alert" className="mx-3 mb-2 shrink-0 rounded-xl bg-gray-800 px-3.5 py-3 text-sm text-red-400">{error}</p>}
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2">
          {body}
        </div>
      </main>
    );
  }

  return (
    <div className="editor-slot flex-1 flex flex-col min-h-0">
      {/* Toolbar */}
      <div className="relative flex items-center justify-between px-5 py-2">
        <h2 className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-gray-100 pointer-events-none">
          Edit band
        </h2>
        <div className="flex items-center gap-4">
          {error && <span className="text-xs text-red-400">{error}</span>}
        </div>
        <div className="flex items-center gap-2">
          <button
            className="px-4 py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-sm text-accent-ink transition-colors"
            onClick={handleSave}
            disabled={saveDisabled}
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
          <button
            className="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 text-sm text-gray-300 transition-colors"
            onClick={onClose}
            disabled={saving}
          >
            Close
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="overflow-y-auto overflow-x-hidden mt-3 max-w-3xl w-full mx-auto rounded-lg border border-gray-700 p-5 space-y-5 mb-5" style={{ maxHeight: 'clamp(200px, 55vh, 560px)' }}>
        {body}
      </div>
    </div>
  );
}

/** The fields' looks: the phone's cards, or the desktop's boxes. */
const DESKTOP = {
  pair: 'grid grid-cols-1 sm:grid-cols-2 gap-4',
  field: 'block space-y-1',
  label: 'block text-xs text-gray-400',
  input: 'w-full bg-gray-800 border border-gray-600 rounded px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-blue-500',
  hint: 'block text-xs text-gray-500',
  heading: 'text-xs font-medium text-gray-300',
};
const PHONE = {
  pair: 'space-y-3',
  // Label above what's typed, in one card, as in the phone's jump sheet.
  field: 'flex min-h-14 flex-col justify-center rounded-xl bg-gray-800 px-3.5 py-2 focus-within:ring-2 focus-within:ring-blue-500',
  label: 'block text-[13px] text-gray-400',
  // 16px or more, or iOS zooms in on it.
  input: 'w-full min-w-0 bg-transparent text-[17px] text-gray-100 outline-none placeholder:text-gray-500',
  hint: 'block px-3.5 text-[13px] text-gray-500',
  heading: 'px-1 text-[13px] font-semibold uppercase tracking-wide text-gray-400',
};

/** How much music the band keeps, and the room its plan leaves, as on Plan and billing. */
function MusicSection({ music, bandRoute, phone }: { music: Music | null; bandRoute: string; phone: boolean }) {
  const billingEnabled = useSessionStore((s) => s.billingEnabled);
  const canManagePlan = useCan('band.billing') && billingEnabled;
  if (!music) return null;
  const { seconds, songs, limit } = music;
  const left = (n: number) => (n > 0 ? `${n} left` : 'None left');

  let meter;
  if (limit?.hours != null) {
    const room = limit.hours * 3600 - seconds;
    const note = room > 0 ? `${musicLength(room)} left` : 'None left';
    meter = <HoursBar seconds={seconds} total={limit.hours} note={note} />;
  } else if (limit?.songs != null) {
    meter = <SongsBar songs={songs} total={limit.songs} note={left(limit.songs - songs)} />;
  } else {
    // Billing off, or a plan with no limit: just what the band keeps.
    meter = (
      <p className="text-sm text-gray-100">
        <span className="font-medium tabular-nums">{seconds > 0 ? musicLength(seconds) : 'No music yet'}</span>
        <span className="text-gray-400">{` across ${songsWord(songs)}`}</span>
      </p>
    );
  }

  return (
    <section aria-labelledby="band-storage" className={phone ? 'space-y-3 rounded-xl bg-gray-800 p-3.5' : 'space-y-2'}>
      <div className="flex items-baseline justify-between gap-4">
        <h3 id="band-storage" className={phone ? PHONE.heading : DESKTOP.heading}>Storage</h3>
        {canManagePlan && (
          <Link
            to={`/${bandRoute}/billing`}
            className={phone ? '-my-3 flex min-h-11 items-center px-1 text-[15px] font-semibold text-blue-400' : 'text-xs text-blue-400 hover:text-blue-300'}
          >
            Manage plan
          </Link>
        )}
      </div>
      {meter}
    </section>
  );
}
