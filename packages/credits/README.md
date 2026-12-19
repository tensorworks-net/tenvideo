# @tensorworks-net/tenvideo-credits

End credits for [Tenvideo](https://www.npmjs.com/package/tenvideo) videos. You write one list of credits; it is shown as a crawl up the frame, as pages, as a ticker along the bottom, or as a poster's billing block, in a studio film's style, an older picture's, a typewritten one's, or your own.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-credits
```

```ts
import { composition, sequence } from '@tensorworks-net/tenvideo';
import { cards, crawl, credit, heading, legal, parseCredits, title } from '@tensorworks-net/tenvideo-credits';

const principals = [credit('Directed by', 'Mara Ellison'), credit('Written by', 'Tomas Okafor', 'Lena Brandt'), title('The Quiet Meridian')];
const everyone = [
  ...parseCredits(`
    # Cast
    Ines Calder :: Odile Marchetti
    Captain Jonah Roe :: Tobias Arkwright

    # Camera
    Camera Operator :: Luca Benedetti
  `),
  legal('© MMXXVI Northlight Pictures. All rights reserved.')
];

export default composition({
  size: [1920, 1080], fps: 24, background: '#000',
  layers: [sequence([cards(principals, { drift: 0.035 }), crawl(everyone, { end: 'hold' })])]
});
```

[`examples/credits.ts`](../../examples/credits.ts) is a feature film's whole ending (cards over a moving backdrop, the title, a crawl of a hundred and thirty lines with logos and small print), a children's programme's credits on a paper hillside, and the same module in four other styles.

## The list

Credits are a list of blocks, top to bottom. How they look is the style's business, so the same list can be shown any of the ways below.

| | |
|---|---|
| `title(text, sub?)` | The film's title (a line for each line break in it), with a smaller line under it |
| `credit(role, ...names)` | A credit that stands by itself, the names larger: "Directed by". In pages it has a page to itself |
| `heading(text)` | A department's heading |
| `roles(rows)` | Roles and who had them: `[[role, name], [role, [names]]]`, or an object. A cast list is the same thing with characters for roles. `{ layout }` sets this block differently from the style |
| `names(list, { columns })` | Names with no roles, in columns (as many as suit the list, unless told) |
| `song(title, ...lines)` | A song: its title, then who wrote it, who performs it, by whose courtesy |
| `note(text)`, `legal(text)` | A paragraph, wrapped: thanks and where it was filmed; the small print. `{ width, align }` |
| `logos(sources, { height, gap })` | Logos in a row: any sources with a size (`image()`, `paint()`, a composition), each `height` lines tall |
| `billing(entries, options)` | A poster's billing block: see below |
| `space(lines)` | Empty lines |
| `pageBreak()` | In pages, a new page; in a crawl, a longer gap, and where the held ending begins |

Long credits are best kept as text. `parseCredits(text)` reads a line each:

```
= The Quiet Meridian            the title (== a line under it)
! Directed by :: Mara Ellison   a credit by itself
# Cast                          a heading
Ines Calder :: Odile Marchetti  a role and who had it
Grips :: A Name :: Another      …with several names (or lines beginning "::" under it)
- Ayo Brandt                    a name with no role; lines of these together are set in columns
~ Low Tide :: Written by …      a song and its lines
> With thanks to …              a paragraph (lines together are one)
>> © 2026 …                     small print
---                             a new page
// …                            a remark, left out
```

An empty line ends the block being gathered, so roles separated by one are two groups.

## A crawl

`crawl(credits, options)` moves the list up the frame from below.

| | |
|---|---|
| `size` | Default `[1920, 1080]`. Smaller than the composition, it is a column: put it beside a picture |
| `style` | See [Styles](#styles) |
| `speed` | Units a second. Default: a line crosses the frame in about eleven seconds |
| `duration` | Seconds for the whole crawl instead, whatever speed that takes |
| `whole` | Move a whole number of pixels every frame. Default true with a speed, false with a duration |
| `end` | `'off'`: the last line leaves at the top. `'hold'`: the last block slows to a stop in the middle of the frame and stays for `hold` seconds (default 4). With a `pageBreak()` in the list, everything after the last one stops there instead, with the frame to itself |
| `lead` | How far up the frame the first line already is at the start: 0 below it, 1 at its top |
| `fade` | Lines fade over this many units at the top and bottom edges |
| `background` | Painted behind. Default nothing |

Moving text is drawn a little differently in each frame when it moves by part of a pixel, and its thin strokes shimmer. So a crawl moves whole pixels: the speed you give is rounded to the nearest whole number of the render's pixels a frame (at 24 frames a second, `speed: 100` moves 4 pixels a frame, which is 96), and the crawl's length follows from that. Its `duration`, `speed` and `height` are known once it is prepared; a sequence or a group that holds it takes its length by itself. Give a `duration` and it is kept exactly, at a speed that is usually not whole pixels; its letters are then placed to the part of a pixel (see pages, below), so that it moves evenly all the same.

Only the lines in the frame are drawn, so a crawl of thousands of lines costs no more a frame than a short one.

## Pages

`cards(credits, options)` shows the list a frameful at a time.

| | |
|---|---|
| `hold` | Seconds a page stays once it is all there, or a function of the page (`{ index, blocks, lines }`). Default: by how many lines it has, from 1.8 to 7 |
| `transition` | `'fade'`, `'cut'`, `'rise'` (each line comes up into place and leaves upward) or `'pop'` (each line springs out to its size) |
| `in`, `out`, `gap` | Seconds a page takes to arrive and to leave, and of nothing between pages |
| `stagger` | Seconds between one line's arrival and the next's |
| `drift` | How much a page grows while it is shown: 0.04 is four percent |
| `spread` | Ems added between its letters by the time it leaves |
| `bob` | Units its lines bob up and down by while it is shown, one after another |
| `fill`, `place` | How much of the frame's height a page may take (0.72), and where down the frame its middle is (0.5) |
| `apart` | A title and a `credit()` have a page each. Default true |
| `size`, `style`, `background` | As for a crawl |

Pages fill in order. A heading is kept with what it heads; a list of roles or names too long for a page goes on to the next; a block that cannot be cut and does not fit starts a new page. `source.pages` says when each page arrives and has gone, once prepared.

A canvas keeps a line of text on whole pixels, and its letters on quarters of one. That is sharpest for a page that is still, and it makes one that moves slowly wobble: a page growing by a few percent would climb a pixel at a time, each line at a moment of its own. So a page that moves (`drift`, `spread`, `bob`, `'rise'`, `'pop'`) has its letters filled from the font's outlines, each exactly where it should be (the core's `fillTextExact()`, as `text()` draws), and looks as it would have otherwise. Scripts that join their letters (Arabic, Devanagari) and emoji are still drawn by the canvas.

## A ticker

`ticker(credits, options)` runs the list in one line from right to left, as television does under the next programme. Its `size` is the strip (default 1920 wide, three lines tall); place it with its layer. `speed`, `whole`, `gap` (between credits), `style` and `background` as above.

## A billing block

`billing(entries, options)` is a block of the list, set as the foot of a film's poster is: tall narrow capitals, the small words set small beside the names, every line the same width.

```ts
billing([
  'Northlight Pictures presents', ['a film by', 'Mara Ellison'], 'Odile Marchetti', 'Tobias Arkwright',
  ['music by', 'Elias Thorne'], ['written by', 'Tomas Okafor & Lena Brandt'], ['directed by', 'Mara Ellison']
], { font: 'Antonio', weight: 300, condense: 0.8 })
```

| | |
|---|---|
| `font`, `weight`, `color` | Default: the style's. A condensed face is the look |
| `condense` | How much narrower than drawn the letters are set, which makes a billing block of any face. Default 0.62 |
| `scale`, `label` | The names' size, as a multiple of the style's (1.7), and the small words' as a part of the names' (0.42) |
| `width` | Of the block, as a part of the style's column |
| `justify` | Lines are widened to the block's full width, except the last and any that would need more than three tenths. Default true |

An entry stays on one line. With pages, `apart: false` keeps a title and a billing block on one page.

## Styles

`style` is a preset's name, a preset with changes, or everything:

```ts
crawl(credits, { style: 'classic' })
crawl(credits, { style: { preset: 'cinema', font: 'Jost', size: 34, role: { italic: true } } })
```

| | |
|---|---|
| `cinema` | A studio film's: names in capitals, lighter roles, the two meeting at the middle of the frame. The default |
| `classic` | An older picture's: a serif, roles in italics, dots leading across to the names |
| `modern` | Large bold names from the left edge, small colored roles above them |
| `minimal` | Light, small and widely spaced, everything centered |
| `playful` | A children's programme's: heavy letters in many colors, the title a color a letter. Made for a pale ground and a rounded face |
| `typewriter` | One monospaced face at one size |

A style has `font`, `size` (of a name, in units), `weight`, `color`, `lineHeight`, `width` (the column, as a part of the frame's width), `axis` (where across the frame the column's middle is), `gutter`, `gap` (between blocks), and `layout`, which is how a role and its names sit together:

| | |
|---|---|
| `split` | The role ends at the middle and the names begin there |
| `stacked` | The role centered above its names |
| `leaders` | The role at the left edge, the name at the right, dots between |
| `left` | The role above its names, all from the left edge |

Each kind of line has a look, which says only where it differs from the style: `role`, `name`, `heading`, `title`, `sub`, `lead` (the name in a `credit()`), `song`, `note`, `legal`. A look has `font`, `scale` (its size as a multiple of the style's), `weight`, `italic`, `color`, `caps` and `tracking` (in ems). With `colors` instead of a color, each line takes one of them (the same line always the same one, and never the color of the line above); with `colorBy: 'letter'`, each letter takes the next. `plate` puts a rounded plate of a color (or of one of several) behind the line. Changing a look in a preset keeps the rest of it. `creditsStyles` has the presets, and `creditsStyle(style)` gives one with everything filled in.

Presets name only generic families (`sans-serif`, `serif`, `monospace`), so they work with whatever the machine has. For a particular face, register it (`googleFont()`, `loadFont()`) and give its name as the style's `font`.

## What it is not

- Text is not wrapped inside a role or a name: one too long for its half of the column is set smaller instead. Paragraphs (`note`, `legal`) wrap.
- A crawl goes up and a ticker goes left. There is no crawl receding into the distance; a layer's `tilt` effect will lean one back, at the cost of the whole-pixel movement.
- Pages are filled in order, greedily. There is no balancing of one page against the next.
- It lays out and moves text. Who is credited, in what order and at what size is a matter of contracts and guild rules, which it knows nothing about.
