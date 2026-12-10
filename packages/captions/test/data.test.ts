// Captions as data: subtitle files read and written (nasty ones included), transcripts read, pages made.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  captionAt, formatTimestamp, fromAlignment, fromElevenLabs, fromOpenAI, fromTranscript, fromWhisperCpp, joinWords, mergeCaptions,
  pageAt, paginate, parseSrt, parseSubtitles, parseTimestamp, parseVtt, scaleCaptions, sentences, shiftCaptions, toSrt, toVtt, wordsOf,
  type Caption
} from '../src/index.ts';

const close = (actual: number, expected: number, message?: string) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? ''} expected ${expected}, got ${actual}`);

test('timestamps: written with hours and milliseconds, read in every form people write them', () => {
  assert.equal(formatTimestamp(3723.5), '01:02:03,500');
  assert.equal(formatTimestamp(3723.5, '.'), '01:02:03.500');
  assert.equal(formatTimestamp(0.0004), '00:00:00,000');
  assert.equal(formatTimestamp(59.9996), '00:01:00,000');
  close(parseTimestamp('01:02:03,500')!, 3723.5);
  close(parseTimestamp('1:02:03.5')!, 3723.5);
  close(parseTimestamp('02:03.250')!, 123.25);
  close(parseTimestamp('02:03')!, 123);
  close(parseTimestamp('100:00:00.000')!, 360000);
  assert.equal(parseTimestamp('soon'), undefined);
});

test('SRT: a byte-order mark, Windows line ends, markup, entities, multi-line cues and a missing blank line', () => {
  const nasty = '﻿1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hello</i> &amp; {\\an8}welcome\r\n\r\n' +
    '2\r\n00:00:03,000 --> 00:00:04,000 X1:100 X2:200 Y1:10 Y2:20\r\n<font color="#ff0000">First line</font>\r\n  second   line  \r\n' +
    '3\r\n0:00:05.5 --> 0:00:06.75\r\nNo blank line before me\r\n\r\n\r\n\r\n' +
    '4\n00:07,000 --> 00:08,000\n<b>no hours</b>\n';
  const lines = parseSrt(nasty);
  assert.equal(lines.length, 4);
  assert.deepEqual(lines[0], { text: 'Hello & welcome', start: 1, end: 2.5 });
  assert.deepEqual(lines[1], { text: 'First line\nsecond line', start: 3, end: 4 });
  assert.deepEqual(lines[2], { text: 'No blank line before me', start: 5.5, end: 6.75 });
  assert.deepEqual(lines[3], { text: 'no hours', start: 7, end: 8 });
});

test('SRT: cues without numbers, a cue of markup only, and text that only looks like a number', () => {
  const lines = parseSrt('00:00:01,000 --> 00:00:02,000\nA\n\n00:00:02,000 --> 00:00:03,000\n<i></i>\n\n7\n00:00:03,000 --> 00:00:04,000\n42\n');
  assert.deepEqual(lines.map(line => line.text), ['A', '42']);
});

test('WebVTT: header, notes, styles, cue identifiers, settings, voices, classes and karaoke timestamps', () => {
  const vtt = `WEBVTT - a title
Kind: captions

STYLE
::cue { color: yellow }

NOTE this is a comment
over two lines

intro
00:01.000 --> 00:04.000 align:start position:10% line:0
<v Ada Lovelace>Hello <c.loud>there</c>, &lt;friend&gt;

00:00:05.000 --> 00:00:07.000
<v.quiet Bob>One <00:00:05.500>two <00:00:06.200>three

