// Tracking: a skater is pointed out once, in the first frame, with a box; the tracker follows him through the clip,
// and three scenes are drawn with his outline: an anime-style border (an inked line, flames, afterimages, focus lines
// while he is in the air), a title that goes behind him with a label pinned to him, and the skater cut out of his
// clip like a sticker. `matte: true` adds his alpha matte (MatAnyone's), so where he is cut out, or the title is cut
// away behind him, the edge is his own: soft where his arms blur.
//
//   npx tenvideo render examples/track.ts
//   npx tenvideo render examples/track.ts --comp border
//   npx tenvideo render examples/track.ts --comp behind
//   npx tenvideo still examples/track.ts --comp sticker --at 1.3
//
// The track itself is in assets/skater.track, made by this same call on a machine with the models: with that file
// here, rendering needs neither of them nor ONNX Runtime. Delete it (and set TENVIDEO_TRACK_MODEL and
// TENVIDEO_MATTE_MODEL) to track again.
import { join } from 'node:path';
import { composition, crossfade, fade, group, layer, matte, sequence, solid, text, video, type Animation } from '@tensorworks-net/tenvideo';
import { aura, focusLines, ink, outline, silhouette, spotlight, track, trail } from '@tensorworks-net/tenvideo-track';

const here = import.meta.dirname, clip = join(here, 'assets/skater.webm'), font = 'Inter, sans-serif';
const skater = await track(clip, { box: [467, 123, 617, 490], points: [[545, 250], [530, 380], [562, 150]], keep: join(here, 'assets/skater.track'), matte: true });
const SIZE = [skater.size.width, skater.size.height] as const, FPS = 30, LENGTH = skater.duration;
const credit = () => layer(text('Video: FloweringDagwood, CC BY 4.0, Wikimedia Commons', { size: 15, font, fill: 'rgba(255, 255, 255, 0.85)', background: { fill: 'rgba(10, 8, 44, 0.6)' } }), { position: [16, SIZE[1] - 16], anchor: [0, 1] });

// He is in the air twice: at speed, and again in the slow replay. (Picked by eye: the tracker says where he is,
// not what he is doing.)
const ramp = (time: number, from: number, to: number, edge = 0.13) => Math.max(0, Math.min(1, (time - from) / edge, (to - time) / edge));
const air: Animation<number> = time => Math.max(ramp(time, 1.0, 1.7), ramp(time, 4.5, 6.1));

// An anime-style border: everything but him dimmed, focus lines while he is in the air, afterimages, flames in
// three flat bands, and an inked white line round him, redrawn twelve times a second
export const border = () => composition({
  size: SIZE, fps: FPS, duration: LENGTH,
  layers: [
    video(clip),
    spotlight(skater, { amount: (time, info) => 0.3 + 0.22 * air(time, info) }),
    focusLines(skater, { amount: (time, info) => 0.85 * air(time, info) }),
    trail(skater),
    aura(skater, { size: (time, info) => 0.75 + 0.45 * air(time, info) }),
    ink(skater),
    credit()
  ]
});

// A title behind him: the words are a layer over the clip, cut away wherever he is. (A matte is drawn in the box of
// the layer it masks, and the skater's shape is in the clip's coordinates, so the words go in a group the size of
// the picture and the group is what is masked.) And a label that goes where he goes: pinned to the top of his
// outline, its motion evened out over a fifth of a second.
export const behind = () => composition({
  size: SIZE, fps: FPS, duration: LENGTH,
  layers: [
    video(clip, { muted: true }),
    layer(group({ layers: [layer(text('ON THE ICE', { size: 190, font, weight: 900, fill: '#0f172a', stroke: '#f8fafc', strokeWidth: 5, letterSpacing: -4 }), { position: [SIZE[0] / 2, 330] })] }),
      { mask: matte(silhouette(skater, { invert: true })), opacity: 0.92, enter: fade({ duration: 0.5 }) }),
    outline(skater, { width: 3, color: '#facc15', dash: [14, 10], march: 60 }),
    layer(text('tracked', { size: 22, font, weight: 600, fill: '#1c1917', background: { fill: '#facc15', padding: [6, 12], radius: 6 } }), { position: skater.point('top', { smooth: 0.2, offset: [0, -34] }) }),
    credit()
  ]
});

// Cut out of his clip: the clip shows only where he is (as much as he is there: the matte is the mask), over a flat
// color, with a white edge under it like a sticker's
export const sticker = () => composition({
  size: SIZE, fps: FPS, duration: LENGTH,
  layers: [
    solid('#f59e0b'),
    layer(text('cut out', { size: 300, font, weight: 900, fill: 'rgba(255, 255, 255, 0.28)' }), { position: [SIZE[0] / 2, SIZE[1] / 2] }),
    silhouette(skater, { fill: 'rgba(120, 53, 15, 0.35)', grow: 22 }),
    silhouette(skater, { grow: 12 }),
    layer(video(clip, { muted: true }), { mask: matte(silhouette(skater)) }),
    credit()
  ]
});

export default composition({
  size: SIZE, fps: FPS,
  layers: [sequence([
    layer(border()), crossfade({ duration: 0.4 }),
    layer(behind()), crossfade({ duration: 0.4 }),
    layer(sticker(), { duration: 4.2 })
  ])]
});
