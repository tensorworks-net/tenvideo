# tenvideo

Video from code: a layer compositor with animation, effects, masks, transitions and audio, rendered frame by frame to MP4, ProRes, WebM, GIF or PNG.

```sh
npm install @tensorworks-net/tenvideo        # needs Node 22.18+ and FFmpeg on the PATH
```

```ts
// hello.ts
import { composition, fade, layer, linearGradient, slide, solid, text } from '@tensorworks-net/tenvideo';

export default composition({
  size: [1920, 1080],
  fps: 60,
  duration: 4,
  layers: [
    solid(linearGradient(['#0f172a', '#312e81'], { angle: 135 })),
    layer(text('Hello, Tenvideo', { size: 150, weight: 700 }), {
      position: [960, 500],
      enter: slide({ from: 'bottom', distance: 60, duration: 0.8 }),
      exit: fade({ duration: 0.5 })
    })
  ]
});
```

```sh
npx tenvideo render hello.ts
```

For an editable timeline, [save a project as JSON](https://github.com/tensorworks-net/tenvideo/blob/main/docs/projects.md) and use `compileProject()` to turn it into a composition. The browser can inspect script parameters and validate edits without loading the renderer.

Use `--profile production` for 2× supersampling and 10-bit HEVC delivery. Use `--profile master` for 4× supersampling and ProRes 4444 editing masters. See [render profiles](https://github.com/tensorworks-net/tenvideo/blob/main/docs/guide.md#render-profiles) for overrides and memory requirements.

This package is the core: layers, timing, animation, the built-in sources (fills, shapes, text, images, video, audio), effects, masks, sequences with transitions, the renderer and the `tenvideo` command. Other kinds of source are separate packages:

- [`@tensorworks-net/tenvideo-browser`](https://www.npmjs.com/package/@tensorworks-net/tenvideo-browser): frame-exact recordings of web pages
- [`@tensorworks-net/tenvideo-lottie`](https://www.npmjs.com/package/@tensorworks-net/tenvideo-lottie): Lottie animations

The guide, the architecture notes and how to write a module are in the repository's `docs/` folder.

## Linked assets

Use `await fetchAsset(url, { sha256 })` for a local path to a remote font, 3D model or other file. For several files that belong together, `await fetchAssets(baseURL, checksums)` returns their folder. Both use the cache for subsequent offline renders. See [linked assets](https://github.com/tensorworks-net/tenvideo/blob/main/docs/guide.md#linked-assets) for a GitHub example.

## License

MIT
