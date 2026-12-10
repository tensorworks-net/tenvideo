// Captions as data: what was said and when. A caption is a stretch of text with a start and an end in seconds,
// and, when the transcriber gave them, the times of its words. Everything else in this package reads into this
// shape or works from it, so captions from an SRT file, from whisper.cpp and from an API are used the same way.
//
//   const lines: Caption[] = [{ text: 'Hello there.', start: 0.4, end: 1.6 }];
//   shiftCaptions(lines, 2.5)                      the same, two and a half seconds later
//   wordsOf(lines[0])                              its words, timed by estimate when the caption has none
import { TenvideoError } from '@tensorworks-net/tenvideo';

export interface Word {
  text: string;            // the word as written, with its punctuation, without spaces around it
  start: number;           // seconds
  end: number;
  confidence?: number;     // 0 to 1, when the transcriber gave one
  // True when no space comes before it: a word that continues the one before (in Chinese or Japanese, where words
  // are not spaced, or a piece of punctuation the transcriber gave on its own).
  joined?: boolean;
}

export interface Caption {
  text: string;            // may hold line breaks ('\n') where the caption is to be broken
  start: number;           // seconds
  end: number;
  words?: Word[];          // its words, in order, when they are known
  confidence?: number;     // 0 to 1
  speaker?: string;
}

// The text of words, spaced as they were spoken
export function joinWords(words: readonly Pick<Word, 'text' | 'joined'>[]): string {
  let out = '';
  for (const word of words) out += (out && !word.joined ? ' ' : '') + word.text;
  return out;
}

// A caption's words. A caption without timed words (one read from an SRT file) is split at spaces and its time
// shared out by the length of each word, which is close enough to highlight words in time with steady speech.
export function wordsOf(caption: Caption): Word[] {
  if (caption.words?.length) return caption.words;
  const parts = caption.text.split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  // (each word gets time for its letters and one more for the space after it)
  const weights = parts.map(part => part.length + 1), total = weights.reduce((a, b) => a + b, 0);
  const span = Math.max(0, caption.end - caption.start);
  let at = caption.start;
  return parts.map((text, i) => {
    const start = at;
    at += (span * weights[i]) / total;
    return { text, start, end: i === parts.length - 1 ? caption.end : at };
  });
}

// Every word of every caption, in order
export const allWords = (captions: readonly Caption[]): Word[] => captions.flatMap(wordsOf);

// All the text, one caption a line
export const captionsText = (captions: readonly Caption[]): string => captions.map(caption => caption.text.replace(/\s*\n\s*/g, ' ')).join('\n');

// The caption being shown at a time, if any. When two overlap, the one that started last.
export function captionAt(captions: readonly Caption[], time: number): Caption | undefined {
  let found: Caption | undefined;
  for (const caption of captions) if (caption.start <= time && time < caption.end && (!found || caption.start >= found.start)) found = caption;
  return found;
}

const mapTimes = (captions: readonly Caption[], map: (time: number) => number): Caption[] =>
  captions.map(caption => ({
    ...caption,
    start: map(caption.start), end: map(caption.end),
    ...(caption.words ? { words: caption.words.map(word => ({ ...word, start: map(word.start), end: map(word.end) })) } : {})
  }));

// The same captions, `seconds` later (earlier when negative). Times are not let fall below zero.
export const shiftCaptions = (captions: readonly Caption[], seconds: number): Caption[] =>
  mapTimes(captions, time => Math.max(0, time + seconds));

// The same captions with their times multiplied by `factor` about `origin`: for audio that was sped up or slowed
// down (a factor of 0.5 for audio played at twice the speed), or for a frame rate that was conformed.
export function scaleCaptions(captions: readonly Caption[], factor: number, origin = 0): Caption[] {
  if (!(factor > 0)) throw new TenvideoError(`scaleCaptions: the factor must be greater than 0 (it was ${factor})`);
  return mapTimes(captions, time => Math.max(0, origin + (time - origin) * factor));
}

// Several lists of captions as one, in order of time: the halves of a film transcribed apart (shift the second
// first), or two speakers transcribed from their own tracks.
export function mergeCaptions(...lists: readonly (readonly Caption[])[]): Caption[] {
  return lists.flat().map((caption, order) => ({ caption, order }))
    .sort((a, b) => a.caption.start - b.caption.start || a.order - b.order)
    .map(item => item.caption);
}

// Captions from a list of words, broken into sentences: after a full stop, a question or an exclamation, at a
// pause, when the speaker changes, or when a caption would run past `maxDuration`. For transcripts that give
// words and nothing between them and the whole text.
export interface SentenceOptions {
  pause?: number;          // seconds of silence that end a caption. Default 1
  maxDuration?: number;    // seconds. Default 10
}
export function sentences(words: readonly (Word & { speaker?: string })[], { pause = 1, maxDuration = 10 }: SentenceOptions = {}): Caption[] {
  const out: Caption[] = [];
  let run: (Word & { speaker?: string })[] = [];
  const flush = () => {
    if (!run.length) return;
    const caption: Caption = { text: joinWords(run), start: run[0].start, end: run[run.length - 1].end, words: run.map(({ speaker: _, ...word }) => word) };
    const scores = run.map(word => word.confidence).filter((value): value is number => value !== undefined);
    if (scores.length) caption.confidence = scores.reduce((a, b) => a + b, 0) / scores.length;
    if (run[0].speaker !== undefined) caption.speaker = run[0].speaker;
    out.push(caption);
    run = [];
  };
  for (const word of words) {
    const last = run[run.length - 1];
    if (last && (word.start - last.end >= pause || word.speaker !== last.speaker || word.end - run[0].start > maxDuration)) flush();
    run.push(word);
    if (endsSentence(word.text)) flush();
  }
  flush();
  return out;
}

// whether a word ends a sentence (its last mark, before any closing quote or bracket)
export const endsSentence = (text: string): boolean => /[.!?…。！？]["'”’)\]]*$/.test(text);
