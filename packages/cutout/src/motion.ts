// Motion: poses that change with time. Each of these is an animation of a pose, to give a puppet as its `pose`
// (several are added together), and every one is worked out from the time alone.
import { resolve, TenvideoError, toEase, type Animatable, type Animation, type EaseLike, type Vec2 } from '@tensorworks-net/tenvideo';
import { addPoses, type PartPose, type Pose } from './puppet.ts';
import { hash, random } from './paper.ts';

// Anything animated, held: it changes `fps` times a second and stands still between (12: on twos). A puppet holds
// its own poses; this is for what is outside it, such as the layer that carries it across the frame.
export const held = <T>(animation: Animatable<T>, fps = 12): Animation<T> => {
  if (!(fps > 0)) throw new TenvideoError(`held: fps is ${fps}; give how many times a second it changes`);
  return (time, info) => resolve(animation, Math.floor(time * fps + 1e-6) / fps, info);
};

// several pose animations as one
export const together = (...poses: readonly Animatable<Pose>[]): Animation<Pose> => (time, info) => addPoses(poses.map(pose => resolve(pose, time, info)));

// ---- from pose to pose --------------------------------------------------------------------------------------------

export interface PosesOptions {
  ease?: EaseLike;      // how a part goes from one pose to the next. Default 'easeInOutCubic'
  hold?: boolean;       // no going: each pose stands until the next (pose-to-pose, snapped)
}

const mixNumber = (a: number, b: number, t: number) => a + (b - a) * t;
const two = (value: number | Vec2 | undefined): Vec2 => (value === undefined ? [1, 1] : typeof value === 'number' ? [value, value] : value);

// Poses at times: [[0, {}], [1, { armR: { rotate: -120 } }], [1.5, { armR: { rotate: -100 } }]]. Turns, moves and
// scales go from each to the next; looks change at their pose's time.
export function poses(keys: readonly (readonly [time: number, pose: Pose])[], { ease = 'easeInOutCubic', hold = false }: PosesOptions = {}): Animation<Pose> {
  if (!keys.length) throw new TenvideoError('poses: no poses');
  for (let i = 1; i < keys.length; i++) if (!(keys[i][0] >= keys[i - 1][0])) throw new TenvideoError(`poses: the pose at ${keys[i][0]}s comes after the one at ${keys[i - 1][0]}s; give them in order`);
  const curve = toEase(ease);
  return time => {
    let i = 0;
    while (i < keys.length - 1 && keys[i + 1][0] <= time) i++;
    const [at, from] = keys[i], next = keys[i + 1];
    if (hold || !next || time <= at) return from;
    const [until, to] = next, t = curve((time - at) / Math.max(1e-9, until - at)), out: Record<string, PartPose> = {};
    for (const name of new Set([...Object.keys(from), ...Object.keys(to)])) {
      const a = from[name] ?? {}, b = to[name] ?? {}, [ax, ay] = two(a.scale), [bx, by] = two(b.scale);
      out[name] = {
        rotate: mixNumber(a.rotate ?? 0, b.rotate ?? 0, t),
        move: [mixNumber(a.move?.[0] ?? 0, b.move?.[0] ?? 0, t), mixNumber(a.move?.[1] ?? 0, b.move?.[1] ?? 0, t)],
        scale: [mixNumber(ax, bx, t), mixNumber(ay, by, t)],
        ...(a.look !== undefined && { look: a.look }), ...(a.hide !== undefined && { hide: a.hide }), ...(a.flip !== undefined && { flip: a.flip })
      };
    }
    return out;
  };
}

// ---- walking ------------------------------------------------------------------------------------------------------

export interface WalkOptions {
  pace?: number;                   // steps a second. Default 2
  stride?: number;                 // how far the legs swing, in degrees. Default 24
  swing?: number;                  // and the arms. Default 18
  dip?: number;                    // how far the body sinks at the widest of a step, in units. Default 4
  lean?: number;                   // how far it leans into the walk, in degrees. Default 3
  amount?: Animatable<number>;     // 0: standing; 1: walking. Animate it to set off and stop
  legs?: readonly string[];        // part names, a pair. Default ['legL', 'legR']
  arms?: readonly string[];        // Default ['armL', 'armR']; [] for none
  body?: string;                   // the part the dip and lean go to. Default 'body'
  phase?: number;                  // where in the cycle it starts, 0 to 1
}

