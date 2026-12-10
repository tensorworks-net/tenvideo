# @tensorworks-net/tenvideo-synth

Music and sound effects for [Tenvideo](https://www.npmjs.com/package/tenvideo) videos, synthesized from code. There are no samples and no audio files: a polyphonic synthesizer plays what you write, and the sound is rendered along with the picture.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-synth
```

```ts
import { composition, layer, solid } from '@tensorworks-net/tenvideo';
import { chords, drums, melody, sfx, song } from '@tensorworks-net/tenvideo-synth';

const music = song({
  bpm: 96,
  tracks: [
    { instrument: 'pad', play: chords('Cmaj7 Am7 Fmaj7 G7') },
    { instrument: 'marimba', play: melody('E5 G5 C6:2 ~ B5 G5 E5:2', { step: 0.5 }) },
    { instrument: 'bass', play: 'C2:4 A1:4 F1:4 G1:4' },
    { play: drums({ kick: 'x...x...x...x...', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' }) }
  ]
}, { loop: true, fadeOut: 2 });

export default composition({
  size: [1920, 1080],
  duration: 20,
  layers: [
    solid('#0f172a'),
    layer(music, { volume: 0.6 }),
    layer(sfx.whoosh(), { start: 2.4 })
  ]
});
```

Sounds are layers. They take `start`, `duration`, `trim` and `volume` like any other, and are mixed into the video by the renderer.

## Three ways to get sound

**Ask for it.** `generate` writes a piece in a style from a seed: chords, a bass line, a melody built from a repeated motif, drums. The same seed is always the same piece.

```ts
import { generate, song } from '@tensorworks-net/tenvideo-synth';

layer(song(generate({ style: 'lofi', seed: 7 }), { loop: true, fadeOut: 2 }), { volume: 0.5 })
```

Styles: `ambient`, `lofi`, `corporate`, `cinematic`, `chiptune`, `house`, `synthwave`, `acoustic`. Options: `seed`, `key` (`'A minor'`), `bpm`, `bars`, `melody: false`, `drums: false`. It returns a plain score, so you can change anything in it before playing it.

**Write it.** A score is a tempo and tracks. Each track plays a pattern on an instrument, and patterns are written in a few small notations:

```ts
melody('C4 E4 G4:2 ~ [C4 E4 G4] _ A4@0.4')   // notes; :2 two beats; ~ rest; [] together; _ hold; @ how hard
chords('Cmaj7 Am7:2 F:2 G7/B')               // a progression, four beats a chord unless it says
arpeggio('Am F C G', { step: 0.25, pattern: 'updown', octaves: 2 })
bass('Am F C G', { rhythm: 'x..x..x.' })     // x root, o octave up, 5 fifth, _ hold
drums({ kick: 'x...x...', snare: '....x...', hat: 'x.x.X.xo' })   // X accent, o soft
```

`join(a, b)` plays patterns one after another, `stack(a, b)` together, `repeat(a, 4)` again, `rest(8)` is silence, `transpose(a, 7)` moves one. A track's pattern repeats until the song ends, so a one-bar drum pattern sits under eight bars of chords.

**Use one sound.** `sfx` has the sounds that go with things on screen, and `sound` plays any instrument once:

```ts
sfx.click()    sfx.tick()     sfx.key()      sfx.pop()       sfx.whoosh({ duration: 0.6 })   sfx.swish()
sfx.riser({ duration: 2 })    sfx.impact()   sfx.ding()      sfx.chime()    sfx.notify()
sfx.success()  sfx.error()    sfx.sparkle()
sfx.whip()     sfx.pageTurn() sfx.toggle({ on: false })      sfx.shutter({ style: 'film' })
sfx.recordScratch()           sfx.typewriter()               sfx.carriageReturn()
sfx.glitch({ duration: 0.4, seed: 2 })        sfx.heartbeat({ beats: 3, bpm: 72 })
sfx.drumRoll({ duration: 2, crash: true })    sfx.sweep({ direction: 'down', duration: 0.8 })

sound('bell', 'E6')                          // a note
sound('pad', 'Dm9', { duration: 4 })         // a chord, held four seconds
sound('marimba', 'C5', { velocity: 0.4 })    // played softly: quieter
```

`cues` puts many sounds on one layer, each at its time. The list can be a function, read when the render starts, so it can follow something only known then, such as the clicks and keystrokes of a [browser recording](https://www.npmjs.com/package/@tensorworks-net/tenvideo-browser):

```ts
layers: [
  layer(recording),
  layer(cues(() => recording.moments.map(moment => ({
    at: moment.time,
    sound: moment.type === 'click' ? sfx.click() : sfx.key()
  }))))
]
```

A cue plays its sound as it was made: a sound made with `loop` goes round to fill the cue's `duration`, and its `fadeIn` and `fadeOut` are kept. A cue also takes `volume`, `pan` and `duration` (seconds, to cut a sound short or let a loop run on).

## Instruments

Twenty-nine come with it. They are synthesized, so the names say what each is like:

| | |
|---|---|
| Keys and mallets | `piano`, `electricPiano`, `organ`, `bell`, `musicBox`, `marimba`, `vibraphone`, `kalimba` |
| Strings and pads | `strings`, `pad`, `glassPad`, `sweepPad` |
| Plucked | `guitar`, `harp`, `bassGuitar`, `pluck` |
| Bass | `bass`, `subBass`, `acidBass`, `fmBass`, `reese` |
| Leads and winds | `lead`, `squareLead`, `supersaw`, `brass`, `flute`, `whistle` |
| Game console | `chip`, `chipBass` |

Drums: `kick`, `snare`, `hat`, `openHat`, `clap`, `rim`, `tomLow`, `tomMid`, `tomHigh`, `crash`, `ride`, `shaker`, `cowbell`, `clave`. A track's `kit` tunes them: `{ snare: { tune: -3, decay: 0.8 } }`.

An instrument is a plain object, a `Patch`, so you can change one or write your own:

```ts
import { instruments, type Patch } from '@tensorworks-net/tenvideo-synth';

const darkPad: Patch = { ...instruments.pad, filter: { ...instruments.pad.filter!, cutoff: 500 } };

const mine: Patch = {
  oscillators: [
    { wave: 'saw', unison: 5, spread: 25, stereo: 1 },          // five saws, slightly out of tune, spread left to right
    { wave: 'sine', ratio: 0.5, level: 0.6 }                    // and a sine an octave below
  ],
  envelope: { attack: 0.02, decay: 0.3, sustain: 0.7, release: 0.4 },
  filter: { cutoff: 900, resonance: 0.3, envelope: { amount: 3, decay: 0.4, sustain: 0.2 } },
  vibrato: { depth: 8, delay: 0.3 }
};
```

A patch can combine:

- **Oscillators**: sine, triangle, saw, square, pulse, white and pink noise; band-limited, so high notes stay clean. Each has a level, a frequency ratio, detune, and unison with stereo spread.
- **Frequency modulation** on any oscillator, for bells, electric pianos and metallic basses.
- **A plucked string** (Karplus–Strong), for guitars and harps.
- **A filter** (low-pass, high-pass, band-pass, notch) with resonance, its own envelope, key tracking and an LFO.
- **Envelopes, vibrato, tremolo, a pitch envelope, drive.**

There is no voice limit: every note is rendered on its own.

## Effects

On a track (`effects: [...]`) or on the whole mix (the score's `effects`):

`reverb`, `delay` (in seconds or in beats, with ping-pong), `chorus`, `distortion`, `filter` / `lowCut` / `highCut`, `bitcrush`, `tremolo`, `compressor`, and `pump`, which ducks the volume on every beat.

## Timing pictures to music

A song knows where its beats are, before anything is rendered:

```ts
const music = song({ bpm: 120, bars: 16, tracks });

layer(title, { start: music.atBar(4) })              // when four bars have gone by
layer(flash, { start: music.atBeat(17), duration: 0.2 })
composition({ duration: music.seconds, ... })
```

## Options

`song(score, options)`, `sound(...)`, and each of `sfx` take:

| | |
|---|---|
| `volume` | how loud it is in the mix. Every sound is rendered at full level first, so this is the only volume that matters |
| `fadeIn`, `fadeOut` | seconds, at the start and end of what is heard |
| `loop` | repeat for as long as the layer lasts, with no seam: what rings past the end is folded back over the beginning |
| `name` | for logs and the cache file's name |

The score has `bpm`, `bars`, `beatsPerBar`, `swing`, `humanize`, `tuning`, `effects`, `volume` and `seed`. The score's `volume` is applied before the limiter, so above 1 it is louder without clipping.

## How it works

When the render prepares, the score is synthesized to a WAV in the cache folder (`.tenvideo/synth/`), named by a hash of the score. The same score is never synthesized twice, and synthesis is deterministic: same score, same samples. A minute of music takes a few seconds.

`renderScore(score)` returns the samples themselves (and each track's level, for balancing a mix), and `writeWav(file, rendered)` writes them, for use outside a video.

## Limits

- It is a synthesizer. There are no recorded instruments, so nothing here will be mistaken for a real piano or a real drummer.
- `generate` writes pleasant, repetitive background music. It does not develop a piece or write to picture.
- Tempo and time signature are fixed for a whole score.

## License

MIT
