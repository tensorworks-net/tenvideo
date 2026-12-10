// Transcripts from speech-to-text tools, read into captions with their word times:
//
//   fromWhisperCpp(json)        whisper.cpp's full JSON (`whisper-cli -ojf`): segments of tokens with times
//   fromOpenAI(json)            OpenAI's transcription API, response_format 'verbose_json' with words and segments
//   fromElevenLabs(json)        ElevenLabs speech to text: words, spacing and sound events, with speakers
//   fromAlignment(json)         ElevenLabs text to speech "with timestamps": the time of every character
//   fromTranscript(json)        any of these, told apart by their shape
//
// Each takes the parsed JSON. `readCaptions(file)` (files.ts) reads a file of any kind, subtitles included.
import { TenvideoError } from '@tensorworks-net/tenvideo';
import { sentences, type Caption, type Word } from './caption.ts';

const mean = (values: readonly number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined);

// ---- whisper.cpp ----

export interface WhisperCppToken {
  text: string;
  offsets: { from: number; to: number };     // milliseconds
  id?: number;
  p?: number;                                // probability, 0 to 1
}
export interface WhisperCppSegment {
  text: string;
  offsets: { from: number; to: number };     // milliseconds
  tokens?: WhisperCppToken[];
  speaker_turn_next?: boolean;
}
export interface WhisperCppJson {
  result?: { language?: string };
  transcription: WhisperCppSegment[];
}

export interface WhisperCppOptions {
  // Keep the notes whisper writes for what is not speech ([BLANK_AUDIO], [MUSIC], [ Silence ]). Default false
  annotations?: boolean;
}

// whisper.cpp writes its JSON a token at a time, and a token can be part of a character: a Chinese character is
// often two tokens. Read as UTF-8, each half becomes a replacement character. Read as Latin-1 instead (as
// transcribe() does), every byte survives as a character of its own, and a word's bytes put back together decode
// properly. A string from a file read the usual way is left as it is.
const asText = (bytes: string): string => {
  if (!/[\x80-\xff]/.test(bytes) || /[^\x00-\xff]/.test(bytes)) return bytes;
  const decoded = Buffer.from(bytes, 'latin1').toString('utf8');
  return decoded.includes('\ufffd') ? bytes : decoded;
};
// (bytes that end part way through a character, which the next token finishes)
const unfinished = (bytes: string) => /[\x80-\xff]/.test(bytes) && !/[^\x00-\xff]/.test(bytes) && Buffer.from(bytes, 'latin1').toString('utf8').includes('\ufffd');
// (scripts written without spaces between words: each token of them is a word of its own)
const unspaced = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const isSpecial = (token: WhisperCppToken) => /^\[_[A-Z]+_?\d*\]$/.test(token.text) || /^<\|.*\|>$/.test(token.text);
// (whisper's notes for what is not speech are bracketed: [BLANK_AUDIO], [MUSIC], [ Silence ], (wind blowing))
const isAnnotation = (text: string) => /^\s*(\[[^\]]*\]|\([^)]*\))\s*$/.test(text);

