// Balancing a score without ears on it: how loud each track comes out on its own.
import { renderMidi, type MidiRenderOptions } from './render.ts';
import { compile, scoreBeats, type MidiScore } from './score.ts';

export interface TrackLevel {
  name: string;
  peak: number;          // its loudest moment, in decibels below full scale (0 is as loud as a file can be)
  loudness: number;      // …and its average over the time it is playing, in decibels (root mean square)
  playing: number;       // seconds of it that are not silence
}

const decibels = (value: number) => (value > 0 ? Math.round(200 * Math.log10(value)) / 10 : -Infinity);

// Each track of a score played alone, as it would be in the mix (same volumes, same reverb), and measured. The
// numbers are before the whole mix is normalized: what matters is how they stand against each other.
export async function trackLevels(score: MidiScore, options: MidiRenderOptions = {}): Promise<TrackLevel[]> {
  const levels: TrackLevel[] = [];
  for (const [index, track] of score.tracks.entries()) {
    if (track.mute) continue;
    const alone = compile({ ...score, beats: scoreBeats(score), bars: undefined, tracks: score.tracks.map((other, n) => ({ ...other, mute: n !== index })) }, { soundfont: options.soundfont });
    const sound = await renderMidi(alone.midi, { ...options, normalize: false, loop: false, length: alone.seconds });
    let peak = 0, sum = 0, count = 0;
    for (let i = 0; i < sound.left.length; i++) {
      const l = sound.left[i], r = sound.right[i], loud = Math.max(Math.abs(l), Math.abs(r));
      peak = Math.max(peak, loud);
      if (loud > 1e-4) { sum += l * l + r * r; count++; }
    }
    levels.push({ name: alone.tracks[0].name, peak: decibels(peak), loudness: decibels(count ? Math.sqrt(sum / count / 2) : 0), playing: Math.round((count / sound.sampleRate) * 10) / 10 });
  }
  return levels;
}
