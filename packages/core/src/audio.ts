// Sound. Frames are composited by Tenvideo; sound is mixed by FFmpeg as the video is encoded. A source says
// what sound it brings as clips in its own time; each group maps its layers' clips into its own time (moved by
// the layer's start, cut to the span the layer is shown, played at its speed and volume, repeated if it loops,
// backwards if it is reversed); and the clips that reach the top become one FFmpeg filter graph.
//
// A level that changes over time (a fade of any shape, music ducked under a voice) travels with its clip as a
// function, `envelope`, and becomes a `volume` expression in the graph: straight lines between samples of it.
import { execFileSync } from 'node:child_process';
import { resolve, type Animatable, type AnimationInfo } from './animate.ts';
import { ffmpegPath } from './ffmpeg.ts';
import type { Layer, Timing } from './layer.ts';
import { EPSILON, TenvideoError } from './types.ts';

export interface AudioClip {
  file: string;
  start: number;       // when it begins, seconds, in the time of whoever reports it
  duration: number;    // how long it plays there
  trim: number;        // seconds into the file where it begins (for a reversed clip: the start of the stretch it plays)
  speed: number;       // 1 is normal; the file is consumed `speed` seconds a second
  volume: number;      // 1 is the file's own level
  fadeIn: number;      // seconds
  fadeOut: number;
  loop: boolean;       // the file repeats to fill `duration`
  // Its fades are of what is heard: where a layer cuts the clip short, the fade moves to the cut. (Without it a
  // fade belongs to the clip's own end and is lost with it: a cut is then a cut.)
  fadeAtCuts?: boolean;
  // A level that changes over time, multiplying `volume`: given seconds since the clip began, in the time of
  // whoever reports it. Sampled a hundred times a second when it is mixed.
  envelope?: (time: number) => number;
  pitch?: number;      // semitones it is shifted by, apart from what its speed does. Default 0
  reverse?: boolean;   // the stretch of the file it covers plays from its end to its beginning
  // A stretch of the file it goes round and round, in seconds of the file: on reaching from + length it carries on
  // from `from`. The sound of a layer that loops.
  cycle?: { from: number; length: number };
}

export const audioClip = (file: string, clip: Partial<Omit<AudioClip, 'file'>> & { duration: number }): AudioClip =>
  ({ file, start: 0, trim: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: false, ...clip });

// A source's volume as a clip's: a plain number stays a number, a function of time becomes an envelope (its time
// is the source's own, which is the clip's when the clip starts at 0)
export function clipLevel(volume: Animatable<number>, duration: number): Pick<AudioClip, 'volume' | 'envelope'> {
  if (typeof volume === 'number') return { volume };
  const info: AnimationInfo = { duration, fps: 60 };
  return { volume: 1, envelope: time => resolve(volume, time, info) };
}

const wrap = (value: number, length: number) => ((value % length) + length) % length;

// a looping layer repeating a sound more often than this is a mistake (an FFmpeg input each time)
const MOST_REPEATS = 500;

// A layer's source's clips, as they sound in the layer's group: `span` is when the layer is on (its timing, cut to
// its group's end). `fps` is the render's, for volume animations that ask.
export function layerAudio(item: Layer, span: Timing, fps = 60): AudioClip[] {
  const { props, source } = item;
  const level = props.volume ?? 1;
  if (props.visible === false || (typeof level === 'number' && level <= 0)) return [];
  // (a held frame is silent; a remap is heard only when it plays at one steady speed, forwards or backwards)
  if (props.freeze !== undefined) return [];
  const info: AnimationInfo = { duration: span.duration, fps };
  let trim = props.trim ?? 0, speed = props.speed ?? 1, reverse = props.reverse === true;
  if (props.timeRemap !== undefined) {
    const steady = steadyRemap(props.timeRemap, info);
    if (!steady) return [];
    ({ trim, speed, reverse } = steady);
  }
  const length = source.duration, looping = props.loop === true && !!length && Number.isFinite(length);
  // the stretch of the source's own time that the layer plays (forwards, before any looping)
  const from = trim, to = trim + span.duration * speed;
  const clips = source.audio?.(looping ? length : to) ?? [];
  if (!clips.length) return [];
  const played = looping ? repeated(clips, length!, from, to, reverse, layerLabel(item)) : clips;
  const gain = typeof level === 'number' ? undefined : level, constant = typeof level === 'number' ? level : 1;
  const shift = (props.pitch ?? 0) + (props.keepPitch === false ? 12 * Math.log2(speed) : 0);

  const out: AudioClip[] = [];
  for (const clip of played) {
    const begin = Math.max(clip.start, from), end = Math.min(clip.start + clip.duration, to);
    if (!(end - begin > EPSILON)) continue;
    const head = begin - clip.start, tail = clip.start + clip.duration - end;
    // when in the layer it begins: played backwards, the end of the stretch comes first
    const at = reverse ? (to - end) / speed : (begin - from) / speed;
    // (a fade survives only at an end that was not cut off, unless the clip asks to keep them)
    const keep = clip.fadeAtCuts === true;
    const fadeIn = head > EPSILON && !keep ? 0 : clip.fadeIn / speed, fadeOut = tail > EPSILON && !keep ? 0 : clip.fadeOut / speed;
    // the start of the stretch of the file it now covers (cut at both ends; a backwards clip's tail is its start)
    let trimmed = clip.reverse ? clip.trim + tail * clip.speed : clip.trim + head * clip.speed;
    if (clip.cycle) trimmed = clip.cycle.from + wrap(trimmed - clip.cycle.from, clip.cycle.length);
    const own = clip.envelope;
    const envelope = own || gain
      ? (time: number) => (own ? own(reverse ? end - clip.start - time * speed : head + time * speed) : 1) * (gain ? resolve(gain, at + time, info) : 1)
      : undefined;
    const pitch = (clip.pitch ?? 0) + shift;
    out.push({
      file: clip.file,
      start: span.start + at,
      duration: (end - begin) / speed,
      trim: trimmed,
      speed: clip.speed * speed,
      volume: clip.volume * constant,
      fadeIn: reverse ? fadeOut : fadeIn,
      fadeOut: reverse ? fadeIn : fadeOut,
      loop: clip.loop,
      ...(keep ? { fadeAtCuts: true } : {}),
      ...(envelope ? { envelope } : {}),
      ...(Math.abs(pitch) > 1e-9 ? { pitch } : {}),
      ...(!!clip.reverse !== reverse ? { reverse: true } : {}),
      ...(clip.cycle ? { cycle: clip.cycle } : {})
    });
  }
  return out;
}

