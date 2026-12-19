# @tensorworks-net/tenvideo-desktop

Record a Linux app on its own virtual display, then use the recording as a Tenvideo source. Add a window frame to a desktop recording, browser recording, image or any other sized source.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-desktop
sudo apt-get install xvfb xauth xdotool    # Debian or Ubuntu, on the machine that records
sudo apt-get install xterm                 # for the example below
```

```ts
import { desktop, windowChrome } from '@tensorworks-net/tenvideo-desktop';

const terminal = desktop({
  name: 'Hello',
  command: 'xterm',
  args: ['-bg', '#141421', '-fg', 'white', '-fa', 'monospace', '-fs', '18'],
  viewport: [960, 540],
  async play(demo) {
    demo.showPointer(false);
    await demo.pause(0.5);
    await demo.type('echo Hello from Linux');
    demo.mark('run');
    await demo.press('Enter');
    await demo.pause(1.5);
  }
});

export default windowChrome(terminal, { style: 'mac', theme: 'dark', title: 'Terminal' });
```

Save as `terminal.ts` and run `npx tenvideo render terminal.ts --fps 30`. See [the T3 Code example](https://github.com/tensorworks-net/tenvideo/blob/main/examples/desktop.ts) for an Electron app with camera moves, marker-driven chapter headings and click and key sounds.

## Recording

`desktop()` starts Xvfb with a private authorization cookie and launches `command` with an argument array, without a shell. It moves the matching window to the top left, requests the viewport size and focuses it. The recording includes the entire virtual display, so menus and dialogs appear too. There is no window manager. Use an X11-capable application that stays in the foreground and accepts the requested size. For Electron, `--ozone-platform=x11` selects X11.

| Option | Meaning |
| --- | --- |
| `name` | Unique name in the film and cache |
| `command`, `args` | Desktop executable on PATH or an absolute path, and optional arguments |
| `cwd`, `env` | Working directory and environment overrides for the app. The defaults use a fresh temporary home, the host PATH, a UTF-8 locale and X11 settings. |
| `windowTitle` | xdotool regular expression selecting a visible top-level window. Defaults to any nonempty title. Useful for skipping splash screens. |
| `startupTimeout` | Seconds to wait for the window, default 20 |
| `viewport` | Application width and height in script coordinates, default `[1920, 1080]` |
| `pixelRatio` | Positive integer X11 pixels per unit, default 1. Set the app's UI scale to match, e.g. `pixelRatio: 2` with Electron's `--force-device-scale-factor=2`. The viewport stays fixed when you change the output scale. |
| `settle` | Minimum real seconds between sending input and capturing the next frame, default 0.06. Set to 0 to use only the normal frame deadline. |
| `pointer` | Initial position in fractions of the viewport, default `[0.62, 0.58]` |
| `cursor` | Tenvideo cursor appearance, e.g. `{ scale: 0.8, ring: false }`, or `false` to hide it |
| `maxDuration` | Maximum seconds of footage, default 120 |
| `cache`, `version` | Reuse matching takes and supply a revision for external inputs |

The app runs with your user's permissions. The temporary home and private display are **not a sandbox**. Use trusted commands and sample data. On-camera typing is stored alongside the frames. Application sound is not captured.

1. Use `setup(home, context)` to write fixtures in the temporary home before the app launches.
2. Use `prepare(stage)` to get the app ready off camera. It has the same controls as `play`, with instant pointer moves. For example, `await stage.until(() => stage.pixel([30, 40])[2] > 200)` waits for a blue component above 200.
3. In `play(demo)`, await the actions in order. Only these actions contribute footage, markers and input events.
4. The recorder stops the app and display, calls `teardown(home)` if provided and removes the temporary directory, including on failure.

Each duration is rounded to frames at the render's fps. The app itself uses real time. The recorder gives it time to repaint after input even if the previous frame was slow to encode. This can increase recording time and skip intermediate states of app animations. It does not add frames or shift markers and sound cues.

## Actions

Points are `[x, y]` or `{ x, y }` in viewport units from the top left. Times are seconds.

| Action | What it does |
| --- | --- |
| `await demo.pause(1)` | Record one second of the app running |
| `demo.mark('saved')` | Name this moment |
| `await demo.moveTo([220, 160], { duration: 0.6, arc: 20 })` | Move along an eased path. Accepts an `ease` function. |
| `await demo.click(point)`, `await demo.doubleClick(point)` | Move, press and release. Accepts move options plus `before`, `hold`, `after` and `button` (1 left, 2 middle, 3 right). |
| `await demo.drag(from, to, { duration: 1 })` | Carry the pointer with a button held down |
| `await demo.scroll(4, { duration: 0.6 })` | Send wheel notches at the pointer, positive down or right with `horizontal: true` |
| `demo.showPointer(false)` | Hide the drawn pointer. Mouse input still works. |
| `await demo.type('Hello', { perChar: 0.08, jitter: 0 })` | Type into the focused control. Defaults to 0.07 seconds per character with seeded variation. |
| `await demo.press('Control+j')` | Send a key or chord. Both keyboard actions accept `after`. |
| `demo.pixel(point)` | Read the current `[red, green, blue]` from the display |
| `await demo.until(test, { timeout: 8, after: 0 })` | Wait for a synchronous or async predicate, capturing each tick during playback |

`demo.time`, `demo.fps`, `demo.pointer`, `demo.viewport`, `demo.pixelRatio` and `demo.home` describe the take.

### Synchronizing slow controls

If the app takes longer than `settle` to respond, wait for visible feedback with `hover` or `ready`. Both accept synchronous or async tests. The recorder polls for up to eight real seconds with the video clock stopped. Use `demo.until` when you want to show the wait on screen.

```ts
// Wait for the row under the pointer to light up, then for the new view.
await demo.click([511, 359], {
  hover: ({ y }) => y < 342 || y >= 438 || demo.pixel([747, y])[0] >= 9,
  ready: () => demo.pixel([476, 250])[0] > 200
});
```

Use `hover(point)` on a move or click to check each pointer position. On a drag it checks positions along the drag path. Use `ready()` after a click, double-click, drag or key chord. For `type`, `ready(key, index)` runs after each character, starting at index 0. Check a visible change such as a terminal caret reaching the next cell. The [T3 Code example](https://github.com/tensorworks-net/tenvideo/blob/main/examples/desktop.ts) uses both hooks. Record a new take to change input timing, since `--reuse` keeps the old frames.

## Window chrome

Use `windowChrome(source, 'mac')`, `'windows'`, `'gnome'`, or give an options object. Use the source directly for a bare recording. Chrome is drawn during playback, so switching it costs no new take.

**Frame the recording before you move the camera.** Apply `scale`, `position` and `anchor` to the framed layer so the app, pointer and title bar pan and zoom together. Place that layer in a clipped group if you need a smaller viewport.

```ts
import { keyframes, layer } from '@tensorworks-net/tenvideo';

