/**
 * Forgiving search, for finding something by typing a bit of its name.
 * Every word typed has to match something in the text, in any order, but it
 * can be the start or middle of a word, skip letters ("sprstn") or have a
 * typo ("supersition"). Initials work too ("dsb" for Don't Stop Believin').
 * Case, accents, punctuation and spacing don't matter: "stopbelievin",
 * "super stition" and "ac dc" all find what they look like.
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

/**
 * Typos (a wrong, missing, extra or swapped letter) between `typed` and the
 * closest stretch of `text`: its start when `anywhere` is false, any part of
 * it when true.
 */
function typos(typed: string, text: string, anywhere: boolean): number {
  let before: number[] = [];
  let prev = Array.from({ length: text.length + 1 }, (_, j) => (anywhere ? 0 : j));
  for (let i = 1; i <= typed.length; i++) {
    const row = [i];
    for (let j = 1; j <= text.length; j++) {
      row[j] = Math.min(
        prev[j] + 1,
        row[j - 1] + 1,
        prev[j - 1] + (typed[i - 1] === text[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && typed[i - 1] === text[j - 2] && typed[i - 2] === text[j - 1]) {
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

/** Typos forgiven in a typed word this long: short words would match nearly anything. */
function allowedTypos(typed: string): number {
  return typed.length >= 8 ? 2 : typed.length >= 4 ? 1 : 0;
}

function wordScore(typed: string, word: string): number {
  if (word === typed) return 10;
  if (word.startsWith(typed)) return 8;
  if (word.includes(typed)) return 5;
  if (skipsLetters(typed, word)) return 3;
  const allowed = allowedTypos(typed);
  return allowed > 0 && typos(typed, word, false) <= allowed ? 2 : 0;
}

/** How well one typed word matches the text's words, or its letters run together. */
function typedScore(typed: string, inText: string[], joined: string): number {
  const best = Math.max(...inText.map((w) => wordScore(typed, w)));
  if (best > 0) return best;
  // Typed across a space ("stopbelievin", "onup").
  if (joined.includes(typed)) return 4;
  // A typo inside a word, or across a space, once there's enough typed to be sure.
  if (typed.length >= 5 && typos(typed, joined, true) <= allowedTypos(typed)) return 1;
  return 0;
}

/** How well `query` matches `text`: 0 for no match, higher is better. */
export function fuzzyScore(query: string, text: string): number {
  const typed = words(query);
  const inText = words(text);
  if (typed.length === 0 || inText.length === 0) return 0;
  const run = typed.join('');
  const joined = inText.join('');
  // The text typed from its start, spaces or not.
  if (joined.startsWith(run)) return 20;
  let total = 0;
  for (const t of typed) {
    const score = typedScore(t, inText, joined);
    if (score === 0) {
      total = 0;
      break;
    }
    total += score;
  }
  const average = total / typed.length;
  const initials = run.length >= 2 && inText.map((w) => w[0]).join('').startsWith(run) ? 6 : 0;
  // Spaces typed in the wrong places ("sto pbel ievin"): the letters alone, run together.
  const together = typed.length > 1 && run.length >= 4 ? typedScore(run, inText, joined) / 2 : 0;
  return Math.max(average, initials, together);
}

/**
 * The items that match, best first. Searching by title by default, A–Z
 * between equals; given `text`, searching that and keeping the items' order
 * between equals.
 */
export function fuzzySearch<T extends { title: string }>(items: readonly T[], query: string): T[];
export function fuzzySearch<T>(items: readonly T[], query: string, text: (item: T) => string): T[];
export function fuzzySearch<T>(items: readonly T[], query: string, text?: (item: T) => string): T[] {
  const textOf = text ?? ((item: T) => (item as { title: string }).title);
  return items
    .map((item) => ({ item, text: textOf(item), score: fuzzyScore(query, textOf(item)) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || (text ? 0 : compareTitles(a.text, b.text)))
    .map((r) => r.item);
}
