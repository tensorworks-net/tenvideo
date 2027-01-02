// Sound as numbers. The core never decodes sound (FFmpeg mixes it as the video is encoded), but a picture of sound
// needs its samples, so this module has FFmpeg decode them to 32-bit floats once and keeps the result in the cache
// folder, named by the file, its size and when it was changed.
//
//   const sound = await loadAudio('music.mp3');                   // mixed to one channel, 48 kHz
//   const both = await loadAudio('music.mp3', { channels: 'all' });
//   const song = await loadAudio(mySong);                          // a source that makes sound: @tensorworks-net/tenvideo-synth, /midi
//
// Anything here that takes sound takes any of: a file FFmpeg can read, a Tenvideo source with sound (a `song()`,
// a `midiSong()`, an `audio()` layer's source, a whole composition) or sound already loaded.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve as resolvePath } from 'node:path';
import { audioMix, defaultCacheDir, ffmpegVersion, TenvideoError, isSource, probe, silentLogger, type AudioClip, type PrepareContext, type Source } from '@tensorworks-net/tenvideo';

// (bumped whenever decoding changes what is kept, so old files in the cache are not used)
const FORMAT = 1;
const BRAND = Symbol.for('tenvideo.visualizer.audio');

export interface AudioData {
  readonly [BRAND]: true;
  readonly name: string;
  readonly sampleRate: number;
  // each channel's samples; just one (the mix) when decoded as mono
  readonly channels: readonly Float32Array[];
  // every channel mixed into one (the same array as channels[0] when there is only one)
  readonly mono: Float32Array;
  readonly duration: number;    // seconds
  // It repeats: a time past its end is that far into it again (a looping song). Otherwise there is silence there.
  readonly loop: boolean;
}

export type AudioInput = string | Source | AudioData;

export const isAudioData = (value: unknown): value is AudioData => !!value && typeof value === 'object' && (value as AudioData)[BRAND] === true;

// Sound you already have as samples, for anything in this module that takes sound
export function audioSamples(channels: Float32Array | readonly Float32Array[], sampleRate: number, { name = 'samples', loop = false }: { name?: string; loop?: boolean } = {}): AudioData {
  const list = Array.isArray(channels) ? [...channels] as Float32Array[] : [channels as Float32Array];
  if (!list.length) throw new TenvideoError('audioSamples: give at least one channel of samples');
  if (!(sampleRate > 0)) throw new TenvideoError('audioSamples: the sample rate must be greater than 0');
  const length = Math.min(...list.map(channel => channel.length));
  let mono = list[0];
  if (list.length > 1) {
    mono = new Float32Array(length);
    for (const channel of list) for (let i = 0; i < length; i++) mono[i] += channel[i] / list.length;
  }
  return { [BRAND]: true, name, sampleRate, channels: list, mono, duration: length / sampleRate, loop };
}

export interface DecodeOptions {
  channels?: 'mono' | 'all';    // Default 'mono': mixed to one, which is all a spectrum or a level needs
  sampleRate?: number;          // Default 48000
  cacheDir?: string;            // where decoded sound is kept. Default: the render's cache folder, or ./.tenvideo
}

const ffmpeg = () => process.env.FFMPEG_PATH || 'ffmpeg';
const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'sound';
const nameOf = (source: Source) => source.name ?? source.kind;

// what has been loaded in this process, by what it was loaded from
const loaded = new Map<string, AudioData>();

function readFloats(file: string): Float32Array {
  const bytes = statSync(file).size, out = new Float32Array(Math.floor(bytes / 4)), view = new Uint8Array(out.buffer);
  const fd = openSync(file, 'r');
  try {
    let done = 0;
    while (done < view.length) {
      const read = readSync(fd, view, done, view.length - done, done);
      if (read <= 0) break;
      done += read;
    }
  } finally { closeSync(fd); }
  return out;
}

// Runs FFmpeg to write raw interleaved floats to `file` (by way of a temporary name, so a cancelled run leaves
// nothing that looks finished), then reads them back as channels.
function decodeTo(file: string, args: string[], channelCount: number, sampleRate: number, name: string, loop: boolean, what: string): AudioData {
  if (!ffmpegVersion()) throw new TenvideoError('ffmpeg was not found. Install FFmpeg (https://ffmpeg.org/download.html) or set FFMPEG_PATH to it.');
  if (!existsSync(file)) {
    mkdirSync(join(file, '..'), { recursive: true });
    const part = `${file}.${process.pid}.part`;
    try {
      execFileSync(ffmpeg(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args, '-ac', String(channelCount), '-ar', String(sampleRate), '-f', 'f32le', part], { stdio: ['ignore', 'ignore', 'pipe'], maxBuffer: 16 << 20 });
      renameSync(part, file);
      writeFileSync(`${file}.json`, JSON.stringify({ channels: channelCount, sampleRate }));
    } catch (error) {
      rmSync(part, { force: true });
      throw new TenvideoError(`could not decode ${what}: ${String((error as { stderr?: Buffer }).stderr ?? (error as Error).message).trim().split('\n').slice(-4).join('\n')}`);
    }
  }
  const floats = readFloats(file);
  if (channelCount === 1) return audioSamples(floats, sampleRate, { name, loop });
  const length = Math.floor(floats.length / channelCount), channels = Array.from({ length: channelCount }, () => new Float32Array(length));
  for (let i = 0, n = 0; i < length; i++) for (let c = 0; c < channelCount; c++) channels[c][i] = floats[n++];
  return audioSamples(channels, sampleRate, { name, loop });
}

