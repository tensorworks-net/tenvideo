# @tensorworks-net/tenvideo-midi

Music composed as MIDI and played by recorded instruments from a SoundFont, as [Tenvideo](https://www.npmjs.com/package/tenvideo) layers. The first audio render downloads [MuseScore General](#the-soundfont) unless you supply your own SoundFont.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-synth @tensorworks-net/tenvideo-midi
```

```ts
import { composition, layer, solid } from '@tensorworks-net/tenvideo';
import { bass, chords, melody, midiSong, percussionHits, roll } from '@tensorworks-net/tenvideo-midi';

const music = midiSong({
  bpm: 100,
  tracks: [
    { instrument: 'french horn', play: melody('D4 A4:2 G4:0.5 F4:0.5 | G4:1.5 F4:0.5 D4:2'), expression: [[0, 0.6], [8, 1]] },
    { instrument: 'slow violins', play: chords('Dm Bb', { octave: 4 }), reverb: 0.5 },
    { instrument: 'basses', play: bass('Dm Bb', { octave: 1 }) },
    { instrument: 'timpani', play: roll('D2', { beats: 8, end: true }), loop: false },
    { percussion: 'orchestra', play: percussionHits({ 'concert bass drum': 'x...............', cymbals: 'X' }) }
  ]
}, { fadeOut: 1 });

export default composition({ size: [1920, 1080], duration: 8, layers: [solid('#111'), layer(music, { volume: 0.8 })] });

music.save('theme.mid');      // the same music as a standard MIDI file
```

A score is the same shape as [`@tensorworks-net/tenvideo-synth`](../synth)'s and takes the same patterns: `melody`, `chords`, `arpeggio`, `bass`, `drums`, `join`, `stack`, `repeat`, `rest`, `transpose` are all exported from here too. What differs is what plays them. A synth track is an oscillator patch; a MIDI track is an instrument someone recorded, and the score becomes real MIDI on the way: notes, programs and controllers that any sequencer or notation program reads.

## Scores

`midiSong(score, options)` returns a source: a layer with nothing to see.

| Score | |
|---|---|
| `bpm` | beats a minute. Default 120 |
| `tempo` | …changing: points `[beat, bpm]` it moves between gradually. `[[0, 88], [28, 88], [32, 108]]` holds 88 for seven bars and speeds up over the eighth |
| `beatsPerBar` | Default 4 |
| `bars` or `beats` | the length. Default: the longest pattern, to a whole bar |
| `swing`, `humanize`, `seed` | as in the synth: late off-beats, and small differences in timing and force from note to note |
| `tracks` | |

| Track | |
|---|---|
| `instrument` | a name (`'french horn'`, `'violins'`, or what the soundfont itself calls one of its instruments: `'Celli Tremolo'`), a General MIDI program number, or `{ program, bank }`. Default `'acoustic grand piano'` |
| `percussion` | a drum track, where each note is a drum: `true` for the standard kit, or `'orchestra'`, `'room'`, `'power'`, `'electronic'`, `'tr-808'`, `'jazz'`, `'brush'` |
| `play` | a pattern, or a melody written out |
| `volume` | the track's level in the mix, 0 to 1. Default 0.8 |
| `expression` | loudness within the track, 0 to 1. A curve is a swell or a fade: `[[0, 0.3], [8, 1]]` |
| `pan` | -1 left to 1 right. An instrument recorded in stereo leans that way and keeps some width |
| `reverb`, `chorus` | how much of the track goes to each, 0 to 1. Defaults 0.3 and 0 |
| `modulation` | vibrato, 0 to 1 |
| `bend`, `bendRange` | pitch bend in semitones; the range is 2 unless you say |
| `sustain` | beats the pedal is down: `[[0, 4], [4, 8]]` |
| `controllers` | any other MIDI controller by number, 0 to 127 |
| `transpose`, `loop`, `mute`, `name` | as in the synth (a pattern loops until the piece ends unless `loop: false`) |

Every value marked as a curve takes one number, or points `[beat, value]` joined by straight lines.

| Option | |
|---|---|
| `volume`, `fadeIn`, `fadeOut` | in the film's mix |
| `soundfont` | another `.sf2`, `.sf3` or `.dls` file for this piece |
| `reverb`, `chorus` | how loud each effect is overall: 1 as the player has it, 0 off |
| `effects` | on the whole mix, from the synth: `[compressor(), highCut(9000)]` |
| `normalize` | the level the loudest moment is brought to. Default 0.89; `false` leaves it as it comes out |
| `boost` | decibels louder than that, with a limiter holding the peaks. Music with drums has a few moments far louder than the rest; 3 to 6 brings the rest up |
| `loop` | made to repeat without a seam, for as long as its layer lasts |
| `sampleRate`, `tail` | Default 48000, and up to 12 s of ringing after the last bar |

The source has what a film needs from its music: `seconds`, `atBeat(n)` and `atBar(n)` (which follow tempo changes), `notes()` (every note with its times in seconds), `midi()` and `save(file)`, and `render()` for the samples themselves.

```ts
layer(title, { start: music.atBar(8) })      // arrives where the second part begins
```

### Instruments

`instrumentNames` lists the 128 General MIDI names (`'violin'`, `'tubular bells'`, `'choir aahs'`…), shorter ones (`'piano'`, `'strings'`, `'horns'`, `'brass'`, `'choir'`, `'harp'`), and the sections of the default soundfont, each bowed fast or slow, tremolo, or plucked.

| | fast | slow | tremolo | pizzicato |
|---|---|---|---|---|
| first violins | `'violins'` | `'slow violins'` | `'tremolo violins'` | `'pizzicato violins'` |
| second violins | `'second violins'` | `'slow second violins'` | … | … |
| violas | `'violas'` | `'slow violas'` | … | … |
| cellos | `'cellos'` | `'slow cellos'` | … | … |
| double basses | `'basses'` | `'slow basses'` | … | … |

"Fast" and "slow" are how quickly a note speaks. The fast ones take about a tenth of a second, which is quick enough for eighth notes at a march; for a line that has to bite, double it with `'pizzicato strings'` or a solo `'cello'`. `soundfontPresets()` lists everything a soundfont has, under its own names, and any of those names works as an `instrument`.

### Percussion

On a percussion track a note is a drum. `percussionHits()` writes rhythms by name, and `drums()` patterns from the synth play as they are:

```ts
percussionHits({ 'concert bass drum': 'X.....x.....x...', 'long taiko': '....x.....x...x.', cymbals: 'X...............' })
```

`x` is a hit, `X` an accent, `o` a soft one; a character is a sixteenth note unless `step` says otherwise. `percussionNames` lists the sounds: General MIDI's (`'snare'`, `'crash'`, `'tambourine'`, `'triangle'`…) and what the same keys are in the orchestral kit (`'concert bass drum'`, `'concert snare'`, `'cymbals'`, `'short taiko'`, `'long taiko'`, `'sleigh bells'`).

`roll(note, { beats, from, to })` is one note struck over and over, growing or dying away: a timpani roll on a `'timpani'` track, a snare roll on a percussion one.

### Balancing without listening

`trackLevels(score)` plays each track alone and says how loud it is: its peak, its average while playing, and for how long it plays. A script cannot hear that the trumpets are buried; this can tell it.

```ts
for (const track of await trackLevels(score)) console.log(track.name, track.loudness, 'dB');
```

## MIDI files

```ts
import { midiFile } from '@tensorworks-net/tenvideo-midi';

layer(midiFile('theme.mid', { volume: 0.7, fadeOut: 2 }))
```

Any standard MIDI file plays, with its own instruments, tempo changes and controllers. `readMidi(file)` gives the parsed sequence and `notesOf(sequence)` its notes.

A score saved with `save()` has a track a part, on a channel of its own. MIDI has sixteen channels, the tenth for drums, so a score with more than fifteen instruments (or two drum kits) puts the rest on a second port. This module reads ports; a player that ignores them will merge those tracks onto the first sixteen channels.

## Drawing the music

`pianoRoll(music, options)` is a source that draws the notes scrolling past a line that marks now, each a bar as long as it is held, colored by its track, lit while it sounds. It works for scores and MIDI files alike.

```ts
layer(pianoRoll(music, { size: [1920, 600], window: 9, colors: ['#f59e0b', '#fff7ed', '#b45309'] }), { position: [960, 600] })
```

`window` is the seconds of music across its width; `playhead` where now is; `rest` and `glow` how the sounding notes stand out; `tracks` which to show.

## The soundfont

The package includes the instrument list. You can call `soundfontPresets()`, compile scores and save MIDI files offline. The first time a render needs the recordings, it downloads [MuseScore General](https://github.com/tensorworks-net/tenvideo/releases/download/assets-v1/MuseScore_General.sf3) (40 MB) from GitHub and checks its SHA-256. Later renders use the copy in `.tenvideo/assets/`. Set `TENVIDEO_CACHE` before starting Node to share a cache across projects.

To prepare a machine for offline playback, run this once while online, using the same cache as the render.

```sh
node --input-type=module -e "import { ensureSoundfont } from '@tensorworks-net/tenvideo-midi'; console.log(await ensureSoundfont())"
```

`bundledSoundfont` names the cache path. If you call the synchronous `loadSoundfont()` directly, call `await ensureSoundfont()` first. A local file for one piece (`soundfont: 'path.sf2'`) or for all pieces (`configureMidi({ soundfont: 'path.sf2' })`) skips the download.

MuseScore General is a General MIDI set by S. Christian Collins from Frank Wen's Fluid R3 and others. Its [MIT license and credits](https://github.com/tensorworks-net/tenvideo/releases/download/assets-v1/MuseScore_General_License.md) ship in the package. Include them if you pass it on.

## How it plays

The MIDI is played by [SpessaSynth](https://github.com/spessasus/spessasynth_core)'s core (Apache-2.0), a SoundFont synthesizer written in JavaScript that follows the whole SoundFont 2 specification, modulators included. That matters: soundfonts like this one are tuned with modulators, and players that skip them make its instruments sound wrong. It runs in Node with nothing native to install, far faster than real time: the 70 seconds of orchestra in [`examples/epic.ts`](../../examples/epic.ts) take about four.

The sound is made once, when a render prepares, and kept in the cache folder under a name that changes with the music, the soundfont and the options. The same score gives the same samples every time.

Not there: per-track effects (the reverb and chorus are the player's own, shared by all tracks), SoundFont editing, and live MIDI input.

## License

MIT. The default soundfont is MIT (see above). SpessaSynth is Apache-2.0.
