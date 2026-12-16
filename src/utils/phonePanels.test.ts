import { beforeEach, describe, expect, it } from 'vitest';
import { phonePanelOpen, rememberPhonePanel } from './phonePanels';

describe('phonePanels', () => {
  beforeEach(() => window.localStorage.clear());

  it('starts with the song list: no lyrics or chords', () => {
    expect(phonePanelOpen('chords')).toBe(false);
    expect(phonePanelOpen('lyrics')).toBe(false);
  });

  it('remembers each panel on its own', () => {
    rememberPhonePanel('lyrics', true);
    expect(phonePanelOpen('lyrics')).toBe(true);
    expect(phonePanelOpen('chords')).toBe(false);
    rememberPhonePanel('lyrics', false);
    expect(phonePanelOpen('lyrics')).toBe(false);
  });

  it('ignores a corrupt setting', () => {
    window.localStorage.setItem('practice-portal.phoneReading', 'not json');
    expect(phonePanelOpen('lyrics')).toBe(false);
  });
});
