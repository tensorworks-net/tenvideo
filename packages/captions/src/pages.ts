// Pages: what is on screen at once. Transcribers hand back sentences ten seconds long; on screen, and above all
// in short vertical video, captions come a few words at a time. paginate() breaks captions into pages of words,
// each with its lines, and says when each page is shown.
//
//   paginate(captions)                                         two lines of up to 32 characters, as subtitles are
//   paginate(captions, { maxCharacters: 16, maxLines: 1 })     a few words at a time, as in short-form video
//   paginate(captions, { maxWords: 1 })                        one word at a time
//
// A page ends before a word that would not fit, at a pause, after a sentence, or when it has been up long enough.
import { allWords, endsSentence, joinWords, wordsOf, type Caption, type Word } from './caption.ts';

export interface Page {
  text: string;            // its lines, joined by '\n'
  start: number;           // seconds: when it appears (its first word's start)
  end: number;             // when it goes: after its last word, held a little (`hold`), but never past the next page
  words: Word[];
  lines: Word[][];         // the same words, broken into lines
  speaker?: string;
}

export interface PageOptions {
  maxCharacters?: number;  // a line's length, in characters. Default 32
  maxLines?: number;       // Default 2
  maxWords?: number;       // on a page. Default: no limit
  maxDuration?: number;    // seconds a page may be up, from its first word's start to its last word's end. Default 4
  pause?: number;          // seconds of silence between words that begin a new page. Default 0.6
  sentences?: boolean;     // a sentence ends its page. Default true
  captions?: boolean;      // each caption begins a new page, so pages never span two. Default true
  hold?: number;           // seconds a page stays after its last word ends, if the next page has not come. Default 0.6
  // Break each page's words into lines of about equal length, rather than filling the first line first. Default true
  balance?: boolean;
}

const length = (words: readonly Word[]) => joinWords(words).length;

// Lines of at most `width` characters, filled from the first (a word longer than a line has a line to itself)
function fill(words: readonly Word[], width: number): Word[][] {
  const lines: Word[][] = [];
  for (const word of words) {
    const line = lines[lines.length - 1];
    if (line && length([...line, word]) <= width) line.push(word);
    else lines.push([word]);
  }
  return lines;
}

// The same words in the same number of lines, broken where the longest line is shortest: "the quick brown fox
// / jumps" becomes "the quick brown / fox jumps".
function balance(words: readonly Word[], count: number): Word[][] {
  if (count <= 1 || words.length <= 1) return [words.slice()];
  // best[k][i]: the least longest line for the first i words in k lines, and where its last line begins
  const n = words.length;
  const best: { cost: number; from: number }[][] = Array.from({ length: count + 1 }, () => Array.from({ length: n + 1 }, () => ({ cost: Infinity, from: 0 })));
  best[0][0].cost = 0;
  for (let k = 1; k <= count; k++) {
    for (let i = 1; i <= n; i++) {
      for (let j = k - 1; j < i; j++) {
        if (best[k - 1][j].cost === Infinity) continue;
        const cost = Math.max(best[k - 1][j].cost, length(words.slice(j, i)));
        if (cost < best[k][i].cost) best[k][i] = { cost, from: j };
      }
    }
  }
  const lines: Word[][] = [];
  for (let k = count, i = n; k > 0; k--) { const from = best[k][i].from; lines.unshift(words.slice(from, i)); i = from; }
  return lines.filter(line => line.length);
}

export function paginate(captions: readonly Caption[], {
  maxCharacters = 32, maxLines = 2, maxWords = Infinity, maxDuration = 4, pause = 0.6,
  sentences = true, captions: byCaption = true, hold = 0.6, balance: balanced = true
}: PageOptions = {}): Page[] {
  const groups: { words: Word[]; speaker?: string }[] = [];
  let current: Word[] = [], speaker: string | undefined;
  const close = () => { if (current.length) groups.push({ words: current, ...(speaker !== undefined ? { speaker } : {}) }); current = []; };
  const source = byCaption ? captions.map(caption => ({ caption, words: wordsOf(caption) })) : [{ caption: undefined, words: allWords(captions) }];
  for (const { caption, words } of source) {
    if (byCaption) { close(); speaker = caption?.speaker; }
    for (const word of words) {
      const last = current[current.length - 1];
      const breaks = last && (
        current.length >= maxWords ||
        fill([...current, word], maxCharacters).length > maxLines ||
        word.end - current[0].start > maxDuration ||
        word.start - last.end >= pause ||
        (sentences && endsSentence(last.text))
      );
      if (breaks) close();
      current.push(word);
    }
  }
  close();

  return groups.map((group, i): Page => {
    const words = group.words, first = words[0], last = words[words.length - 1];
    const filled = fill(words, maxCharacters);
    const lines = balanced && filled.length > 1 ? balance(words, filled.length) : filled;
    const next = groups[i + 1]?.words[0];
    const end = Math.max(last.end, next ? Math.min(next.start, last.end + hold) : last.end + hold);
    const page: Page = { text: lines.map(joinWords).join('\n'), start: first.start, end, words, lines };
    if (group.speaker !== undefined) page.speaker = group.speaker;
    return page;
  });
}

// The index of the page shown at a time, or -1. Pages are in order: a binary search for the last that has started.
export function pageIndexAt(pages: readonly Page[], time: number): number {
  let low = 0, high = pages.length - 1, found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (pages[middle].start <= time) { found = middle; low = middle + 1; } else high = middle - 1;
  }
  return found >= 0 && time < pages[found].end ? found : -1;
}

// The page shown at a time, if any
export const pageAt = (pages: readonly Page[], time: number): Page | undefined => pages[pageIndexAt(pages, time)];

// Pages back into captions, one a page, with their line breaks: to write the pages as an SRT file
export const pagesToCaptions = (pages: readonly Page[]): Caption[] =>
  pages.map(page => ({ text: page.text, start: page.start, end: page.end, words: page.words, ...(page.speaker !== undefined ? { speaker: page.speaker } : {}) }));
