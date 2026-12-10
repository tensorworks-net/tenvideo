// Caption files: read in any kind, written beside a render, added to a video as a subtitle track.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ffmpegVersion } from '@tensorworks-net/tenvideo';
import { embedCaptions, formatCaptions, parseSrt, readCaptions, writeCaptionFiles, writeCaptions, type Caption } from '../src/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'tenvideo-caption-files-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const lines: Caption[] = [
  { text: 'First one', start: 0.2, end: 0.9, words: [{ text: 'First', start: 0.2, end: 0.5 }, { text: 'one', start: 0.5, end: 0.9 }] },
  { text: 'And the second, which is longer than a page can hold', start: 1, end: 4 }
];

test('readCaptions: subtitles and transcripts, by content', () => {
  writeFileSync(join(dir, 'a.srt'), '1\n00:00:01,000 --> 00:00:02,000\nhello\n');
  writeFileSync(join(dir, 'a.vtt'), 'WEBVTT\n\n00:01.000 --> 00:02.000\nhello\n');
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ transcription: [{ text: ' hello', offsets: { from: 1000, to: 2000 } }] }));
  writeFileSync(join(dir, 'captions.json'), JSON.stringify(lines));
  for (const name of ['a.srt', 'a.vtt', 'a.json']) assert.deepEqual(readCaptions(join(dir, name)), [{ text: 'hello', start: 1, end: 2 }], name);
  assert.deepEqual(readCaptions(join(dir, 'captions.json')), lines);
  assert.throws(() => readCaptions(join(dir, 'missing.srt')), /could not read/);
});

test('writeCaptions and writeCaptionFiles: the format from the name, beside a video, as pages if asked', () => {
  writeCaptions(join(dir, 'sub', 'b.srt'), lines);
  assert.deepEqual(parseSrt(readFileSync(join(dir, 'sub', 'b.srt'), 'utf8')).map(line => line.text), ['First one', 'And the second, which is longer than a page can hold']);
  assert.throws(() => writeCaptions(join(dir, 'b.txt'), lines), /format/);
  const written = writeCaptionFiles(join(dir, 'out', 'film.mp4'), lines);
  assert.deepEqual(written, [join(dir, 'out', 'film.srt'), join(dir, 'out', 'film.vtt')]);
  assert.ok(readFileSync(written[1], 'utf8').startsWith('WEBVTT'));
  const paged = parseSrt(formatCaptions(lines, 'srt', { pages: { maxCharacters: 20, maxLines: 1 } }));
  assert.ok(paged.length > 2 && paged.every(cue => cue.text.length <= 20));
});

test('embedCaptions: a subtitle track in the video, the picture not encoded again', { skip: ffmpegVersion() ? false : 'FFmpeg is not installed' }, async () => {
  const video = join(dir, 'clip.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64:r=10:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
  await embedCaptions(video, lines, { language: 'eng', title: 'English' });
  const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name:stream_tags=language', '-of', 'json', video], { encoding: 'utf8' });
  const found = (JSON.parse(streams) as { streams: { codec_type: string; codec_name: string; tags?: { language?: string } }[] }).streams;
  assert.deepEqual(found.map(stream => stream.codec_name), ['h264', 'mov_text']);
  assert.equal(found[1].tags?.language, 'eng');
  // the cues, read back out of the file
  const srt = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', video, '-map', '0:s:0', '-f', 'srt', '-'], { encoding: 'utf8' });
  assert.deepEqual(parseSrt(srt).map(cue => [cue.text, cue.start]), [['First one', 0.2], ['And the second, which is longer than a page can hold', 1]]);
  // done again, the track is replaced rather than added
  await embedCaptions(video, lines.slice(0, 1));
  assert.equal((execFileSync('ffprobe', ['-v', 'error', '-select_streams', 's', '-show_entries', 'stream=index', '-of', 'csv=p=0', video], { encoding: 'utf8' }).trim().split('\n')).length, 1);
  assert.ok(!existsSync(join(dir, '.clip.captions.mp4')) && !existsSync(join(dir, '.clip.captions.srt')), 'nothing is left behind');
  await assert.rejects(embedCaptions(join(dir, 'clip.gif'), lines), /cannot hold a subtitle track/);
});
