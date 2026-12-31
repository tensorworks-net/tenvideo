# Tenvideo

Tenvideo is a modular, extendable TypeScript video generation library with a focus on reusability.

You build a video the way you would in an image editor, but in code: put sources on layers, time, animate, mask and filter the layers, and join clips with transitions. Tenvideo renders the result frame by frame to a video file.

The core package has what every video needs. Everything else is a separate module you install when you want it: 3D scenes, maps, Lottie and Rive animations, shaders, captions, browser recordings, and synthesized or orchestral music. A module is a function that returns a source, an effect or a transition. The core's own pieces follow the same contract, so a module you write can do anything a built-in one can.

Any part of a script can be an exported function that takes its values as options. Another script can import it and call it with other values, and the command line can change them with `--set`. This example is written that way:

```ts
import { composition, fade, layer, linearGradient, slide, solid, text } from '@tensorworks-net/tenvideo';

export default function hello({ title = 'Hello, Tenvideo', seconds = 4 } = {}) {
  return composition({
    size: [1920, 1080],
    fps: 60,
    duration: seconds,
    layers: [
      solid(linearGradient(['#0f172a', '#312e81'], { angle: 135 })),
      layer(text(title, { size: 150, weight: 700 }), {
        position: [960, 500],
        enter: slide({ from: 'bottom', distance: 60, duration: 0.8 }),
        exit: fade({ duration: 0.5 })
      })
    ]
  });
}
```

```sh
npm install @tensorworks-net/tenvideo
npx tenvideo render hello.ts                                      # → out/hello.mp4
npx tenvideo render hello.ts --set title="Launch day" --set seconds=6
```

For an editable timeline, [save a project as JSON](docs/projects.md) and use `compileProject()` to turn it into a composition. The browser can inspect script parameters and validate edits without loading the renderer.

