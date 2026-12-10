# @tensorworks-net/tenvideo-rive

[Rive](https://rive.app) animations (`.riv` files) as [Tenvideo](https://www.npmjs.com/package/tenvideo) layers: an artboard played by its timeline animations, or driven by one of its state machines with inputs that change over time.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-rive playwright
npx playwright install chromium
```

```ts
import { composition, layer, solid } from '@tensorworks-net/tenvideo';
import { rive } from '@tensorworks-net/tenvideo-rive';

export default composition({
  size: [1920, 1080],
  duration: 6,
  layers: [
    solid('#111827'),
    layer(rive('switch.riv', {
      stateMachine: 'Switch',
      inputs: { On: t => t > 1.5 },          // a boolean input, true from 1.5 s
      size: [800, 800]
    }), { position: [960, 540] }),
    layer(rive('button.riv', {
      inputs: { Hover: true, Press: [2, 4.5] },   // a trigger fires at 2 s and at 4.5 s
      text: { Label: 'Sign up' }                  // a text run filled in
    }), { position: [960, 900] })
  ]
});
```

`rive(file, options)` takes a `.riv` file's path or its bytes.

| Option | |
|---|---|
| `artboard` | which artboard, by name or number. Default: the first |
| `animation` | timeline animations to play: a name or number, `{ name, mix, speed, offset, reverse }`, or a list of them, mixed in order. `mix` may change over time |
| `stateMachine` | a state machine to drive instead, by name or number. Default when neither is given: the artboard's first state machine, or else its first animation |
| `inputs` | the state machine's inputs by name: a number or boolean, or a function of time giving one; for a trigger, the times it fires (`[1.5, 3]`). An input of a nested artboard is `'path/to/nested/Name'` |
| `text` | text runs by name, and what they say (a string, or a function of time). Nested: `'path/to/nested/Name'` |
| `size` | the box to draw it in, in units. Default: the artboard's size |
| `fit` | how the artboard fills the box: `contain` (default), `cover`, `fill`, `none`, `width`, `height`, `scale-down`, or `layout` (the artboard is resized to the box, for files made with Rive's layouts; `layoutScale` sets units per artboard unit) |
| `align` | where it sits in the box: `center` (default), `top`, `bottom-left`…, or `[x, y]` from 0 to 1 |
| `assets` | images, fonts and sounds the file refers to but does not hold, by their name in the file: a path or bytes |
| `cdn` | fetch assets the file keeps on Rive's CDN. Default `false`, so a render needs no network; the render warns about any asset left out |
| `rate` | steps a second a state machine is advanced by. Default: the render's frame rate |
| `duration` | its length in seconds. Default: a timeline animation's own when none loops; a state machine or a looping animation lasts as long as its layer |
| `resolution` | pixels drawn per pixel shown. Default 1 |
| `name` | for logs |

`riveInfo(file)` tells what a file holds: its artboards, each one's animations (length, frame rate, loop) and state machines with their inputs (name and kind), and its assets. After a render has prepared a source, `source.info` has the same. `riveFit(fit, align, box, content)` is the arithmetic of `fit` and `align`, for placing other layers over an artboard.

## How it is drawn, and time

Rive's own runtime draws the animation: [`@rive-app/canvas-advanced`](https://www.npmjs.com/package/@rive-app/canvas-advanced) (MIT), the WebAssembly build for Canvas 2D, loaded from `node_modules` (never a CDN) into a headless Chromium, the way `@tensorworks-net/tenvideo-shader` and `@tensorworks-net/tenvideo-3d` run. What Canvas 2D cannot draw (feathered edges, image meshes) the runtime draws through WebGL 2, which Chromium has in software where there is no GPU. One Chromium serves every Rive layer of a render and closes when it ends; `configureRive({ keep: true })` keeps it for the next render (`closeRive()` when done), and `configureRive({ args, channel, executablePath, timeout })` changes how it starts. The picture comes back at the pixel size the layer is shown at, so it is sharp at any scale.

A timeline animation is a function of time: each frame sets it to the frame's time (wrapped by its loop or ping-pong) and applies it. A state machine is not: what it shows depends on everything it was told before. It is stepped from the layer's start in steps of `1 / rate` seconds, with each input read as it is at each step and each trigger fired at the step its time falls in. A render asks for frames in order and pays one step a frame. A frame asked for out of order (a still, `--from`, a jump back) starts the machine over from its first step, so the same time always gives the same picture, at the cost of replaying. A state machine shown by two layers at different times at once replays often; give each layer its own `rive()`.

Not supported: pointer events (a state machine's listeners are not clicked or hovered; drive the inputs instead), view model data binding, and a file's sounds (they are not heard in the render).

## License

MIT. The Rive runtime it uses is MIT licensed by Rive.
