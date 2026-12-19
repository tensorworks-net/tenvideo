// Cut-out animation: puppets of paper pieces moved on twos, a mouth that shapes the words of a recording, the same
// scene cut from six other kinds of paper, and a shadow-theatre bird built joint by joint.
//
//   npx tenvideo render examples/cutout.ts
//   npx tenvideo render examples/cutout.ts --comp heron
//   npx tenvideo render examples/cutout.ts --comp street --set style=felt
//   npx tenvideo still examples/cutout.ts --at 3
//
// Each scene is a composition of its own, exported by name; street() takes the style to cut it in:
//
//   import { street } from './cutout.ts';
//   layer(street({ style: 'collage' }), { duration: 8 })
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { audio, composition, crossfade, fade, layer, linearGradient, radialGradient, sequence, solid, text, type Composition, type Fill, type LayerLike, type Vec2 } from '@tensorworks-net/tenvideo';
import {
  blink, blob, box, character, cloud, cut, gaze, held, hill, limb, lipsync, moods, move, oval, polygon, poses, puppet, styles, swing, union, waddle, walk,
  type PaperStyle, type Pose, type SpokenWord, type StyleName
} from '@tensorworks-net/tenvideo-cutout';

const SIZE: Vec2 = [1920, 1080], FPS = 24;
const font = 'Inter, sans-serif';
const caption = (words: string, start = 0.4) =>
  layer(text(words, { size: 34, font, fill: '#f8fafc', background: { fill: 'rgba(15, 23, 42, 0.82)' } }), { position: [960, 1010], start, enter: fade({ duration: 0.5 }) });

// ---- the cast -------------------------------------------------------------------------------------------------------
const ADA = { hair: 'bun', hairColor: '#7c2d12', glasses: true, top: '#facc15', trim: '#92400e', legs: '#1e3a8a' } as const;
const BO = { head: 'square', hair: 'none', hat: 'bowler', hatColor: '#111827', beard: true, top: '#b45309', body: 'round', eyes: 'round', legs: '#3f3f46', hairColor: '#44403c' } as const;
const KIT = { head: 'wide', hair: 'curly', hairColor: '#f59e0b', top: '#0ea5e9', body: 'shirt', eyes: 'dots', nose: 'dot', legs: '#7c3aed', skin: '#f3d2b3' } as const;

// ---- scenery: every piece is cut from the same paper as the cast ---------------------------------------------------
const house = (style: StyleName, name: string, wall: string, roof: string) => puppet({
  wall: {
    shape: move(box(280, 210), 0, -105), fill: wall,
    parts: {
      roof: { shape: polygon([[-175, -200], [0, -330], [175, -200]]), fill: roof },
      door: { shape: move(box(64, 120, 6), -60, -60), fill: '#7a4a2b' },
      window: { cuts: [{ shape: move(box(76, 76), 62, -120), fill: '#dbeafe' }, { shape: move(box(76, 7), 62, -120), fill: roof }, { shape: move(box(7, 76), 62, -120), fill: roof }] }
    }
  }
}, { style, name });
const tree = (style: StyleName, name: string, seed: number, leaves: string) => puppet({
  trunk: { shape: move(box(38, 190, 8), 0, -95), fill: '#7c4a21', parts: { crown: { at: [0, -180], shape: move(blob(108, { seed, lumps: 8, rough: 0.16 }), 0, -70), fill: leaves } } }
}, { style, name, pose: swing('crown', { rotate: 2.5, period: 4, phase: seed / 7 }) });

// what is behind the paper: a silhouette is seen against a lamp, everything else under a sky
const skyOf = (style: StyleName): Fill =>
  style === 'silhouette' ? radialGradient(['#fff1c2', '#f8b55a', '#b6482c'], { center: [0.55, 0.45], radius: 0.9 })
    : style === 'storybook' ? linearGradient(['#f6ecd5', '#f3dfc0'])
      : linearGradient(['#8fd0f4', '#d8efe0']);

