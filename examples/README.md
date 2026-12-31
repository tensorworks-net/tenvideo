# Examples

Each file exports its film as a function with options, and exports the parts it is made of the same way, so any of it can be used from another script with other values. From the repository root:

```sh
npm install
npm run tenvideo -- render examples/hello.ts        # → out/hello.mp4
npm run tenvideo -- render examples/hello.ts --set title="Hello, world" --set seconds=6
npm run tenvideo -- still examples/layers.ts --at 3 -o out/layers.png
npm run tenvideo -- info examples/promo.ts
```

```ts
import { scanlines, blinds } from './custom.ts';          // an effect and a transition
import { spektra } from './lib/sleeves.ts';               // a drawn source
import { inputSounds, windowed } from './promo.ts';       // a click sound for every click of a recording; a window to show it in

layer(spektra({ brand: 'AURORA', colors: ['#f0abfc', '#c4b5fd'] }), { effects: [scanlines(0.3)] })
```

| | |
|---|---|
| [`project.ts`](project.ts) | an [editable JSON timeline](project.json) with a wipe, a tracked outline, titles, automation and synthesized chords. See [editable projects](../docs/projects.md) |
| [`hello.ts`](hello.ts) | the smallest useful composition: a background and a title that arrives and leaves |
| [`layers.ts`](layers.ts) | blend modes, a matte, frosted glass, a path drawn on, an adjustment layer |
| [`transitions.ts`](transitions.ts) | a sequence through every transition, with looping generated music |
| [`lottie.ts`](lottie.ts) | one Lottie file on three layers |
| [`browser.ts`](browser.ts) | a recording of the page in [`site/`](site): typing, clicking, a camera move |
| [`desktop.ts`](desktop.ts) | T3 Code on Linux. Open a local Git project, run a palette script in the terminal, and review the diff. Switch the window style with `--set chrome=mac`, `windows`, `gnome` or `custom`. |
| [`t3-tour.ts`](t3-tour.ts) | A narrated introduction to T3 Code. Follow a single request through permissions, worktrees, a Git diff and a terminal check. The edit follows the saved [Kokoro narration](assets/t3-tour/narration.wav). |
| [`shaders.ts`](shaders.ts) | GLSL four ways: shaders as layers, as effects on six cards, through masks (a moving lens, half a picture, a shader as the mask), and Shadertoy code with a feedback buffer; every join a shader transition, over generated music |
| [`cutout.ts`](cutout.ts) | cut-out animation: a paper street where neighbors meet, moved on twos; a close-up whose mouth shapes the words of a recording; the street again in six other kinds of paper (sticker, collage, felt, storybook, silhouette, flat); and a shadow-theatre heron built joint by joint. Each scene is an export (`--comp heron`), and the street takes its style (`--comp street --set style=felt`) |
| [`math.ts`](math.ts) | mathematics: a formula written on, a derivation whose lines turn into one another, a graph with a tangent sliding along it, rectangles closing in on an integral, a plane bent by a matrix, and z² bending a grid. Each scene is an export (`--comp derivation`) |
| [`track.ts`](track.ts) | tracking: a skater pointed out once and followed through a clip; an anime-style border round him (ink line, flames, afterimages, focus lines), a title that goes behind him with a label pinned to him, and the skater cut out like a sticker, with his alpha matte (MatAnyone's) for the soft edges. The track and the matte are kept in `assets/`, so it renders without the models. Each scene is an export (`--comp behind`) |
| [`credits.ts`](credits.ts) | end credits: a 1080p60 film ending (principal credits over drifting lights, a title card, and a crawl that stops on the Tensorworks Labs logo before the silver cube fades into a full-screen isometric lattice), with a score from the synthesizer. Other exports are other styles: `classic` pages, a `modern` crawl beside a picture, a `typed` one, a `poster` billing block, a `tv` ticker. Fonts come from Google Fonts the first time |
| [`kids-credits.ts`](kids-credits.ts) | a children's programme's end credits, with the credits, cut-out and synth modules together: a paper hillside, a band of children and animals moving to the tune, the show's logo letter by letter, the credits on a sign let down on ropes (pages that pop, then a crawl), a wave goodbye and an iris out to the studio's mark |
| [`sketch.ts`](sketch.ts) | hand-drawn: a page of notes marked up one mark at a time (underline, box, highlight, circle, strike-through, cross, bracket), then a diagram that draws itself box by box and arrow by arrow, with every kind of fill. `--set ink=… --set paper=…` changes the colors |
| [`maps.ts`](maps.ts) | maps six ways: the photographed Earth turning, a wall of styles and projections, a journey whose route draws itself, countries and cities sized by population, a descent from a continent to a street in Paris, and countries morphing into one another. `--set streets=false` fetches nothing |
| [`flyover.ts`](flyover.ts) | flyover maps, the kind documentaries about places use: the camera leans back over photographed land and circles Switzerland while its border traces itself, follows a route over the Gotthard, comes down to the Matterhorn, does it again over Japan as a drawn map with shaded relief, and circles a street in Manhattan. One function, `flyover()`, called with different values. `--set tiles=false` fetches nothing |
| [`3d.ts`](3d.ts) | 3D seven ways: a gold word on a dark floor with lamps going round it, a row of materials with 2D names pinned under them, shapes and extruded paths turning, a fox (a glTF model) going from standing to walking to running on a floor that is only its shadow, a 2D chart on a screen in a 3D room, red, green and blue spots with their shadows, and an end card. Every scene is a function with its values as options |
| [`epic.ts`](epic.ts) | a minute of orchestral music in D minor for eighteen parts, played from [MuseScore General](../packages/midi#the-soundfont) (40 MB on first playback) and drawn as a piano roll. `--set transpose=-2 --set pace=0.9` changes key and tempo |
| [`music.ts`](music.ts) | a song written in code, with the picture cut to its bars and beats |
| [`visualizer.ts`](visualizer.ts) | an audiogram, square: a mark that swells on every kick drum, the spectrum round it, a ring going out on each beat, a scrolling waveform and the time. The music is synthesized, so there is no audio file. `--set style=house --set seed=4 --set title=…` |
| [`morph.ts`](morph.ts) | three scenes of ordinary shapes with no cut between them: dots stretch into bars, bars fold into a ring and a star |
| [`intro.ts`](intro.ts) | a channel intro in eight seconds: flat shapes in three colors turning into one another on the beat, landing on a mark and a name, with its own music. `--set title=… --set accent=…` makes it yours |
| [`tapes.ts`](tapes.ts) | six invented 1980s blank-tape sleeves animated on the beat of a synthesized score, at 854×480. There are no cuts: across each bar line a part of one sleeve morphs into a part of the next |
| [`sounds.ts`](sounds.ts) | a listening tour: music in every style the synth can write, then every sound effect |
| [`captions.ts`](captions.ts) | a short upright clip with a voice and karaoke captions, the spoken word on a box that slides from word to word. `--set look=pop` (or `word`, `subtitles`) for the other looks; `--set transcribe=true` transcribes the voice with whisper.cpp instead of reading its transcript |
| [`promo.ts`](promo.ts) | all of the above in one short film, with clicks and keystrokes you can hear |
| [`custom.ts`](custom.ts) | a source, two effects and a transition written from scratch |
| [`remix.ts`](remix.ts) | nothing new: a film made only of parts imported from the other scripts, with other values |

`desktop.ts` needs Linux, Xvfb, xauth, xdotool, Git, Bash and the [T3 Code desktop app](https://github.com/pingdotgg/t3code/releases/tag/v0.1.16). The script targets the English interface in v0.1.16. It skips sign-in and uses a temporary home. Give `T3_CODE_BIN` the path to the desktop executable if `t3code` is outside your PATH.

```sh
T3_CODE_BIN=/path/to/t3code npm run tenvideo -- render examples/desktop.ts -o out/t3-code.mp4
npm run tenvideo -- render examples/desktop.ts --reuse --set chrome=windows -o out/t3-windows.mp4
npm run tenvideo -- still examples/desktop.ts --reuse --set chrome=custom --at 1.4 -o out/t3.png
npm run tenvideo -- still examples/desktop.ts --comp chromePreview --reuse -o out/t3-code-chrome.png
```

The [desktop module](../packages/desktop) explains how to write a script for another app. Use `--comp t3Recording --fps 30 --reuse` to see the original take without the frame, camera moves or sound effects.

### Narrated T3 Code tour

The tour uses the same Linux setup as `desktop.ts`. The [recording script](lib/t3.ts) prepares a one-line Git change, drafts the request without submitting it and runs the real palette script. It works without provider credentials. The walkthrough follows the [T3 Code user guide](https://t3.codes/docs), including [threads and worktrees](https://t3.codes/docs/thread-sidebar), [permissions](https://t3.codes/docs/permission-modes) and [diffs](https://t3.codes/docs/diffs).

```sh
T3_CODE_BIN=/path/to/t3code npm run tenvideo -- render examples/t3-tour.ts -o out/t3-code-tour.mp4
npm run tenvideo -- render examples/t3-tour.ts --reuse -o out/t3-code-tour.mp4
```

Use the second command for new cuts of the same recording. Change the camera and action timings in `t3-tour.ts`. The film reads `assets/t3-tour/narration.wav` and `timing.json` directly. All speech cues use a 30 fps clock. The same edit maps the recording and the input sounds onto that clock.

Only run [the speech builder](../scripts/t3-narration.py) to change the words or pauses, or to export the individual clips. Each [script](assets/t3-tour/script.json) entry has a cue name, spoken text and a pause in frames. The builder caches each spoken line separately in `.tenvideo/kokoro`. It also exports the dry WAV, individual clips, script, timing and subtitles to `out/t3-code-narration/`.

```sh
python3 -m venv .tenvideo/voice-env
.tenvideo/voice-env/bin/python -m pip install kokoro-onnx==0.6.1
export KOKORO_DIR="$PWD/.tenvideo/kokoro-models"
mkdir -p "$KOKORO_DIR"
for file in kokoro-v1.0.onnx voices-v1.0.bin; do
  curl -fL "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$file" -o "$KOKORO_DIR/$file"
done
.tenvideo/voice-env/bin/python scripts/t3-narration.py
```

`3d.ts`, `browser.ts`, `promo.ts` and `shaders.ts` need Chromium: `npx playwright install chromium`. `maps.ts` fetches street tiles from OpenFreeMap the first time it renders, and `flyover.ts` fetches those and imagery from NASA.

What they share is in [`lib/`](lib): `sleeves.ts` (the six tape sleeves, each a `parted` picture so that one can morph into the next; `sleeve()` for making more; `pairings`, which says what turns into what), `cassette.ts`, `cards.ts` (`titleCard`) and `draw.ts` (helpers for `paint`: `progress`, `beatPulse`, `print`). `sparks.js` is a three.js object of its own for `3d.ts` (see `custom()` in `@tensorworks-net/tenvideo-3d`).

The model in `3d.ts` is the Fox from Khronos's glTF sample assets: [`assets/CREDITS.md`](assets/CREDITS.md) says whose it is and under what licenses.

All the sound is made when a film renders, by `@tensorworks-net/tenvideo-synth` or, in `epic.ts`, by `@tensorworks-net/tenvideo-midi` from its soundfont: no audio file lives in the repository.
