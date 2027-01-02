// Mixing: the clips of audio.ts as one FFmpeg filter graph. A clip's `envelope` becomes a `volume` expression in it:
// straight lines between samples of it.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { audioClip, wrap, type AudioClip } from './audio.ts';
import { hasFilter, runFfmpeg } from './ffmpeg.ts';
import { EPSILON } from './types.ts';

const n = (value: number) => +value.toFixed(6);
// Clips are cut and placed in whole samples of the mix, so that two that meet leave no gap and do not overlap
const RATE = 48000, samples = (seconds: number) => Math.round(seconds * RATE);

// atempo takes 0.5 to 2 in older FFmpegs: a bigger change is several in a row
function tempo(speed: number): string[] {
  const filters: string[] = [];
  let left = speed;
  while (left > 2 + EPSILON) { filters.push('atempo=2'); left /= 2; }
  while (left < 0.5 - EPSILON) { filters.push('atempo=0.5'); left /= 0.5; }
  if (Math.abs(left - 1) > EPSILON) filters.push(`atempo=${n(left)}`);
  return filters;
}

// Speed and pitch, apart. A change of pitch on its own is Rubber Band's where FFmpeg has it (the better sound);
// otherwise, and for a tape's change (pitch and speed together), the sound is resampled as if played faster,
// and atempo puts right the speed that should not have changed.
function retime(speed: number, pitch: number, rubberband: boolean): string[] {
  if (Math.abs(pitch) < 1e-9) return tempo(speed);
  const rate = Math.round(RATE * 2 ** (pitch / 12)), rest = speed / (rate / RATE);
  if (rubberband && Math.abs(rest - 1) > 1e-6) return [`rubberband=tempo=${n(speed)}:pitch=${n(2 ** (pitch / 12))}:pitchq=quality`];
  return [`asetrate=${rate}`, `aresample=${RATE}`, ...tempo(rest)];
}

// ---- levels that change, as FFmpeg expressions ----

// how often an envelope is sampled, and the frames FFmpeg applies a level to: 10 ms at 48 kHz
const LEVEL_RATE = 100, LEVEL_FRAME = 480;
// The whole graph is one command-line argument, which Linux caps at 128 KiB: the envelopes share this much of it
const LEVEL_BUDGET = 96_000;

// A level over `length` seconds as an expression of t (seconds since the clip began to be heard): straight lines
// between samples taken every 10 ms, with the samples that a straight line stands in for (to within `tolerance`)
// left out, so that a fade is a handful of points however long the clip. The lines are found by a binary tree of
// if(lt(t, …)) a few levels deep, never a chain as long as the list: FFmpeg's parser recurses into each if().
// `offset` is how far into the envelope's own time the clip is heard from; `scale` multiplies it.
export function levelExpression(envelope: (time: number) => number, length: number, { offset = 0, scale = 1, budget = LEVEL_BUDGET }: { offset?: number; scale?: number; budget?: number } = {}): string {
  const count = Math.max(2, Math.ceil(length * LEVEL_RATE) + 1);
  const times = new Float64Array(count), values = new Float64Array(count);
  let peak = 0;
  for (let i = 0; i < count; i++) {
    times[i] = i / LEVEL_RATE;
    // (each 10 ms frame gets its middle's level)
    const value = envelope(offset + times[i] + 0.5 / LEVEL_RATE) * scale;
    values[i] = Number.isFinite(value) ? Math.max(0, value) : 0;
    peak = Math.max(peak, values[i]);
  }
  // (a thousandth of the loudest point, then coarser until it fits: a long, busy envelope is drawn more roughly)
  for (let tolerance = Math.max(peak, 1e-3) * 1e-3; ; tolerance *= 2) {
    const kept = simplify(times, values, tolerance);
    const text = tree(kept.map(i => times[i]), kept.map(i => values[i]));
    if (text.length <= budget || kept.length <= 2) return text;
  }
}

// Which samples to keep so that straight lines between them pass within `tolerance` of every one: the lines are
// found in one pass, keeping the range of slopes from the last point kept that still pass every sample since
function simplify(times: Float64Array, values: Float64Array, tolerance: number): number[] {
  const kept = [0];
  let anchor = 0, low = -Infinity, high = Infinity;
  for (let i = anchor + 1; i < times.length; i++) {
    const span = times[i] - times[anchor], slope = (values[i] - values[anchor]) / span;
    if (slope < low || slope > high) {
      // (the line to here misses a sample in between: the point before is kept, and the search starts again there)
      anchor = i - 1;
      kept.push(anchor);
      const again = times[i] - times[anchor];
      low = (values[i] - tolerance - values[anchor]) / again;
      high = (values[i] + tolerance - values[anchor]) / again;
      continue;
    }
    low = Math.max(low, (values[i] - tolerance - values[anchor]) / span);
    high = Math.min(high, (values[i] + tolerance - values[anchor]) / span);
  }
  if (kept[kept.length - 1] !== times.length - 1) kept.push(times.length - 1);
  return kept;
}