Use `--profile production` for 2× supersampling and 10-bit HEVC delivery. Use `--profile master` for 4× supersampling and ProRes 4444 editing masters. See [render profiles](docs/guide.md#render-profiles) for overrides and memory requirements.

[Scripts you can reuse](docs/guide.md#scripts-you-can-reuse) in the guide shows the pattern in full, and [`examples/remix.ts`](examples/remix.ts) is a film made only of parts imported from the other examples.

Every frame is a pure function of the composition and the frame number: frame *n* is the composition at exactly *n / fps* seconds. The same script always renders the same video, and any frame can be drawn on its own.

Made by [Tensorworks](https://tensorworks.net).

## What is in it

The core package, `@tensorworks-net/tenvideo`, has what every video needs:

| | |
|---|---|
| Layers | position, anchor, scale, rotation, opacity, fit, blend modes, groups and nested compositions |
| Time | start, duration, trim, speed, loop; everything is in seconds |
| Animation | any property can be a function of time: `keyframes` (straight, eased, or smooth through each one), `tween`, `wiggle`, an animation per axis; named easings, cubic béziers, steps and springs; positions on curves with a pace of their own (`motionPath`) |
| Sources | solid fills and gradients, shapes and paths, text, images, video files, image sequences, audio, your own drawing code |
| Effects | blur, color adjustments, drop shadow, glow, tint, vignette, pixelate, grain, levels, color matrix, chroma key |
| Masks | clip to a rectangle, ellipse or path; matte by another layer's alpha or brightness |
| Adjustment layers | effects applied to everything beneath, and backdrop effects such as frosted glass |
| Motions | how a layer arrives and leaves: fade, slide, grow, pop, reveal, iris, focus |
| Sequences | clips one after another, with transitions between them: crossfade, dip, wipe, push, cover, iris, zoom |
| Morphing | a transition in which the shapes of one scene turn into the shapes of the next (experimental) |
| Audio | sound from audio and video files, placed, trimmed, sped, faded, crossfaded and mixed |
| Output | MP4 (H.264 or HEVC, on the GPU where there is one), ProRes, WebM, GIF, PNG sequences; transparency where the format has it |
| Quality | motion blur of the whole frame across a shutter, supersampling, both averaged in linear light as 32-bit floats; 16-bit frames to the encoders that hold more than 8; layers blended in linear light where a composition asks for it |

Modules add more kinds of source, effect and transition, each in its own package:

| Package | |
|---|---|
| [`@tensorworks-net/tenvideo-3d`](packages/3d) | 3D scenes as layers, drawn by three.js: models (glTF with bones and animations, OBJ, STL, PLY, FBX), shapes, words and SVG paths with depth, physical materials, lights, shadows and cameras. Any Tenvideo source can be a texture, and 2D layers can be pinned to 3D places. |
| [`@tensorworks-net/tenvideo-browser`](packages/browser) | Frame-exact recordings of real web pages, driven with Playwright. The page's clock is stopped and moved a frame at a time, so the recording is smooth however slowly the page draws. |
| [`@tensorworks-net/tenvideo-desktop`](packages/desktop) | Scripted Linux apps on a private X display, with pointer movement, typing, and markers. Frame any recording in macOS, Windows, GNOME or custom window chrome. See the [T3 Code demo](examples/desktop.ts). |
| [`@tensorworks-net/tenvideo-captions`](packages/captions) | Captions as data and as a layer: subtitles, or a few words at a time with the spoken word lit up, popping in, or one word at a time. Reads and writes SRT and WebVTT, reads transcripts from whisper.cpp, OpenAI and ElevenLabs, and transcribes speech on your own machine with whisper.cpp. |
| [`@tensorworks-net/tenvideo-lottie`](packages/lottie) | Lottie animations, played from their vectors at whatever size they are shown: segments by marker, speed, direction, loops, text and images replaced. Google's animated emoji by name or character. |
| [`@tensorworks-net/tenvideo-map`](packages/map) | Maps in any of 24 projections and 16 styles, from a globe down to streets: a camera that flies and leans back for flyovers, routes that draw themselves, markers, countries picked out or colored by numbers. The world (Natural Earth) and a photograph of it (NASA's Blue Marble) are included. |
| [`@tensorworks-net/tenvideo-midi`](packages/midi) | Music composed as MIDI and played from a SoundFont. Downloads MuseScore General on first playback or uses a local file. Reads and writes `.mid` files and draws the music as a piano roll. |
| [`@tensorworks-net/tenvideo-rive`](packages/rive) | Rive files as layers: an artboard's animations, or a state machine driven by inputs that change over time, with its text runs filled in. Drawn by Rive's own runtime. |
| [`@tensorworks-net/tenvideo-shader`](packages/shader) | GLSL shaders as layers, effects, masks and transitions. Code written for Shadertoy, gl-transitions and ISF runs as it is, and a set of ready-made shaders comes with it. |
| [`@tensorworks-net/tenvideo-cutout`](packages/cutout) | Cut-out animation: puppets of paper pieces pinned at their joints, posed and held on twos; mouths and eyes that swap for lip sync (from a transcript's word times, or a voice's loudness) and blinking; walks, waddles and pose-to-pose; a character builder; and paper as a style: construction paper, stickers, torn collage, felt, storybook ink, silhouettes, or your own. |
| [`@tensorworks-net/tenvideo-track`](packages/track) | Tracking: point at something in a clip once and get its outline in every frame, from SAM 2.1 run in TypeScript with ONNX Runtime (GPU or processor, no Python at render time). Tracks are cached, or kept as a file beside the project. Optionally MatAnyone adds the target's alpha matte, for a soft-edged cut-out (its license is non-commercial). Draw with them: outlines, brushed ink lines, auras, afterimages, spotlights, focus lines; cut the target out of its clip, put a title behind it, pin a label to it |
| [`@tensorworks-net/tenvideo-credits`](packages/credits) | End credits: one list of credits (written as blocks, or as plain text) shown as a crawl up the frame, as pages of cards, as a ticker, or as a poster's billing block. Crawls move whole pixels a frame so text does not shimmer, and can stop on the last card. Styles from a studio film's to a typewritten one's |
| [`@tensorworks-net/tenvideo-math`](packages/math) | Mathematics: TeX formulas typeset inside the render (no LaTeX to install) and drawn as vectors, written on glyph by glyph, colored by their parts, and turned into one another with what they share moving across; derivations; coordinate planes with graphs, areas, Riemann rectangles, tangents, vectors and fields; planes bent by matrices and complex functions. |
| [`@tensorworks-net/tenvideo-sketch`](packages/sketch) | Hand-drawn shapes, arrows and fills (hatching, cross-hatching, zigzag, dots) that draw themselves on the way a person would, and annotations: underline, box, circle, highlight, strike-through, cross and bracket, on any layer or box. |
| [`@tensorworks-net/tenvideo-synth`](packages/synth) | Music and sound effects from a polyphonic synthesizer: written as notes and chords, or generated in a style from a seed. It needs no audio files. |
| [`@tensorworks-net/tenvideo-visualizer`](packages/visualizer) | Pictures that follow sound: spectrum bars (straight, mirrored, as a line or round a circle), waveforms that scroll or fill as they play, oscilloscopes and level meters. Any property can follow the music's loudness or a band of it (a logo that swells on the kick drum), and onsets and beats are found for cutting to it. Works on files and on music written in code. |

[Writing a module](docs/modules.md) of your own takes a few dozen lines.

## Install

Tenvideo needs Node 22.18 or later and [FFmpeg](https://ffmpeg.org) on the `PATH`.

```sh
npm install @tensorworks-net/tenvideo
npm install @tensorworks-net/tenvideo-lottie                                  # if you want Lottie
npm install @tensorworks-net/tenvideo-map                                     # if you want maps
npm install @tensorworks-net/tenvideo-captions                                # if you want captions (and transcription with whisper.cpp)
npm install @tensorworks-net/tenvideo-cutout                                  # if you want paper puppets and cut-out animation
npm install @tensorworks-net/tenvideo-math                                    # if you want formulas, graphs and planes
npm install @tensorworks-net/tenvideo-sketch                                  # if you want hand-drawn shapes and annotations
npm install @tensorworks-net/tenvideo-track onnxruntime-node                  # if you want to follow things through a clip and draw with their outlines
npm install @tensorworks-net/tenvideo-credits                                 # if you want end credits: crawls, pages, billing blocks
npm install @tensorworks-net/tenvideo-synth                                   # if you want synthesized music and sound effects
npm install @tensorworks-net/tenvideo-synth @tensorworks-net/tenvideo-midi    # if you want sampled instruments (an orchestra) and MIDI files
npm install @tensorworks-net/tenvideo-visualizer                              # if you want spectrums, waveforms and pictures that move with the music
npm install @tensorworks-net/tenvideo-browser playwright                      # if you want browser recordings
npm install @tensorworks-net/tenvideo-desktop                                 # Linux recordings need Xvfb, xauth and xdotool
npm install @tensorworks-net/tenvideo-shader playwright                       # if you want shaders
npm install @tensorworks-net/tenvideo-3d playwright                           # if you want 3D scenes
npm install @tensorworks-net/tenvideo-rive playwright                         # if you want Rive animations
npx playwright install chromium
npx tenvideo doctor                                                           # checks what is installed and working
```

Compositions are TypeScript or JavaScript files. Node runs the TypeScript directly; there is no build step.

To keep fonts, 3D models and other large files outside your package, [link the assets](docs/guide.md#linked-assets) and cache them on first use. Set `TENVIDEO_CACHE` to share the downloads across projects.

## A longer example

A browser recording, set in a window on a gradient, with a caption timed to a moment in the recording:

```ts
import { clipRect, composition, dropShadow, fade, layer, linearGradient, solid, text, timeOf } from '@tensorworks-net/tenvideo';
import { browser } from '@tensorworks-net/tenvideo-browser';

const recording = browser({
  name: 'sign up',
  url: 'http://localhost:3000',
  async play(demo) {
    await demo.click(demo.page.getByLabel('Email'));
    await demo.type('ada@example.com');
    await demo.press('Enter');
    demo.mark('sent');
    await demo.pause(2);
  }
});

const screen = layer(recording, {
  scale: 0.8,
  mask: clipRect({ radius: 28 }),
  effects: [dropShadow({ y: 40, blur: 90 })]
});

export default composition({
  size: [1920, 1080],
  layers: [
    solid(linearGradient(['#4338ca', '#db2777'], { angle: 120 })),
    screen,
    layer(text('That is all it takes', { size: 48, weight: 600 }), {
      position: [960, 1010],
      start: timeOf(screen, recording.marker('sent')),
      enter: fade()
    })
  ]
});
```

More in [`examples/`](examples): layers and effects, every transition, Lottie, a browser recording, music written in code, and a short promo that uses all of them.

## The command line

```
tenvideo render <file> [options]     render a composition to video (or sound, or frames)
tenvideo still <file> --at <seconds> one frame, as a PNG (or .jpg, .webp)
tenvideo join <parts…> -o <file>     one video from parts rendered on several machines
tenvideo preview <file>              a live preview in the browser, reloaded when the file changes
tenvideo list <file>                 the compositions it exports, with their size and length
tenvideo info <file>                 its size, length and layer tree
tenvideo formats                     the output formats this machine can write
tenvideo doctor                      what is installed and working
```

`render` takes `--format mp4,gif,wav` for several outputs from one pass, `--scale 2` for 4K from a 1080p composition (or `--width 1280`), `--from`/`--to` or `--frames 0-59` for a stretch of it, `--crf 10` for a master to keep (lower is better and bigger; mp4's default is 14), `--chroma 4:4:4` for sharp screen recordings, `--set name=value` and `--props file.json` for a script's options, `--muted`, and `--preview` for a quick look. Frames are drawn on one thread per core, less one; `-j 1` uses a single thread. `tenvideo --help` lists the rest.

The same thing from code:

```ts
import { gif, mp4, render } from '@tensorworks-net/tenvideo';
import intro from './intro.ts';

const result = await render(intro, { out: 'out', formats: [mp4(), gif({ width: 640 })], scale: 2 });
await render({ module: 'intro.ts' }, { concurrency: 'auto' });      // on several threads: each loads the module
```

## Documentation

- [Guide](docs/guide.md): compositions, layers, time, animation, effects, masks, sequences, audio and output
- [Architecture](docs/architecture.md): how a frame is made, and why it is built this way
- [Writing a module](docs/modules.md): sources, effects and transitions of your own

## Status

Tenvideo is at 0.1: the API may still change between minor versions. Rendering is on the CPU through Skia, with frames drawn on several threads. The live preview shows frames as they are drawn, without sound. There is no color management beyond 8-bit sRGB yet.

## Contributing

Bug reports, modules and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
