// A character, made to order: a head, a body, two arms and two legs, with a face whose eyes blink and whose mouth
// has the shapes speech needs. It is a puppet like any other (its parts can be given to puppet() and changed), and
// its parts have the names the motions expect.
import { mixColor, TenvideoError, type Vec2 } from '@tensorworks-net/tenvideo';
import { puppet, type CutSpec, type PartSpec, type Pose, type PuppetOptions, type PuppetSource } from './puppet.ts';
import { box, crescent, dome, flip, grow, limb, move, oval, polygon, ring, spikes, trapezoid, turn, union, within } from './shapes.ts';

export type HeadShape = 'round' | 'oval' | 'square' | 'bean' | 'wide';
export type HairStyle = 'none' | 'short' | 'bob' | 'long' | 'spiky' | 'bun' | 'curly' | 'mohawk';
export type HatKind = 'none' | 'beanie' | 'cap' | 'top' | 'party' | 'bowler';
export type EyeKind = 'dots' | 'ovals' | 'round';
export type NoseKind = 'none' | 'dot' | 'button' | 'pointy';
export type BodyKind = 'coat' | 'shirt' | 'dress' | 'round';

export interface CharacterLook {
  height?: number;                 // from the ground to about the top of the head, in units. Default 300
  build?: number;                  // how wide the body is against the usual. Default 1
  skin?: string;
  head?: HeadShape;                // Default 'round'
  headSize?: number;               // against the usual. Default 1
  hair?: HairStyle;                // Default 'short'
  hairColor?: string;
  hat?: HatKind;                   // Default 'none'
  hatColor?: string;
  hatBand?: string;
  eyes?: EyeKind;                  // Default 'ovals'
  brows?: boolean;                 // Default true
  nose?: NoseKind;                 // Default 'button'
  beard?: boolean;
  glasses?: boolean | string;      // true, or a color
  body?: BodyKind;                 // Default 'coat'
  top?: string;                    // the color of what it wears
  trim?: string;                   // buttons and a scarf
  buttons?: number;                // Default 3 on a coat, else 0
  scarf?: boolean;
  sleeves?: string;                // Default: the top's color
  hands?: string;                  // Default: the skin's (another color: mittens)
  legs?: string;
  shoes?: string;
}

const one = <T extends string>(who: string, value: T, known: readonly T[]): T => {
  if (!known.includes(value)) throw new TenvideoError(`character: ${who} is ${JSON.stringify(value)}; it can be ${known.join(', ')}`);
  return value;
};