const number = (value: number) => {
  const text = +value.toPrecision(9);
  return Math.abs(text) < 1e-9 ? '0' : String(text);
};

function tree(times: number[], values: number[]): string {
  const line = (i: number) => {
    const slope = (values[i + 1] - values[i]) / (times[i + 1] - times[i]);
    if (Math.abs(slope) < 1e-9) return number(values[i]);
    return `${number(values[i])}${slope < 0 ? '-' : '+'}${number(Math.abs(slope))}*(t-${number(times[i])})`;
  };
  const node = (i: number, j: number): string => {
    if (j - i === 1) return line(i);
    const middle = (i + j) >> 1;
    return `if(lt(t,${number(times[middle])}),${node(i, middle)},${node(middle, j)})`;
  };
  const last = times.length - 1;
  return `if(gte(t,${number(times[last])}),${number(values[last])},${node(0, last)})`;
}

export interface AudioMix {
  inputs: string[][];     // FFmpeg arguments for each input file, in order
  filter: string;         // the filter_complex that mixes them into [aout]
  label: string;          // 'aout'
}

export interface AudioMixOptions {
  // shift pitch with FFmpeg's rubberband filter. Default: when this FFmpeg has it
  rubberband?: boolean;
}

// The FFmpeg inputs and filter graph that play `clips` over `duration` seconds. `firstInput` is the index the
// first audio file will have among FFmpeg's inputs (the video comes before it). Undefined when there is no sound.
export function audioMix(clips: readonly AudioClip[], duration: number, firstInput = 1, options: AudioMixOptions = {}): AudioMix | undefined {
  // (cut to the composition: nothing before 0 or after its end)
  const audible = clips.filter(clip => clip.volume > 0).map(clip => {
    const lead = Math.max(0, -clip.start), start = Math.max(0, clip.start), length = Math.min(clip.duration - lead, duration - start);
    const first = samples(start);
    return { clip, lead, start, length, first, count: length > EPSILON ? samples(start + length) - first : 0 };
  }).filter(({ count }) => count > 0);
  if (!audible.length) return undefined;
  const rubberband = audible.some(({ clip }) => clip.pitch) ? options.rubberband ?? hasFilter('rubberband') : false;
  const budget = Math.floor(LEVEL_BUDGET / Math.max(1, audible.filter(({ clip }) => clip.envelope).length));
  const inputs: string[][] = [], chains: string[] = [], labels: string[] = [];
  audible.forEach(({ clip, lead, start, length, first, count }, i) => {
    const consumed = length * clip.speed, retimed = retime(clip.speed, clip.pitch ?? 0, rubberband);
    // (what changes a sound's speed gives a little more or less of it than was asked: it is given more, and cut after)
    const take = Math.max(1, Math.round(count * clip.speed)) + (retimed.length ? Math.ceil(0.1 * RATE * clip.speed) : 0);
    // (the stretch of the file heard; played backwards, what is cut at the front is the stretch's far end)
    let from = clip.reverse ? clip.trim + (clip.duration - lead - length) * clip.speed : clip.trim + lead * clip.speed;
    if (clip.cycle) from = clip.cycle.from + wrap(from - clip.cycle.from, clip.cycle.length);
    // (in samples, and by as much of one later as the clip itself begins later than it was to: a sound cut in two then
    // goes on in the second clip at the very sample after the last of the first)
    const late = (first - start * RATE) * clip.speed;
    let stop = clip.reverse ? Math.round((from + consumed) * RATE - late) : Math.round(from * RATE + late) + take, begin = Math.max(0, stop - take);
    // (a clip from far into its file is read from a little before it, not from the file's start)
    const skip = clip.loop || clip.cycle ? 0 : Math.max(0, Math.floor(begin / RATE) - 1);
    begin -= skip * RATE; stop -= skip * RATE;
    inputs.push([...(clip.loop ? ['-stream_loop', '-1'] : []), ...(skip ? ['-ss', String(skip)] : []), '-i', clip.file]);
    // (a sound that begins after its file's picture, or has holes in it, is silent there and no earlier for it)
    const read = [`aresample=${RATE}:async=1:first_pts=0`];
    if (clip.cycle) {
      // (the stretch it goes round, made exactly its length and repeated, then entered where the clip begins)
      const round = samples(clip.cycle.from), lap = samples(clip.cycle.length);
      read.push(`atrim=start_sample=${round}:end_sample=${round + lap}`, 'asetpts=PTS-STARTPTS', `apad=whole_len=${lap}`,
        `aloop=loop=-1:size=${lap}`);
      begin -= round; stop -= round;
      if (begin < 0) { begin += lap; stop += lap; }
    }
    read.push(`atrim=start_sample=${begin}:end_sample=${stop}`, 'asetpts=PTS-STARTPTS');
    const level = clip.envelope
      ? ['asetnsamples=n=' + LEVEL_FRAME + ':p=0', 'asetpts=N/SR/TB', `volume='${levelExpression(clip.envelope, length, { offset: lead, scale: clip.volume, budget })}':eval=frame`]
      : clip.volume !== 1 ? [`volume=${n(clip.volume)}`] : [];
    const filters = [
      ...read, ...(clip.reverse ? ['areverse'] : []), ...retimed,
      'aformat=sample_fmts=fltp:channel_layouts=stereo',
      ...level,
      ...(clip.fadeIn > 0 && lead === 0 ? [`afade=t=in:st=0:d=${n(Math.min(clip.fadeIn, length))}`] : []),
      ...(clip.fadeOut > 0 && clip.start + clip.duration <= duration + EPSILON ? [`afade=t=out:st=${n(Math.max(0, length - clip.fadeOut))}:d=${n(Math.min(clip.fadeOut, length))}`] : []),
      ...(retimed.length ? [`atrim=end_sample=${count}`] : []),
      // (adelay sometimes only moves the timestamps on, as after atempo or a trim, and the silence is then lost on
      // the way to the file: aresample fills the gap with real silence, and the timestamps are counted afresh so
      // that the mix and its final trim agree on where the end is)
      ...(first > 0 ? [`adelay=${first}S:all=1`, `aresample=${RATE}:async=1:first_pts=0`, 'asetpts=N/SR/TB'] : [])
    ];
    chains.push(`[${firstInput + i}:a]${filters.join(',')}[a${i}]`);
    labels.push(`[a${i}]`);
  });
  // (summed as they are, not averaged; padded with silence and cut to the composition's exact length)
  const mixed = audible.length > 1 ? `${labels.join('')}amix=inputs=${audible.length}:normalize=0:dropout_transition=0,` : labels[0];
  chains.push(`${mixed}apad,atrim=end_sample=${samples(duration)}[aout]`);
  return { inputs, filter: chains.join(';'), label: 'aout' };
}

