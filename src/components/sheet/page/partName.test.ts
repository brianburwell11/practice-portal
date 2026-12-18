import { describe, expect, it } from 'vitest';
import { partDisplayName } from './partName';

describe('partDisplayName', () => {
  it('uses the name on the staff over the instrument', () => {
    expect(partDisplayName('Trumpet 1', 'Trumpet in B♭')).toBe('Trumpet 1');
  });
  it('turns accidental symbols into characters', () => {
    expect(partDisplayName('Clarinet in B<sym>accidentalFlat</sym> 2', 'Clarinet')).toBe('Clarinet in B♭ 2');
    expect(partDisplayName('Horn in F<sym>accidentalSharp</sym>', 'Horn')).toBe('Horn in F♯');
  });
  it('drops formatting, decodes entities and joins lines', () => {
    expect(partDisplayName('<b>Bass</b> &amp; Keys\nLeft', 'Bass')).toBe('Bass & Keys Left');
  });
  it('falls back to the instrument when the staff has no name', () => {
    expect(partDisplayName('', 'Drumset')).toBe('Drumset');
    expect(partDisplayName('  <i></i> ', 'Drumset')).toBe('Drumset');
  });
});