// The parts of a character, to give to puppet(), or to change first. Names: body, legL, legR, shoeL, shoeR, armL,
// armR, handL, handR, head, hairBack, hair, hat, eyeL, eyeR, pupilL, pupilR, browL, browR, nose, mouth, beard,
// glasses, scarf (those it has).
export function characterParts(look: CharacterLook = {}): Record<string, PartSpec> {
  const {
    build = 1, skin = '#e9b995', headSize: hs = 1, hairColor = '#3b2a20', hatColor = '#dc2626', brows = true, beard = false, glasses = false,
    top = '#3b82f6', trim = '#fde68a', scarf = false, legs = '#334155', shoes = '#1f2937'
  } = look;
  const headKind = one('head', look.head ?? 'round', ['round', 'oval', 'square', 'bean', 'wide']);
  const hair = one('hair', look.hair ?? 'short', ['none', 'short', 'bob', 'long', 'spiky', 'bun', 'curly', 'mohawk']);
  const hat = one('hat', look.hat ?? 'none', ['none', 'beanie', 'cap', 'top', 'party', 'bowler']);
  const eyes = one('eyes', look.eyes ?? 'ovals', ['dots', 'ovals', 'round']);
  const nose = one('nose', look.nose ?? 'button', ['none', 'dot', 'button', 'pointy']);
  const bodyKind = one('body', look.body ?? 'coat', ['coat', 'shirt', 'dress', 'round']);
  if (!(build > 0) || !(hs > 0)) throw new TenvideoError(`character: build is ${build} and headSize ${hs}; give numbers above 0`);
  const sleeves = look.sleeves ?? top, hands = look.hands ?? skin, buttons = look.buttons ?? (bodyKind === 'coat' ? 3 : 0);
  const dark = '#1c1917', shade = mixColor(skin, '#5b2a17', 0.3);

  // ---- the body: the ground is y = 0, and up is negative ----
  const hip = -96, shoulder = -196;
  const [bodyShape, shoulderWidth] = ((): [string, number] => {
    if (bodyKind === 'shirt') return [move(box(86 * build, 106, 16), 0, -143), 86 * build];
    if (bodyKind === 'dress') return [move(trapezoid(70 * build, 144 * build, 132, 14), 0, -130), 74 * build];
    if (bodyKind === 'round') return [move(oval(126 * build, 120), 0, -138), 96 * build];
    return [move(trapezoid(78 * build, 106 * build, 114, 14), 0, -139), 80 * build];
  })();
  const bodyCuts: CutSpec[] = [{ shape: bodyShape, fill: top }];
  for (let i = 0; i < buttons; i++) bodyCuts.push({ shape: oval(10), fill: trim, at: [0, shoulder + 26 + i * 26] });
  const leg = (side: -1 | 1): PartSpec => ({
    behind: true, at: [side * 19 * build, hip], shape: limb(82, 26, 24), fill: legs,
    parts: { [side < 0 ? 'shoeL' : 'shoeR']: { at: [side * 5, 96], shape: dome(44, 21), fill: shoes } }
  });
  const arm = (side: -1 | 1): PartSpec => ({
    at: [side * (shoulderWidth / 2 - 7), shoulder + 13], rotate: -side * 10, shape: limb(80, 24, 20), fill: sleeves,
    parts: { [side < 0 ? 'handL' : 'handR']: { at: [0, 84], shape: oval(27), fill: hands } }
  });

  // ---- the head, about its chin ----
  const [hw, hh] = (({ round: [118, 112], oval: [100, 124], square: [112, 108], bean: [120, 114], wide: [138, 104] } as const)[headKind]).map(v => v * hs);
  const center: Vec2 = [0, -hh / 2 + 6];
  const about = (shape: string, x = 0, y = 0) => move(shape, center[0] + x * hs, center[1] + y * hs);
  const headShape = about(headKind === 'square' ? box(hw, hh, 26 * hs) : headKind === 'bean' ? trapezoid(hw * 0.8, hw, hh, 42 * hs) : oval(hw, hh));
  // (a little larger than the head, for what sits on it)
  const over = about(grow(move(headShape, -center[0], -center[1]), 1.07));
  const capTo = (depth: number) => within(over, about(box(hw * 1.5, hh), 0, (-hh / 2 - hh / 2 + depth * hh) / hs));

  const face: Record<string, PartSpec> = {};
  const back: CutSpec[] = [], front: CutSpec[] = [];
  if (hair === 'short' || hair === 'bun') front.push({ shape: capTo(0.3), fill: hairColor });
  if (hair === 'bun') back.push({ shape: about(oval(hw * 0.4), 0, (-hh * 0.5 - hw * 0.08) / hs), fill: hairColor });
  if (hair === 'bob' || hair === 'long') {
    const length = hair === 'bob' ? 1.06 : 1.55;
    back.push({ shape: about(box(hw * 1.17, hh * length, hw * 0.4), 0, (hh * (length - 1) * 0.5 + hh * 0.02) / hs), fill: hairColor });
    front.push({ shape: capTo(0.24), fill: hairColor });
  }
  if (hair === 'spiky') front.push({ shape: about(spikes(hw * 0.92, hh * 0.36, 7, hh * 0.17), 0, (-hh * 0.27) / hs), fill: hairColor });
  if (hair === 'mohawk') front.push({ shape: about(spikes(hw * 0.28, hh * 0.4, 3, hh * 0.24), 0, (-hh * 0.4) / hs), fill: hairColor });
  if (hair === 'curly') {
    const curls = Array.from({ length: 9 }, (_, i) => { const a = Math.PI * (1.02 + (0.96 * i) / 8); return about(oval(hw * 0.3), (Math.cos(a) * hw * 0.47) / hs, (Math.sin(a) * hh * 0.47) / hs); });
    front.push({ shape: union(...curls), fill: hairColor });
  }
  if (back.length) face.hairBack = { behind: true, cuts: back };

  if (beard) face.beard = { shape: within(headShape, about(box(hw * 1.5, hh), 0, (hh * 0.5 + hh * 0.12) / hs)), fill: hairColor };
  if (nose !== 'none') face.nose = {
    at: [center[0], center[1] + 9 * hs], fill: shade,
    shape: nose === 'dot' ? oval(7 * hs) : nose === 'button' ? oval(17 * hs, 13 * hs) : polygon([[0, -11 * hs], [9 * hs, 8 * hs], [-4 * hs, 8 * hs]])
  };
  const mouthColor = '#3b1420', tongue = '#e2687a', lips = (shape: string, x = 0, y = 0): CutSpec => ({ shape: grow(shape, hs), fill: mouthColor, at: [x * hs, y * hs], style: { shadow: false } });
  const inside = (shape: string, other: string, fill: string): CutSpec => ({ shape: grow(within(shape, other), hs), fill, style: { shadow: false } });
  const wide = box(30, 20, 9), open = oval(20, 16), grin = flip(dome(32, 17), 'y');
  face.mouth = {
    at: [center[0], center[1] + 31 * hs],
    looks: {
      closed: lips(box(22, 3.6, 1.8)),
      small: lips(oval(12, 7)),
      open: [lips(open), inside(open, move(oval(15, 10), 0, 8), tongue)],
      wide: [lips(wide), inside(wide, move(box(40, 6), 0, -8.5), '#ffffff'), inside(wide, move(oval(18, 10), 0, 10), tongue)],
      o: lips(oval(13, 17)),
      smile: lips(crescent(30, 9, 4.6), 0, -4),
      grin: [lips(grin, 0, -6), { ...inside(grin, move(box(40, 6), 0, 2), '#ffffff'), at: [0, -6 * hs] }],
      frown: lips(flip(crescent(28, 8, 4.6), 'y'), 0, 4)
    }
  };
  const eye = (side: -1 | 1): PartSpec => {
    // (in a silhouette the whites of the eyes are holes the light comes through)
    const white = (shape: string): CutSpec => ({ shape: grow(shape, hs), fill: '#ffffff', style: { shadow: false, ink: undefined } });
    const line = (shape: string): CutSpec => ({ shape: grow(shape, hs), fill: dark, style: { shadow: false } });
    const openEye = eyes === 'ovals' ? [white(oval(27, 33))] : eyes === 'round' ? [white(oval(31))] : [];
    const wideEye = eyes === 'ovals' ? [white(oval(31, 38))] : eyes === 'round' ? [white(oval(36))] : [];
    return {
      at: [center[0] + side * (eyes === 'dots' ? 20 : 21) * hs, center[1] - 7 * hs],
      looks: { open: openEye, wide: wideEye, shut: line(box(eyes === 'dots' ? 16 : 24, 3.6, 1.8)), happy: line(flip(crescent(22, 7, 3.8), 'y')) },
      parts: { [side < 0 ? 'pupilL' : 'pupilR']: { at: [0, eyes === 'ovals' ? 2 * hs : 0], shape: oval((eyes === 'dots' ? 13 : eyes === 'round' ? 12 : 11) * hs), fill: dark, cuts: [] } }
    };
  };
  face.eyeL = eye(-1);
  face.eyeR = eye(1);
  if (brows) for (const side of [-1, 1] as const) {
    face[side < 0 ? 'browL' : 'browR'] = { at: [center[0] + side * 21 * hs, center[1] - (eyes === 'dots' ? 24 : 32) * hs], shape: box(22 * hs, 5 * hs, 2.5 * hs), fill: mixColor(hairColor, dark, 0.35) };
  }
  if (glasses) {
    const rim = typeof glasses === 'string' ? glasses : '#1f2937', y = center[1] - 6 * hs;
    face.glasses = { cuts: [
      { shape: ring(20 * hs, 16.5 * hs), fill: rim, at: [center[0] - 21 * hs, y] }, { shape: ring(20 * hs, 16.5 * hs), fill: rim, at: [center[0] + 21 * hs, y] },
      { shape: box(8 * hs, 3.5 * hs), fill: rim, at: [center[0], y - 2 * hs] }
    ] };
  }
  if (front.length) face.hair = { cuts: front };
  if (hat !== 'none') {
    const band = look.hatBand ?? mixColor(hatColor, '#ffffff', 0.45), cuts: CutSpec[] = [];
    if (hat === 'beanie') cuts.push({ shape: about(dome(hw * 1.07, hh * 0.52), 0, (-hh * 0.2) / hs), fill: hatColor }, { shape: about(box(hw * 1.1, hh * 0.15, hh * 0.07), 0, (-hh * 0.2) / hs), fill: band });
    if (hat === 'cap') cuts.push({ shape: about(box(hw * 0.62, hh * 0.09, hh * 0.045), (hw * 0.5) / hs, (-hh * 0.24) / hs), fill: band }, { shape: about(dome(hw * 1.03, hh * 0.42), 0, (-hh * 0.22) / hs), fill: hatColor });
    if (hat === 'top') cuts.push(
      { shape: about(box(hw * 0.72, hh * 0.56, 4), 0, (-hh * 0.66) / hs), fill: hatColor }, { shape: about(box(hw * 0.72, hh * 0.1), 0, (-hh * 0.45) / hs), fill: band },
      { shape: about(box(hw * 1.2, hh * 0.09, hh * 0.045), 0, (-hh * 0.37) / hs), fill: hatColor }
    );
    if (hat === 'bowler') cuts.push({ shape: about(dome(hw * 0.84, hh * 0.44), 0, (-hh * 0.36) / hs), fill: hatColor }, { shape: about(box(hw * 1.24, hh * 0.08, hh * 0.04), 0, (-hh * 0.35) / hs), fill: hatColor });
    if (hat === 'party') {
      const cone = turn(polygon([[0, -hh * 0.62], [hw * 0.27, 0], [-hw * 0.27, 0]]), 12);
      cuts.push({ shape: about(cone, (hw * 0.12) / hs, (-hh * 0.4) / hs), fill: hatColor }, { shape: about(turn(move(oval(hw * 0.16), 0, -hh * 0.62), 12), (hw * 0.12) / hs, (-hh * 0.4) / hs), fill: band });
    }
    face.hat = { cuts };
  }

  const parts: Record<string, PartSpec> = { legL: leg(-1), legR: leg(1), armL: arm(-1), armR: arm(1) };
  parts.head = { at: [0, shoulder + 8], shape: headShape, fill: skin, parts: face };
  if (scarf) parts.scarf = { cuts: [{ shape: box(shoulderWidth * 0.86, 20, 10), fill: trim, at: [0, shoulder + 6] }, { shape: limb(40, 18, 20), fill: trim, at: [shoulderWidth * 0.2, shoulder + 8], rotate: -8 }] };
  return { body: { at: [0, hip], pivot: [0, hip], cuts: bodyCuts, parts } };
}