// 1. A street: two neighbors meet and a child waddles by. Poses are held on twos; whoever is moved slips a little.
export function street({ style = 'paper', words = 'puppet(): pieces of paper pinned at their joints, moved on twos' }: { style?: StyleName; words?: string } = {}): Composition {
  // only the surface of the sheet: the sky is not a piece lying on anything
  const sheet: PaperStyle = { texture: (styles[style] as PaperStyle).texture, grain: 0.35 };
  const ada = character({ ...ADA, height: 330 }, {
    style, name: 'ada',
    pose: [
      walk({ pace: 3.2, amount: time => (time < 4 ? 1 : 0) }), blink({ seed: 'ada' }),
      poses([[4.2, {}], [4.7, { armR: { rotate: -150 } }], [4.95, { armR: { rotate: -118 } }], [5.2, { armR: { rotate: -150 } }], [5.45, { armR: { rotate: -118 } }], [5.7, { armR: { rotate: -150 } }], [6.3, {}]]),
      time => (time > 4.3 ? moods.happy : {})
    ]
  });
  const bo = character({ ...BO, height: 390 }, {
    style, name: 'bo',
    pose: [
      blink({ seed: 'bo', every: 2.6 }), swing('head', { rotate: 2, period: 3.4 }),
      poses([[4.9, {}], [5.4, { armL: { rotate: 150 } }], [5.65, { armL: { rotate: 120 } }], [5.9, { armL: { rotate: 150 } }], [6.15, { armL: { rotate: 120 } }], [6.4, { armL: { rotate: 150 } }], [7, {}]]),
      time => (time > 5 ? moods.delighted : {})
    ]
  });
  const kit = character({ ...KIT, height: 240 }, { style, name: 'kit', pose: [waddle({ pace: 4, amount: time => (time > 1 && time < 7.5 ? 1 : 0) }), blink({ seed: 'kit', every: 2.2 })] });
  const drifting = (seed: number, x: number, y: number, width: number) =>
    layer(cut(cloud(width, width * 0.36, { seed }), { fill: '#ffffff', style, name: `cloud${seed}` }), { position: held(time => [x + time * 14, y] as Vec2), anchor: [0.5, 1] });
  const layers: LayerLike[] = [
    solid(skyOf(style)),
    layer(cut(box(1940, 1100), { style: sheet, fill: 'rgba(255, 255, 255, 0.001)', name: 'sky' })),
    layer(cut(oval(170), { fill: '#fbbf24', style, name: 'sun' }), { position: [1560, 190] }),
    drifting(3, 300, 250, 330), drifting(5, 1050, 170, 260), drifting(8, 1700, 380, 300),
    layer(cut(hill(1500, 330, -0.3), { fill: '#8cc79a', style, name: 'far hill' }), { position: [420, 800], anchor: [0.5, 1] }),
    layer(cut(hill(1700, 260, 0.4), { fill: '#74b783', style, name: 'near hill' }), { position: [1450, 800], anchor: [0.5, 1] }),
    layer(house(style, 'house', '#f3c98b', '#b4533a'), { position: [430, 790], anchor: [0.5, 1] }),
    layer(house(style, 'cottage', '#e7e5e4', '#475569'), { position: [1500, 780], anchor: [0.5, 1], scale: 0.8 }),
    layer(tree(style, 'oak', 3, '#3f8f54'), { position: [820, 800], anchor: [0.5, 1] }),
    layer(tree(style, 'elm', 5, '#57a862'), { position: [1800, 810], anchor: [0.5, 1], scale: 1.2 }),
    layer(cut(box(2000, 330), { fill: '#5a9e62', style, name: 'ground' }), { position: [960, 950] }),
    layer(bo, { position: [1180, 900], anchor: bo.ground }),
    layer(ada, { position: held(time => [-160 + 220 * Math.min(4, time), 915] as Vec2), anchor: ada.ground }),
    layer(kit, { position: held(time => [2050 - 150 * Math.min(6.5, Math.max(0, time - 1)), 960] as Vec2), anchor: kit.ground })
  ];
  if (words) layers.push(caption(words));
  return composition({ size: SIZE, fps: FPS, duration: 8, layers });
}

