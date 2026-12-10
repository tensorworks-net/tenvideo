# @tensorworks-net/tenvideo-visualizer

Sound made visible in [Tenvideo](https://www.npmjs.com/package/tenvideo) videos: spectrum bars, waveforms, level meters, and any property of any layer driven by the music's loudness, a band of it, or its beats. The sound can be a file or music written in code with [`@tensorworks-net/tenvideo-synth`](https://www.npmjs.com/package/@tensorworks-net/tenvideo-synth) or [`@tensorworks-net/tenvideo-midi`](https://www.npmjs.com/package/@tensorworks-net/tenvideo-midi).

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-visualizer
```

```ts
import { composition, layer, linearGradient, map, solid } from '@tensorworks-net/tenvideo';
import { level, spectrum, waveform } from '@tensorworks-net/tenvideo-visualizer';
import { generate, song } from '@tensorworks-net/tenvideo-synth';

const music = song(generate({ style: 'house', seed: 3 }));      // or 'episode.mp3'

export default composition({
  size: [1920, 1080],
  duration: music.seconds,
  layers: [
    solid('#0f172a'),
    layer(music),
    layer(spectrum(music, { size: [1600, 360], bars: 64, color: linearGradient(['#22d3ee', '#a855f7'], { angle: 90 }) }), { position: [960, 620] }),
    layer(waveform(music, { mode: 'overview', size: [1600, 90] }), { position: [960, 960] }),
    layer(logo, { position: [960, 260], scale: map(level(music, { band: 'kick' }), v => 1 + 0.2 * v) })
  ]
});
```

Wherever sound is asked for, give a file FFmpeg can read, any source with sound (a `song()`, a `midiSong()`, an `audio()` source, a whole composition), or what `loadAudio()` returned.

## Sources

Each takes the sound and options, and is placed on a layer like any source. Every number can change over time (a function of time, `tween`, `keyframes`), sizes are in units, and everything is drawn as vectors, so it is sharp at any scale. Leave out `size` and it fills what it is placed in. Colours can be gradients (`linearGradient`, `radialGradient`), laid over the whole box: a gradient from left to right colours bars by frequency, one from bottom to top by height.

**`spectrum(sound, options)`**: how much of each frequency there is, now.

| Option | |
|---|---|
| `style` | `'bars'`, `'line'`, `'area'` or `'radial'` (bars round a circle). Default `'bars'` |
| `mirror` | bars and areas grow both ways from the middle; a line is drawn above and below; a radial spectrum goes down both sides from the top |
| `bars` | how many. Default 64 |
| `frequencies` | `[low, high]` in Hz. Default `[40, 16000]` |
| `scale` | `'log'` (each bar the same musical interval), `'mel'` or `'linear'`. Default `'log'` |
| `decibels` | `[nothing, full height]`. Default `[-55, -5]` (0 dB is a sine at full scale) |
| `tilt` | dB an octave added above 1 kHz (taken away below), to lift the treble. Default 0 |
| `gain` | Default 1 |
| `attack`, `release` | seconds a bar takes to rise and to fall. Default 0.03 and 0.25 |
| `color` | Default `'#f8fafc'` |
| `gap`, `radius`, `minHeight` | between bars; of their corners (default round ends); at silence (default: a dot) |
| `lineWidth`, `smooth` | for `'line'` and `'area'` |
| `innerRadius`, `length`, `rotation` | for `'radial'`: where bars begin, the longest they get, where the lowest is |
| `peaks` | `true` or `{ hold, fall, color, height, gap }`: markers that stay on each bar's peak, then fall |
| `fftSize`, `fftWindow`, `channel` | how it listens: 4096 samples a spectrum, Hann, all channels mixed |

**`waveform(sound, options)`**: the shape of the sound.

| Option | |
|---|---|
| `mode` | `'scroll'`: the sound around now, sliding past (default). `'overview'`: all of it (or `range: [from, to]`), filling in as it plays. `'scope'`: the wave itself, as an oscilloscope draws it |
| `style` | `'bars'`, `'line'` or `'fill'`. Default `'bars'` (`'line'` for a scope) |
| `window` | seconds across the width. Default 6 (0.03 for a scope) |
| `bars`, `gap`, `radius`, `minHeight` | Default 72 bars |
| `color`, `rest` | what has played, and what is still to come |
| `playhead`, `cursor` | where now is across the width when scrolling (default the middle), and a line there |
| `measure` | `'rms'` (default) or `'peak'` |
| `mirror`, `smooth`, `gain`, `lineWidth`, `trigger`, `channel` | |

**`meter(sound, options)`**: a level meter, one bar a channel, lit in segments, in dB below full scale (`decibels`, default `[-48, 0]`), with a marker holding the peak. `channels: 'mono' | 'stereo'`, `direction: 'up' | 'right'`, `segments` (0 for a smooth bar), `color`, `track`, `measure`, `attack`, `release`, `peaks`.

**`pulse(sound, options)`**: a circle (or `ring`) that swells with the sound or a `band` of it: `radius` at silence, `grow` at the loudest, `color`, `glow`.

## Driving anything by the sound

`level(sound, options)` is an animation, a number from 0 to 1 at each moment, for any animatable property:

```ts
layer(logo, { scale: map(level(music, { band: 'kick' }), v => 1 + 0.25 * v) })
layer(light, { opacity: level(music, { band: 'treble', release: 0.4 }) })
layer(title, { rotation: map(level(music, { scale: 'db' }), v => v * 4) })
```

| Option | |
|---|---|
| `band` | only these frequencies: `'sub'`, `'kick'`, `'bass'`, `'lowMid'`, `'mid'`, `'highMid'`, `'treble'`, or `[low, high]` in Hz. Default: all |
| `normalize` | the loudest moment is 1. Default true; otherwise a sine at full scale is 1 |
| `scale` | `'linear'` (half as loud is 0.5) or `'db'` (closer to how loud it seems: `floor` dB below the loudest is 0). Default `'linear'` |
| `attack`, `release` | Default 0.01 and 0.15 seconds |
| `measure`, `window` | `'rms'` or `'peak'`, over 0.05 s (without a band) |
| `offset` | see below |

**Which clock.** An animation's time is seconds from the start of the layer the property belongs to, and `level` takes that as seconds into the sound. That is right when the music's layer and this one start together. When they do not, `offset` says how far into the sound this layer starts: a logo at 4 s over music from 0 has `offset: 4`. `syncOffset(musicLayer, logoLayer)` works it out from the two layers, whatever their starts, trims and speeds (in the same group), and is read each frame, so starts that are only known when the render prepares work too. The sources above take `offset` in the same way.

```ts
const music = layer(song(...), { start: 2 });
const logo: Layer = layer(mark, { start: 5, scale: map(level(music.source, { offset: () => syncOffset(music, logo)() }), v => 1 + v / 5) });
```

## Cutting to the music

```ts
const hits = await onsets('music.mp3', { band: 'kick' });   // seconds into the sound
const { bpm, times } = await beats('music.mp3');
const { times: bars } = await beats(music);                  // a synth song or MIDI piece: read from its score, not guessed
```

`onsets` finds each new note or hit (spectral flux: how much louder each frequency got since a moment before, where that stands out from around it), then places it on the sample where the sound rises most steeply, so a cut lands on the attack. Options: `band`, `threshold` (default 0.08; lower finds more), `minGap` (0.1 s), `from`, `to`. `beats` finds the period that repeats most in the same flux, in `tempo: [70, 180]` bpm or at a known `bpm`, and lines it up with the onsets; it gives `{ bpm, times, at(n) }`.

The times are seconds into the sound. If the sound's layer starts later or is trimmed, `timeOf(musicLayer, t)` from the core maps them into the composition.

## The numbers themselves

For drawing your own: `loadAudio(sound, { channels: 'mono' | 'all', sampleRate })` gives the samples (`mono`, `channels`, `sampleRate`, `duration`); `bandLevels(sound, time, options)` the bars of a spectrum as numbers from 0 to 1; `waveformAt(sound, from, to, points)` the shape of a stretch; `findOnsets`, `findBeats` and `onsetStrength` work on loaded sound; `audioSamples(arrays, rate)` makes sound from samples you have; `realFft`, `complexFft` and `windowFunction` are the transform itself; `traceSmooth` and `smoothPath` draw a curve through points.

## How it works, and what it costs

The core never decodes sound; this module has FFmpeg decode it, once, to 32-bit floats at 48 kHz, kept in the cache folder (`.tenvideo/visualizer/`) under the file's name, size and time of change. A source with sound is prepared first, so a synthesized song is written to its WAV and that is decoded. A composition's sound is mixed by FFmpeg exactly as the render will mix it. Sources decode when the render prepares; `level` decodes the first time it is asked for a value.

A frame is a function of time. Spectra are taken on a grid of the render's frame rate, each centred on its frame's moment, by a fast Fourier transform written in plain JavaScript. Smoothing that would normally carry a value from frame to frame (a bar that rises fast and falls slowly) is worked out afresh each frame from the frames just before it, far enough back that where it started no longer shows. Any frame can be drawn alone, in any order, on any thread, and comes out the same.

A 64-bar spectrum adds about a millisecond to a 1080p frame. Memory: decoded sound is 11.5 MB a minute a channel kept (one, mixed, unless asked for all); spectra are worked out as frames need them and kept, 29 MB a minute of sound at 60 fps, up to `memory` (64 MB by default) before the oldest are let go and worked out again if wanted. `level` with a `band` goes through the sound once before its first value, about a second for five minutes of sound (a fifth of that without a band); `onsets` and `beats` take about half a second a minute.

## License

MIT
