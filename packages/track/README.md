# @tensorworks-net/tenvideo-track

Follow something through a clip, and draw with its outline, for [Tenvideo](https://www.npmjs.com/package/tenvideo) videos. You point the target out once (a box round it in one frame) and get its shape in every frame: to draw a line or flames round it, to dim everything else, to pin a label to it, to put a title behind it, or to cut it out of its clip.

The tracker is SAM 2.1, Meta's Segment Anything model for video, run from TypeScript by ONNX Runtime. There is no Python at render time and no service to call: the model runs on your machine, on its GPU if it has one. A clip is tracked once and the result is cached; a track can also be kept as a small file beside the project, and then a machine rendering it needs no model at all.

With `matte: true` a second model, MatAnyone, adds the target's alpha matte: how much of each pixel is the target, so a cut-out keeps the soft edge of hair and of a moving arm. See [A matte](#a-matte).

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-track onnxruntime-node
```

```ts
import { composition, video } from '@tensorworks-net/tenvideo';
import { aura, ink, spotlight, track } from '@tensorworks-net/tenvideo-track';

const skater = await track('rink.webm', { box: [467, 123, 617, 490] });     // left, top, right, bottom, in the clip's first frame

export default composition({
  size: [1280, 720], fps: 30, duration: skater.duration,
  layers: [video('rink.webm'), spotlight(skater), aura(skater), ink(skater)]
});
```

[`examples/track.ts`](../../examples/track.ts) is a film of three scenes made with this package; its track is kept in the repository, so it renders without the model.

## The model

The model's weights are Meta's, published as PyTorch checkpoints. This package runs them as four ONNX files, which are made from a checkpoint once, by a script that comes with the package. That one conversion is the only step that uses Python:

```sh
pip install torch onnx onnxruntime "git+https://github.com/facebookresearch/sam2.git"
curl -LO https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_small.pt
python node_modules/@tensorworks-net/tenvideo-track/scripts/export-sam2-onnx.py small sam2.1_hiera_small.pt models/sam2.1-small
export TENVIDEO_TRACK_MODEL=models/sam2.1-small      # or track(file, { model: 'models/sam2.1-small' })
```

The script checks each file it writes against PyTorch's own answer and stops if they differ. The folder it makes (`encoder.onnx`, `prompt.onnx`, `track.onnx`, `memory.onnx`, `model.json`; 180 to 340 MB) can be copied to any machine. `tiny`, `small` and `base_plus` have been converted and run this way; `large` should convert the same way but has not been tried. SAM 2 and its checkpoints are under the Apache 2.0 license.

| | |
|---|---|
| `device: 'auto'` | The default. The GPU if ONNX Runtime can reach one, through the WebGPU backend it carries with it (Vulkan on Linux, Direct3D on Windows, Metal on a Mac: no CUDA to install); the processor if not. On a card with too little memory for all of it, the encoder runs on the GPU and the rest on the processor |
| `device: 'cpu'` | The processor only. Works anywhere ONNX Runtime does; slow |
| `device: 'webgpu'`, `'cuda'`, `'dml'`, `'coreml'` | One of ONNX Runtime's providers by name, for a machine set up for it, and an error if it does not run. (Only `'webgpu'` and `'cpu'` have been run with this package) |

On Linux the GPU needs a Vulkan driver, which a headless server may lack (for NVIDIA on Ubuntu it is in `libnvidia-gl-<version>`; `vulkaninfo` says whether one is there).

How fast, measured on one machine: a 2017 laptop-class card (GTX 1060, 6 GB) follows a 1920×1080 clip at 0.54 frames a second with `base_plus` and 0.65 with `small`, using 4.9 and 4.1 GB of the card's memory; the same machine's six-core processor alone manages about 0.1. PyTorch with CUDA runs `base_plus` on that card at 1.06 frames a second, so this is about half as fast as the Python it replaces, on that card. The clip's resolution hardly matters (every frame is squeezed to 1024×1024 for the model); its length does. A newer card will be much faster; none has been measured.

Checked against Meta's own Python predictor on a 219-frame clip of a figure skater, same model and same box: the two masks overlap by 99.0% on average, 95.8% in the worst frame. The differences are of the size expected from the things that differ (the Python run read JPEG frames and keeps its memories at half precision).

### Linking an exported model

If you have already exported a model, you can host its files together and keep just the checksums in your project. For example, attach the four SAM graphs and `model.json` to a versioned GitHub release. Generate the checksums from the original export.

```sh
cd models/sam2.1-small
sha256sum model.json encoder.onnx prompt.onnx track.onnx memory.onnx |
  awk 'BEGIN {print "{"} {printf "%s  \"%s\": \"%s\"", sep, $2, $1; sep = ",\n"} END {print "\n}"}' > ../../sam2-small.json
```

Replace the example URL below with the directory containing your files. `fetchAssets()` in Tenvideo core 0.1.2 or later checks each SHA-256, keeps the files together under `$TENVIDEO_CACHE/assets` (default `.tenvideo/assets`), and returns the local folder. You can also run it once in a setup script and set `TENVIDEO_TRACK_MODEL` to the returned path for offline use.

```ts
import { fetchAssets } from '@tensorworks-net/tenvideo';
import { track } from '@tensorworks-net/tenvideo-track';
import files from './sam2-small.json' with { type: 'json' };

const model = await fetchAssets('https://github.com/OWNER/REPO/releases/download/sam2-small-v1/', files);
const skater = await track('rink.webm', { model, box: [467, 123, 617, 490] });
```

If you render from a kept track, you can skip this step. For a matting model, use a separate folder with `model.json` and `matte.onnx` and pass the local path to `matte`. See the license note below before sharing those files.

## A matte

The tracker gives a shape: in or out, on a grid of 256×256 over the picture. That is enough to draw a line round something, and not enough to cut it out cleanly: a real edge is soft, and where an arm moves fast it is a blur that is half arm and half background. A matte says how much of each pixel is the target.

```ts
const skater = await track('rink.webm', { box: [467, 123, 617, 490], matte: true });

layer(video('rink.webm'), { mask: matte(silhouette(skater)) })                 // cut out with his own soft edge
layer(group({ layers: [title] }), { mask: matte(silhouette(skater, { invert: true })) })   // a title behind him
```

The matte is made by MatAnyone, from the tracker's mask of the frame the target was pointed out in: the tracker finds the target, MatAnyone refines its edge in every frame. (MatAnyone 2 is what has been run with this package. The first MatAnyone's checkpoint converts with the same script and passes its checks, but has not been run on a clip here.) It is converted and run the same way as the tracker, as one more ONNX file:

```sh
pip install torch onnx onnxruntime hydra-core omegaconf huggingface_hub opencv-python-headless imageio tqdm
git clone https://github.com/pq-yang/MatAnyone2
curl -LO https://github.com/pq-yang/MatAnyone2/releases/download/v1.0.0/matanyone2.pth
PYTHONPATH=MatAnyone2 python node_modules/@tensorworks-net/tenvideo-track/scripts/export-matanyone-onnx.py matanyone2.pth models/matanyone2
export TENVIDEO_MATTE_MODEL=models/matanyone2        # or track(file, { matte: 'models/matanyone2' })
```

**MatAnyone's code and weights are under the S-Lab License 1.0, which allows non-commercial use only.** Read it before using this option in paid work. (SAM 2, and so everything else in this package, is Apache 2.0.)

The script first runs its own version of the frame loop against MatAnyone's Python code and stops if they differ, then checks the file it writes against PyTorch. The folder (`matte.onnx`, `model.json`; 135 MB) works for a clip of any size.

| | |
|---|---|
| `matte: true` | Make the matte with the model in `$TENVIDEO_MATTE_MODEL` |
| `matte: 'folder'` | …with the model in that folder |
| `matte: { model, size, device }` | `size`: the matte is made on a picture whose shorter side is at most this many pixels (default 1080), and enlarged when drawn if the clip is bigger. `device`: as for the tracker, and by default the same |

The matte is kept in the track's file with the rest (about 12 KB a frame at 1280×720), so a kept track renders without either model. Asking for a matte on a clip already tracked only makes the matte.

With a matte in the track:

- `silhouette()` draws the matte itself, soft where the target's edge is soft (`soft: false`, or a `grow`, gives the hard shape again).
- Outlines are drawn from the matte (where it is half the target) instead of the tracker's mask, which makes them finer: at the clip's own pixels, not a grid's. `source: 'mask'` goes back to the tracker's.
- `tracked.alpha(time)` is the matte of a frame: `{ width, height, data }`, a byte a pixel.

How fast, on the same GTX 1060 (6 GB): a 1280×720 clip is matted at 0.54 frames a second, using 5.8 GB of the card. A 1920×1080 clip does not fit on that card; `'auto'` then uses the processor, at about 0.1 frames a second, or `matte: { size: 720 }` makes the matte smaller, on the card. The matte needs much more memory than the tracker because it works at the clip's own size.

Checked against MatAnyone's own Python code on the 219-frame skater clip at 1280×720, from the same first mask: the two mattes differ by 0.0004 of 255 a pixel on average, and by 21 at the single worst pixel.

## Pointing out the target

```ts
await track('clip.mp4', { box: [467, 123, 617, 490] })                          // a box round it, in the first frame
await track('clip.mp4', { box: [467, 123, 617, 490], points: [[545, 250]], not: [[600, 470]] })   // …with a point that is on it, and one that is not
await track('clip.mp4', { at: 3.2, box: [80, 40, 300, 420] })                    // pointed out 3.2 s in: the frames before are followed backward
await track('clip.mp4', { from: 2, to: 9, at: 2, box: [80, 40, 300, 420] })      // only that part of the clip
await track('clip.mp4', { prompts: [{ box: [80, 40, 300, 420] }, { at: 6, box: [900, 60, 1100, 430] }] })   // pointed out again where it comes back
```

Coordinates are the clip's own pixels. A box is the surest way to say "all of it": one click alone is ambiguous (a click on a chest can mean the shirt, and the model will often take it to), so give a box, or a box and points. Points help when the box holds other things too; `not` points push the mask off them.

| | |
|---|---|
| `box` | `[left, top, right, bottom]` round the target |
| `points`, `not` | Points on the target, and points that are not it |
| `at` | When the box and points are for, seconds into the clip. Default: the first frame tracked |
| `prompts` | The target pointed out in several frames: `{ at, box, points, not }` each. Every frame is answered with all of them in mind |
| `from`, `to` | The part of the clip to track, seconds. Default: all of it |
| `model` | The folder with the model's files. Default: `$TENVIDEO_TRACK_MODEL` |
| `device` | See above |
| `matte` | The target's alpha matte as well: see [A matte](#a-matte) |
| `keep` | A file to keep the track in. Default: the cache folder |
| `cacheDir` | Default `./.tenvideo`, or `$TENVIDEO_CACHE` |
| `fresh` | Track again even if it has been done |
| `log`, `signal` | Where progress goes, and a way to cancel |

One call follows one target. For two, call it twice (each call reads the clip again).

## The track

`track()` returns at once when it has been done before: the result is cached under the clip's name, the box and points, the part tracked and the model. Change any of them and it tracks again.

`keep: 'skater.track'` puts the result in a file of your choosing. If that file is there, it is used; it is only made again if the clip or the target have changed and a model is at hand. Commit it with the project and a machine without the model (or without `onnxruntime-node`) renders the same film. `saveTrack(tracked, file)` and `loadTrack(file)` write and read the same file directly.

The file holds each frame's mask as the model gave it (a 256×256 grid of scores over the picture, compressed: about 8 KB a frame), not the outline, so the outline can be drawn again finer or smoother without tracking again. A matte, if one was made, is in the same file.

## Shapes

```ts
skater.size, skater.rate, skater.duration        // the clip's picture, frames a second, length
skater.range                                     // the part that was tracked, [from, to] in seconds
skater.present(2.5)                              // is the target in the picture at 2.5 s?
skater.shape(2.5)                                // { present, outlines, bounds, center, area }
skater.path(2.5, { grow: 12 })                   // the same as a Path2D, 12 pixels out from the edge
skater.point('top', { smooth: 0.2, offset: [0, -30] })     // an animation: a place on the target, for a layer's position
skater.clip()                                    // its shape as a layer's mask
skater.matted, skater.alpha(2.5)                 // with a matte: that frame's, { width, height, data }
```

Times are seconds into the clip, and a frame is chosen the way `video()` chooses it, so a shape at a time is the shape of the picture showing at that time.

An outline is found where the model's scores cross zero between the grid's samples (or, with a matte, where the matte is half the target), so it is finer than the grid; then its points are spaced evenly and the line is smoothed along itself. The outlines of a shape are closed loops of points (`points` is `x, y, x, y…`), the body's first and then any holes in it (`hole: true`), wound so that either fill rule draws them.

| | |
|---|---|
| `smooth` | How far along itself the line is smoothed, pixels. Default 1/300 of the clip's longer side |
| `detail` | The distance between its points. Default 1/480 of the longer side |
| `specks` | A separate piece smaller than this fraction of the largest is dropped. Default 0.02 |
| `holes` | A hole smaller than this many pixels² is filled |
| `steady` | 0 to 1: how much of the frames either side is mixed in, against flicker. It smears a fast-moving target. Default 0 |
| `source` | `'mask'` or `'matte'`: what the outline is drawn from. Default `'matte'` for a track that has one |

These can be given to `track()` (as the track's defaults), or to `shape()`, `path()` and any of the sources below.

`point()` takes `'center'` (the middle of the target's area), `'top'`, `'bottom'`, `'left'`, `'right'` (of its box), or fractions of its box (`[0.5, 0]` is the middle of the top). While the target is out of the picture the point stays where it was last seen.

## Drawing

Each of these is a source the size and length of the clip. Laid over the clip's own layer, with the same position, scale, start and trim, it lines up with the picture.

| | |
|---|---|
| `silhouette(tracked, { fill, grow, invert, soft })` | The target's shape, filled. As a matte (`mask: matte(silhouette(tracked))`) it cuts the target out; inverted, it cuts the target out of whatever it masks, which is how a title goes behind a person. From a track with a matte it has the target's own soft edge; without one, a blur effect on its layer feathers the edge |
| `outline(tracked, { width, color, grow, dash, march, glow, opacity })` | A line round the target, by default just outside its edge. `dash` with `march` is a dashed line that travels round |
| `ink(tracked, { color, edge, accent, weight, wobble, fps })` | A brushed line, thick and thin, redrawn a little differently `fps` times a second (12: the rate such lines are animated at) |
| `aura(tracked, { colors, size, rise, fps, glow })` | Flames in flat bands of color, rising off the target, behind it |
| `trail(tracked, { colors, gap, blend, over })` | Afterimages: the target's shape where it was `gap` seconds ago, and before that |
| `spotlight(tracked, { color, amount, grow })` | Everything but the target, dimmed |
| `focusLines(tracked, { color, amount, count, clear, fps })` | Speed lines from the edges of the picture toward the target, behind it |

`amount`, `size`, `width`, `grow` and `opacity` can be functions of time, to bring an effect in for a moment. Lengths with defaults (a line's weight, a flame's reach) are sized for a 1920-wide clip and follow the clip's size.

A matte is drawn in the box of the layer it masks, and a track's shapes are in the clip's coordinates. To mask something that is not the size of the clip (a title, say), put it in a `group()`, which takes the size of the picture, and mask the group:

```ts
layer(group({ layers: [layer(text('ON THE ICE', { size: 190 }), { position: [640, 330] })] }), { mask: matte(silhouette(skater, { invert: true })) })
```

For a layer showing the clip itself, `mask: skater.clip()` does the same as a matte without a matte's extra surface (give it the layer's `trim`, if it has one). It clips to the outline, so its edge is hard even when the track has a matte.

For anything else, draw it yourself: `tracked.shape(time).outlines` in a custom source, with `trace(ctx, outline.points)` for a smooth closed curve through an outline's points, and `normals(outline)` for which way is out at each point.

## Limits

- The tracker's mask is 256×256 over the whole picture, however large the clip. Outlines from it are smooth and follow the body well, but hair, fingers, spokes and soft or motion-blurred edges are approximated: a shape to draw with. For a cut-out, add the matte.
- The matte is alpha only. A half-transparent pixel at the edge still has the background's color mixed into it, which can show as a faint fringe over a very different background. MatAnyone is trained mostly on people, and it starts from one frame: the first the target is pointed out in. Its license allows non-commercial use only.
- The model follows what it was shown. It can lose a target that leaves and comes back looking different, or take up a similar thing beside it; pointing the target out again where that happens (`prompts`) is the remedy. `present()` is the model's own verdict, and can be wrong in the same ways.
- Tracking is slow next to rendering: minutes for a few hundred frames on an older GPU, much longer on a processor. It happens once per clip and target.
- GPU memory: about 4 to 5 GB for the tracker with everything on the card. With less, `'auto'` moves the heavier half to the processor. The matte needs 5.8 GB at 1280×720 and more than 6 at 1920×1080; without it, it runs on the processor.
