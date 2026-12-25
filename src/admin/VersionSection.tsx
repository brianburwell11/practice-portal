import { useEffect, useState } from 'react';
import { getJson } from './adminFetch';
import { When } from './When';

/** What `GET /api/admin/version` answers (server/core/version.ts). */
interface ServerVersion {
  commit: string | null;
  commitUrl: string | null;
  subject: string | null;
  dirty: boolean;
  release: number | null;
  builtAt: string | null;
  deployedAt: string | null;
  startedAt: string;
  machine: { id: string; region: string | null } | null;
}

/** The commit this page's own bundle was built from (the Dockerfile sets it). */
const pageCommit: string = import.meta.env.VITE_GIT_COMMIT || '';

const short = (commit: string) => commit.slice(0, 7);

/**
 * The site admin dashboard's first section: which build the server runs,
 * linked to its commit on GitHub, and when it was deployed. It also says when
 * this page is from an older build than the server, which a reload fixes.
 */
export function VersionSection() {
  const [version, setVersion] = useState<ServerVersion | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getJson<ServerVersion>('/api/admin/version').then(setVersion).catch((err) => setError(err.message));
  }, []);

  const stalePage = !!version?.commit && !!pageCommit && pageCommit !== version.commit;

  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold text-gray-100">Version</h2>
      {error ? (
        <p className="text-sm text-red-300">{error}</p>
      ) : !version ? (
        <p className="text-gray-500">Loading…</p>
      ) : (
        <div className="rounded-lg border border-gray-800 bg-white/[0.03] px-4 py-3 max-w-3xl space-y-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-xl font-semibold text-gray-100">
              {version.release ? `Release v${version.release}` : 'Release unknown'}
            </span>
            {version.commit && version.commitUrl ? (
              <a
                href={version.commitUrl}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-sm text-blue-300 hover:text-blue-200 underline underline-offset-2"
                title={`${version.commit} on GitHub`}
              >
                {short(version.commit)}
              </a>
            ) : (
              <span className="text-sm text-gray-500">Commit unknown</span>
            )}
            {version.subject && <span className="text-sm text-gray-300 min-w-0 break-words">{version.subject}</span>}
          </div>

          {version.dirty && (
            <p className="text-sm text-amber-300">This deploy included changes that weren’t committed, so it isn’t exactly this commit.</p>
          )}
          {!version.commit && (
            <p className="text-sm text-gray-500">
              Deployed without <code className="text-gray-400">npm run deploy</code>, so the server doesn’t know its commit.
            </p>
          )}

          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div>
              <dt className="text-xs uppercase tracking-wide text-gray-500">Deployed</dt>
              <dd className="text-gray-200">{version.deployedAt ? <When at={version.deployedAt} /> : <span className="text-gray-600">Unknown</span>}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-gray-500">Built</dt>
              <dd className="text-gray-200">{version.builtAt ? <When at={version.builtAt} /> : <span className="text-gray-600">Unknown</span>}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-gray-500">Running since</dt>
              <dd className="text-gray-200" title="Machines stop when idle, so this is when it last woke up">
                <When at={version.startedAt} />
                {version.machine && (
                  <span className="text-gray-500"> on {version.machine.id}{version.machine.region ? ` (${version.machine.region})` : ''}</span>
                )}
              </dd>
            </div>
          </dl>

          {stalePage && (
            <div className="flex flex-wrap items-center gap-3 rounded border border-amber-700/60 bg-amber-900/20 px-3 py-2 text-sm text-amber-200">
              <span>This page is from an older build ({short(pageCommit)}).</span>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-2.5 py-1 rounded bg-gray-700 hover:bg-gray-600 text-gray-100"
              >
                Reload
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
