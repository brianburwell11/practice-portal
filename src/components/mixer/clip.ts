/** Red warning stripes for a fader's fill past the clip point, unlike any solid track color a band might pick. */
export const CLIP_STRIPES = 'repeating-linear-gradient(135deg, #ef4444 0 3px, #fca5a5 3px 6px)';

/** A volume readout lit up like a clip light while the track is clipping. */
export const CLIP_READOUT = 'bg-red-500! text-white! font-semibold hover:bg-red-600!';

export const MASTER_CLIP_TITLE = 'Clipping: the mix just went over 0 dB at this level. Bring the master down below the stripes, or turn some tracks down.';

export const CLIP_TITLE = 'Clipping: this track\'s loudest peaks go over 0 dB at this level. Bring it down below the stripes.';