// A walk on two legs: the legs swing against each other, the arms against the legs, the body dips
export function walk({ pace = 2, stride = 24, swing = 18, dip = 4, lean = 3, amount = 1, legs = ['legL', 'legR'], arms = ['armL', 'armR'], body = 'body', phase = 0 }: WalkOptions = {}): Animation<Pose> {
  return (time, info) => {
    const by = resolve(amount, time, info), s = Math.sin(((time * pace) / 2 + phase) * Math.PI * 2), pose: Record<string, PartPose> = {};
    legs.forEach((leg, i) => { pose[leg] = { rotate: (i % 2 ? -s : s) * stride * by }; });
    arms.forEach((arm, i) => { pose[arm] = { rotate: (i % 2 ? s : -s) * swing * by }; });
    if (body) pose[body] = { move: [0, Math.abs(s) * dip * by], rotate: lean * by };
    return pose;
  };
}

export interface WaddleOptions {
  pace?: number;                   // steps a second. Default 3
  tilt?: number;                   // how far it rocks to each side, in degrees. Default 5
  hop?: number;                    // how high it lifts between steps, in units. Default 6
  amount?: Animatable<number>;
  part?: string;                   // what rocks. Default 'all': the whole puppet, about its base
  phase?: number;
}

// The walk of a puppet with no joints to speak of: it rocks from side to side and hops along
export function waddle({ pace = 3, tilt = 5, hop = 6, amount = 1, part = 'all', phase = 0 }: WaddleOptions = {}): Animation<Pose> {
  return (time, info) => {
    const by = resolve(amount, time, info), s = Math.sin(((time * pace) / 2 + phase) * Math.PI * 2);
    return { [part]: { rotate: s * tilt * by, move: [0, -(1 - Math.abs(s)) * hop * by] } };
  };
}

export interface SwingOptions {
  rotate?: number;                 // degrees to each side
  move?: Vec2;                     // units to each side
  period?: number;                 // seconds for there and back. Default 2
  phase?: number;                  // 0 to 1
  amount?: Animatable<number>;
}

// a part going to and fro: a tail, a head nodding along, a lantern on a string
export function swing(part: string, { rotate = 0, move, period = 2, phase = 0, amount = 1 }: SwingOptions = {}): Animation<Pose> {
  if (!(period > 0)) throw new TenvideoError(`swing: period is ${period}; give the seconds there and back take`);
  return (time, info) => {
    const s = Math.sin((time / period + phase) * Math.PI * 2) * resolve(amount, time, info);
    return { [part]: { rotate: rotate * s, ...(move && { move: [move[0] * s, move[1] * s] as Vec2 }) } };
  };
}

// ---- faces --------------------------------------------------------------------------------------------------------

export interface BlinkOptions {
  eyes?: readonly string[];        // parts with a look for shut. Default ['eyeL', 'eyeR']
  hide?: readonly string[];        // parts that are not there while they are shut. Default ['pupilL', 'pupilR']
  look?: string;                   // Default 'shut'
  every?: number;                  // about one blink in this many seconds. Default 3.5
  length?: number;                 // how long the eyes are shut, in seconds. Default 0.14
  seed?: number | string;
}

// Blinks now and then: never at even intervals, and the same every time it is rendered
export function blink({ eyes = ['eyeL', 'eyeR'], hide = ['pupilL', 'pupilR'], look = 'shut', every = 3.5, length = 0.14, seed = 1 }: BlinkOptions = {}): Animation<Pose> {
  if (!(every > length)) throw new TenvideoError(`blink: every is ${every}s and a blink lasts ${length}s; give a longer time between them`);
  const base = hash(seed), shut: Record<string, PartPose> = {};
  for (const eye of eyes) shut[eye] = { look };
  for (const part of hide) shut[part] = { hide: true };
  return time => {
    if (time < 0) return {};
    // (one blink somewhere in each stretch of `every` seconds)
    const slot = Math.floor(time / every), at = slot * every + random(base + slot * 7919)() * (every - length);
    return time >= at && time < at + length ? shut : {};
  };
}

