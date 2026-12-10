// Subtitle files: SubRip (.srt) and WebVTT (.vtt), read and written.
//
//   const lines = parseSubtitles(readFileSync('talk.srt', 'utf8'));     either format, told apart by its content
//   writeFileSync('talk.vtt', toVtt(lines));
//
// Reading is forgiving, because subtitle files in the wild are: a byte-order mark, Windows line ends, times
// without hours or with a full stop for a comma, a missing blank line between cues, cue numbers or none, VTT cue
// settings and SRT coordinates (ignored), and markup (<i>, <font>, {\an8}, <c.yellow>) taken out of the text. A
// VTT voice tag (<v Ada>) becomes the caption's speaker, and VTT's in-cue timestamps (karaoke) become word times.
import type { Caption, Word } from './caption.ts';

// ---- times ----

// 3723.5 → '01:02:03,500' (SRT) or '01:02:03.500' (VTT)
export function formatTimestamp(seconds: number, separator: ',' | '.' = ','): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${separator}${pad(ms % 1000, 3)}`;
}

// '01:02:03,500', '1:02:03.5', '02:03.500', '02:03' → seconds. The digits after the separator are a fraction.
const TIME = String.raw`(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,:](\d+))?`;
const timeOf = (hours: string | undefined, minutes: string, seconds: string, fraction: string | undefined) =>
  Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds) + (fraction ? Number(`0.${fraction}`) : 0);
export function parseTimestamp(text: string): number | undefined {
  const match = text.trim().match(new RegExp(`^${TIME}$`));
  return match ? timeOf(match[1], match[2], match[3], match[4]) : undefined;
}
const TIMING = new RegExp(String.raw`^\s*${TIME}\s*-+>\s*${TIME}(.*)$`);

// ---- markup ----

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '‎', rlm: '‏' };
const decodeEntities = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
  if (name[0] === '#') return String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
  return ENTITIES[name.toLowerCase()] ?? whole;
});

interface Cleaned { text: string; speaker?: string; words?: Word[] }

// A cue's text without its markup. `start` and `end` are the cue's, for VTT's in-cue timestamps.
function clean(raw: string, start: number, end: number): Cleaned {
  let speaker: string | undefined;
  // (VTT voice: <v Ada> or <v.loud Ada>)
  raw = raw.replace(/<v(?:\.[^\s>]*)?\s+([^>]*)>/gi, (_, name: string) => { speaker ??= name.trim(); return ''; });
  // (ruby text, the small reading above a character, is not part of the line)
  raw = raw.replace(/<rt>[\s\S]*?<\/rt>/gi, '');
  // (karaoke timestamps: <00:00:01.200> marks where the next words begin)
  const marks: { at: number; offset: number }[] = [];
  let stripped = '';
  const pieces = raw.split(/(<[^>]*>|\{\\[^}]*\})/);
  for (const piece of pieces) {
    if (!piece) continue;
    if (piece.startsWith('{\\')) continue;                                  // SSA override in SRT: {\an8}, {\i1}
    if (piece.startsWith('<')) {
      const at = parseTimestamp(piece.slice(1, -1));
      if (at !== undefined) marks.push({ at, offset: stripped.length });
      continue;                                                             // any other tag: <i>, </b>, <font …>, <c.x>, <ruby>
    }
    stripped += piece;
  }
  const lines = decodeEntities(stripped).split('\n').map(line => line.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
  const text = lines.join('\n');
  const cleaned: Cleaned = { text };
  if (speaker) cleaned.speaker = speaker;
  if (marks.length) cleaned.words = karaoke(stripped, marks, start, end);
  return cleaned;
}

// Words timed by VTT in-cue timestamps: each word starts at the last mark at or before it.
function karaoke(text: string, marks: { at: number; offset: number }[], start: number, end: number): Word[] | undefined {
  const words: { text: string; start: number }[] = [];
  for (const match of text.matchAll(/\S+/g)) {
    let at = start;
    for (const mark of marks) if (mark.offset <= match.index) at = mark.at;
    words.push({ text: decodeEntities(match[0]), start: at });
  }
  if (!words.length) return undefined;
  return words.map((word, i) => ({ text: word.text, start: word.start, end: Math.max(word.start, i + 1 < words.length ? words[i + 1].start : end) }));
}

// ---- reading ----

// Either format: a file that begins with WEBVTT is read as VTT, anything else as SRT.
export function parseSubtitles(content: string): Caption[] {
  return /^﻿?\s*WEBVTT/.test(content) ? parseVtt(content) : parseSrt(content);
}

export const parseSrt = (content: string): Caption[] => parseCues(content, 'srt');
export const parseVtt = (content: string): Caption[] => parseCues(content, 'vtt');

// Both formats are cues of a timing line and text; they differ in their header, their comments and what may come
// before a timing line. Cues are found by their timing lines rather than by blank lines, so a file with a blank
// line missing still reads.
function parseCues(content: string, format: 'srt' | 'vtt'): Caption[] {
  const lines = content.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const cues: { start: number; end: number; text: string[] }[] = [];
  let cue: { start: number; end: number; text: string[] } | undefined;
  let blockStart = true;     // the line comes after a blank line (or begins the file)
  let skipping = false;      // inside a VTT header, NOTE, STYLE or REGION block
  let firstOfBlock = -1;     // index in cue.text of a line that began a block: a cue identifier, if a timing line follows
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { blockStart = true; skipping = false; if (cue) { cues.push(cue); cue = undefined; } continue; }
    const starts = blockStart;
    blockStart = false;
    if (skipping) continue;
    if (format === 'vtt' && starts && !cue && /^(WEBVTT|NOTE|STYLE|REGION)\b/.test(line)) { skipping = true; continue; }
    const timing = line.match(TIMING);
    if (timing) {
      // (the line before, when it began its block or is a bare SRT number, was the cue's identifier)
      if (cue) {
        if (cue.text.length - 1 === firstOfBlock || (format === 'srt' && /^\s*\d+\s*$/.test(cue.text[cue.text.length - 1] ?? ''))) cue.text.pop();
        if (cue.text.length) cues.push(cue);
      }
      cue = { start: timeOf(timing[1], timing[2], timing[3], timing[4]), end: timeOf(timing[5], timing[6], timing[7], timing[8]), text: [] };
      firstOfBlock = -1;
      continue;
    }
    // text with no cue open: an identifier waiting for its timing line, or stray text (ignored)
    if (!cue) { cue = { start: NaN, end: NaN, text: [line] }; firstOfBlock = 0; continue; }
    if (starts) firstOfBlock = cue.text.length;
    cue.text.push(line);
  }
  if (cue) cues.push(cue);

  const captions: Caption[] = [];
  for (const { start, end, text } of cues) {
    if (!Number.isFinite(start)) continue;
    const cleaned = clean(text.join('\n'), start, end);
    if (!cleaned.text) continue;
    const caption: Caption = { text: cleaned.text, start, end: Math.max(start, end) };
    if (cleaned.words) caption.words = cleaned.words;
    if (cleaned.speaker) caption.speaker = cleaned.speaker;
    captions.push(caption);
  }
  return captions;
}

// ---- writing ----

export interface WriteOptions {
  newline?: '\n' | '\r\n';      // Default '\n'
}

// (a blank line inside a cue would end it: lines are kept, empty ones dropped)
const cueLines = (text: string) => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

export function toSrt(captions: readonly Caption[], { newline = '\n' }: WriteOptions = {}): string {
  return captions.filter(caption => cueLines(caption.text).length).map((caption, i) =>
    [String(i + 1), `${formatTimestamp(caption.start, ',')} --> ${formatTimestamp(caption.end, ',')}`, ...cueLines(caption.text)].join(newline) + newline
  ).join(newline);
}

export interface VttOptions extends WriteOptions {
  // Write each word's start as an in-cue timestamp, for players that highlight words (karaoke). Default false
  words?: boolean;
  // Write the speaker as a voice tag (<v Ada>). Default true
  speakers?: boolean;
}

const escapeVtt = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function toVtt(captions: readonly Caption[], { newline = '\n', words = false, speakers = true }: VttOptions = {}): string {
  const cues = captions.filter(caption => cueLines(caption.text).length).map(caption => {
    let body = cueLines(caption.text).map(escapeVtt).join(newline);
    if (words && caption.words?.length) {
      // (each word found in the caption's text, so the text's own line breaks are kept between them)
      const lines = cueLines(caption.text).join('\n');
      let at = 0, timed = '';
      for (const [i, word] of caption.words.entries()) {
        const found = lines.indexOf(word.text, at);
        if (found < 0) { timed = ''; break; }
        const between = lines.slice(at, found);
        timed += (between.includes('\n') ? newline : i > 0 && between ? ' ' : '') + (i > 0 ? `<${formatTimestamp(word.start, '.')}>` : '') + escapeVtt(word.text);
        at = found + word.text.length;
      }
      // (words that do not spell the text, which was edited after they were timed: the text wins)
      if (timed) body = timed;
    }
    if (speakers && caption.speaker) body = `<v ${caption.speaker.replace(/[<>]/g, '')}>${body}`;
    return `${formatTimestamp(caption.start, '.')} --> ${formatTimestamp(caption.end, '.')}${newline}${body}${newline}`;
  });
  return [`WEBVTT${newline}`, ...cues].join(newline);
}
