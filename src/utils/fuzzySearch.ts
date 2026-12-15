/**
 * Forgiving title search, for picking a song by typing a bit of its name.
 * Every word typed has to match something in the title, in any order, but it
 * can be the start or middle of a word, skip letters ("sprstn") or have a
 * typo ("supersition"). Initials work too ("dsb" for Don't Stop Believin').
 * Case, accents and punctuation don't matter.
 */
import { compareTitles } from './titleSort';

function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\p{M}'’‘]/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Typos (a wrong, missing, extra or swapped letter) between `typed` and the closest start of `word`. */
function typosToPrefix(typed: string, word: string): number {
  let before: number[] = [];
  let prev = Array.from({ length: word.length + 1 }, (_, j) => j);
  for (let i = 1; i <= typed.length; i++) {
    const row = [i];
    for (let j = 1; j <= word.length; j++) {
      row[j] = Math.min(
        prev[j] + 1,
        row[j - 1] + 1,
        prev[j - 1] + (typed[i - 1] === word[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1]) {
        row[j] = Math.min(row[j], before[j - 2] + 1);
      }
    }
    before = prev;
    prev = row;
  }
  return Math.min(...prev);
}

/** `typed`'s letters appear in `word` in order, from its first letter. */
function skipsLetters(typed: string, word: string): boolean {
  if (typed.length < 3 || typed[0] !== word[0]) return false;
  let i = 0;
  for (const c of word) if (c === typed[i]) i++;
  return i === typed.length;
}

function wordScore(typed: string, word: string): number {
  if (word === typed) return 10;
  if (word.startsWith(typed)) return 8;
  if (word.includes(typed)) return 5;
  if (skipsLetters(typed, word)) return 3;
  // Short words would match nearly anything with a typo allowed.
  const allowed = typed.length >= 8 ? 2 : typed.length >= 4 ? 1 : 0;
  return allowed > 0 && typosToPrefix(typed, word) <= allowed ? 2 : 0;
}

/** How well `query` matches `title`: 0 for no match, higher is better. */
export function fuzzyScore(query: string, title: string): number {
  const typed = words(query);
  const inTitle = words(title);
  if (typed.length === 0 || inTitle.length === 0) return 0;
  const run = typed.join('');
  // The title typed from its start, spaces or not.
  if (inTitle.join('').startsWith(run)) return 20;
  let total = 0;
  for (const t of typed) {
    const best = Math.max(...inTitle.map((w) => wordScore(t, w)));
    if (best === 0) {
      total = 0;
      break;
    }
    total += best;
  }
  const average = total / typed.length;
  const initials = run.length >= 2 && inTitle.map((w) => w[0]).join('').startsWith(run) ? 6 : 0;
  return Math.max(average, initials);
}

/** The items whose title matches, best first (A–Z between equals). */
export function fuzzySearch<T extends { title: string }>(items: readonly T[], query: string): T[] {
  return items
    .map((item) => ({ item, score: fuzzyScore(query, item.title) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || compareTitles(a.item.title, b.item.title))
    .map((r) => r.item);
}