export interface TalkOptions {
  mouth?: string;                          // the part with the mouth shapes. Default 'mouth'
  looks?: readonly string[];               // from shut to widest. Default ['closed', 'small', 'open', 'wide']
  floor?: number;                          // below this level the mouth is shut. Default 0.08
}

// A mouth that opens with a level, 0 to 1: the loudness of a voice (the visualizer module's level()), or anything
export function talk(level: Animatable<number>, { mouth = 'mouth', looks = ['closed', 'small', 'open', 'wide'], floor = 0.08 }: TalkOptions = {}): Animation<Pose> {
  if (looks.length < 2) throw new TenvideoError('talk: give at least two looks, the first shut');
  return (time, info) => {
    const value = resolve(level, time, info);
    const index = value < floor ? 0 : 1 + Math.min(looks.length - 2, Math.floor(((value - floor) / Math.max(1e-9, 1 - floor)) * (looks.length - 1)));
    return { [mouth]: { look: looks[index] } };
  };
}

export type Viseme = 'closed' | 'small' | 'open' | 'wide' | 'o';

// The mouth shapes of a word, in order, from its spelling: lips together for m, b and p, round for o, u and w,
// wide for a, open for e and i, and nearly shut for the other consonants
export function visemes(word: string): Viseme[] {
  const letters = word.toLowerCase().replace(/[^a-z]/g, ''), out: Viseme[] = [];
  for (let i = 0; i < letters.length; i++) {
    const letter = letters[i];
    // (a final e says nothing)
    if (letter === 'e' && i === letters.length - 1 && i > 1 && !'aeiou'.includes(letters[i - 1])) continue;
    const shape: Viseme = 'mbp'.includes(letter) ? 'closed' : 'ouw'.includes(letter) ? 'o' : letter === 'a' ? 'wide' : 'eiy'.includes(letter) ? 'open' : 'small';
    if (out[out.length - 1] !== shape) out.push(shape);
  }
  return out.length ? out : ['small'];
}

export interface SpokenWord { text: string; start: number; end: number }
export interface LipsyncOptions {
  mouth?: string;                                  // Default 'mouth'
  offset?: number;                                 // seconds into the words at which the puppet's layer starts
  rest?: string;                                   // the look between words. Default 'closed'
  looks?: Partial<Record<Viseme, string>>;         // the puppet's own names for the shapes
}

// A mouth that shapes words as they are spoken, from when each begins and ends (a transcript with word times, as
// the captions module reads and makes)
export function lipsync(words: readonly SpokenWord[], { mouth = 'mouth', offset = 0, rest = 'closed', looks = {} }: LipsyncOptions = {}): Animation<Pose> {
  const spoken = words.filter(word => word.end > word.start && /[a-z]/i.test(word.text)).map(word => ({ ...word, shapes: visemes(word.text) })).sort((a, b) => a.start - b.start);
  return time => {
    const at = time + offset;
    // (the last word to have begun)
    let low = 0, high = spoken.length - 1, found = -1;
    while (low <= high) { const mid = (low + high) >> 1; if (spoken[mid].start <= at) { found = mid; low = mid + 1; } else high = mid - 1; }
    const word = spoken[found];
    if (!word || at >= word.end) return { [mouth]: { look: rest } };
    const shape = word.shapes[Math.min(word.shapes.length - 1, Math.floor(((at - word.start) / (word.end - word.start)) * word.shapes.length))];
    return { [mouth]: { look: looks[shape] ?? shape } };
  };
}

export interface GazeOptions {
  pupils?: readonly string[];      // Default ['pupilL', 'pupilR']
  reach?: number;                  // how far a pupil goes, in units. Default 4
}

// Eyes that look somewhere: `toward` is a direction, [-1, -1] up and to the left, [1, 1] down and to the right
export function gaze(toward: Animatable<Vec2>, { pupils = ['pupilL', 'pupilR'], reach = 4 }: GazeOptions = {}): Animation<Pose> {
  return (time, info) => {
    const [x, y] = resolve(toward, time, info), length = Math.max(1, Math.hypot(x, y)), pose: Record<string, PartPose> = {};
    for (const pupil of pupils) pose[pupil] = { move: [(x / length) * reach, (y / length) * reach] };
    return pose;
  };
}
