import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useBandStore } from '../store/bandStore';
import { useSongStore } from '../store/songStore';
import { useSetlistStore } from '../store/setlistStore';
import { useSessionStore } from '../store/sessionStore';
import type { BandConfig } from '../audio/types';
import { Modal } from '../components/ui/Modal';

interface Props {
  band: BandConfig;
  onClose: () => void;
}

export function DeleteBandModal({ band, onClose }: Props) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bandsManifest = useBandStore((s) => s.bandsManifest);
  const setBandsManifest = useBandStore((s) => s.setBandsManifest);
  const setCurrentBand = useBandStore((s) => s.setCurrentBand);
  const setManifest = useSongStore((s) => s.setManifest);
  const setSelectedSong = useSongStore((s) => s.setSelectedSong);
  const setActiveSetlist = useSetlistStore((s) => s.setActiveSetlist);
  const setIndex = useSetlistStore((s) => s.setIndex);
  const navigate = useNavigate();

  const plan = useSessionStore((s) => s.bands.find((b) => b.id === band.id)?.plan);
  const hasPlan = plan?.state === 'paid' || plan?.state === 'grace';
  // Whether the plan is yearly decides the refund: only the Owner can read
  // billing, so anyone else (a site admin) sees the sentence for both.
  const [interval, setPlanInterval] = useState<'month' | 'year' | null>(null);
  useEffect(() => {
    if (!hasPlan) return;
    let live = true;
    fetch(`/api/bands/${band.id}/billing`)
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (live && b?.subscription?.interval) setPlanInterval(b.subscription.interval); })
      .catch(() => {});
    return () => { live = false; };
  }, [band.id, hasPlan]);
  const expected = `delete ${band.name}`;
  const canDelete = acknowledged && confirmation === expected && !deleting;

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);

    try {
      const res = await fetch(`/api/bands/${band.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.error ?? 'Delete failed');
      }

      if (bandsManifest) {
        setBandsManifest({ bands: bandsManifest.bands.filter((b) => b.id !== band.id) });
      }
      setCurrentBand(null);
      setSelectedSong(null);
      setManifest({ songs: [] });
      setActiveSetlist(null);
      setIndex([]);

      onClose();
      navigate('/');
    } catch (err) {
      setError((err as Error).message);
      setDeleting(false);
    }
  };

  return (
    <Modal onClose={onClose} title="Delete Band" titleClassName="text-lg font-semibold text-red-400" dismissible={!deleting}>
      <div className="text-sm text-gray-300 space-y-2">
        <p>
          This will permanently delete the band{' '}
          <span className="font-semibold text-gray-100">{band.name}</span> and all of its data,
          including songs, setlists, audio stems, lyrics, and logo.
        </p>
        {hasPlan && (
          <p>
            {interval === 'year'
              ? `Its yearly ${plan.name} plan ends now, and the whole months left after the current one are refunded to your card.`
              : interval === 'month'
                ? `Its monthly ${plan.name} plan ends now, with no refund for the rest of the month.`
                : `Its ${plan.name} plan ends now. A yearly plan gets the whole months left after the current one refunded. A monthly plan isn’t refunded for the rest of the month.`}
          </p>
        )}
        <p className="text-red-400 font-medium">This action is irreversible.</p>
      </div>

      <label className="flex items-start gap-2 text-sm text-gray-300 cursor-pointer">
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(e) => setAcknowledged(e.target.checked)}
          disabled={deleting}
          className="mt-0.5"
        />
        <span>Yes, I understand this will permanently delete the band and all its data.</span>
      </label>

      <div>
        <label className="block text-sm text-gray-400 mb-1">
          Type <span className="font-mono text-gray-300">{expected}</span> to confirm:
        </label>
        <input
          type="text"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          className="w-full bg-gray-800 border border-gray-600 rounded px-3 py-2 text-sm text-gray-200 focus:outline-none focus:border-red-500"
          placeholder={expected}
          disabled={deleting || !acknowledged}
        />
      </div>

      {error && (
        <div className="bg-red-900/30 border border-red-700 rounded p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-3">
        <button
          onClick={onClose}
          disabled={deleting}
          className="px-4 py-2 bg-gray-700 hover:bg-gray-600 disabled:opacity-50 rounded text-sm"
        >
          Cancel
        </button>
        <button
          onClick={handleDelete}
          disabled={!canDelete}
          className="px-4 py-2 bg-red-700 hover:bg-red-600 disabled:bg-gray-700 disabled:text-gray-500 rounded text-sm font-medium"
        >
          {deleting ? 'Deleting...' : 'Delete Forever'}
        </button>
      </div>
    </Modal>
  );
}