function decodeFile(path: string, loop: boolean, name: string, { channels = 'mono', sampleRate = 48000, cacheDir }: DecodeOptions): AudioData {
  const file = resolvePath(path);
  let stat;
  try { stat = statSync(file); } catch { throw new TenvideoError(`${path} was not found`); }
  const key = createHash('sha1').update(JSON.stringify({ FORMAT, file, size: stat.size, changed: stat.mtimeMs, channels, sampleRate })).digest('hex').slice(0, 16);
  const id = `${key}/${loop}`;
  const known = loaded.get(id);
  if (known) return known;
  const out = join(cacheDir ?? defaultCacheDir(), 'visualizer', `${slug(basename(file))}-${key}.f32`);
  let count = existsSync(out) ? cachedChannels(out) : undefined;
  if (count === undefined) {
    // (a file with no sound is said so here, not by FFmpeg; for every channel, ask how many there are)
    const info = probe(file);
    if (!info.audio) throw new TenvideoError(`${path} has no sound in it`);
    count = channels === 'all' ? Math.max(1, info.audio.channels) : 1;
    rmSync(out, { force: true });
  }
  const data = decodeTo(out, ['-i', file, '-map', '0:a:0', '-vn'], count, sampleRate, name, loop, path);
  loaded.set(id, data);
  return data;
}

// A source's sound: its one file when that is all it is (a song, an audio layer), otherwise its clips mixed by
// FFmpeg exactly as the render will mix them.
function decodeSource(source: Source, options: DecodeOptions, who: string): AudioData {
  let clips: AudioClip[];
  try { clips = source.audio?.() ?? []; }
  catch { throw notReady(source, who); }
  if (!source.audio) throw new TenvideoError(`${who}: ${nameOf(source)} has no sound to look at`);
  if (!clips.length) throw notReady(source, who);
  const [only] = clips;
  if (clips.length === 1 && only.start === 0 && only.trim === 0 && only.speed === 1) return decodeFile(only.file, only.loop, nameOf(source), options);
  const duration = source.duration;
  if (duration === undefined || !Number.isFinite(duration))
    throw new TenvideoError(`${who}: ${nameOf(source)} has no length, so there is no knowing how much of its sound to look at. Give it a duration.`);
  const { channels = 'mono', sampleRate = 48000, cacheDir } = options;
  const files = clips.map(clip => { const stat = statSync(clip.file); return [resolvePath(clip.file), stat.size, stat.mtimeMs]; });
  const mix = audioMix(clips, duration, 0);
  if (!mix) throw new TenvideoError(`${who}: ${nameOf(source)} is silent`);
  // (by the mix, which has in it what a function of the clips gives: a level that changes)
  const key = createHash('sha1').update(JSON.stringify({ FORMAT, mix, files, duration, channels, sampleRate })).digest('hex').slice(0, 16);
  const known = loaded.get(key);
  if (known) return known;
  const out = join(cacheDir ?? defaultCacheDir(), 'visualizer', `${slug(nameOf(source))}-${key}.f32`);
  const data = decodeTo(out, [...mix.inputs.flat(), '-filter_complex', mix.filter, '-map', `[${mix.label}]`], channels === 'all' ? 2 : 1, sampleRate, nameOf(source), false, nameOf(source));
  loaded.set(key, data);
  return data;
}

// (the decoded file's own record of how many channels are in it)
function cachedChannels(file: string): number | undefined {
  try { return Number(JSON.parse(readFileSync(`${file}.json`, 'utf8')).channels) || undefined; } catch { return undefined; }
}

const notReady = (source: Source, who: string) => new TenvideoError(
  `${who}: ${nameOf(source)} has not made its sound yet. Put it on a layer of the composition (it is prepared with it), or load it first with \`await loadAudio(source)\` and pass what that gives.`);

// The sound now, without waiting: for a file, for sound already loaded, or for a source that has been prepared.
// Sources in this module call it from their own prepare; level() calls it the first time it is asked for a value.
export function loadAudioNow(input: AudioInput, options: DecodeOptions = {}, who = 'loadAudio'): AudioData {
  if (isAudioData(input)) return input;
  if (typeof input === 'string') return decodeFile(input, false, basename(input), options);
  if (isSource(input)) return decodeSource(input, options, who);
  throw new TenvideoError(`${who}: give a file name, a source with sound, or what loadAudio() returned`);
}

// The sound of a file or a source, decoded. A source that has not been prepared yet is prepared here, with a
// context of its own (a synthesized song writes its WAV to the cache, as it will when the film renders).
export async function loadAudio(input: AudioInput, options: DecodeOptions = {}): Promise<AudioData> {
  if (isSource(input)) {
    let ready = true;
    try { ready = (input.audio?.() ?? []).length > 0; } catch { ready = false; }
    if (!ready && input.prepare) {
      const done = new Map<Source, Promise<void>>();
      const context: PrepareContext = {
        fps: 60, scale: 1, preview: false, reuse: false, log: silentLogger, signal: new AbortController().signal,
        cacheDir: options.cacheDir ?? defaultCacheDir(),
        prepare(inner) {
          let promise = done.get(inner);
          if (!promise) done.set(inner, (promise = Promise.resolve().then(() => inner.prepare?.(context))));
          return promise;
        }
      };
      await context.prepare(input);
    }
  }
  return loadAudioNow(input, options);
}
