# Editable projects

A project is a versioned JSON document. A segment names a script and supplies values for it. The script is one of the built-ins, one installed by the render host, or one written in the project itself. The host can send the script definitions to a browser without sending the code, asset paths or a rendering backend. A saved project can render with no browser running.

Try [the example project](../examples/project.json) with its [host module](../examples/project.ts).

```sh
npm run tenvideo -- render examples/project.ts
npm run tenvideo -- still examples/project.ts --at 3
```

The example uses a saved subject track, an animated outline, a wipe and a custom music script. Change the wipe's `ease` or switch the subject's `effect` to `"spotlight"` and render again. Selecting a different subject requires a [tracking model](../packages/track/README.md#the-model).

## From a timeline to a composition

```ts
import { compileProject, render } from '@tensorworks-net/tenvideo';
import { parseProject, projectDefinitions, setParameter } from '@tensorworks-net/tenvideo/project';

const project = parseProject({
  version: 1, width: 1280, height: 720, fps: 30, duration: 5,
  tracks: [{ id: 'picture', segments: [
    { id: 'a', script: 'solid', start: 0, duration: 3, values: { color: '#202a40' } },
    { id: 'cut', script: 'transition', start: 2, duration: 1, values: { effect: 'push' } },
    { id: 'b', script: 'solid', start: 2, duration: 3, values: { color: '#41b892' } }
  ] }]
});
const next = setParameter(project, projectDefinitions, 'cut', 'ease', [0.65, 0, 0.35, 1]);
await render(await compileProject(next), { out: 'push.mp4' });
```

The `/project` entry point runs in browsers and Node. `parseProject` accepts decoded JSON and validates the entire project. `setParameter` returns a new validated snapshot, preserving the previous one for undo. For structural changes, edit a copy of the tracks and pass the result through `parseProject`. The renderer uses the same validation before resolving media or running scripts.

- All times are seconds. A segment occupies the interval from `start` up to but excluding `start + duration`. The project duration cuts off the mix. Segment ids are unique across tracks. Tracks and segments can each have a `name`, which is only for people.
- `width` and `height` are the units everything in the project is placed in. `scale` is how many pixels each becomes when it is rendered: `1.5` renders a 1280×720 project at 1920×1080 with nothing in it moved. A render's own `scale`, `width` or `height` comes first.
- Tracks and their segments draw in array order, bottom first. Gaps and overlaps are allowed. A transition sits between two adjacent layer segments on the same track and spans their exact overlap. It uses the existing sequence compositor and audio crossfade. Consecutive transitions cannot overlap.
- A track can hold picture and sound together. `volume` scales its sound. `muted` excludes the track from the mix, and setting `solo` on any track selects just the solo tracks. Other segments can still reference their outputs.
- Declare assets as `assets: [{ id: 'take', kind: 'video' }]` and reference them with `values: { asset: 'take' }`. Supply `resolveAsset(asset)` to `compileProject`. Resolve ids through the host's authorized asset map. Never use a project-provided id or name directly as a path or URL. The resolver runs once per needed id per compilation.
- A text segment names one font family in `font`, with a `weight` from 1 to 1000 and `italic`. By default that is a family installed on the render machine or registered with `loadFont()` or `googleFont()`. Supply `resolveFont(family, values)` to `compileProject` to draw with the same files as the editor's preview. Register the files there and return a `font` for `text()`, such as `'"Title Latin", "Title Greek"'` for a font divided by alphabet. `values` holds the segment's other values, including its text, weight and italic.

## Videos that are values of others

A parameter of the type `video` or `audio` takes a segment. That is all there is to grouping and to effects: a script that takes a video does something to it, and one that takes a list puts them together.

```ts
import { defineSegment, grain, layer } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Film grain', kind: 'layer',
  parameters: { video: { type: 'video' }, amount: { type: 'number', default: 0.1 } }
}, ({ video, amount }) => ({ layer: layer(video, { effects: [grain({ amount })] }) }));
```

```json
{ "id": "old", "script": "grain", "start": 2, "duration": 4, "values": { "amount": 0.3,
  "video": { "id": "hello", "script": "text", "start": 0, "duration": 4, "values": { "text": "Hello" } } } }
```

The times of a segment that is a value are counted from the start of the one that holds it. It can hold others itself, to any depth.

- **One** (`{ type: 'video' }`) is saved as a segment or `null`. The builder gets a layer the size of the project, which shows nothing when there is none. With `default: null` it gets `null` then.
- **A list** (`{ type: 'video', list: true }`) is saved as tracks, as the project's own are. The builder gets an array of layers, each at its own time, the last over the others. Segments joined by a transition are one layer.

Built in are `group` (a list of videos, trimmed, sped up, placed and faded as one), `mix` (the same for sounds), `grain`, `mask` (one video, and another as its mask) and `film` (one video and one audio). A whole film can be a single `film` segment, with everything else in it. Ids of segments and tracks are unique in the whole project. An output can be read only by segments that the same one holds. `allSegments(project, definitions)` lists the segments at every depth, and `heldBy` and `withHeld` read and change what one holds.

## Scripts and values

Everything on a timeline is a script: a color is a segment whose script draws a color and exposes it as a value, and sound works the same way. The built-in scripts for video, image, audio, text, solid, adjustment, mask, transition and control segments are [ordinary files](../packages/core/src/project/starters), and an editor can offer their source as a starting point. Position `x` and `y` are fractions of the composition dimensions. Trim is in source seconds. A script can use any of the existing Tenvideo sources and effects.

```ts
import { defineSegment, layer, solid } from '@tensorworks-net/tenvideo';

const wash = defineSegment({
  id: 'wash.v1', kind: 'layer',
  parameters: {
    tint: { type: 'color', default: '#27415b' },
    strength: { type: 'animated', min: 0, max: 1, default: 0.4 }
  }
}, ({ tint, strength }) => ({ layer: layer(solid(tint), { opacity: strength }) }));
```

Register `scripts: [wash]` in `compileProject`. Give the editor `[...projectDefinitions, wash.definition]`. Pin a new id for incompatible changes to a script. Installed scripts are trusted code of the host.

### Scripts kept in a project

A project can carry the TypeScript of its own segments in `scripts`. Each entry has an `id` that no installed script has, the `source`, and the `definition` the source declares. The definition is kept beside the source so a project can be validated and edited without running any code.

```json
{
  "scripts": [{
    "id": "script-wash",
    "source": "import { defineSegment, layer, solid } from '@tensorworks-net/tenvideo';\nexport default defineSegment({ kind: 'layer', label: 'Wash', parameters: { tint: { type: 'color' } } }, ({ tint }) => ({ layer: layer(solid(tint)) }));",
    "definition": { "id": "script-wash", "kind": "layer", "label": "Wash", "parameters": { "tint": { "type": "color" } } }
  }]
}
```

A source has a default export made by `defineSegment`, without an `id`. When it is edited, read its new definition with `parseDefinition` and use `fitValues` to keep the values that still apply.

`compileProject` refuses a project with scripts of its own unless it is given `loadScript`. In Node, `scriptLoader()` imports them:

```ts
import { compileProject, scriptLoader } from '@tensorworks-net/tenvideo';

const film = await compileProject(project, { resolveAsset, loadScript: scriptLoader() });
```

**A loaded script is a program with all the rights of the process.** `scriptLoader` has no sandbox. Use it for projects whose makers you trust, or in an isolated process without a network, secrets or unlimited time. `modules` maps more package names to files that scripts can import.

### In a browser

The files in [`src/browser`](../packages/core/src/browser) make a build of the engine that runs in a worker, so an editor's preview runs the scripts the renderer runs. A file there stands in for the file of the same path in `src`. Bundle `src/browser/index.ts` with that replacement, and give `useHost` the functions that supply media: `probe`, `image` and `frame`, and `ready` if it can prepare a picture before it is asked for. A name has to stand for the same file for as long as the worker runs. `openFilm(composition)` then draws frames as `ImageBitmap`s and lists the sounds to play. Run scripts of unknown makers only in a worker of a sandboxed page, and stop the worker when it does not answer. The renderer's FFmpeg filters and some path operations are not available there.

### What a builder gets and returns

The builder receives resolved values and `{ project, segment }`. It may be async. Return a layer or source as `{ layer }`, a transition of the specified duration as `{ transition }`, or named numeric signals as `{ outputs }` for a control. Layers can also publish signals. Declare the names in the definition's `outputs`. The compiler builds each needed segment once, following references in dependency order. Missing or cyclic references fail validation.

| Parameter type | Saved value | Builder receives |
| --- | --- | --- |
| `number`, `boolean`, `string`, `color`, `choice` | Literal, checked against bounds or options where applicable | Literal |
| `font` | Name of one font family | CSS font list from the host's `resolveFont`, or the name with a `sans-serif` fallback |
| `ease` | Named easing or four cubic Bézier coordinates | Easing function |
| `box` | Left, top, right and bottom in source pixels | Four coordinates |
| `target` | `{ at, box, outline }`: something pointed out in a video, `at` seconds into its file, or `null` | The same. Only `at` and `box` are needed to follow it. `outline` holds its edge in that frame, for the editor to draw |
| `asset` | Declared asset id of the required kind | Host-resolved path |
| `video`, `audio` | [A segment](#videos-that-are-values-of-others) or `null`, or with `list` an array of tracks | A layer, or an array of them |
| `animated` | Number, keyframes, expression or output reference | Number or function of local time |
| `json` | Arbitrary JSON | Data whose domain rules the script must check |

A parameter with `when` is shown only when other values fit: `when: { effect: ['outline'] }` lists the accepted values, and `when: { target: true }` accepts anything that is not empty. `isShown` tells an editor which to show. An `asset` parameter may have `default: null`, so that a new segment is valid before its media is chosen.

Animated parameters accept the following forms. A keyframe's easing applies on arrival. An output uses project time to align segments and reads as zero outside the producer. Expressions support `time`, `progress`, numeric constants, output references and the binary operations `add`, `subtract`, `multiply`, `min` and `max`. Parameter bounds also clamp computed values.

```json
{
  "opacity": { "keyframes": [{ "at": 0, "value": 0 }, { "at": 1, "value": 1, "ease": "easeOutQuad" }] },
  "rotation": { "op": "multiply", "left": "progress", "right": 360 },
  "scale": { "segment": "pulse", "output": "value" }
}
```

## Inputs of a script

A script can bring the control that one of its values is edited with. Export it beside the segment with `defineInput`, and name it in the parameter's `editor`:

```ts
import { defineInput, defineSegment, layer, solid } from '@tensorworks-net/tenvideo';

export default defineSegment({
  kind: 'layer', parameters: { turn: { type: 'number', default: 0, editor: 'dial' }, color: { type: 'color' } }
}, ({ turn, color }) => ({ layer: layer(solid(color, { size: [400, 400] }), { rotation: turn }) }));

export const dial = defineInput({ types: ['number', 'animated'], height: 60 }, ({ body, change }) => {
  const range = document.createElement('input');
  range.type = 'range';
  range.max = '360';
  range.oninput = () => change(range.valueAsNumber);
  body.append(range);
  return ({ value }) => { range.value = String(value); };
});
```

- **The first argument** has the `types` of values it edits and its `height`. Use the type `json` for a value of a shape of your own. With `picture: true` it is given the frame of the segment's video at the playhead, and `height` is what there is below that.
- **The second** fills `body`, and returns a function that is called with the value now and after each change. Call `change(value)` as often as you like: what comes faster than the editor takes it is left out, but never the last. The editor checks each value against the parameter.
- **Any other script of the project can use it** by the same name. A script's own input comes before that of another, and that before one the editor has. `findInput` finds it. An editor should keep a script while another uses an input of it.
- **It runs in an iframe with `sandbox="allow-scripts"`** and no network, apart from the page and from the script's other copies. The whole module runs there, so an input can use what is declared around it. Nothing of the engine but `defineInput` is there: other imports are empty stand-ins.

[`inputs/easing.ts`](../packages/core/src/project/inputs/easing.ts) is one to start from, and to offer in an editor as `easing`.

For a host: `withInputs(definition, exports)` adds to a definition what a script's module exports. `inputDocument(code, name)` from `/editor` makes a document for `mountParameterEditor` from the module's source as CommonJS without types, and `inputScript` gives its script alone. Besides `change` its port says `failed`, with a message and a line, and `save` and `close` when those keys are pressed.

## Private editor integration

The optional `/editor` adapter owns the iframe connection. The app supplies the timeline, controls, self-contained editor documents, selection, preview images, persistence and undo. A parameter's `editor` names an input: one that a [script of the project exports](#inputs-of-a-script), or else one in the host's own registry. Most parameters need none: the app can draw its own field from the type, for numbers, text, colors, choices and the like. Name an `editor` where a plain field isn't enough, such as for an easing curve or a subject picked in a frame.

```ts
import { mountParameterEditor } from '@tensorworks-net/tenvideo/editor';

let current = project;
const editor = mountParameterEditor(container, {
  definitions: projectDefinitions,
  documents: new Map([['easing', curveEditorHtml]]),
  segment: 'cut', parameter: 'ease',
  read: () => current,
  commit: next => { current = next; }
});
```

The adapter sets `sandbox="allow-scripts"`, restricts resource loading with CSP and transfers a private message port to the frame. A document is the host's own or made from a project's script by `inputDocument`. Supply a stable project snapshot from `read` and replace it synchronously on commit. Call `editor.refresh()` on external changes or undo and `editor.close()` when leaving the selection.

Inside a document, listen for the connection from the parent. The host sends only the field description, value, revision and optional context. For a first selection, the field can be missing in the draft. Its initial value is then undefined unless it has a default. The proposed change must produce a valid project. Send one change per revision and wait for the next state before sending another. An invalid value gets an `invalid` response with the same revision. Stale changes are ignored. The host fixes the destination segment and field when mounting.

```js
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.type !== 'tenvideo:connect' || event.data.version !== 1) return;
  const [port] = event.ports;
  port.onmessage = ({ data }) => {
    if (data.type === 'state') {
      showValue(data.value, data.context, value => {
        port.postMessage({ type: 'change', revision: data.revision, value });
      });
    }
  };
});
```

For an effect on one thing in a video, use the `object` script: a `video` with a `target`, and an `effect` of `outline`, `spotlight` or `cutout`. Add `objectDefinition` from `@tensorworks-net/tenvideo/project` to the browser catalogue and `objectScript` from `@tensorworks-net/tenvideo-track` to the renderer. Register an `object` document that shows a frame and returns the target. The effect is trimmed, sped up and placed with the video, so nothing has to be kept in step. The renderer follows the target through the clip with the [tracking model](../packages/track/README.md#the-model).

For tracking as a layer of its own over a video, add `subjectDefinition` from `@tensorworks-net/tenvideo-track/project` to the browser catalogue and `subjectScript()` from `@tensorworks-net/tenvideo-track` to the renderer. Register a `subject-box` document and pass the selected frame through `context()`, for example as a data URL with the source dimensions. Return a box in source pixels. The `at` value is in seconds from the segment start. Match the video's start, trim and fit for an overlay. The tracker caches the requested range and selection independently of outline, aura, spotlight or mask styling.
