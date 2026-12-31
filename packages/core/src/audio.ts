// Sound. Frames are composited by Tenvideo; sound is mixed by FFmpeg as the video is encoded. A source says
// what sound it brings as clips in its own time; each group maps its layers' clips into its own time (moved by
// the layer's start, cut to the span the layer is shown, played at its speed and volume, repeated if it loops,
// backwards if it is reversed); and the clips that reach the top become one FFmpeg filter graph (mix.ts).
//
// A level that changes over time (a fade of any shape, music ducked under a voice) travels with its clip as a
// function, `envelope`.
import { resolve, type Animatable, type AnimationInfo } from './animate.ts';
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

export const wrap = (value: number, length: number) => ((value % length) + length) % length;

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
