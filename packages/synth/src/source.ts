// Synthesized sound as Tenvideo sources: layers with nothing to see. The sound is rendered once, when the
// render prepares, into a WAV in the cache folder named by a hash of everything that went into it; the same score
// is never synthesized twice.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { audioClip, TenvideoError, type AudioClip, type PrepareContext, type Source } from '@tensorworks-net/tenvideo';
import type { Fx } from './effects.ts';
import type { InstrumentName } from './instruments.ts';
import type { Patch } from './patch.ts';
import { limit } from './effects.ts';
import { panGains } from './dsp.ts';
import { beatTime, patchOf, renderScore, scoreBeats, type Rendered, type Score } from './score.ts';
import { chord, midi, type NoteLike } from './theory.ts';
import { wavSeconds, writeWav } from './wav.ts';

// (bumped whenever the synthesis changes what a score sounds like, so old files in the cache are not used)
const ENGINE = 2;

export interface SoundOptions {
  name?: string;
  volume?: number;        // Default 1. (Every sound is rendered at full level; this is how loud it is in the mix.)
  fadeIn?: number;        // seconds, at the start of what is heard
  fadeOut?: number;       // …and at its end, wherever its layer or composition ends it
  // Repeats for as long as its layer lasts, without a seam: what rings past the end is laid over the beginning.
  loop?: boolean;
  sampleRate?: number;    // Default 48000
}

export interface SynthSource extends Source {
  readonly score: Score;
  readonly volume: number;
  readonly loop: boolean;
  readonly fadeIn: number;
  readonly fadeOut: number;
  readonly seconds: number;                 // how long the music is (not counting what rings on after it)
  atBeat(beats: number): number;            // seconds from its start to when that many beats have gone by
  atBar(bars: number): number;              // …or that many bars: for timing layers to the music
  render(): Rendered;                       // the sound itself, without a file
  file?: string;                            // the WAV, once prepared
}

const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sound';

// What a score sounds like, as text for a cache key: its instruments by what they are, not by their names, so a
// changed instrument is synthesized again
export function scoreKey(score: Score): string {
  return JSON.stringify({ ...score, tracks: score.tracks.map(track => ({ ...track, instrument: patchOf(track) })) });
}

// A score as a layer: song({ bpm: 96, tracks: [...] })
export function song(score: Score, { name, volume = 1, fadeIn = 0, fadeOut = 0, loop = false, sampleRate = 48000 }: SoundOptions = {}): SynthSource {
  let length = 0;
  const seconds = beatTime(score, scoreBeats(score));
  const self: SynthSource = {
    kind: 'synth', name, flat: true,
    score, seconds, volume, loop, fadeIn, fadeOut,
    atBeat: beats => beatTime(score, beats),
    atBar: bars => beatTime(score, bars * (score.beatsPerBar ?? 4)),
    render: () => renderScore(score, { sampleRate, loop }),

    prepare(context: PrepareContext) {
      const key = createHash('sha1').update(JSON.stringify({ ENGINE, score: scoreKey(score), loop, sampleRate })).digest('hex').slice(0, 16);
      const file = join(context.cacheDir, 'synth', `${slug(name ?? 'sound')}-${key}.wav`);
      let known = wavSeconds(file);
      if (known === undefined) {
        const began = Date.now(), rendered = self.render();
        writeWav(file, rendered);
        known = rendered.duration;
        if (Date.now() - began > 1500) context.log.info(`Synthesized ${name ?? 'sound'}: ${known.toFixed(1)} s of sound in ${((Date.now() - began) / 1000).toFixed(1)} s`);
      }
      length = known;
      self.file = file;
      self.duration = loop ? undefined : length;
    },
    draw() {},
    audio(): AudioClip[] {
      if (!self.file) throw new TenvideoError(`the sound ${name ?? ''} has not been prepared`);
      // (a loop plays for a day here: the layer showing it cuts it to its own length)
      return [audioClip(self.file, { duration: loop ? 86_400 : length, volume, fadeIn, fadeOut, loop, fadeAtCuts: true })];
    },
    describe: () => `${seconds.toFixed(2)}s at ${score.bpm ?? 120} bpm, ${score.tracks.length} track${score.tracks.length === 1 ? '' : 's'}${loop ? ', looping' : ''}`
  };
  return self;
}

export interface OneShotOptions extends SoundOptions {
  duration?: number;      // seconds the notes are held. Default 1
  velocity?: number;      // 0 to 1: how hard, which is how loud (and for some instruments how bright). Default 0.8
  effects?: Fx[];
}
// (a score is brought to full level when it is rendered, whatever its notes' velocities: so a one-off sound's
// velocity also sets the score's volume, against the default of 0.8, the way a note's level follows it in a chord)
const velocityLevel = (velocity: number) => (Math.min(1, Math.max(0, velocity)) / 0.8) ** 1.5;