const framed = windowChrome(terminal, { style: 'mac', theme: 'dark' });
const shot = layer(framed, {
  scale: keyframes([[0, 1], [1, 1.5]]),
  position: keyframes([[0, [960, 540]], [1, [1100, 610]]])
});
```

At a logical width of 1440, the macOS, Windows and GNOME bars are 32, 34 and 42 units tall. Their default heights scale with the source width and round to the nearest even number. Changing `pixelRatio` only changes capture resolution. Set `height` to choose a specific bar height. The built-in controls, title, spacing, border and default corner radius scale with it. A custom painter defaults to 42 units and draws in the coordinates you give it.

```ts
const custom = windowChrome(terminal, {
  title: 'Workshop', height: 40, radius: 12, theme: 'dark',
  background: '#252039', color: '#ffe6ad', border: '#605581',
  style(ctx, { title, width, height, time }) {
    ctx.font = 'bold 16px monospace';
    ctx.fillText(title, 20, height / 2 + 5);
    ctx.fillRect(width - 42, height / 2 - 4, 16, 8);
  }
});
```

The custom painter receives a Canvas 2D context clipped to the title bar, with the background painted and the foreground color selected. Use `border: false` to omit the outline and divider. Set `cropTop` to the height of an existing client-drawn title bar to replace it. The result has the original width and a height of `content.height - cropTop + height`. Input coordinates always refer to the original display.

## Playback and reuse

The recording is made during preparation and saved as lossless PNGs under `.tenvideo/desktop/`. Render workers and `--reuse` read the take with the same name, viewport, pixel ratio and fps. With `cache: true`, the recorder checks options and the text of the setup, prepare and play functions. Bump `version` when external data, helper code or the app changes.

- Use `take.marker('saved')` as a deferred time, e.g. `timeOf(screenLayer, take.marker('saved'))`.
- `take.pointerAt(seconds)` gives `{ x, y, shown }` in source units. Add `height - cropTop` to y when positioning an overlay inside a framed recording.
- `take.moments` lists clicks and keystrokes with times and positions for sound effects or annotations.
- `take.store` holds the directory and metadata. The PNGs contain the app alone. The cursor and title bar are drawn separately.

Recording requires Linux with a little-endian Xvfb framebuffer. Replaying an existing take and drawing window chrome only require Tenvideo.