export function fromWhisperCpp(json: WhisperCppJson, { annotations = false }: WhisperCppOptions = {}): Caption[] {
  if (!json || !Array.isArray(json.transcription)) throw new TenvideoError('fromWhisperCpp: this is not whisper.cpp JSON (it has no "transcription" list). Run whisper-cli with -ojf (--output-json-full).');
  const captions: Caption[] = [];
  for (const segment of json.transcription) {
    const text = asText(segment.text).trim();
    if (!text || (!annotations && isAnnotation(text))) continue;
    const caption: Caption = { text, start: segment.offsets.from / 1000, end: segment.offsets.to / 1000 };
    const tokens = (segment.tokens ?? []).filter(token => !isSpecial(token));
    if (tokens.length) {
      // Tokens become words: one that begins with a space begins a word, anything else continues the word before,
      // except in a script that has no spaces. A token that ends part way through a character is first joined
      // to the tokens that finish it.
      const pieces: WhisperCppToken[][] = [];
      for (const token of tokens) {
        const last = pieces[pieces.length - 1];
        if (last && unfinished(last.map(t => t.text).join(''))) last.push(token); else pieces.push([token]);
      }
      const groups: WhisperCppToken[][] = [];
      for (const piece of pieces) {
        const text = asText(piece.map(t => t.text).join(''));
        if (!groups.length || /^\s/.test(text) || unspaced.test(text)) groups.push([...piece]);
        else groups[groups.length - 1].push(...piece);
      }
      const words: Word[] = [];
      for (const group of groups) {
        const wordText = asText(group.map(token => token.text).join('')).trim();
        if (!wordText) continue;
        if (!annotations && isAnnotation(wordText)) continue;
        // (the token times, not the --dtw ones: checked against the silences in a recording, the token times
        // fall at the gaps between words, and the dtw times later, near the end of each token)
        const start = group[0].offsets.from / 1000;
        // (a mark of punctuation is given the silence after the word as its time: the word ends with its last
        // spoken token, so that a pause after it is seen as one)
        const spoken = group.filter(token => /[\p{L}\p{N}]/u.test(asText(token.text)) || /[\x80-\xff]/.test(token.text));
        const ending = (spoken.length ? spoken : group)[(spoken.length ? spoken : group).length - 1];
        const word: Word = { text: wordText, start, end: Math.max(start, ending.offsets.to / 1000) };
        const confidence = mean(group.map(token => token.p).filter((p): p is number => typeof p === 'number'));
        if (confidence !== undefined) word.confidence = confidence;
        if (!/^\s/.test(group[0].text) && words.length) word.joined = true;
        words.push(word);
      }
      // (no word runs into the next)
      for (let i = 0; i < words.length; i++) {
        if (i + 1 < words.length && words[i].end > words[i + 1].start) words[i].end = Math.max(words[i].start, words[i + 1].start);
      }
      if (words.length) {
        caption.words = words;
        caption.confidence = mean(words.map(word => word.confidence).filter((p): p is number => p !== undefined));
        if (caption.confidence === undefined) delete caption.confidence;
      }
    }
    captions.push(caption);
  }
  return captions;
}

// ---- OpenAI ----

export interface OpenAIWord { word: string; start: number; end: number }
export interface OpenAISegment { text: string; start: number; end: number; avg_logprob?: number; no_speech_prob?: number }
export interface OpenAITranscription {
  text: string;
  language?: string;
  duration?: number | string;
  words?: OpenAIWord[];
  segments?: OpenAISegment[];
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// The API gives words without their punctuation ("Hello" for "Hello,"), and the punctuation only in each segment's
// text. Each word is matched to the next written word that spells the same, and takes that word as written.
function punctuate(words: Word[], written: string): Word[] {
  const tokens = written.trim().split(/\s+/).filter(Boolean);
  let at = 0;
  return words.map(word => {
    for (let look = at; look < Math.min(tokens.length, at + 4); look++) {
      if (letters(tokens[look]) === letters(word.text) && letters(word.text)) { at = look + 1; return { ...word, text: tokens[look] }; }
    }
    return word;
  });
}

export function fromOpenAI(json: OpenAITranscription): Caption[] {
  if (!json || typeof json.text !== 'string') throw new TenvideoError('fromOpenAI: this is not an OpenAI transcription (it has no "text"). Ask for response_format "verbose_json".');
  const words: Word[] = (json.words ?? []).map(word => ({ text: word.word.trim(), start: word.start, end: Math.max(word.start, word.end) })).filter(word => word.text);
  const segments = (json.segments ?? []).filter(segment => segment.text.trim());
  if (segments.length) {
    // (each word belongs to the segment its middle falls in)
    let next = 0;
    return segments.map((segment, i) => {
      const caption: Caption = { text: segment.text.trim(), start: segment.start, end: segment.end };
      const mine: Word[] = [];
      const limit = i + 1 < segments.length ? segments[i + 1].start : Infinity;
      while (next < words.length && (words[next].start + words[next].end) / 2 < limit) mine.push(words[next++]);
      if (mine.length) caption.words = punctuate(mine, caption.text);
      if (segment.avg_logprob !== undefined) caption.confidence = Math.exp(segment.avg_logprob);
      return caption;
    });
  }
  if (words.length) return sentences(punctuate(words, json.text));
  const duration = Number(json.duration) || 0;
  return json.text.trim() ? [{ text: json.text.trim(), start: 0, end: duration }] : [];
}

// ---- ElevenLabs speech to text ----

export interface ElevenLabsWord {
  text: string;
  start: number;
  end: number;
  type: 'word' | 'spacing' | 'audio_event';
  logprob?: number;
  speaker_id?: string;
}
export interface ElevenLabsTranscript {
  text: string;
  language_code?: string;
  words: ElevenLabsWord[];
}

export interface ElevenLabsOptions {
  // Keep sound events ("(laughter)") as words. Default false
  events?: boolean;
  pause?: number;          // seconds of silence that end a caption. Default 1
}

export function fromElevenLabs(json: ElevenLabsTranscript | { transcripts: ElevenLabsTranscript[] }, { events = false, pause = 1 }: ElevenLabsOptions = {}): Caption[] {
  if (json && 'transcripts' in json && Array.isArray(json.transcripts)) {
    // (several channels, each transcribed: their captions together, in time)
    return json.transcripts.flatMap(one => fromElevenLabs(one, { events, pause })).sort((a, b) => a.start - b.start);
  }
  const transcript = json as ElevenLabsTranscript;
  if (!transcript || !Array.isArray(transcript.words)) throw new TenvideoError('fromElevenLabs: this is not an ElevenLabs transcript (it has no "words" list)');
  const words: (Word & { speaker?: string })[] = [];
  let spaced = true;
  for (const item of transcript.words) {
    if (item.type === 'spacing') { spaced = true; continue; }
    if (item.type === 'audio_event' && !events) { spaced = true; continue; }
    const text = item.text.trim();
    if (!text) { spaced = true; continue; }
    const word: Word & { speaker?: string } = { text, start: item.start, end: Math.max(item.start, item.end) };
    if (item.logprob !== undefined) word.confidence = Math.exp(item.logprob);
    if (item.speaker_id !== undefined) word.speaker = item.speaker_id;
    if (!spaced && words.length) word.joined = true;
    words.push(word);
    spaced = false;
  }
  return sentences(words, { pause });
}

// ---- ElevenLabs text to speech, with timestamps ----

export interface CharacterAlignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}
export interface AlignmentOptions {
  // Use the alignment of the text as it was spoken (numbers spelled out) rather than as it was written. Default false
  normalized?: boolean;
  pause?: number;
}