// 2. A mouth that says what is said: the transcript's word times choose the mouth shapes; the eyes blink on their own.
export function speech(): Composition {
  const spoken = (JSON.parse(readFileSync(join(import.meta.dirname, 'assets/speech.json'), 'utf8')) as { words: SpokenWord[] }[]).flatMap(line => line.words).filter(word => word.start < 4.7);
  const ada = character({ ...ADA, height: 1080 }, {
    style: 'paper', name: 'ada close',
    pose: [
      lipsync(spoken), blink({ seed: 'close', every: 2.4 }), swing('head', { rotate: 2.5, period: 2.6 }),
      gaze(time => [Math.sin(time * 0.9) * 0.8, 0.1] as Vec2),
      poses([[0.2, {}], [0.8, { armR: { rotate: -95 }, browL: { move: [0, -6] }, browR: { move: [0, -6] } }], [2.1, { armR: { rotate: -80 } }], [2.6, { armR: { rotate: -20 }, armL: { rotate: 70 } }], [4.4, { armL: { rotate: 85 } }], [5, {}]])
    ]
  });
  const bubble = union(box(700, 190, 46), polygon([[-250, 80], [-330, 170], [-170, 90]]));
  const saying = spoken.map(word => word.text).join(' ').replace(/,$/, '.');
  return composition({
    size: SIZE, fps: FPS, duration: 5.6,
    layers: [
      solid(linearGradient(['#f4d9a8', '#eec58d'])),
      layer(cut(box(1940, 1100), { style: { texture: 'paper', grain: 0.5 }, fill: 'rgba(255, 255, 255, 0.001)', name: 'wall' })),
      layer(cut(box(2000, 300), { fill: '#b9794a', name: 'table' }), { position: [960, 1050] }),
      layer(ada, { position: [700, 1380], anchor: ada.ground }),
      layer(cut(bubble, { fill: '#fffdf7', name: 'bubble' }), { position: [1400, 330], start: 0.3 }),
      layer(text(saying, { size: 40, font, fill: '#1c1917', maxWidth: 600, align: 'center', lineHeight: 1.3 }), { position: [1400, 315], start: 0.3 }),
      layer(audio(join(import.meta.dirname, 'assets/speech.m4a')), { duration: 4.75 }),
      caption('lipsync(words): the mouth takes its shapes from when each word is spoken')
    ]
  });
}

// 3. The street again, cut from other paper: only the style changes.
export const restyled = (): Composition => composition({
  size: SIZE, fps: FPS,
  layers: [sequence((['sticker', 'collage', 'felt', 'storybook', 'silhouette', 'flat'] as const).map(style =>
    layer(composition({
      size: SIZE, fps: FPS, duration: 8,
      layers: [street({ style, words: '' }), layer(text(`style: '${style}'`, { size: 46, font, fill: '#f8fafc', background: { fill: 'rgba(15, 23, 42, 0.86)' } }), { position: [960, 1000] })]
    }), { trim: 3.4, duration: 2.3 })))]
});

