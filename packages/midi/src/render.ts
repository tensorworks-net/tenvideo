// MIDI into sound: a soundfont's instruments play it, as fast as the machine can go.
import { applyEffect, effectTail, limit, type Fx } from '@tensorworks-net/tenvideo-synth';
import { SpessaSynthProcessor, SpessaSynthSequencer, type BasicMIDI } from 'spessasynth_core';
import { ensureSoundfont, loadSoundfont } from './soundfont.ts';

export interface MidiRenderOptions {
  sampleRate?: number;       // Default 48000
  soundfont?: string;        // a .sf2 or .sf3 file. Default: MuseScore General (or configureMidi's)
  reverb?: number;           // how loud the reverb is: 1 as the soundfont player has it, 0 none, 2 twice. Default 1
  chorus?: number;           // …and the chorus. Default 1
  effects?: Fx[];            // on the whole mix, from @tensorworks-net/tenvideo-synth: reverb({ size: 0.9 }), compressor()…
  // The loudest moment is brought to this level (0 to 1): a soundfont player's output is quiet, and how quiet
  // depends on how much is playing. false leaves it as it comes out. Default 0.89 (-1 dB)
  normalize?: number | false;
  // Decibels louder than that, with the peaks that would then go over held down by a limiter. Music with drums in
  // it has a few moments far louder than the rest, and normalizing to those leaves the rest quiet: 3 to 6 brings
  // it up without changing how it sounds; much more starts to flatten it. Default 0
  boost?: number;
  // Made to repeat without a seam: it is cut at exactly the music's length, and what rings on past the end is
  // laid over the beginning instead.
  loop?: boolean;
  tail?: number;             // the most seconds of ringing kept after the last beat. Default 12
}

export interface RenderedMidi {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;          // seconds of sound
  length: number;            // seconds of music: where its last bar ends
  peak: number;              // the loudest sample before it was normalized, 0 to 1 and beyond
}

const BLOCK = 128;

// `length` is how long the music is, in seconds (a score's last bar may end after its last note). Default: the MIDI's own
export async function renderMidi(midi: BasicMIDI, { sampleRate = 48000, soundfont, reverb = 1, chorus = 1, effects = [], normalize = 0.89, boost = 0, loop = false, tail = 12, length, bpm = 120 }: MidiRenderOptions & { length?: number; bpm?: number } = {}): Promise<RenderedMidi> {
  const font = loadSoundfont(await ensureSoundfont(soundfont));
  const synth = new SpessaSynthProcessor(sampleRate, { effectsEnabled: true, eventsEnabled: false });
  await synth.ready;
  // (nothing is in a hurry here: every note gets a voice, however many sound at once)
  synth.setSystemParameter('voiceCap', 1024);
  synth.setSystemParameter('autoAllocateVoices', true);
  synth.setSystemParameter('reverbGain', Math.max(0, reverb));
  synth.setSystemParameter('chorusGain', Math.max(0, chorus));
  synth.soundBankManager.addSoundBank(font.bank, 'main');
  const sequencer = new SpessaSynthSequencer(synth);
  sequencer.skipToFirstNoteOn = false;
  sequencer.loopCount = 0;
  sequencer.autoNextSong = false;
  sequencer.loadNewSongList([midi]);
  sequencer.play();

  const music = Math.max(0, length ?? midi.duration), frames = Math.round(music * sampleRate);
  const room = frames + Math.ceil((Math.max(0, tail) + effects.reduce((sum, fx) => sum + effectTail(fx, bpm), 0)) * sampleRate) + BLOCK;
  const left = new Float32Array(room), right = new Float32Array(room);
  // the music, then what rings on after it until it has been quiet for a third of a second
  const most = frames + Math.ceil(Math.max(0, tail) * sampleRate), patience = Math.ceil(0.33 * sampleRate);
  let done = 0, quiet = 0;
  while (done < most && (done < frames || quiet < patience)) {
    sequencer.processTick();
    const count = Math.min(BLOCK, most - done);
    synth.process(left, right, done, count);
    let loudest = 0;
    for (let i = done; i < done + count; i++) loudest = Math.max(loudest, Math.abs(left[i]), Math.abs(right[i]));
    quiet = loudest < 1e-4 ? quiet + count : 0;
    done += count;
  }
  synth.stopAll(true);

  let end = Math.max(frames, done - (quiet >= patience ? quiet - Math.ceil(0.05 * sampleRate) : 0));
  if (effects.length) {
    end = Math.min(room, end + Math.ceil(effects.reduce((sum, fx) => sum + effectTail(fx, bpm), 0) * sampleRate));
    const l = left.subarray(0, end), r = right.subarray(0, end);
    for (const fx of effects) applyEffect(fx, l, r, sampleRate, bpm);
  }
  let outLeft = left.slice(0, end), outRight = right.slice(0, end);
  if (loop && frames > 0) {
    for (let i = frames; i < end; i++) { outLeft[(i - frames) % frames] += outLeft[i]; outRight[(i - frames) % frames] += outRight[i]; }
    outLeft = outLeft.slice(0, frames);
    outRight = outRight.slice(0, frames);
  }
  let peak = 0;
  for (let i = 0; i < outLeft.length; i++) peak = Math.max(peak, Math.abs(outLeft[i]), Math.abs(outRight[i]));
  if (normalize !== false && peak > 1e-6) {
    const ceiling = Math.min(1, Math.max(0.01, normalize)), gain = (ceiling / peak) * 10 ** (Math.max(0, boost) / 20);
    for (let i = 0; i < outLeft.length; i++) { outLeft[i] *= gain; outRight[i] *= gain; }
    if (boost > 0) limit(outLeft, outRight, sampleRate, ceiling);
  }
  return { left: outLeft, right: outRight, sampleRate, duration: outLeft.length / sampleRate, length: music, peak };
}
