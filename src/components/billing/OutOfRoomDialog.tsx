import { useState } from 'react';
import { useBandStore } from '../../store/bandStore';
import { useDialogStore, type OutOfRoom } from '../../store/dialogStore';
import { Modal } from '../ui/Modal';

/**
 * Shown when something being added was refused because the band has used
 * all the hours on its plan. The Owner goes to Plan & Billing to add hours;
 * anyone else can ask the Owner, who gets an email naming them.
 */
export function OutOfRoomDialog() {
  const info = useDialogStore((s) => s.outOfRoom);
  const close = useDialogStore((s) => s.closeOutOfRoom);
  if (!info) return null;
  // Keyed so a new refusal starts fresh.
  return <Dialog key={`${info.bandId}-${info.owner}`} info={info} onClose={close} />;
}

type Asked = 'idle' | 'sending' | 'sent' | 'already' | 'failed';

function Dialog({ info, onClose }: { info: OutOfRoom; onClose: () => void }) {
  const band = useBandStore((s) => s.currentBand);
  const [asked, setAsked] = useState<Asked>('idle');
  const [error, setError] = useState<string | null>(null);
  const billingHref = band && band.id === info.bandId ? `/${band.route}/billing` : null;

  const ask = async () => {
    setAsked('sending');
    setError(null);
    try {
      const res = await fetch(`/api/bands/${encodeURIComponent(info.bandId)}/billing/ask-owner`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Couldn’t reach the Owner. Try again.');
      setAsked(data.alreadyAsked ? 'already' : 'sent');
    } catch (err) {
      setError((err as Error).message);
      setAsked('failed');
    }
  };

  const secondary = 'px-4 py-2 bg-gray-700 hover:bg-gray-600 rounded text-sm text-gray-100';
  const primary = 'px-4 py-2 rounded text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50';

  if (info.owner) {
    return (
      <Modal onClose={onClose} title="Your band is out of hours" zClassName="z-[70]">
        <p className="text-sm text-gray-300">
          The band has used all the hours of music on its plan, so this wasn’t added. Add hours in Plan &amp; Billing,
          or delete a song, to make room. Hours you add can be used right away.
        </p>
        <div className="flex justify-end gap-3">
          <button onClick={onClose} className={secondary}>Not now</button>
          {billingHref && <a href={billingHref} className={primary}>Add hours</a>}
        </div>
      </Modal>
    );
  }

  const done = asked === 'sent' || asked === 'already';
  return (
    <Modal onClose={onClose} title="This band is out of room for music" zClassName="z-[70]" dismissible={asked !== 'sending'}>
      <p className="text-sm text-gray-300">
        {asked === 'sent'
          ? 'We emailed the band’s Owner your request. Once they add hours, you can try again.'
          : asked === 'already'
            ? 'You already requested an upgraded plan today. Once the Owner adds hours, you can try again.'
            : 'The band has used all the hours of music on its plan, so this wasn’t added. Request an upgraded plan and we’ll email the band’s Owner for you.'}
      </p>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      <div className="flex justify-end gap-3">
        <button onClick={onClose} className={secondary} disabled={asked === 'sending'}>{done ? 'Close' : 'Not now'}</button>
        {!done && (
          <button autoFocus onClick={ask} disabled={asked === 'sending'} className={primary}>
            {asked === 'sending' ? 'Requesting…' : 'Request an upgraded plan'}
          </button>
        )}
      </div>
    </Modal>
  );
}