// A character as a puppet. `height` is how tall it stands in units; the rest of its look is in CharacterLook.
export function character(look: CharacterLook = {}, options: PuppetOptions = {}): PuppetSource {
  const height = look.height ?? 300;
  if (!(height > 0)) throw new TenvideoError(`character: height is ${height}; give how tall it stands in units`);
  return puppet(characterParts(look), { scale: height / 300, ...options });
}

// Faces a character can pull: each is a pose, to add to the rest
export const moods = {
  happy: { mouth: { look: 'smile' }, browL: { move: [0, -3] }, browR: { move: [0, -3] } },
  delighted: { mouth: { look: 'grin' }, eyeL: { look: 'happy' }, eyeR: { look: 'happy' }, pupilL: { hide: true }, pupilR: { hide: true }, browL: { move: [0, -4] }, browR: { move: [0, -4] } },
  sad: { mouth: { look: 'frown' }, browL: { rotate: -16 }, browR: { rotate: 16 } },
  angry: { mouth: { look: 'frown' }, browL: { rotate: 18, move: [0, 4] }, browR: { rotate: -18, move: [0, 4] } },
  surprised: { mouth: { look: 'o' }, eyeL: { look: 'wide' }, eyeR: { look: 'wide' }, browL: { move: [0, -7] }, browR: { move: [0, -7] } },
  asleep: { mouth: { look: 'small' }, eyeL: { look: 'shut' }, eyeR: { look: 'shut' }, pupilL: { hide: true }, pupilR: { hide: true } }
} satisfies Record<string, Pose>;
