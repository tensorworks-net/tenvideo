# @tensorworks-net/tenvideo-browser

Frame-exact recordings of real web pages, as [Tenvideo](https://www.npmjs.com/package/tenvideo) layers.

A screen recorder samples a page in real time, so a slow frame is a dropped frame. This module stops the page's clock instead and moves it one frame at a time: timers, `requestAnimationFrame`, CSS animations and transitions, Web Animations, `Date` and `performance.now()` all advance by exactly 1/fps between captures. Frame *n* is the page at *n*/fps seconds however long Chromium took to draw it. A 60 fps 4K recording comes out smooth on a slow machine; it only takes longer.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-browser playwright
npx playwright install chromium
```

```ts
import { browser } from '@tensorworks-net/tenvideo-browser';

export default browser({
  name: 'sign up',
  url: 'http://localhost:3000',
  viewport: [1920, 1080],
  async play(demo) {
    await demo.click(demo.page.getByLabel('Email'));
    await demo.type('ada@example.com');
    await demo.camera.zoomTo(demo.page.getByRole('form'), { zoom: 1.6 });
    await demo.press('Enter');
    demo.mark('sent');
    await demo.pause(2);
  }
});
```

```sh
npx tenvideo render signup.ts --scale 2      # 3840×2160, real pixels
```

The result is a source. Render it alone, as above, or put it on a layer and treat it like any footage: scale it into a window, round its corners, time captions by its markers, cut between recordings with transitions.

## The scene

`play(demo)` is what happens on camera. Every action takes a known number of frames; durations are seconds of video.

| | |
|---|---|
| `demo.pause(seconds)` | nothing happens, for that long |
| `demo.moveTo(target)` | glides the pointer there, eased like a hand |
| `demo.click(target)`, `doubleClick`, `hover` | moves, then presses |
| `demo.drag(from, to, { via, html })` | press, carry, release; `html: true` for `draggable` elements |
| `demo.type(text)` | types into the focused field at an uneven, repeatable pace |
| `demo.press('Control+a')` | a key or chord |
| `demo.scroll(by, { target })` | scrolls what is under the pointer, eased |
| `demo.until(fn)`, `demo.waitFor(locator)` | frames until something is true |
| `demo.camera.zoomTo(target, { zoom, padding })`, `demo.camera.reset()` | zooms by having Chromium draw the region larger: a 2× zoom is still full-resolution pixels |
| `demo.mark(name)` | names this moment for the composition |
| `demo.page` | the Playwright page, for locators and for reading state |

A target is a Playwright locator or a point. Use these actions for anything on camera, and not Playwright's own `click`/`fill`/`type`: those wait in real time and send input without the virtual clock's timestamps.

## Before the camera rolls

| Option | |
|---|---|
| `url` | opened first |
| `prepare({ page, context, env, open, ready })` | gets the page to its first frame in real time, off camera: sign in, navigate, seed |
| `setup(context)` / `teardown(env)` | start and stop what the page needs (a server, a database). What `setup` returns is `env` in `prepare` and `demo.env` in `play` |
| `viewport` | the page's size in CSS pixels, and the source's size in units. Default 1920×1080 |
| `device: 'phone'` | touch events, a finger for a pointer, 432×768 unless `viewport` says otherwise |
| `pixelRatio` | device pixels per CSS pixel. Default: the render's scale |
| `colorScheme`, `locale`, `timezone` | as the page sees them |
| `hide` | selectors kept out of the picture |
| `fonts` | a folder of extra fonts for the browser |
| `maxDuration` | a guard against a scene that never ends. Default 120 s |
| `cache`, `version` | see below |
| `strict` | fail the render when the recording fails its checks (default: warn) |

## In a composition

```ts
const recording = browser({ ... });
const screen = layer(recording, { scale: 0.8, mask: clipRect({ radius: 28 }), effects: [dropShadow()] });

layer(text('Sent'), { start: timeOf(screen, recording.marker('sent')) })
```

- `recording.marker(name)` is the time of a `demo.mark(name)`, usable as a layer's timing before the recording exists.
- `recording.pointerAt(time)` is where the pointer is in the picture, for placing other layers at it.
- `recording.moments` lists every click and keystroke with its time, once the recording has been made. With [`@tensorworks-net/tenvideo-synth`](https://www.npmjs.com/package/@tensorworks-net/tenvideo-synth), `cues(() => recording.moments.map(...))` gives each one a sound.
- `recording.store` is the folder of frames and their metadata.

## Caching

A recording is made during the render's prepare step and kept as lossless PNG frames under `.tenvideo/browser/`, in a folder named after its `name` (so two recordings in one film need two names). By default it is made again on every render, because the page may have changed. Two ways to skip that:

- `tenvideo render --reuse` uses whatever is in the cache.
- `cache: true` on the source reuses a recording when its options and the text of `prepare` and `play` are unchanged. Bump `version` when something else changed, such as the app itself.

Frames are large: a minute of 4K at 60 fps is several gigabytes. Delete `.tenvideo/` whenever you like.

## Checks

After recording, the module checks that the page's clock stepped exactly 1/fps every frame, that no frame repeats the one before while the pointer or camera is moving, and that the camera never cut off a field being typed in. The results are printed, and problems are warnings unless `strict` is set.

## What the virtual clock does not reach

Work inside Web Workers, the network, `<video>` and `<audio>` playback, and anything else driven from outside the page's main thread run in real time. The recorder waits for the page to go quiet (no pending fetches, no worker messages) before each frame, which covers data loading; video elements in the page will not play in step.

Only Chromium is supported.

## License

MIT