// 4. A rig of one's own: a heron for a shadow theatre. Parts pinned to parts, each turning about its own joint.
export function heron(): Composition {
  const style = 'silhouette';
  const bird = puppet({
    body: {
      at: [0, -330], shape: oval(270, 130), rotate: -10,
      parts: {
        tail: { behind: true, at: [-115, 5], shape: polygon([[0, -22], [-150, -6], [-120, 14], [-165, 34], [-110, 40], [0, 28]]) },
        legL: { behind: true, at: [-25, 40], rotate: 30, shape: limb(125, 22, 14), parts: { shinL: { at: [0, 125], rotate: -32, shape: limb(150, 13, 10), parts: { footL: { at: [0, 150], shape: polygon([[-8, -4], [70, 6], [70, 12], [-26, 12]]) } } } } },
        legR: { behind: true, at: [35, 45], rotate: 30, shape: limb(125, 22, 14), parts: { shinR: { at: [0, 125], rotate: -32, shape: limb(150, 13, 10), parts: { footR: { at: [0, 150], shape: polygon([[-8, -4], [70, 6], [70, 12], [-26, 12]]) } } } } },
        neck: {
          behind: true, at: [95, -25], rotate: -138, shape: limb(160, 40, 26),
          parts: {
            throat: {
              at: [0, 160], rotate: -52, shape: limb(125, 26, 22),
              parts: {
                head: {
                  at: [0, 125], rotate: 200, shape: oval(78, 54),
                  // (light through a hole: the eye keeps its own color in a silhouette)
                  cuts: [{ shape: oval(15), fill: '#fff1c2', at: [12, -6], style: { ink: undefined } }, { shape: polygon([[-22, -18], [-76, 6], [-72, 14], [-28, 4]]), fill: '#000' }],
                  parts: { beak: { at: [30, 2], looks: { shut: polygon([[0, -10], [150, 2], [0, 12]]), open: [polygon([[0, -10], [148, -16], [0, 0]]), polygon([[0, 2], [140, 20], [0, 12]])] } } }
                }
              }
            }
          }
        },
        wing: { at: [20, -12], pivot: [70, 0], shape: union(oval(210, 86), polygon([[-80, -20], [-170, 20], [-70, 36]])) }
      }
    }
  }, {
    style, name: 'heron',
    pose: time => {
      // a slow stalk: each leg lifts, folds and reaches as the other carries the bird
      const stride = (phase: number) => { const s = Math.sin((time * 0.5 + phase) * Math.PI * 2), lift = Math.max(0, Math.cos((time * 0.5 + phase) * Math.PI * 2)); return { thigh: 20 * s - 8 * lift, shin: -34 * lift, foot: 22 * lift }; };
      const left = stride(0), right = stride(0.5), nod = Math.sin(time * Math.PI * 2 * 0.5), calling = time > 4.2 && time < 5.4;
      const pose: Pose = {
        body: { move: [0, Math.abs(nod) * 6], rotate: nod * 1.5 },
        legL: { rotate: left.thigh }, shinL: { rotate: left.shin }, footL: { rotate: left.foot },
        legR: { rotate: right.thigh }, shinR: { rotate: right.shin }, footR: { rotate: right.foot },
        neck: { rotate: nod * 7 + (calling ? -14 : 0) }, throat: { rotate: -nod * 9 + (calling ? 10 : 0) }, head: { rotate: nod * 3 + (calling ? -18 : 0) },
        beak: { look: calling && Math.floor(time * 6) % 2 === 0 ? 'open' : 'shut' },
        wing: { rotate: calling ? -26 + Math.sin(time * 14) * 10 : nod * 2 }, tail: { rotate: -nod * 5 }
      };
      return pose;
    }
  });
  const reed = (x: number, height: number, phase: number) =>
    layer(puppet({ stem: { shape: polygon([[-7, 0], [0, -height], [7, 0]]), parts: { head: { at: [0, -height * 0.86], shape: oval(20, 74) } } } }, { style, name: `reed${x}`, pose: swing('stem', { rotate: 3, period: 3.2, phase }) }), { position: [x, 930], anchor: [0.5, 1] });
  return composition({
    size: SIZE, fps: FPS, duration: 7.5,
    layers: [
      solid(skyOf(style)),
      layer(cut(oval(260), { fill: '#fff6d6', style: 'flat', name: 'moon' }), { position: [1380, 300], opacity: 0.85 }),
      layer(cut(hill(1600, 200, 0.3), { style, name: 'bank' }), { position: [300, 960], anchor: [0.5, 1] }),
      reed(180, 360, 0), reed(240, 280, 0.3), reed(330, 420, 0.6), reed(1620, 330, 0.2), reed(1700, 440, 0.5), reed(1790, 300, 0.8),
      layer(bird, { position: held(time => [520 + time * 95, 925] as Vec2), anchor: bird.ground }),
      layer(cut(box(2000, 200), { style, name: 'shore' }), { position: [960, 1020] }),
      caption('any rig: parts pinned to parts, each with its pivot, its looks and its place in the pile')
    ]
  });
}

export default composition({
  size: SIZE, fps: FPS,
  layers: [sequence([
    layer(street()), crossfade({ duration: 0.4 }),
    layer(speech()), crossfade({ duration: 0.4 }),
    layer(restyled()), crossfade({ duration: 0.4 }),
    layer(heron())
  ])]
});
