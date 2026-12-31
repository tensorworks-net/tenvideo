// One video made by several machines. A frame is a function of the composition and its number, so any machine can
// draw and encode any stretch of it. The stretches are then put one after another as they are, without encoding
// anything again: each begins with a key frame and needs nothing from the one before.
//
//   const parts = planParts({ frames, fps, parts: 4 });                      // [[0, 239], [240, 479], …]
//   await renderPart(film, parts[1], { format, out: 'part-1.mp4' });         // on any machine, in any order
//   await renderSound(film, { format, out: 'sound.m4a' });                   // once: the sound is not cut up
//   await joinParts(['part-0.mp4', …], { format, sound: 'sound.m4a', frames, fps, out: 'film.mp4' });
//
// The machines have to agree: the same composition, Tenvideo, fonts and encoder. `mp4({ encoder: 'software' })` is
// the format to give them, since 'auto' may find a graphics card on one of them. joinParts() refuses parts whose
// streams were not made alike, and checks that the whole has every frame, each at its own time.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve as resolvePath } from 'node:path';
import { ffprobePath, probe, runFfmpeg, type MediaInfo } from './ffmpeg.ts';
import { loadComposition, isCompositionRef, type CompositionRef } from './load.ts';
import { audioMix } from './mix.ts';
import { mp4, stageFile, type OutputFormat } from './output.ts';
import { planParts, type FramePart, type PlanPartsOptions } from './project/parts.ts';
import { createRenderer, render, type RenderOptions, type RenderResult, type RendererOptions } from './render.ts';
import type { Source } from './source.ts';
import { TenvideoError } from './types.ts';

export { planParts, type FramePart, type PlanPartsOptions };

const joinable = (format: OutputFormat): OutputFormat => {
  if (!format.partSound) throw new TenvideoError(`${format.name} cannot be made in parts (mp4, hevc, av1 and prores can)`);
  return format;
};

export interface RenderPartOptions extends Omit<RenderOptions, 'range' | 'frameRange' | 'formats' | 'muted' | 'profile'> {
  format?: OutputFormat;      // Default mp4({ encoder: 'software' }); the same for every part and for the join
}
const partFormat = (format?: OutputFormat) => joinable(format ?? mp4({ encoder: 'software' }));

// The pictures of one part, encoded, without sound
export const renderPart = (input: Source | CompositionRef, part: FramePart, { format, ...options }: RenderPartOptions = {}): Promise<RenderResult> =>
  render(input, { ...options, formats: [partFormat(format)], frameRange: part, muted: true });

export interface RenderSoundOptions extends RendererOptions {
  format?: OutputFormat;      // the video's: it says how its sound is encoded
  out: string;                // .m4a for the MP4 formats, .wav for ProRes
}

// The whole sound, encoded as `format` has it. Resolves with undefined, and writes nothing, when there is none.
export async function renderSound(input: Source | CompositionRef, { format, out, ...options }: RenderSoundOptions): Promise<string | undefined> {
  const sound = partFormat(format).partSound!(), source = isCompositionRef(input) ? await loadComposition(input) : input;
  const renderer = await createRenderer(source, options);
  let silent: boolean;
  try { silent = !audioMix(renderer.audio(), renderer.frames / renderer.fps); } finally { await renderer.close(); }
  if (silent) return undefined;
  const { files, problems } = await render(input, { ...options, formats: [sound], out });
  if (problems.length) throw new TenvideoError(problems.join('; '));
  return files[0].path;
}

export interface JoinPartsOptions {
  out: string;
  frames: number;             // the whole video's, which is checked
  fps: number;
  sound?: string;             // what renderSound() wrote
  format?: OutputFormat;      // Default mp4
  signal?: AbortSignal;
}

// What has to be the same in every part for one decoder to play them all: codec, size, and the codec's own header
function streamOf(file: string): string {
  const read = execFileSync(ffprobePath(), ['-v', 'error', '-select_streams', 'v:0', '-show_data_hash', 'sha256', '-show_entries',
    'stream=codec_name,profile,width,height,pix_fmt,r_frame_rate,time_base,extradata_hash,color_range,color_space', '-of', 'compact=p=0', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (!read) throw new TenvideoError(`${file} has no video in it`);
  return read;
}

// Every frame of the file at its own time: how far the worst is from it, in frames, and how many there are
function timing(file: string, fps: number): { frames: number; worst: number } {
  const text = execFileSync(ffprobePath(), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], { encoding: 'utf8', maxBuffer: 1 << 30 });
  const times = Float64Array.from(text.split('\n').map(line => line.replace(',', '').trim()).filter(Boolean), Number).sort();
  let worst = 0;
  times.forEach((time, i) => { worst = Math.max(worst, Math.abs((time - times[0]) * fps - i)); });
  return { frames: times.length, worst: Math.max(worst, times.length ? Math.abs(times[0] * fps) : 0) };
}

// The parts, in the order given, as one file with the sound. Nothing is encoded again.
export async function joinParts(parts: readonly string[], { out, frames, fps, sound, format, signal }: JoinPartsOptions): Promise<{ path: string; info: MediaInfo }> {
  if (!parts.length) throw new TenvideoError('there are no parts to join');
  const kind = partFormat(format), path = resolvePath(out);
  if (extname(path).toLowerCase() !== kind.extension) throw new TenvideoError(`${kind.name} is written as ${kind.extension}, not ${basename(path)}`);
  const first = streamOf(parts[0]);
  for (const part of parts.slice(1)) {
    if (streamOf(part) !== first) throw new TenvideoError(`${basename(part)} was not encoded as ${basename(parts[0])} was: render every part with the same Tenvideo, format and software encoder`);
  }
  const folder = mkdtempSync(join(tmpdir(), 'tenvideo-join-')), staged = stageFile(path);
  try {
    const list = join(folder, 'parts.txt');
    writeFileSync(list, parts.map(part => `file '${resolvePath(part).replaceAll("'", "'\\''")}'\n`).join(''));
    const running = runFfmpeg(['-f', 'concat', '-safe', '0', '-i', list, ...(sound ? ['-i', resolvePath(sound)] : []), '-map', '0:v:0', ...(sound ? ['-map', '1:a:0'] : []),
      '-c', 'copy', ...(/codec_name=hevc/.test(first) ? ['-tag:v', 'hvc1'] : []), '-movflags', '+faststart', staged.target], 'joining the parts');
    running.child.stdin.end();
    const stop = () => { running.child.kill('SIGKILL'); };
    signal?.addEventListener('abort', stop, { once: true });
    try { await running.done; } catch (error) { signal?.throwIfAborted(); throw error; } finally { signal?.removeEventListener('abort', stop); }
    const info = probe(staged.target), made = timing(staged.target, fps);
    if (made.frames !== frames) throw new TenvideoError(`the joined video has ${made.frames} frames, not ${frames}: a part is missing or was cut short`);
    if (made.worst > 0.1) throw new TenvideoError(`a frame of the joined video is ${made.worst.toFixed(2)} frames from its time`);
    if (sound && !info.audio) throw new TenvideoError('the joined video is missing its sound');
    staged.commit();
    return { path, info };
  } catch (error) {
    staged.discard();
    throw error;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
