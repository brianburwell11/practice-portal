import type { CSSProperties } from 'react';
import files from '../../data/brand-files.json';

/** The icon and logo PNGs, each size one click to download. Made by brand/make_downloads.py. */

interface Variant {
  id: keyof typeof files;
  name: string;
  use: string;
  preview: CSSProperties;
}

const checks = (a: string, b: string): CSSProperties => ({
  background: `repeating-conic-gradient(${a} 0 25%, ${b} 0 50%) 0 0 / 20px 20px`,
});
const DARK_CHECKS = checks('#12182d', '#21273f');
const LIGHT_CHECKS = checks('#ffffff', '#e5e7ed');

const GROUPS: { name: string; note: string; columns: string; variants: Variant[] }[] = [
  {
    name: 'Icon',
    note: 'Just the door. For profile pictures, app icons and small spaces.',
    columns: 'sm:grid-cols-3',
    variants: [
      { id: 'icon-transparent', name: 'Transparent', use: 'On any background', preview: DARK_CHECKS },
      { id: 'icon-navy', name: 'Navy background', use: 'Profile pictures', preview: { background: '#080e22' } },
      { id: 'icon-white', name: 'White background', use: 'Documents and print', preview: { background: '#ffffff' } },
    ],
  },
  {
    name: 'Logo',
    note: 'The door with the name.',
    columns: 'sm:grid-cols-2',
    variants: [
      { id: 'logo-transparent-white-text', name: 'Transparent, white text', use: 'On dark backgrounds', preview: DARK_CHECKS },
      { id: 'logo-transparent-dark-text', name: 'Transparent, dark text', use: 'On light backgrounds', preview: LIGHT_CHECKS },
      { id: 'logo-navy', name: 'Navy background', use: 'Posters and slides', preview: { background: '#080e22' } },
      { id: 'logo-white', name: 'White background', use: 'Documents and print', preview: { background: '#ffffff' } },
    ],
  },
];

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-200';

export function BrandDownloads() {
  return (
    <div className="text-sm leading-normal text-gray-200">
      <a
        href="/brand/practice-portal-logos.zip"
        download
        style={{ color: '#fff', textDecoration: 'none' }}
        className={`inline-block rounded-lg bg-blue-600 px-4 py-2 font-medium hover:bg-blue-500 ${FOCUS}`}
      >
        Download all (zip)
      </a>

      {GROUPS.map((group) => (
        <div key={group.name} role="group" aria-label={group.name} className="mt-8">
          <div className="text-lg font-semibold text-gray-100">{group.name}</div>
          <div className="mb-3 text-gray-400">{group.note}</div>
          <div className={`grid gap-x-4 gap-y-6 ${group.columns}`}>
            {group.variants.map((v) => {
              const sizes = files[v.id];
              // Sharp on a 2x screen without loading the largest file.
              const shown = sizes[2];
              return (
                <div key={v.id}>
                  <div
                    className="flex h-40 items-center justify-center rounded-lg border border-gray-700"
                    style={v.preview}
                  >
                    <img
                      src={`/brand/${shown.file}`}
                      width={shown.width}
                      height={shown.height}
                      alt={`Practice Portal ${group.name.toLowerCase()}, ${v.name.toLowerCase()}`}
                      loading="lazy"
                      style={{ width: 'auto', height: 'auto', maxWidth: '84%', maxHeight: group.name === 'Icon' ? 128 : 120, borderRadius: 0 }}
                    />
                  </div>
                  <div className="mt-2 font-semibold text-gray-100">{v.name}</div>
                  <div className="text-gray-400">{v.use}</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {sizes.map((s) => (
                      <a
                        key={s.file}
                        href={`/brand/${s.file}`}
                        download
                        aria-label={`Download ${group.name.toLowerCase()}, ${v.name.toLowerCase()}, ${s.width} by ${s.height} pixels`}
                        style={{ color: 'var(--color-gray-200)', textDecoration: 'none' }}
                        className={`rounded-md bg-gray-700 px-2.5 py-1.5 tabular-nums hover:bg-gray-600 ${FOCUS}`}
                      >
                        {s.width}
                      </a>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
