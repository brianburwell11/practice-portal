/** The accidental symbols MuseScore writes into names, as the characters they show. */
const SYMBOLS: Record<string, string> = {
  accidentalFlat: '♭',
  accidentalSharp: '♯',
  accidentalNatural: '♮',
  accidentalDoubleFlat: '𝄫',
  accidentalDoubleSharp: '𝄪',
};

/**
 * A part's name as words: the name written on its staff ("Trumpet 1"), in
 * MuseScore's markup, made plain text, or else its instrument's ("Trumpet in
 * B♭"), which two parts of the same instrument share.
 */
export function partDisplayName(staffName: string, instrumentName: string): string {
  const plain = staffName
    .replace(/<sym>(\w+)<\/sym>/g, (_, sym: string) => SYMBOLS[sym] ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return plain || instrumentName;
}