const layerLabel = (item: Layer) => item.props.name ?? item.source.name ?? item.source.kind;

// A looping layer's source's clips laid end to end over the stretch [from, to] of its unwrapped time. A clip that
// is the whole of each pass (a video's sound) becomes one clip that goes round its stretch of the file; anything
// else is repeated once a pass.
function repeated(clips: readonly AudioClip[], length: number, from: number, to: number, reverse: boolean, label: string): AudioClip[] {
  const out: AudioClip[] = [];
  const phase = wrap(from, length);
  for (const clip of clips) {
    const whole = clip.start <= EPSILON && clip.start + clip.duration >= length - EPSILON && !clip.loop && !clip.reverse && !clip.cycle;
    if (whole && !reverse) {
      const own = clip.envelope;
      out.push({
        ...clip,
        start: from, duration: to - from,
        trim: clip.trim + (phase - clip.start) * clip.speed,
        cycle: { from: clip.trim, length: length * clip.speed },
        // (its own fades were at each pass's ends: kept only when they belong to what is heard)
        fadeIn: clip.fadeAtCuts ? clip.fadeIn : 0, fadeOut: clip.fadeAtCuts ? clip.fadeOut : 0,
        ...(own ? { envelope: (time: number) => own(wrap(phase + time, length) - clip.start) } : {})
      });
      continue;
    }
    const first = Math.floor(from / length), last = Number.isFinite(to) ? Math.ceil(to / length) : first + MOST_REPEATS;
    if (last - first > MOST_REPEATS)
      throw new TenvideoError(`layer "${label}" loops ${last - first} times, and each time brings a sound: too many to mix. Give the layer a shorter duration, or loop the sound itself (audio(file, { loop: true }))`);
    for (let k = first; k < last; k++) out.push({ ...clip, start: clip.start + k * length });
  }
  return out;
}

// A remap that is a straight line over the layer (a constant speed, forwards or backwards) as a trim, a speed and
// a direction; undefined for anything else
export function steadyRemap(remap: Animatable<number>, info: AnimationInfo): { trim: number; speed: number; reverse: boolean } | undefined {
  const length = info.duration;
  if (typeof remap === 'number' || !Number.isFinite(length) || length <= 0) return undefined;
  const at = (time: number) => resolve(remap, time, info);
  const first = at(0), slope = (at(length) - first) / length;
  if (Math.abs(slope) < 1e-6) return undefined;
  for (let i = 1; i < 32; i++) {
    const time = (length * i) / 32;
    if (Math.abs(at(time) - (first + slope * time)) > 1e-3) return undefined;
  }
  return slope > 0 ? { trim: first, speed: slope, reverse: false } : { trim: first + slope * length, speed: -slope, reverse: true };
}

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

let filters: Set<string> | undefined;
// whether this FFmpeg was built with an audio or video filter (rubberband, …)
export function hasFilter(name: string): boolean {
  if (!filters) {
    filters = new Set();
    try {
      const out = execFileSync(ffmpegPath(), ['-hide_banner', '-filters'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      for (const line of out.split('\n')) { const match = line.match(/^\s*[T.][S.][C.]\s+(\S+)\s+\S+->\S+/); if (match) filters.add(match[1]); }
    } catch { /* (no ffmpeg: no filters) */ }
  }
  return filters.has(name);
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