// One sound: a note, several, or a chord by name, held for `duration` seconds on an instrument.
//   sound('bell', 'E6')      sound('pad', 'Dm9', { duration: 4 })      sound('marimba', ['C5', 'E5', 'G5'])
export function sound(instrument: Patch | InstrumentName, notes: NoteLike | NoteLike[] = 'C4', { duration = 1, velocity = 0.8, effects, ...options }: OneShotOptions = {}): SynthSource {
  const list = Array.isArray(notes) ? notes.map(midi) : typeof notes === 'string' && !/^[A-Ga-g][#b♯♭]*-?\d+$/.test(notes.trim()) && Number.isNaN(Number(notes)) ? chord(notes) : [midi(notes)];
  return song({ bpm: 60, beats: duration, volume: velocityLevel(velocity), tracks: [{ instrument, effects, loop: false, play: { length: duration, events: [{ at: 0, length: duration, velocity, notes: list }] } }] },
    { name: typeof instrument === 'string' ? instrument : instrument.name, ...options });
}

export interface Cue {
  at: number;             // seconds
  sound: SynthSource;     // a sound effect, a one-off sound(), a whole song
  volume?: number;        // Default 1 (multiplies the sound's own)
  pan?: number;           // -1 left to 1 right. Default 0
  // seconds it plays for: a sound made with `loop` goes round to fill it, anything longer is cut (and faded by its
  // own fadeOut). Default: the sound's own length (one time round, for a loop)
  duration?: number;
}

// A rendered sound as a cue plays it: looped to `seconds` if it loops, cut there, and faded as its options say
function shaped(rendered: Rendered, sound: SynthSource, seconds: number | undefined, sampleRate: number): Rendered {
  const own = rendered.left.length, count = seconds === undefined ? own : Math.max(0, Math.round(seconds * sampleRate));
  if (count === own && !sound.fadeIn && !sound.fadeOut) return rendered;
  const left = new Float32Array(count), right = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const from = sound.loop && own > 0 ? i % own : i;
    if (from < own) { left[i] = rendered.left[from]; right[i] = rendered.right[from]; }
  }
  const fadeIn = Math.min(count, Math.round(sound.fadeIn * sampleRate)), fadeOut = Math.min(count, Math.round(sound.fadeOut * sampleRate));
  for (let i = 0; i < fadeIn; i++) { left[i] *= i / fadeIn; right[i] *= i / fadeIn; }
  for (let i = 0; i < fadeOut; i++) { const at = count - 1 - i; left[at] *= i / fadeOut; right[at] *= i / fadeOut; }
  return { ...rendered, left, right, duration: count / sampleRate };
}

// Many sounds on one layer, each at its moment: a click for every click, a key for every keystroke.
//   cues([{ at: 1.2, sound: sfx.click() }, { at: 3, sound: sfx.ding() }])
// The list may be a function, read when the render prepares, so it can come from something that is only known
// then: the events of a browser recording placed on a layer before this one.
export function cues(list: Cue[] | (() => Cue[]), { name = 'cues', volume = 1, fadeIn = 0, fadeOut = 0, sampleRate = 48000 }: Omit<SoundOptions, 'loop'> = {}): Source & { file?: string } {
  let length = 0;
  const self: Source & { file?: string } = {
    kind: 'cues', name, flat: true,
    prepare(context: PrepareContext) {
      const items = (typeof list === 'function' ? list() : list).filter(cue => cue.at >= 0);
      if (!items.length) { self.duration = 0; self.file = undefined; return; }
      const key = createHash('sha1').update(JSON.stringify({ ENGINE, sampleRate, cues: items.map(cue => [cue.at, cue.volume ?? 1, cue.pan ?? 0, cue.duration ?? null, cue.sound.volume, cue.sound.loop, cue.sound.fadeIn, cue.sound.fadeOut, scoreKey(cue.sound.score)]) })).digest('hex').slice(0, 16);
      const file = join(context.cacheDir, 'synth', `${slug(name)}-${key}.wav`);
      let known = wavSeconds(file);
      if (known === undefined) {
        // (each different sound is made once, however often it is used)
        const made = new Map<string, Rendered>();
        const parts = items.map(cue => {
          const id = `${cue.sound.loop}${scoreKey(cue.sound.score)}`;
          let rendered = made.get(id);
          if (!rendered) made.set(id, (rendered = renderScore(cue.sound.score, { sampleRate, loop: cue.sound.loop })));
          return { cue, rendered: shaped(rendered, cue.sound, cue.duration, sampleRate), start: Math.round(cue.at * sampleRate) };
        });
        const total = Math.max(...parts.map(part => part.start + part.rendered.left.length));
        const left = new Float32Array(total), right = new Float32Array(total);
        for (const { cue, rendered, start } of parts) {
          const [l, r] = panGains(cue.pan ?? 0), gain = (cue.volume ?? 1) * cue.sound.volume;
          for (let i = 0; i < rendered.left.length; i++) { left[start + i] += rendered.left[i] * gain * l; right[start + i] += rendered.right[i] * gain * r; }
        }
        limit(left, right, sampleRate);
        writeWav(file, { left, right, sampleRate });
        known = total / sampleRate;
      }
      length = known;
      self.file = file;
      self.duration = length;
    },
    draw() {},
    audio: (): AudioClip[] => (self.file ? [audioClip(self.file, { duration: length, volume, fadeIn, fadeOut, fadeAtCuts: true })] : []),
    describe: () => `${length.toFixed(2)}s`
  };
  return self;
}
