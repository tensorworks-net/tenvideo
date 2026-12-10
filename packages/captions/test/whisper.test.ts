// Transcription with whisper.cpp, for real: skipped unless whisper.cpp and the model are already on this machine
// (installWhisper() and whisperModel('tiny.en'), or WHISPER_CPP_PATH), since building it takes minutes.
// Set TENVIDEO_TEST_WHISPER_MODEL to test another model.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ffmpegVersion, probe } from '@tensorworks-net/tenvideo';
import { findWhisper, joinWords, transcribe, whisperDir, wordsOf } from '../src/index.ts';

const model = process.env.TENVIDEO_TEST_WHISPER_MODEL ?? 'tiny.en';
const skip = !ffmpegVersion() ? 'FFmpeg is not installed'
  : !findWhisper() ? 'whisper.cpp is not installed (run installWhisper())'
  : !existsSync(join(whisperDir(), 'models', `ggml-${model}.bin`)) ? `the whisper model ${model} has not been downloaded (run whisperModel('${model}'))`
  : false;

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-whisper-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// The speech: said by eSpeak NG when it is installed, otherwise the example's recording (made the same way), with
// words that must be heard in it
function speech(): { file: string; expected: string[] } {
  const file = join(dir, 'speech.wav');
  const line = 'Every word you hear is timed. The captions follow along, word by word, for as long as you speak.';
  if (!spawnSync('espeak-ng', ['-v', 'en-us', '-s', '140', '-w', file, line]).error && existsSync(file))
    return { file, expected: ['every', 'word', 'hear', 'timed', 'captions', 'follow', 'along', 'long', 'speak'] };
  return { file: new URL('../../../examples/assets/speech.m4a', import.meta.url).pathname, expected: ['captions', 'data', 'every', 'word', 'start', 'end', 'computer', 'listens', 'spoken', 'page', 'time', 'talking'] };
}

test(`whisper.cpp transcribes speech into timed words (${model})`, { skip, timeout: 120_000 }, async () => {
  const { file, expected } = speech();
  const cacheDir = join(dir, 'cache');
  const began = Date.now();
  const lines = await transcribe(file, { model, cacheDir, install: false });
  const took = Date.now() - began;
  const words = lines.flatMap(wordsOf);
  const text = joinWords(words).toLowerCase();
  // (a small model mishears a word or two of a synthetic voice: most of them must be there)
  const heard = expected.filter(word => text.includes(word));
  assert.ok(heard.length >= expected.length - 2, `heard "${text}"`);
  // words in order, inside the sound, each with a confidence
  const length = probe(file).duration;
  for (const [i, word] of words.entries()) {
    assert.ok(word.start >= 0 && word.end <= length + 0.1 && word.end >= word.start, `"${word.text}" at ${word.start}–${word.end}`);
    if (i > 0) assert.ok(word.start >= words[i - 1].start, `"${word.text}" starts before the word ahead of it`);
    assert.ok(word.confidence! >= 0 && word.confidence! <= 1);
  }
  // the second time, from the cache
  assert.equal(readdirSync(join(cacheDir, 'captions')).filter(name => name.endsWith('.json')).length, 1);
  const again = Date.now();
  assert.deepEqual(await transcribe(file, { model, cacheDir, install: false }), lines);
  assert.ok(Date.now() - again < Math.max(200, took / 4), 'read from the cache');
});
