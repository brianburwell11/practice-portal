import { describe, expect, it } from 'vitest';
import { fuzzySearch } from './fuzzySearch';

const songs = [
  'Superstition', 'Don’t Stop Believin’', 'The Chicken', 'Move On Up', 'September',
  'Stop', 'Déjà Vu', 'Sir Duke', 'I Wish', 'Uptown Funk',
].map((title) => ({ title }));
const find = (q: string) => fuzzySearch(songs, q).map((s) => s.title);

describe('fuzzySearch', () => {
  it('matches the start of any word, in any order', () => {
    expect(find('chick')).toEqual(['The Chicken']);
    expect(find('believin stop')).toEqual(['Don’t Stop Believin’']);
    expect(find('moveon')).toEqual(['Move On Up']);
  });

  it('puts the closest match first', () => {
    expect(find('stop')).toEqual(['Stop', 'Don’t Stop Believin’']);
    expect(find('up')[0]).toBe('Uptown Funk');
  });

  it('ignores case, accents and apostrophes', () => {
    expect(find('deja')).toEqual(['Déjà Vu']);
    expect(find('DONT')).toEqual(['Don’t Stop Believin’']);
  });

  it('forgives typos, swapped and skipped letters', () => {
    expect(find('supersition')).toEqual(['Superstition']);
    expect(find('setpember')).toEqual(['September']);
    expect(find('sprstn')).toEqual(['Superstition']);
  });

  it('finds a title by its initials', () => {
    expect(find('dsb')).toEqual(['Don’t Stop Believin’']);
  });

  it('forgives missing, extra and misplaced spaces', () => {
    expect(find('stopbelievin')).toEqual(['Don’t Stop Believin’']);
    expect(find('onup')).toEqual(['Move On Up']);
    expect(find('super stition')).toEqual(['Superstition']);
    expect(find('sir  duke')).toEqual(['Sir Duke']);
    expect(find('uptownfunk')).toEqual(['Uptown Funk']);
  });

  it('forgives a typo with a missing space, or mid-word', () => {
    expect(find('stopbeleivin')).toEqual(['Don’t Stop Believin’']);
    expect(find('perstiton')).toEqual(['Superstition']);
  });

  it('ignores extra and missing punctuation', () => {
    expect(find('dont-stop!')).toEqual(['Don’t Stop Believin’']);
    expect(find('sir.duke')).toEqual(['Sir Duke']);
    expect(find('déjà-vu')).toEqual(['Déjà Vu']);
  });

  it('searches any text, keeping the given order between equals', () => {
    const people = [
      { id: 2, text: 'Sam Rivers sam@example.com The Funk Unit' },
      { id: 1, text: 'Ana Ortiz ana.ortiz@example.com The Funk Unit' },
    ];
    const search = (q: string) => fuzzySearch(people, q, (p) => p.text).map((p) => p.id);
    expect(search('funkunit')).toEqual([2, 1]);
    expect(search('anaortiz')).toEqual([1]);
    expect(search('ortz')).toEqual([1]);
    expect(search('rivres')).toEqual([2]);
  });

  it('finds nothing for nonsense or only punctuation', () => {
    expect(find('zzxq')).toEqual([]);
    expect(find('stop zzxq')).toEqual([]);
    expect(find(' - ')).toEqual([]);
  });
});
