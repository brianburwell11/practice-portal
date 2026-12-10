// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { irealPageMeta } from './staticFiles';

describe('irealPageMeta', () => {
  it('names the song and artist', () => {
    const meta = irealPageMeta(new URLSearchParams({ title: 'Superstition', artist: 'Stevie Wonder' }));
    expect(meta).toEqual({
      title: '“Superstition” Chord Chart for iReal Pro',
      description: 'The chord chart for Superstition by Stevie Wonder, from Practice Portal. Opens in the iReal Pro app.',
    });
  });

  it('leaves out a missing artist', () => {
    expect(irealPageMeta(new URLSearchParams({ title: 'Superstition' }))?.description)
      .toBe('The chord chart for Superstition, from Practice Portal. Opens in the iReal Pro app.');
  });

  it('keeps the generic page without a title', () => {
    expect(irealPageMeta(new URLSearchParams())).toBeNull();
    expect(irealPageMeta(new URLSearchParams({ title: '  ' }))).toBeNull();
  });
});
