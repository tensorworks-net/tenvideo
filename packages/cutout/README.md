# @tensorworks-net/tenvideo-cutout

Cut-out animation for [Tenvideo](https://www.npmjs.com/package/tenvideo) videos: puppets made of pieces of paper pinned together at their joints, moved a pose at a time, with mouths and eyes that swap for speech and blinking. The paper is a style, so the same puppets can be construction paper, stickers, torn magazine collage, felt, a picture book, or shadow theatre.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-cutout
```

```ts
import { composition, layer, solid } from '@tensorworks-net/tenvideo';
import { blink, character, cut, held, hill, moods, walk } from '@tensorworks-net/tenvideo-cutout';

const ada = character({ hair: 'bun', glasses: true, top: '#facc15' }, {
  style: 'paper',
  pose: [walk({ amount: time => (time < 4 ? 1 : 0) }), blink(), time => (time > 4 ? moods.happy : {})]
});

export default composition({
  size: [1920, 1080], fps: 24, duration: 6,
  layers: [
    solid('#8fd0f4'),
    layer(cut(hill(1600, 300), { fill: '#74b783' }), { position: [960, 820], anchor: [0.5, 1] }),
    layer(ada, { position: held(time => [200 + 160 * Math.min(4, time), 900]), anchor: ada.ground })
  ]
});
```

[`examples/cutout.ts`](../../examples/cutout.ts) is a film of four scenes made with this package.

## Puppets

`puppet(parts, options)` is a source. A part is a piece of paper (or several) pinned to its parent:

```ts
const bird = puppet({
  body: {
    at: [0, -200], shape: oval(260, 130), fill: '#334155',
    parts: {
      tail: { behind: true, at: [-110, 0], shape: polygon([[0, -20], [-140, 0], [0, 24]]), fill: '#1e293b' },
      neck: { at: [90, -30], rotate: -140, shape: limb(150, 36, 24), fill: '#334155', parts: {
        head: { at: [0, 150], rotate: 140, shape: oval(70, 50), fill: '#334155', parts: {
          beak: { at: [28, 0], looks: { shut: polygon([[0, -9], [120, 0], [0, 9]]), open: [polygon([[0, -9], [118, -14], [0, 0]]), polygon([[0, 2], [112, 16], [0, 10]])] } }
        } }
      } }
    }
  }
}, { style: 'silhouette', pose: time => ({ neck: { rotate: Math.sin(time * 3) * 8 }, beak: { look: time > 2 ? 'open' : 'shut' } }) });
```

| A part's | |
|---|---|
| `shape`, `fill`, `picture` | one piece: SVG path data in the part's own coordinates, a color or gradient, or a photograph to cut it from |
| `cuts` | several pieces, the first at the bottom: `[{ shape, fill, at, rotate, style }]` |
| `looks`, `look` | sets of pieces of which one shows at a time, over its own: mouth shapes, an open and a shut eye. `look` is the one at rest (the first, otherwise) |
| `at` | where it is pinned, in its parent's coordinates |
| `pivot` | the point of it that is pinned there, and that it turns about. Default its origin |
| `rotate`, `scale` | how it sits at rest |
| `behind` | under its parent instead of over it |
| `hide` | not there until a pose shows it |
| `parts` | what is pinned to it, the first at the bottom |

Every part has a name of its own, and a **pose** says what the parts that are not at rest are doing: `{ armR: { rotate: -120 }, mouth: { look: 'open' }, hat: { hide: true }, all: { flip: true } }`. A part's pose may have `rotate` (degrees, added to its rest), `move`, `scale`, `look`, `hide` and `flip`; `all` is the whole puppet, which turns about the middle of its base. The puppet's `pose` is a pose, a function of time giving one, or a list of them, which are added together: turns and moves add up, and the last to name a look has it.

A puppet is the size of everything it shows at rest. `puppet.ground` is the middle of its base as a layer's anchor, for standing it somewhere; `puppet.anchorOf(part)` is a part's pin; `puppet.partAt(part, time, point?)` is where a part is at a moment, in the puppet's box, for a speech bubble or something held. `scale` makes the whole puppet larger or smaller without changing the grain of its paper.

## Paper

`style` is one of these names, or an object of your own (spread a named one to change it: `{ ...styles.paper, shadow: false }`).

| Style | |
|---|---|
| `paper` | construction paper: cut in straight snips, fibers in the sheet, a shadow under every piece, moved on twos. The default |
| `flat` | clean shapes, nothing else |
| `sticker` | a white border and a soft shadow round the whole figure |
| `silhouette` | black card against whatever is behind it |
| `collage` | torn from magazines: ragged pale edges, halftone dots, moved on threes |
| `felt` | fuzzy, with stitching inside every edge |
| `storybook` | washes of color inside an ink line that is redrawn six times a second |

| A style's | |
|---|---|
| `edge` | how a piece is cut: `facet`, the length of the straight snips a curve is cut in (0: the curve itself); `wobble`, how far the cut strays; `tear`, torn instead of cut, and how roughly |
| `texture`, `grain` | the sheet: `'paper'`, `'felt'`, `'newsprint'`, `'watercolor'`, `'cardboard'`, `'canvas'`, or a function that paints a tile of your own; and how strongly it shows |
| `shadow` | each piece's shadow on what is under it: `{ offset, blur, color }` |
| `rim` | a border of another color: `{ width, color, ragged }` |
| `line` | a line along the edge, `{ width, color, dash }`, or inside it with `inset` (stitches) |
| `ink` | every piece this one color. A piece whose own style says `ink: undefined` keeps its color: an eye the light comes through |
| `whole` | the rim and shadow go round the puppet as a whole, not round each piece |
| `boil` | the edges are cut afresh this many times a second |
| `fps` | poses are held at this rate: 12 is on twos at 24 frames a second. 0 is smooth |
| `slip` | how far a piece slips, `{ move, turn }`, on a frame in which it was moved: the hand that put it down again |

Lengths are units of the puppet's own coordinates. Cuts are made from a seed (the puppet's `name`, or its `seed`), so a puppet is cut the same way in every render and on every thread, and two puppets differently. Small pieces are cut finer than the style says, so an eye is not an octagon.

`cut(shape, { fill, picture, style })` is one piece on its own, for scenery and props.

## Motion

Each of these is a function of time giving a pose, for a puppet's `pose`.

| | |
|---|---|
| `walk({ pace, stride, swing, dip, lean, amount })` | two legs swinging against each other, the arms against the legs. `amount` is 0 standing and 1 walking, and may change |
| `waddle({ pace, tilt, hop, amount })` | the walk of a puppet with no joints: it rocks from side to side and hops |
| `swing(part, { rotate, move, period })` | a part going to and fro |
| `poses([[time, pose], …], { ease, hold })` | from pose to pose; `hold` snaps |
| `blink({ every, length, seed })` | eyes that shut now and then, never evenly, the same in every render |
| `talk(level)` | a mouth that opens with a level from 0 to 1: a voice's loudness (the visualizer module's `level()`), or anything |
| `lipsync(words)` | a mouth that shapes words as they are spoken, from a transcript with word times (what the captions module reads and makes) |
| `gaze(direction)` | pupils that look somewhere |
| `together(...)` | several of them as one |
| `held(animation, fps)` | anything animated, held on steps: for the layer that carries a puppet across the frame, so it moves on twos with the puppet |

The part names these use by default are a character's (`legL`, `armR`, `mouth`, `eyeL`, `pupilR`…); give your own for a rig of your own. `lipsync` works from spelling (lips together for m, b and p, round for o, u and w, wide for a), which reads as speech at the 8 to 12 poses a second cut-out is animated at; it is not phoneme recognition. `visemes(word)` gives the shapes it uses.

## Characters

`character(look, options)` builds a person as a puppet: `options` are a puppet's.

| | |
|---|---|
| `height` | how tall it stands, in units. Default 300 |
| `head`, `headSize` | `'round'`, `'oval'`, `'square'`, `'bean'`, `'wide'` |
| `hair`, `hairColor` | `'none'`, `'short'`, `'bob'`, `'long'`, `'spiky'`, `'bun'`, `'curly'`, `'mohawk'` |
| `hat`, `hatColor`, `hatBand` | `'none'`, `'beanie'`, `'cap'`, `'top'`, `'party'`, `'bowler'` |
| `eyes`, `brows`, `nose` | `'dots'`, `'ovals'`, `'round'`; brows or none; `'none'`, `'dot'`, `'button'`, `'pointy'` |
| `beard`, `glasses`, `scarf` | |
| `body`, `build` | `'coat'`, `'shirt'`, `'dress'`, `'round'`, and how wide |
| `skin`, `top`, `trim`, `sleeves`, `hands`, `legs`, `shoes` | colors |

Its mouth has the looks `closed`, `small`, `open`, `wide`, `o`, `smile`, `grin` and `frown`; its eyes `open`, `wide`, `shut` and `happy`. `moods` are faces as poses: `happy`, `delighted`, `sad`, `angry`, `surprised`, `asleep`. `characterParts(look)` gives the parts instead of the puppet, to change or add to before giving them to `puppet()`.

## Shapes

Path data for the shapes that come up, about the origin: `oval`, `box` (with rounded corners), `polygon`, `trapezoid`, `dome`, `limb` (hangs from the origin, so it turns about its joint as it is), `star`, `ring`, `crescent`, `spikes`, `blob`, `cloud`, `hill`; and `move`, `turn`, `grow`, `flip`, `rounded`, `union`, `without`, `within` to change and combine them. Any SVG path data is a shape, so a drawing made elsewhere can be cut too.

## What it is not

A puppet is flat pieces that turn, move and swap. There are no bones that bend a piece, no mesh warping, and no inverse kinematics (a hand is placed by turning the arm, not the other way round). A character faces the viewer; a side view is another set of looks, made by hand. Lip sync is from word times and spelling, as above.
