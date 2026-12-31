// Mixing: the clips of audio.ts as one FFmpeg filter graph. A clip's `envelope` becomes a `volume` expression in it:
// straight lines between samples of it.
import { wrap, type AudioClip } from './audio.ts';
import { hasFilter } from './ffmpeg.ts';
import { EPSILON } from './types.ts';

const n = (value: number) => +value.toFixed(6);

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
  const rate = Math.round(48000 * 2 ** (pitch / 12)), rest = speed / (rate / 48000);
  if (rubberband && Math.abs(rest - 1) > 1e-6) return [`rubberband=tempo=${n(speed)}:pitch=${n(2 ** (pitch / 12))}:pitchq=quality`];
  return ['aresample=48000', `asetrate=${rate}`, 'aresample=48000', ...tempo(rest)];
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
  const audible = clips.filter(clip => clip.volume > 0 && clip.duration > EPSILON && clip.start < duration - EPSILON && clip.start + clip.duration > EPSILON);
  if (!audible.length) return undefined;
  const rubberband = audible.some(clip => clip.pitch) ? options.rubberband ?? hasFilter('rubberband') : false;
  const budget = Math.floor(LEVEL_BUDGET / Math.max(1, audible.filter(clip => clip.envelope).length));
  const inputs: string[][] = [], chains: string[] = [], labels: string[] = [];
  audible.forEach((clip, i) => {
    // (cut to the composition: nothing before 0 or after its end)
    const lead = Math.max(0, -clip.start);
    const start = Math.max(0, clip.start), length = Math.min(clip.duration - lead, duration - start);
    const consumed = length * clip.speed;
    // (the stretch of the file heard; played backwards, what is cut at the front is the stretch's far end)
    let from = clip.reverse ? clip.trim + (clip.duration - lead - length) * clip.speed : clip.trim + lead * clip.speed;
    inputs.push([...(clip.loop ? ['-stream_loop', '-1'] : []), '-i', clip.file]);
    const read: string[] = [];
    if (clip.cycle) {
      // (the stretch it goes round, made exactly its length and repeated, then entered where the clip begins)
      const { from: round, length: lap } = clip.cycle;
      from = round + wrap(from - round, lap);
      read.push(`atrim=start=${n(round)}:duration=${n(lap)}`, 'asetpts=PTS-STARTPTS', 'aresample=48000', `apad=whole_dur=${n(lap)}`,
        `aloop=loop=-1:size=${Math.round(lap * 48000)}`, `atrim=start=${n(from - round)}:duration=${n(consumed)}`, 'asetpts=PTS-STARTPTS');
    } else read.push(`atrim=start=${n(from)}:duration=${n(consumed)}`, 'asetpts=PTS-STARTPTS');
    const level = clip.envelope
      ? ['asetnsamples=n=' + LEVEL_FRAME + ':p=0', 'asetpts=N/SR/TB', `volume='${levelExpression(clip.envelope, length, { offset: lead, scale: clip.volume, budget })}':eval=frame`]
      : clip.volume !== 1 ? [`volume=${n(clip.volume)}`] : [];
    const filters = [
      ...read, ...(clip.reverse ? ['areverse'] : []), ...retime(clip.speed, clip.pitch ?? 0, rubberband),
      'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo',
      ...level,
      ...(clip.fadeIn > 0 && lead === 0 ? [`afade=t=in:st=0:d=${n(Math.min(clip.fadeIn, length))}`] : []),
      ...(clip.fadeOut > 0 && clip.start + clip.duration <= duration + EPSILON ? [`afade=t=out:st=${n(Math.max(0, length - clip.fadeOut))}:d=${n(Math.min(clip.fadeOut, length))}`] : []),
      // (adelay sometimes only moves the timestamps on, as after atempo or a trim, and the silence is then lost on
      // the way to the file: aresample fills the gap with real silence, and the timestamps are counted afresh so
      // that the mix and its final trim agree on where the end is)
      ...(start > 0 ? [`adelay=${Math.round(start * 1000)}:all=1`, 'aresample=48000:async=1:first_pts=0', 'asetpts=N/SR/TB'] : [])
    ];
    chains.push(`[${firstInput + i}:a]${filters.join(',')}[a${i}]`);
    labels.push(`[a${i}]`);
  });
  // (summed as they are, not averaged; padded with silence and cut to the composition's exact length)
  const mixed = audible.length > 1 ? `${labels.join('')}amix=inputs=${audible.length}:normalize=0:dropout_transition=0,` : labels[0];
  chains.push(`${mixed}apad,atrim=duration=${n(duration)}[aout]`);
  return { inputs, filter: chains.join(';'), label: 'aout' };
}