3
00:00:08.000 --> 00:00:09.000
<ruby>漢<rt>kan</rt></ruby>字
`;
  const lines = parseVtt(vtt);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { text: 'Hello there, <friend>', start: 1, end: 4, speaker: 'Ada Lovelace' });
  assert.equal(lines[1].speaker, 'Bob');
  assert.deepEqual(lines[1].words, [{ text: 'One', start: 5, end: 5.5 }, { text: 'two', start: 5.5, end: 6.2 }, { text: 'three', start: 6.2, end: 7 }]);
  assert.equal(lines[2].text, '漢字');
  // (either format, from the content)
  assert.equal(parseSubtitles(vtt).length, 3);
  assert.equal(parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\nhi\n').length, 1);
});

test('round trips: what is written reads back the same, through both formats', () => {
  const lines: Caption[] = [
    { text: 'Tom & Jerry <3', start: 0, end: 1.234 },
    { text: 'Two\nlines', start: 1.5, end: 3, speaker: 'Narrator' },
    { text: 'Ünïcödé — 日本語 🎬', start: 3600.001, end: 3601 }
  ];
  const srt = parseSrt(toSrt(lines));
  assert.deepEqual(srt, lines.map(({ speaker: _, ...line }) => line));
  assert.deepEqual(parseVtt(toVtt(lines)), lines);
  assert.deepEqual(parseSrt(toSrt(lines, { newline: '\r\n' })), srt);
  // a blank line inside a caption's text would end the cue: it is dropped on the way out
  assert.deepEqual(parseSrt(toSrt([{ text: 'a\n\nb', start: 0, end: 1 }])), [{ text: 'a\nb', start: 0, end: 1 }]);
  // word times survive VTT as karaoke timestamps
  const timed: Caption[] = [{ text: 'One two\nthree', start: 5, end: 7, words: [{ text: 'One', start: 5, end: 5.5 }, { text: 'two', start: 5.5, end: 6.2 }, { text: 'three', start: 6.2, end: 7 }] }];
  const written = toVtt(timed, { words: true });
  assert.match(written, /One <00:00:05\.500>two\n<00:00:06\.200>three/);
  assert.deepEqual(parseVtt(written), timed);
});

test('whisper.cpp: tokens become words, specials and notes are dropped, split characters are put back together', () => {
  const token = (text: string, from: number, to: number, p = 0.9) => ({ text, offsets: { from, to }, p });
  // '世界' is e4 b8 96 e7 95 8c in UTF-8: whisper writes '世' as two tokens, which a Latin-1 read keeps as bytes
  const bytes = Buffer.from('世界', 'utf8').toString('latin1');
  const json = {
    result: { language: 'en' },
    transcription: [
      { text: ' Captions are data, isn\'t that nice?', offsets: { from: 0, to: 2600 }, tokens: [
        token('[_BEG_]', 0, 0), token(' Capt', 50, 380, 0.5), token('ions', 380, 750, 1), token(' are', 750, 1020), token(' data', 1020, 1240),
        token(',', 1630, 1670), token(' isn', 1700, 1900), token("'t", 1900, 2000), token(' that', 2000, 2200), token(' nice', 2200, 2500), token('?', 2500, 2600),
        token('[_TT_130]', 2600, 2600)
      ] },
      { text: ' [BLANK_AUDIO]', offsets: { from: 2600, to: 4000 }, tokens: [token(' [', 2600, 2700), token('BLANK_AUDIO', 2700, 3900), token(']', 3900, 4000)] },
      { text: ` ${bytes}`, offsets: { from: 4000, to: 5000 }, tokens: [token(` ${bytes.slice(0, 2)}`, 4000, 4300), token(bytes.slice(2, 3), 4300, 4500), token(bytes.slice(3), 4500, 5000)] }
    ]
  };
  const lines = fromWhisperCpp(json);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, "Captions are data, isn't that nice?");
  assert.deepEqual(lines[0].words!.map(word => word.text), ['Captions', 'are', 'data,', "isn't", 'that', 'nice?']);
  close(lines[0].words![0].start, 0.05);
  close(lines[0].words![0].end, 0.75);
  close(lines[0].words![2].end, 1.24, 'a comma does not stretch its word into the pause after it');
  close(lines[0].words![0].confidence!, 0.75);
  assert.equal(joinWords(lines[0].words!), lines[0].text);
  assert.equal(lines[1].text, '世界');
  // (written without spaces: a word a character, each joined to the one before)
  assert.deepEqual(lines[1].words!.map(word => [word.text, word.joined ?? false]), [['世', false], ['界', true]]);
  assert.equal(joinWords(lines[1].words!), '世界');
  // with notes kept
  assert.equal(fromWhisperCpp(json, { annotations: true }).length, 3);
  assert.equal(fromTranscript(json).length, 2);
  assert.throws(() => fromWhisperCpp({} as never), /-ojf/);
});

test('OpenAI verbose_json: words take their punctuation back from the segments', () => {
  const json = {
    text: 'Hello, world. How are you?', language: 'english', duration: 3,
    words: [{ word: 'Hello', start: 0, end: 0.4 }, { word: 'world', start: 0.5, end: 0.9 }, { word: 'How', start: 1.5, end: 1.7 }, { word: 'are', start: 1.7, end: 1.9 }, { word: 'you', start: 1.9, end: 2.3 }],
    segments: [{ text: ' Hello, world.', start: 0, end: 1.2, avg_logprob: -0.1 }, { text: ' How are you?', start: 1.4, end: 2.5, avg_logprob: -0.3 }]
  };
  const lines = fromOpenAI(json);
  assert.deepEqual(lines.map(line => line.text), ['Hello, world.', 'How are you?']);
  assert.deepEqual(lines[0].words!.map(word => word.text), ['Hello,', 'world.']);
  assert.deepEqual(lines[1].words!.map(word => word.text), ['How', 'are', 'you?']);
  close(lines[0].confidence!, Math.exp(-0.1));
  // words only: broken into sentences
  const { segments: _, ...wordsOnly } = json;
  assert.deepEqual(fromOpenAI(wordsOnly).map(line => line.text), ['Hello, world.', 'How are you?']);
  // text only
  assert.deepEqual(fromOpenAI({ text: 'Just text', duration: '2.5' }), [{ text: 'Just text', start: 0, end: 2.5 }]);
  assert.equal(fromTranscript(json).length, 2);
});

test('ElevenLabs speech to text: spacing, sound events, speakers', () => {
  const json = {
    language_code: 'en', text: 'Hi there. (laughs) Yes!',
    words: [
      { text: 'Hi', start: 0, end: 0.3, type: 'word' as const, logprob: -0.05, speaker_id: 'speaker_0' },
      { text: ' ', start: 0.3, end: 0.35, type: 'spacing' as const, speaker_id: 'speaker_0' },
      { text: 'there.', start: 0.35, end: 0.8, type: 'word' as const, speaker_id: 'speaker_0' },
      { text: ' ', start: 0.8, end: 1, type: 'spacing' as const },
      { text: '(laughs)', start: 1, end: 1.6, type: 'audio_event' as const },
      { text: 'Yes!', start: 1.7, end: 2, type: 'word' as const, speaker_id: 'speaker_1' }
    ]
  };
  const lines = fromElevenLabs(json);
  assert.deepEqual(lines.map(line => [line.text, line.speaker]), [['Hi there.', 'speaker_0'], ['Yes!', 'speaker_1']]);
  close(lines[0].words![0].confidence!, Math.exp(-0.05));
  assert.equal(fromElevenLabs(json, { events: true }).flatMap(line => line.words!).length, 4);
  assert.equal(fromTranscript({ transcripts: [json] }).length, 2);
});

test('ElevenLabs text to speech alignment: characters become words', () => {
  const text = 'Go now. Fast';
  const characters = [...text];
  const starts = characters.map((_, i) => i * 0.1), ends = characters.map((_, i) => i * 0.1 + 0.1);
  const reply = { audio_base64: '', alignment: { characters, character_start_times_seconds: starts, character_end_times_seconds: ends }, normalized_alignment: null };
  const lines = fromAlignment(reply);
  assert.deepEqual(lines.map(line => line.text), ['Go now.', 'Fast']);
  assert.deepEqual(lines[0].words!.map(word => [word.text, Math.round(word.start * 10), Math.round(word.end * 10)]), [['Go', 0, 2], ['now.', 3, 7]]);
  assert.equal(fromTranscript(reply).length, 2);
  assert.throws(() => fromTranscript({ hello: 1 }), /does not know/);
});

test('words of a caption without word times are shared out by length', () => {
  const words = wordsOf({ text: 'a bbb', start: 1, end: 2 });
  assert.deepEqual(words.map(word => word.text), ['a', 'bbb']);
  close(words[0].start, 1);
  close(words[0].end, 1 + 2 / 6);
  close(words[1].end, 2);
});

test('shift, scale, merge, find', () => {
  const lines: Caption[] = [{ text: 'a', start: 1, end: 2, words: [{ text: 'a', start: 1, end: 2 }] }];
  assert.deepEqual(shiftCaptions(lines, 2)[0].words![0], { text: 'a', start: 3, end: 4 });
  assert.equal(shiftCaptions(lines, -5)[0].start, 0);
  assert.deepEqual(scaleCaptions(lines, 0.5).map(line => [line.start, line.end]), [[0.5, 1]]);
  assert.throws(() => scaleCaptions(lines, 0), /greater than 0/);
  const merged = mergeCaptions([{ text: 'b', start: 3, end: 4 }], lines, [{ text: 'c', start: 0, end: 0.5 }]);
  assert.deepEqual(merged.map(line => line.text), ['c', 'a', 'b']);
  assert.equal(captionAt(merged, 1.5)?.text, 'a');
  assert.equal(captionAt(merged, 2.5), undefined);
  assert.equal(lines[0].start, 1, 'the input is not changed');
});

test('sentences: broken after a full stop, at a pause, and at a change of speaker', () => {
  const w = (text: string, start: number, speaker?: string) => ({ text, start, end: start + 0.2, ...(speaker ? { speaker } : {}) });
  const lines = sentences([w('One', 0), w('two.', 0.3), w('Three', 0.6), w('four', 3), w('five', 3.3, 'B')]);
  assert.deepEqual(lines.map(line => line.text), ['One two.', 'Three', 'four', 'five']);
  assert.equal(lines[3].speaker, 'B');
});

// a steady speaker: a word every 0.3 s
const speech = (text: string, start = 0, gap = 0.3): Caption => {
  const words = text.split(' ').map((word, i) => ({ text: word, start: start + i * gap, end: start + i * gap + gap * 0.8 }));
  return { text, start, end: words[words.length - 1].end, words };
};

test('pages: by characters and lines, balanced', () => {
  const pages = paginate([speech('the quick brown fox jumps over the lazy dog and runs far away')], { maxCharacters: 16, maxLines: 2, maxDuration: 100 });
  for (const page of pages) {
    assert.ok(page.lines.length <= 2);
    for (const line of page.lines) assert.ok(joinWords(line).length <= 16, `"${joinWords(line)}" is too long`);
  }
  assert.equal(pages.map(page => page.words.map(word => word.text).join(' ')).join(' '), 'the quick brown fox jumps over the lazy dog and runs far away');
  // balanced: 'the quick brown fox' in two lines is 'the quick / brown fox', not 'the quick brown / fox'
  const [first] = paginate([speech('the quick brown fox')], { maxCharacters: 15, maxLines: 2 });
  assert.equal(first.text, 'the quick\nbrown fox');
  assert.equal(paginate([speech('the quick brown fox')], { maxCharacters: 15, balance: false })[0].text, 'the quick brown\nfox');
});

test('pages: by duration, pauses, sentences, word count and captions', () => {
  const words = paginate([speech('one two three four five six seven eight')], { maxCharacters: 100, maxDuration: 1 });
  assert.ok(words.every(page => page.words[page.words.length - 1].end - page.start <= 1));
  const paused = paginate([{ ...speech('a b'), words: [{ text: 'a', start: 0, end: 0.2 }, { text: 'b', start: 2, end: 2.2 }] }]);
  assert.equal(paused.length, 2);
  assert.deepEqual(paginate([speech('Stop. Go on')]).map(page => page.text), ['Stop.', 'Go on']);
  assert.deepEqual(paginate([speech('Stop. Go on')], { sentences: false }).map(page => page.text), ['Stop. Go on']);
  assert.deepEqual(paginate([speech('one two three')], { maxWords: 1 }).map(page => page.text), ['one', 'two', 'three']);
  const two = [speech('first part', 0), speech('second part', 0.6)];
  assert.equal(paginate(two).length, 2);
  assert.equal(paginate(two, { captions: false }).length, 1);
});

test('pages: each is held after its last word, never into the next, and found by time', () => {
  const pages = paginate([speech('one two', 0), speech('three', 5)], { hold: 0.5 });
  close(pages[0].end, 0.3 + 0.24 + 0.5);
  close(pages[1].end, 5.24 + 0.5);
  const touching = paginate([speech('one two three four')], { maxWords: 2, hold: 1 });
  close(touching[0].end, touching[1].start);
  assert.equal(pageAt(pages, 0.1), pages[0]);
  assert.equal(pageAt(pages, 2), undefined);
  assert.equal(pageAt(pages, 5.1), pages[1]);
  assert.equal(pageAt(pages, -1), undefined);
  // an SRT caption without word times is still paged, with estimated times
  assert.equal(paginate(parseSrt('1\n00:00:01,000 --> 00:00:04,000\nA caption read from a file that is long enough for two pages\n'), { maxCharacters: 20, maxLines: 1, maxDuration: 100 }).length, 3);
});