// The reply of /v1/text-to-speech/…/with-timestamps (or just its `alignment`): words are the runs of characters
// between spaces, from the first one's start to the last one's end.
export function fromAlignment(
  json: CharacterAlignment | { alignment?: CharacterAlignment | null; normalized_alignment?: CharacterAlignment | null },
  { normalized = false, pause = 1 }: AlignmentOptions = {}
): Caption[] {
  const wrapped = json as { alignment?: CharacterAlignment | null; normalized_alignment?: CharacterAlignment | null };
  const alignment = 'characters' in json ? json : (normalized ? wrapped.normalized_alignment ?? wrapped.alignment : wrapped.alignment ?? wrapped.normalized_alignment);
  if (!alignment || !Array.isArray(alignment.characters)) throw new TenvideoError('fromAlignment: this has no character alignment (characters and their start and end times)');
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = alignment;
  const words: Word[] = [];
  let current: Word | undefined;
  characters.forEach((character, i) => {
    if (/^\s+$/.test(character) || !character) { current = undefined; return; }
    if (!current) { current = { text: '', start: starts[i] ?? 0, end: ends[i] ?? starts[i] ?? 0 }; words.push(current); }
    current.text += character;
    current.end = Math.max(current.end, ends[i] ?? current.end);
  });
  return sentences(words, { pause });
}

// ---- any of them ----

// A transcript of any kind above, told apart by its shape
export function fromTranscript(json: unknown, options: WhisperCppOptions & ElevenLabsOptions & AlignmentOptions = {}): Caption[] {
  const value = json as Record<string, unknown>;
  if (Array.isArray(value)) {
    if (value.every(item => item && typeof item.text === 'string' && typeof item.start === 'number')) return value as Caption[];
  } else if (value && typeof value === 'object') {
    if (Array.isArray(value.transcription)) return fromWhisperCpp(value as unknown as WhisperCppJson, options);
    if (Array.isArray(value.transcripts) || (Array.isArray(value.words) && (value.words as ElevenLabsWord[]).some(word => 'type' in word))) return fromElevenLabs(value as unknown as ElevenLabsTranscript, options);
    if (Array.isArray(value.characters) || value.alignment || value.normalized_alignment) return fromAlignment(value as unknown as CharacterAlignment, options);
    if (typeof value.text === 'string') return fromOpenAI(value as unknown as OpenAITranscription);
    if (Array.isArray(value.captions)) return fromTranscript(value.captions, options);
  }
  throw new TenvideoError('This transcript is in a form Tenvideo does not know. It reads whisper.cpp full JSON, OpenAI verbose_json, ElevenLabs speech to text and text-to-speech alignments, and lists of captions.');
}

