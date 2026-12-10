# @tensorworks-net/tenvideo-lottie

Lottie animations as [Tenvideo](https://www.npmjs.com/package/tenvideo) layers.

```sh
npm install @tensorworks-net/tenvideo @tensorworks-net/tenvideo-lottie
```

```ts
import { composition, layer, solid } from '@tensorworks-net/tenvideo';
import { lottie } from '@tensorworks-net/tenvideo-lottie';

export default composition({
  size: [1920, 1080],
  duration: 4,
  layers: [
    solid('#111827'),
    layer(lottie('confetti.json'), { position: [960, 540], scale: 2, loop: true })
  ]
});
```

`lottie(animation, options)` takes a `.json` file's path, the JSON as text or bytes, or the parsed object.

| Option | |
|---|---|
| `size` | the box to draw it in, in units (a number for a square). Default: the animation's own width and height |
| `fit` | how it fills a box of another shape: `'contain'` (default), `'cover'`, `'fill'`, `'none'` |
| `speed` | how fast it plays. Default 1 |
| `reverse` | play it from its end to its start |
| `loop` | `true` to go round and round for as long as the layer lasts, or how many times to play. Default once |
| `segment` | only part of it: a marker's name (`'intro'`), or `[start, end]` in seconds of the animation |
| `text` | new text for its text layers, by layer name: `{ Title: 'Hello' }`. `'\n'` starts a new line |
| `images` | images in place of its own, by asset id (`'image_0'`) or file name (`'img_0.png'`): a path or the bytes of a PNG, JPEG, WebP or GIF |
| `assets` | where the animation's external images are. Default: the file's folder |
| `name` | for logs |

```ts
lottie('intro.json', { segment: 'logo', speed: 1.5, text: { Title: 'Hello' }, images: { image_0: 'photo.jpg' } })
```

The animation is played by Skia's Lottie player (Skottie) from its vectors, at the pixel size it is shown at, so it is sharp at any scale. Its length is the animation's own, or the segment's, at the speed asked for; the layer's `speed`, `trim`, `loop`, masks and effects apply on top, as they do to any source. It is drawn at the render's frame rate whatever its own.

After the render has prepared it, `source.info` has the animation's own frame rate, frame count, Lottie version and markers (`{ name, time, duration }`, in seconds), and `source.markers` has the markers in the time the layer plays them, so other layers can be placed at them. `lottieMarkers(json)` reads the markers from the JSON alone.

Text layers are drawn with the fonts installed on the machine, by the family the animation names. Not supported yet: dotLottie (`.lottie`) archives. Unzip one and use the `.json` inside. Which Lottie features render is up to Skottie; expressions are not evaluated.

## Animated emoji

`animatedEmoji(emoji, options)` plays one of [Google's Noto animated emoji](https://googlefonts.github.io/noto-emoji-animation/), by its character or a name:

```ts
import { animatedEmoji } from '@tensorworks-net/tenvideo-lottie';

layer(animatedEmoji('🎉', { size: 200 }), { position: [960, 540] })
animatedEmoji('thumbs-up', { size: 200, loop: false })
```

The animation is downloaded from Google's CDN the first time and kept in the cache folder (`lottie/emoji` in `.tenvideo`, or the render's `cacheDir`), so later renders work offline. `emojiNames` lists the short names this package knows (`'heart-eyes'`, `'fire'`, `'party-popper'`, `'tada'`…); any other name Google gives an emoji is found in Google's list. `emojiCodepoints('👍🏽')` gives the code points (`'1f44d_1f3fd'`). It takes the options of `lottie`, plus `cacheDir`; it loops unless `loop` is `false`.

**Licence:** Google publishes the animated emoji under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), which requires attribution. A video that uses them should credit them, for example: "Animated emoji: Noto Emoji Animation by Google, CC BY 4.0". The animations are not part of this package, which is MIT; they are downloaded when used.

Static emoji in `text()` need no module: they are drawn in colour when the Noto Color Emoji font is installed.

## License

MIT