// FFmpeg is told the whole graph in one argument and opens every clip's file at once, so there can only be so many.
const MOST_AT_ONCE = 100;
// The same sound in fewer clips, if there are more than that: each stretch of it is mixed into a file in `folder` first
export async function mixedDown(clips: readonly AudioClip[], duration: number, folder: string, signal?: AbortSignal): Promise<readonly AudioClip[]> {
  if (clips.length <= MOST_AT_ONCE) return clips;
  const inOrder = [...clips].sort((a, b) => a.start - b.start), mixed: AudioClip[] = [];
  mkdirSync(folder, { recursive: true });
  for (let i = 0; i < inOrder.length; i += MOST_AT_ONCE) {
    signal?.throwIfAborted();
    // (from a whole second on, so that every clip keeps its place to the sample)
    const some = inOrder.slice(i, i + MOST_AT_ONCE), start = Math.floor(Math.max(0, some[0].start));
    const length = Math.min(duration, some.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0)) - start;
    const mix = audioMix(some.map(clip => ({ ...clip, start: clip.start - start })), length, 0);
    if (!mix) continue;
    const file = join(folder, `${clips.length}-${mixed.length}.wav`);
    const running = runFfmpeg([...mix.inputs.flat(), '-filter_complex', mix.filter, '-map', `[${mix.label}]`, '-c:a', 'pcm_f32le', '-rf64', 'auto', file], 'mixing the sound');
    running.child.stdin.end();
    await running.done;
    mixed.push(audioClip(file, { start, duration: length }));
  }
  return mixedDown(mixed, duration, folder, signal);
}
