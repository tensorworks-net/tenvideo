# @tensorworks-net/tenvideo-3d

3D scenes in [Tenvideo](https://www.npmjs.com/package/tenvideo): models, shapes, words with depth, materials, lights, shadows and cameras, as a layer like any other. Drawn by [three.js](https://threejs.org).

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-3d playwright
npx playwright install chromium
```

```ts
import { composition, layer, text } from '@tensorworks-net/tenvideo';
import { box, floor, gold, model, orbit, scene, sun, text3d } from '@tensorworks-net/tenvideo-3d';

export default composition({
  size: [1920, 1080],
  duration: 6,
  background: '#0b0f17',
  layers: [
    scene({
      objects: [
        text3d('HELLO', { size: 1.2, valign: 'bottom', material: gold() }),
        model('robot.glb', { fit: 2, ground: true, position: [3, 0, 0], animation: 'Wave' }),
        box({ size: 0.8, radius: 0.1, material: { color: '#e11d48' }, position: [-3, 0.4, 0], rotation: t => [0, t * 40, 0] }),
        floor({ shadow: true })                               // nothing but the shadows that fall on it
      ],
      lights: [sun({ direction: [3, 6, 4] })],
      camera: orbit({ target: [0, 0.8, 0], distance: 10, azimuth: t => -20 + t * 8 })
    }),
    layer(text('A caption, in 2D, over it', { size: 40 }), { position: [960, 980] })
  ]
});
```

A scene is written as plain values. Any of them that moves is a function of time, as everywhere in Tenvideo: a position, a colour, a light's intensity, the camera's lens. Where nothing is drawn the picture is clear, so a scene lies over the layers beneath it, and can be masked, blended, faded and given effects like any other layer.

Units are the scene's own (think metres). y is up, x is to the right, and the default camera looks along −z. Angles are in degrees.

## Objects

Every object takes `position`, `rotation` (degrees about x, y, z), `scale`, `visible`, `opacity`, `castShadow`, `receiveShadow` and a `name`; each of the first five can be a function of time.

| | |
|---|---|
| `box({ size, radius })` | a box, or a cube from one number; `radius` rounds its edges |
| `sphere({ radius, segments })` | a ball; few segments and `material: { flat: true }` make a gem |
| `cylinder({ radius, top, bottom, height })`, `cone({ radius, height })` | |
| `torus({ radius, tube })` | a ring |
| `plane({ size })` | a flat sheet facing +z, two-sided: what pictures go on |
| `floor({ size, y, shadow })` | the ground. `shadow: true` (or a darkness, 0 to 1) draws only the shadows that fall on it |
| `extrude(path, { depth, bevel, size })` | an SVG path, a `Path2D` or shapes as points, given depth; inner outlines are holes |
| `text3d(words, { font, weight, size, depth, bevel, align, valign })` | words with depth, in any font Tenvideo's `text` can use, from the font's own curves |
| `model(file, { fit, ground, animation, materials })` | a model from a file: see below |
| `group3d([…], { … })` | several as one: moved, turned, scaled, hidden and faded together |
| `custom(file, { props })` | anything three.js can make, from a module of your own: see below |

A shape's own measurements (a box's size, a word's letters) are fixed when the scene is made; `scale` is what changes them through time.

`pathShapes(path)` and `textShapes(words)` give the flat shapes themselves, as points, if you want them for something else.

## Models

```ts
model('fox.glb', { fit: 3, ground: true, rotation: [0, 70, 0], animation: 'Run' })
```

glTF (`.gltf`, `.glb`) is the kind to prefer: it carries materials, bones and animations. OBJ, STL, PLY and FBX are read too. `fit` makes its longest side that many units with its middle at `position`; `ground` stands it on `position` instead; `center` centres it at its own size.

`animation` says which of its clips play, and all of it follows the film's time, so a frame is the same whenever it is drawn:

```ts
animation: 'Walk'                                        // by name, or by number; the default is its first clip
animation: false                                         // none: the pose it was made in
animation: { clip: 'Walk', speed: 0.5, offset: 0.2, loop: false }
animation: { clip: 'Open', time: tween(0, 1.2, { start: 2, duration: 1.2 }) }     // where in the clip, as a value
animation: [{ clip: 'Walk', weight: t => 1 - fade(t) }, { clip: 'Run', weight: fade }]   // one into the next
```

`materials` replaces its materials by name (the material's, or the mesh's): `materials: { Body: chrome() }`. To see what a model has:

```ts
import { closeScenes, modelInfo } from '@tensorworks-net/tenvideo-3d';
console.log(await modelInfo('fox.glb'));     // { clips: [{ name, duration }], materials: […], meshes: […], size, center }
await closeScenes();
```

After a render's prepare, the same is on `model(...).info` and on the scene's `models`.

## Materials

A `material` is three.js's standard material, or its physical one when you ask for something only that has (`clearcoat`, `transmission`, `sheen`, `iridescence`…). Every number and colour can be a function of time.

```ts
{ color: '#2563eb', roughness: 0.3, metalness: 0 }
{ color: '#ffffff', transmission: 1, thickness: 0.6, ior: 1.5 }       // glass
{ kind: 'unlit', color: '#ff0000' }                                   // its colour as it is, whatever the light
{ kind: 'shadow', opacity: 0.4 }                                      // only the shadows on it
{ map: 'wood.jpg', normalMap: 'wood-normal.jpg', roughnessMap: { file: 'wood-rough.jpg', repeat: [4, 4] } }
```

Some to start from, each taking what to change: `matte()`, `plastic()`, `rubber()`, `metal()`, `chrome()`, `gold()`, `glass()`, `glowing(color, intensity)`. `material(gold(), { roughness: 0.5 })` joins several.

### A Tenvideo source as a texture

A `map` (or any other picture slot) takes a file, or **anything Tenvideo draws**: a group of layers, a video, a browser recording, a shader, a map. It is drawn at the scene's time every frame and laid on the surface:

```ts
const dashboard = group({ size: [1280, 800], layers: [...] });
plane({ size: [3.2, 2], material: { kind: 'unlit', map: dashboard } })
```

`kind: 'unlit'` shows it exactly as it is (a screen); leave it off and the picture is lit, shaded and shadowed like paint. `{ source, size, still }` sets how many pixels it is drawn into and whether once or every frame.

## Lights and shadows

| | |
|---|---|
| `sun({ direction, target, color, intensity, shadow })` | light from far away, as the sun's; casts shadows by default |
| `point({ position, color, intensity, distance, decay, shadow })` | a lamp |
| `spot({ position, target, angle, penumbra, … })` | a lamp with a shade |
| `ambient({ color, intensity })` | the same light from everywhere |
| `hemisphere({ sky, ground, intensity })` | one colour from above, another from below |
| `threePoint({ key, fill, rim, turn, target })` | a photographer's three, as a list |

With no `lights` a scene has one sun, from the upper right. Intensities are three.js's physical ones: a white surface facing a sun of intensity π is white (the default sun is 3), and lamps are in candela, so tens or hundreds.

`shadow: { size, area, radius }` sets a light's shadow: `size` the pixels of its shadow picture, `area` how far from its target a sun's shadows reach, `radius` how soft the edge. The scene's `shadows` is `'soft'` (the default), `'hard'` or `false`.

`environment` is what surrounds the scene, lighting it and showing in whatever is shiny: `'studio'` (the default; three.js's soft-lit room, made in the engine, nothing loaded), an `.hdr` or `.exr` panorama, or `false`. `environmentIntensity` and `environmentRotation` can move. `background` is a colour, `'environment'`, or left out for a clear picture.

## Cameras

```ts
camera: { position: [0, 2, 8], target: [0, 1, 0], fov: 35 }
camera: orbit({ target: [0, 1, 0], distance: 8, azimuth: t => t * 20, elevation: 15 })
camera: { kind: 'orthographic', position: [0, 10, 0], target: [0, 0, 0], up: [0, 0, -1], height: 8 }
```

`fov` is the lens (20 long, 35 ordinary, 60 wide). `tone` chooses how light becomes the picture's colours (`'neutral'` by default; `'aces'`, `'agx'`, `'cineon'`, `'reinhard'`, `'none'`), with `exposure`. `fog` fades what is far.

### 2D layers pinned to 3D places

`project` says where a place in the scene is in the picture at a time, so a label, a dot or a callout can follow it:

```ts
const room = scene({ size: [1920, 1080], ... });
layer(text('Chrome'), { position: t => room.project([2, 0.5, 0], t) ?? [-999, -999] })
```

## three.js of your own

`custom(file, { props })` loads a module of yours into the engine's page. It exports a function that is given `{ THREE, addon, renderer }` and returns an object, or `{ object, update }`:

```js
// sparks.js
export default ({ THREE }) => {
  const object = new THREE.Points(geometry, material);
  return { object, update: ({ size, color }, time) => { material.size = size; material.color.set(color); object.rotation.y = time * 0.1; } };
};
```

```ts
custom(new URL('./sparks.js', import.meta.url).pathname, { props: { size: 0.05, color: t => (t < 2 ? '#fff' : '#f80') } })
```

`props` are worked out for each frame and handed to `update` with the time. Set the object from those alone: frames are not always drawn in order (previews, a render picked up half way), and `Math.random()` in the page is different every run. The module can `import … from 'three'` and from `'three/addons/…'`; `addon('loaders/SVGLoader.js')` loads one when it is needed.

## How it is drawn

three.js needs WebGL 2, which Node has not got, so the scene is drawn in a headless Chromium: the one Playwright installs, which `@tensorworks-net/tenvideo-browser` and `@tensorworks-net/tenvideo-shader` use too. The module starts it when the first scene is prepared, serves it three.js from `node_modules` (as it is: nothing is bundled) and the files a scene names (with the folders they are in, for what a model names beside itself), sends each frame's values over a socket on this machine, and gets the pixels back the same way. The server listens on this machine only, at an address with a random secret in it, and is gone when the render ends. It closes when the render ends.

Without a GPU, Chromium draws in software (SwiftShader). That is what the tests and the example film use; it is exact and repeatable, and slow for heavy scenes. To try a real GPU:

```ts
import { configureScenes, sceneInfo } from '@tensorworks-net/tenvideo-3d';
configureScenes({ args: ['--use-angle=vulkan'] });     // or '--use-angle=gl'
console.log(await sceneInfo());                        // { renderer, browser, three, maxTexture }
```

`resolution: 2` draws four times the pixels and scales them down, for cleaner edges on top of the 4× antialiasing every frame has; `0.5` is a quick look.

After drawing scenes outside a render (`modelInfo`, `sceneInfo`), call `closeScenes()` or the process will not end.

## What it does not do

- three.js's own post-processing passes (bloom, depth of field, outlines). Tenvideo's effects go on the scene's layer instead: `glow`, `blur`, `vignette`, `grain`, a shader effect.
- Change a shape's own measurements through time, or add and remove objects: use `scale`, `visible` and `opacity`.
- Fetch models for you. A file on this machine is served to the page; an `http(s)` address is given to the page as it is, and only loads if its server allows that (CORS).
- `text3d` and `extrude` treat an outline inside another as a hole (the even-odd rule). Fonts whose letters are drawn as overlapping outlines will show holes where they overlap.

Tested: glTF with bones and animations, OBJ, STL, `.hdr` surroundings, every shape and light, pictures from files and from sources, custom modules. Wired up but not tested here: PLY and FBX, `.exr`, glTF files packed with Draco, Meshopt or KTX2 (three.js's own decoders are served when a model asks for them), a lamp's shadows (`point({ shadow: true })`).

## Licence

MIT. three.js is MIT (© three.js authors) and is a dependency, not a copy.
