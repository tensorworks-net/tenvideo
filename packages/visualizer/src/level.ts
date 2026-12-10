// Any property driven by the sound: a logo that swells on the kick drum, a light that follows the vocals.
//
//   const music = song(...);
//   layer(music),
//   layer(logo, { scale: map(level(music, { band: 'kick' }), v => 1 + 0.25 * v) })
//
// level() is an Animation<number> like tween() or wiggle(): a function of time that any animatable property takes.
//
// Its clock is the clock every animation has: seconds from the start of the layer the property belongs to. That
// time is taken as seconds into the sound. When the music's layer and this one start together (the usual case)
// nothing more is needed. When they do not, say how far into the sound this layer's start is, with `offset`: a
// layer starting at 4 s, over music starting at 0, has `offset: 4`. syncOffset(musicLayer, thisLayer) works it out
// from the two layers (in the same group), whatever their starts, trims and speeds.
import { read, resolve, type Animatable, type Animation, type Layer, type Lazy } from '@tensorworks-net/tenvideo';
import { levelAt, levelTrack, type LevelTrackOptions } from './analysis.ts';
import { loadAudioNow, type AudioData, type AudioInput, type DecodeOptions } from './audio.ts';

export interface SyncOptions {
  // Seconds into the sound at this layer's time 0 (or this source's). Default 0: they start together. A function
  // is read each frame, so it can depend on things only known when the render prepares (another layer's start).
  offset?: Lazy<number>;
}

export interface LevelOptions extends LevelTrackOptions, SyncOptions, Omit<DecodeOptions, 'channels'> {
  attack?: Animatable<number>;     // seconds a rise takes. Default 0.01
  release?: Animatable<number>;    // seconds a fall takes. Default 0.15
  // 'linear' is the level itself, so a sound half as loud is 0.5. 'db' is closer to how loud it seems: `floor` dB
  // below the loudest (or below full scale, without normalize) is 0. Default 'linear'
  scale?: 'linear' | 'db';
  floor?: Animatable<number>;      // Default -40
}

// The sound's loudness (or one band's) as a number from 0 to 1 at each moment: 1 at its loudest unless
// `normalize: false`. The sound is decoded the first time a value is asked for, and analysed once.
export function level(input: AudioInput, { attack = 0.01, release = 0.15, scale = 'linear', floor = -40, offset = 0, sampleRate, cacheDir, ...track }: LevelOptions = {}): Animation<number> {
  let data: AudioData | undefined;
  return (time, info) => {
    data ??= loadAudioNow(input, { sampleRate, cacheDir, channels: track.channel !== undefined ? 'all' : 'mono' }, 'level');
    return levelAt(levelTrack(data, info.fps, track), time + read(offset), {
      attack: resolve(attack, time, info), release: resolve(release, time, info), scale, floor: resolve(floor, time, info)
    });
  };
}

// The `offset` for a property (or a source) on `layer` that follows the sound on `audio`: how far into the sound
// `layer`'s start is. Both layers must be in the same group. Read when asked, so layers whose starts are only known
// once the render prepares (timeOf, markers) work. For a source on a trimmed layer, take that layer's trim away.
export function syncOffset(audio: Layer, layer: Layer): () => number {
  const startOf = (item: Layer) => item.timing?.start ?? read(item.props.start ?? 0);
  return () => (audio.props.trim ?? 0) + (startOf(layer) - startOf(audio)) * (audio.props.speed ?? 1);
}
