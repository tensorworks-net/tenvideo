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
| [`hello.ts`](hello.ts) | the smallest useful composition: a background and a title that arrives and leaves |
| [`layers.ts`](layers.ts) | blend modes, a matte, frosted glass, a path drawn on, an adjustment layer |
| [`transitions.ts`](transitions.ts) | a sequence through every transition, with looping generated music |
| [`lottie.ts`](lottie.ts) | one Lottie file on three layers |
| [`browser.ts`](browser.ts) | a recording of the page in [`site/`](site): typing, clicking, a camera move |
| [`shaders.ts`](shaders.ts) | GLSL four ways: shaders as layers, as effects on six cards, through masks (a moving lens, half a picture, a shader as the mask), and Shadertoy code with a feedback buffer; every join a shader transition, over generated music |
| [`sketch.ts`](sketch.ts) | hand-drawn: a page of notes marked up one mark at a time (underline, box, highlight, circle, strike-through, cross, bracket), then a diagram that draws itself box by box and arrow by arrow, with every kind of fill. `--set ink=… --set paper=…` changes the colours |
| [`maps.ts`](maps.ts) | maps six ways: the photographed Earth turning, a wall of styles and projections, a journey whose route draws itself, countries and cities sized by population, a descent from a continent to a street in Paris, and countries morphing into one another. `--set streets=false` fetches nothing |
| [`flyover.ts`](flyover.ts) | flyover maps, the kind documentaries about places use: the camera leans back over photographed land and circles Switzerland while its border traces itself, follows a route over the Gotthard, comes down to the Matterhorn, does it again over Japan as a drawn map with shaded relief, and circles a street in Manhattan. One function, `flyover()`, called with different values. `--set tiles=false` fetches nothing |
| [`3d.ts`](3d.ts) | 3D seven ways: a gold word on a dark floor with lamps going round it, a row of materials with 2D names pinned under them, shapes and extruded paths turning, a fox (a glTF model) going from standing to walking to running on a floor that is only its shadow, a 2D chart on a screen in a 3D room, red, green and blue spots with their shadows, and an end card. Every scene is a function with its values as options |
| [`epic.ts`](epic.ts) | a minute of orchestral music in D minor, composed in code for eighteen parts and played from the soundfont that comes with `@tensorworks-net/tenvideo-midi`; the picture is the music itself, as a piano roll. `--set transpose=-2 --set pace=0.9` changes key and tempo |
| [`music.ts`](music.ts) | a song written in code, with the picture cut to its bars and beats |
| [`visualizer.ts`](visualizer.ts) | an audiogram, square: a mark that swells on every kick drum, the spectrum round it, a ring going out on each beat, a scrolling waveform and the time. The music is synthesized, so there is no audio file. `--set style=house --set seed=4 --set title=…` |
| [`morph.ts`](morph.ts) | three scenes of ordinary shapes with no cut between them: dots stretch into bars, bars fold into a ring and a star |
| [`intro.ts`](intro.ts) | a channel intro in eight seconds: flat shapes in three colours turning into one another on the beat, landing on a mark and a name, with its own music. `--set title=… --set accent=…` makes it yours |
| [`tapes.ts`](tapes.ts) | six invented 1980s blank-tape sleeves animated on the beat of a synthesized score, at 854×480. There are no cuts: across each bar line a part of one sleeve morphs into a part of the next |
| [`sounds.ts`](sounds.ts) | a listening tour: music in every style the synth can write, then every sound effect |
| [`captions.ts`](captions.ts) | a short upright clip with a voice and karaoke captions, the spoken word on a box that slides from word to word. `--set look=pop` (or `word`, `subtitles`) for the other looks; `--set transcribe=true` transcribes the voice with whisper.cpp instead of reading its transcript |
| [`promo.ts`](promo.ts) | all of the above in one short film, with clicks and keystrokes you can hear |
| [`custom.ts`](custom.ts) | a source, two effects and a transition written from scratch |
| [`remix.ts`](remix.ts) | nothing new: a film made only of parts imported from the other scripts, with other values |

`3d.ts`, `browser.ts`, `promo.ts` and `shaders.ts` need Chromium: `npx playwright install chromium`. `maps.ts` fetches street tiles from OpenFreeMap the first time it renders, and `flyover.ts` fetches those and imagery from NASA.

What they share is in [`lib/`](lib): `sleeves.ts` (the six tape sleeves, each a `parted` picture so that one can morph into the next; `sleeve()` for making more; `pairings`, which says what turns into what), `cassette.ts`, `cards.ts` (`titleCard`) and `draw.ts` (helpers for `paint`: `progress`, `beatPulse`, `print`). `sparks.js` is a three.js object of its own for `3d.ts` (see `custom()` in `@tensorworks-net/tenvideo-3d`).

The model in `3d.ts` is the Fox from Khronos's glTF sample assets: [`assets/CREDITS.md`](assets/CREDITS.md) says whose it is and under what licences.

All the sound is made when a film renders, by `@tensorworks-net/tenvideo-synth` or, in `epic.ts`, by `@tensorworks-net/tenvideo-midi` from its soundfont: no audio file lives in the repository.
