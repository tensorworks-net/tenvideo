// A 3D scene as a source: objects, lights and a camera, drawn by three.js and handed to Tenvideo as a picture
// like any other, to be placed, timed, masked, blended and filtered.
//
//   import { box, orbit, scene, sun, text3d } from '@tensorworks-net/tenvideo-3d';
//
//   layer(scene({
//     objects: [box({ size: 1, material: { color: '#e11d48' }, rotation: t => [0, t * 40, 0] }), floor({ y: -0.5 })],
//     lights: [sun({ direction: [3, 6, 4] })],
//     camera: orbit({ distance: 5, azimuth: t => t * 20 })
//   }))
//
// The scene is described here, in Node, as plain values; any of them that moves is a function of time. Each frame
// the values are worked out and sent to the engine (engine.ts), which sets its three.js scene to them and draws:
// so a frame depends on nothing but its time, and frames can be drawn in any order.
//
// Units are the scene's own (think of them as metres); y is up, x to the right, and the camera by default looks
// along −z. Angles are in degrees.
import { existsSync } from 'node:fs';
import { extname, resolve as resolvePath } from 'node:path';
import {
  TenvideoError, ImageData, isSource, resolve, toSize,
  type Animatable, type AnimationInfo, type Path, type PrepareContext, type Size, type SizeLike, type Source, type Vec2
} from '@tensorworks-net/tenvideo';
import { keeper, useRunner, type Runner } from './runner.ts';
import { pathShapes, textShapes, type PathShapeOptions, type Shape, type TextShapeOptions } from './shapes.ts';
import type { ModelInfo, V3, WireGeometry, WireLight, WireLightState, WireMaterial, WireNode, WireNodeState, WireScene, WireState, WireTexture } from './wire.ts';

export type Vec3 = readonly [x: number, y: number, z: number];
const v3 = (value: Vec3 | number): V3 => (typeof value === 'number' ? [value, value, value] : [value[0], value[1], value[2]]);
const rad = Math.PI / 180;

// ---- materials --------------------------------------------------------------------------------------------------------
export interface TextureOptions {
  file?: string;             // a picture: a path, or an address the page may load from
  source?: Source;           // …or anything Tenvideo draws (a recording, a group of layers, a video): drawn each frame
  // How many times it repeats across the surface. Default: once
  repeat?: readonly [number, number];
  size?: SizeLike;           // for a source: the pixels it is drawn into. Default: its own size (1024 × 1024 if it has none)
  still?: boolean;           // for a source: draw it once, not every frame. Default: true for an image
}
export type TextureLike = string | Source | TextureOptions;

const VALUES = [
  'color', 'opacity', 'roughness', 'metalness', 'emissive', 'emissiveIntensity', 'envMapIntensity', 'bumpScale', 'aoMapIntensity',
  'clearcoat', 'clearcoatRoughness', 'transmission', 'thickness', 'ior', 'sheen', 'sheenColor', 'sheenRoughness', 'iridescence', 'specularIntensity', 'specularColor',
  'attenuationColor', 'attenuationDistance', 'dispersion'
] as const;
const PHYSICAL = new Set<string>(VALUES.slice(VALUES.indexOf('clearcoat')));
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap', 'bumpMap'] as const;

// What a surface is made of. The numbers are three.js's own (its MeshStandardMaterial and MeshPhysicalMaterial),
// and any of them can be a function of time.
export interface MaterialOptions {
  // 'standard': lit, rough to shiny, metal or not. 'physical': that, with a clear coat, glass, cloth's sheen (it is
  // chosen by itself when one of those is asked for). 'unlit': its colour or picture as it is, whatever the light.
  // 'shadow': nothing but the shadows that fall on it. 'normal': the colours of its directions, for looking at shapes
  kind?: 'standard' | 'physical' | 'unlit' | 'shadow' | 'normal';
  color?: Animatable<string>;              // Default '#ffffff'
  opacity?: Animatable<number>;            // Default 1
  roughness?: Animatable<number>;          // 0 a mirror, 1 chalk. Default 1
  metalness?: Animatable<number>;          // 0 or 1, rarely between. Default 0
  emissive?: Animatable<string>;           // the colour of its own light. Default black: none
  emissiveIntensity?: Animatable<number>;  // Default 1
  envMapIntensity?: Animatable<number>;    // how much of the surroundings it reflects. Default 1
  clearcoat?: Animatable<number>;          // a lacquer over it, 0 to 1
  clearcoatRoughness?: Animatable<number>;
  transmission?: Animatable<number>;       // 1: light goes through it (glass, water)
  thickness?: Animatable<number>;          // …through this much of it, in units: what bends the picture behind
  ior?: Animatable<number>;                // how much it bends light. Glass 1.5, water 1.33, diamond 2.4. Default 1.5
  attenuationColor?: Animatable<string>;   // what colour the light is after going through `attenuationDistance` of it
  attenuationDistance?: Animatable<number>;
  dispersion?: Animatable<number>;
  sheen?: Animatable<number>;              // cloth's soft edge light, 0 to 1
  sheenColor?: Animatable<string>;
  sheenRoughness?: Animatable<number>;
  iridescence?: Animatable<number>;        // a soap film's colours, 0 to 1
  specularIntensity?: Animatable<number>;
  specularColor?: Animatable<string>;
  bumpScale?: Animatable<number>;
  aoMapIntensity?: Animatable<number>;
  // Pictures over the surface: its colour, its bumps (a normal map, or a height map as bumpMap), where it is rough,
  // metal, lit by itself, see-through (alphaMap), in its own shade (aoMap)
  map?: TextureLike;
  normalMap?: TextureLike;
  roughnessMap?: TextureLike;
  metalnessMap?: TextureLike;
  emissiveMap?: TextureLike;
  alphaMap?: TextureLike;
  aoMap?: TextureLike;
  bumpMap?: TextureLike;
  side?: 'front' | 'back' | 'double';      // which faces are drawn. Default 'front'; a plane, 'double'
  flat?: boolean;                          // every face its own shade, the edges between them showing. Default false
  wireframe?: boolean;
  transparent?: boolean;                   // its picture's alpha shows what is behind. Default: only when opacity is below 1
}
// A material to use more than once, or to make others from: material(gold(), { roughness: 0.5 })
export const material = (...parts: MaterialOptions[]): MaterialOptions => Object.assign({}, ...parts);

// Some to start from. Each takes what to change: metal({ color: '#b87333' })
export const matte = (changes: MaterialOptions = {}): MaterialOptions => ({ color: '#d9dce1', roughness: 0.9, metalness: 0, ...changes });
export const plastic = (changes: MaterialOptions = {}): MaterialOptions => ({ color: '#2563eb', roughness: 0.32, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.18, ...changes });
export const metal = (changes: MaterialOptions = {}): MaterialOptions => ({ color: '#c9ccd1', roughness: 0.28, metalness: 1, ...changes });
export const chrome = (changes: MaterialOptions = {}): MaterialOptions => ({ color: '#ffffff', roughness: 0.03, metalness: 1, ...changes });
export const gold = (changes: MaterialOptions = {}): MaterialOptions => ({ color: '#ffc45a', roughness: 0.2, metalness: 1, ...changes });
export const glass = (changes: MaterialOptions = {}): MaterialOptions => ({ color: '#ffffff', roughness: 0.03, metalness: 0, transmission: 1, thickness: 0.6, ior: 1.5, ...changes });
export const rubber = (changes: MaterialOptions = {}): MaterialOptions => ({ color: '#1f2937', roughness: 0.96, metalness: 0, ...changes });
export const glowing = (color = '#ffffff', intensity: Animatable<number> = 2, changes: MaterialOptions = {}): MaterialOptions => ({ color: '#000000', emissive: color, emissiveIntensity: intensity, roughness: 1, ...changes });

// ---- objects ----------------------------------------------------------------------------------------------------------
export interface ObjectOptions {
  name?: string;
  position?: Animatable<Vec3>;             // Default [0, 0, 0]
  rotation?: Animatable<Vec3>;             // degrees about x, y and z, applied in that order. Default [0, 0, 0]
  scale?: Animatable<number | Vec3>;       // Default 1
  visible?: Animatable<boolean>;
  opacity?: Animatable<number>;            // of it and everything in it. Default 1
  castShadow?: boolean;                    // Default true
  receiveShadow?: boolean;                 // Default true
}
export interface ShapeOptions extends ObjectOptions { material?: MaterialOptions }
export interface Mesh { readonly kind: 'mesh'; geometry: WireGeometry | (() => WireGeometry); material: MaterialOptions; options: ObjectOptions }
export interface Group3D { readonly kind: 'group'; children: readonly SceneObject[]; options: ObjectOptions }

export interface ClipOptions {
  clip?: string | number;                  // which of the model's animations, by name or number. Default: its first
  // Where in the clip it is, in seconds. Default: the scene's time × speed + offset
  time?: Animatable<number>;
  speed?: number;                          // Default 1
  offset?: number;                         // seconds. Default 0
  loop?: boolean;                          // Default true. false: it stays on its last pose
  weight?: Animatable<number>;             // how much of it, 0 to 1, for going from one clip to another. Default 1
}
export interface ModelOptions extends ObjectOptions {
  // Its kind: 'gltf', 'glb', 'obj', 'stl', 'ply', 'fbx'. Default: by the file's ending
  format?: string;
  fit?: number;                            // make its longest side this many units, its middle at its position
  center?: boolean;                        // put its middle at its position, at its own size
  ground?: boolean;                        // with fit or center: stand it on its position (its lowest point there) instead
  // Which of its animations play. Default: its first, if it has any. false: none (the pose it was made in)
  animation?: false | string | number | ClipOptions | readonly ClipOptions[];
  // Materials of its own to replace, by the material's name or the mesh's (modelInfo() lists them)
  materials?: Record<string, MaterialOptions>;
}
export interface Model { readonly kind: 'model'; file: string; options: ModelOptions; info?: ModelInfo }

export interface CustomOptions extends ObjectOptions {
  // values handed to the module's update() each frame; any can be a function of time
  props?: Record<string, Animatable<unknown>>;
}
export interface Custom { readonly kind: 'custom'; file: string; options: CustomOptions }
export type SceneObject = Mesh | Group3D | Model | Custom;

const mesh = (geometry: Mesh['geometry'], { material: made = {}, ...options }: ShapeOptions): Mesh => ({ kind: 'mesh', geometry, material: made, options });

export interface BoxOptions extends ShapeOptions { size?: number | Vec3; radius?: number }
// A box: `size` its width, height and depth (or one number for a cube), `radius` rounding its edges
export const box = ({ size = 1, radius = 0, ...rest }: BoxOptions = {}): Mesh => mesh({ kind: 'box', size: v3(size), radius }, rest);

export interface SphereOptions extends ShapeOptions { radius?: number; segments?: number }
export const sphere = ({ radius = 0.5, segments = 64, ...rest }: SphereOptions = {}): Mesh => mesh({ kind: 'sphere', radius, segments }, rest);

export interface CylinderOptions extends ShapeOptions { radius?: number; top?: number; bottom?: number; height?: number; segments?: number; open?: boolean }
// A cylinder standing on its end: `top` and `bottom` radii of their own make a cone or a part of one
export const cylinder = ({ radius = 0.5, top = radius, bottom = radius, height = 1, segments = 64, open = false, ...rest }: CylinderOptions = {}): Mesh =>
  mesh({ kind: 'cylinder', top, bottom, height, segments, open }, rest);
export const cone = ({ radius = 0.5, ...rest }: Omit<CylinderOptions, 'top' | 'bottom'> = {}): Mesh => cylinder({ top: 0, bottom: radius, ...rest });

export interface TorusOptions extends ShapeOptions { radius?: number; tube?: number; segments?: number }
// A ring, facing the camera: `tube` is how thick
export const torus = ({ radius = 0.5, tube = 0.18, segments = 96, ...rest }: TorusOptions = {}): Mesh => mesh({ kind: 'torus', radius, tube, segments }, rest);

export interface PlaneOptions extends ShapeOptions { size?: number | readonly [number, number] }
// A flat sheet facing the camera (+z), for pictures: plane({ size: [3.2, 1.8], material: { kind: 'unlit', map: recording } })
export const plane = ({ size = 1, material: made, ...rest }: PlaneOptions = {}): Mesh =>
  mesh({ kind: 'plane', size: typeof size === 'number' ? [size, size] : [size[0], size[1]] }, { ...rest, material: { side: 'double', ...made } });

export interface FloorOptions extends Omit<ShapeOptions, 'rotation' | 'position'> {
  size?: number;           // Default 60
  y?: number;              // how high it lies. Default 0
  // Only the shadows that fall on it, this dark (0 to 1), and nothing of itself: what lets a scene with no
  // background stand on whatever layer is beneath it. true: 0.35
  shadow?: boolean | Animatable<number>;
}
// The ground: a sheet lying flat that shadows fall on
export function floor({ size = 60, y = 0, shadow, material: made, ...rest }: FloorOptions = {}): Mesh {
  const catcher: MaterialOptions | undefined = shadow === undefined || shadow === false ? undefined : { kind: 'shadow', opacity: shadow === true ? 0.35 : shadow };
  return mesh({ kind: 'plane', size: [size, size] }, { castShadow: false, ...rest, position: [0, y, 0], rotation: [-90, 0, 0], material: catcher ?? { color: '#d8dbe1', roughness: 0.9, ...made } });
}

export interface ExtrudeOptions extends ShapeOptions, PathShapeOptions {
  depth?: number;          // front to back, in units. Default 0.2
  bevel?: number;          // how much of its edges is cut off at a slant, in units. Default 0
  bevelSegments?: number;  // 1 a flat cut, more a round one. Default 3
  smooth?: number;         // edges that turn less than this many degrees are shaded as one curve. Default 30
}
// A flat shape given depth: an SVG path, a Path2D, or shapes as points (y up, in units). A path is fitted to
// `size` units across with its middle at the origin; its inner outlines are holes.
export function extrude(shape: string | Path | readonly Shape[], { depth = 0.2, bevel = 0, bevelSegments = 3, smooth = 30, size, detail, ...rest }: ExtrudeOptions = {}): Mesh {
  const shapes = () => (typeof shape === 'string' || !Array.isArray(shape) ? pathShapes(shape as string | Path, { size, detail }) : (shape as readonly Shape[]));
  return mesh(() => extruded(shapes(), depth, bevel, bevelSegments, smooth), rest);
}
const extruded = (shapes: readonly Shape[], depth: number, bevel: number, bevelSegments: number, smooth: number): WireGeometry =>
  ({ kind: 'extrude', shapes: shapes.map(one => ({ outer: one.outer.flat(), holes: one.holes.map(hole => hole.flat()) })), depth, bevel: Math.max(0, Math.min(bevel, depth / 2 - 1e-6)), bevelSegments, smooth });

export interface Text3DOptions extends ShapeOptions, TextShapeOptions {
  depth?: number;          // front to back, in units. Default: a fifth of `size`
  bevel?: number;          // Default: a hundredth of `size`
  bevelSegments?: number;
  smooth?: number;
}
// Words with depth, in any font Tenvideo's own text can use
export function text3d(text: string, { depth, bevel, bevelSegments = 3, smooth = 30, font, weight, italic, size = 1, letterSpacing, lineHeight, align, valign, detail, ...rest }: Text3DOptions = {}): Mesh {
  return mesh(() => extruded(textShapes(text, { font, weight, italic, size, letterSpacing, lineHeight, align, valign, detail }), depth ?? size * 0.2, bevel ?? size * 0.01, bevelSegments, smooth), { name: text, ...rest });
}

// Several objects as one: moved, turned, scaled, faded and hidden together
export const group3d = (children: readonly SceneObject[], options: ObjectOptions = {}): Group3D => ({ kind: 'group', children, options });

// A model from a file: glTF (.gltf, .glb: the kind to prefer, with its materials, bones and animations), OBJ, STL,
// PLY or FBX. After the scene is prepared its `info` says what it holds.
export const model = (file: string, options: ModelOptions = {}): Model => ({ kind: 'model', file, options });

// Anything three.js can make, from a module of your own that runs in the page. It exports a function that is
// given { THREE, addon, renderer } and returns an object, or { object, update(props, time) }:
//
//   export default ({ THREE }) => {
//     const object = new THREE.Points(…);
//     return { object, update: ({ spread }, time) => { object.material.size = spread; } };
//   };
//
// update() must set the object from `props` and `time` alone: frames are not always drawn in order.
export const custom = (file: string, options: CustomOptions = {}): Custom => ({ kind: 'custom', file, options });

// ---- lights -----------------------------------------------------------------------------------------------------------
export interface ShadowOptions {
  size?: number;           // of the shadow's picture, in pixels a side: sharper and slower as it grows. Default 2048
  area?: number;           // for a sun: how far from its target its shadows reach, in units. Default 8
  radius?: number;         // how soft its edge is. Default 3
  bias?: number;           // Default −0.0005
  normalBias?: number;     // Default 0.03
}
interface LightCommon { color?: Animatable<string>; intensity?: Animatable<number> }
export interface AmbientOptions extends LightCommon {}
export interface HemisphereOptions { sky?: Animatable<string>; ground?: Animatable<string>; intensity?: Animatable<number> }
// (intensities are three.js's: a white surface facing a sun of intensity π is white; the default sun is 3)
export interface SunOptions extends LightCommon {
  direction?: Animatable<Vec3>;            // where it shines from, as seen from its target. Default [3, 6, 4]
  target?: Animatable<Vec3>;               // Default [0, 0, 0]
  shadow?: boolean | ShadowOptions;        // Default true
}
export interface PointOptions extends LightCommon {
  position?: Animatable<Vec3>;             // Default [0, 3, 0]
  distance?: Animatable<number>;           // how far it reaches. Default 0: as far as light does
  decay?: Animatable<number>;              // how fast it dims with distance. Default 2, as light does
  shadow?: boolean | ShadowOptions;        // Default false
}
export interface SpotOptions extends PointOptions {
  target?: Animatable<Vec3>;               // Default [0, 0, 0]
  angle?: Animatable<number>;              // from the middle of its cone to its edge, in degrees. Default 30
  penumbra?: Animatable<number>;           // how much of the cone's edge is soft, 0 to 1. Default 0.4
}
export type Light =
  | { readonly kind: 'ambient'; options: AmbientOptions }
  | { readonly kind: 'hemisphere'; options: HemisphereOptions }
  | { readonly kind: 'sun'; options: SunOptions }
  | { readonly kind: 'point'; options: PointOptions }
  | { readonly kind: 'spot'; options: SpotOptions };

// The same light from everywhere: lifts the shadows, shapes nothing
export const ambient = (options: AmbientOptions = {}): Light => ({ kind: 'ambient', options });
// Light from above of one colour and from below of another: a sky and the ground it lights
export const hemisphere = (options: HemisphereOptions = {}): Light => ({ kind: 'hemisphere', options });
// Light from far away, its rays side by side, as the sun's are: the one that casts the scene's shadows
export const sun = (options: SunOptions = {}): Light => ({ kind: 'sun', options });
// A lamp: light from one place in every direction. Its intensity is in candela: tens, not ones
export const point = (options: PointOptions = {}): Light => ({ kind: 'point', options });
// A lamp with a shade: a cone of light from one place towards another
export const spot = (options: SpotOptions = {}): Light => ({ kind: 'spot', options });

export interface ThreePointOptions {
  key?: number;            // the main light's intensity. Default 3
  fill?: number;           // the one that softens its shadows. Default 0.5
  rim?: number;            // the one from behind that draws the edge. Default 1
  color?: string;          // Default '#fff4e6'
  fillColor?: string;      // Default '#dbeafe'
  rimColor?: string;       // Default '#ffffff'
  turn?: number;           // the whole set turned about the subject, in degrees. Default 0: the key from the front right
  target?: Vec3;
  shadow?: boolean | ShadowOptions;
}
// A photographer's three lights round whatever is at `target`
export function threePoint({ key = 3, fill = 0.5, rim = 1, color = '#fff4e6', fillColor = '#dbeafe', rimColor = '#ffffff', turn = 0, target = [0, 0, 0], shadow = true }: ThreePointOptions = {}): Light[] {
  const from = (degrees: number, height: number): Vec3 => [Math.sin((degrees + turn) * rad) * 5, height, Math.cos((degrees + turn) * rad) * 5];
  return [
    sun({ color, intensity: key, direction: from(40, 5), target, shadow }),
    sun({ color: fillColor, intensity: fill, direction: from(-55, 2), target, shadow: false }),
    sun({ color: rimColor, intensity: rim, direction: from(170, 4), target, shadow: false })
  ];
}

// ---- cameras ----------------------------------------------------------------------------------------------------------
export interface CameraOptions {
  kind?: 'perspective' | 'orthographic';   // Default 'perspective'
  position?: Animatable<Vec3>;             // Default [0, 1.2, 6]
  target?: Animatable<Vec3>;               // what it looks at. Default [0, 0, 0]
  up?: Vec3;                               // Default [0, 1, 0]
  fov?: Animatable<number>;                // degrees, top to bottom: 20 a long lens, 35 an ordinary one, 60 a wide one. Default 35
  height?: Animatable<number>;             // for 'orthographic': how many units the picture is tall. Default 4
  near?: number;                           // nothing nearer than this is drawn. Default 0.05
  far?: number;                            // …or further than this. Default 500
}
export interface OrbitOptions extends Omit<CameraOptions, 'position'> {
  distance?: Animatable<number>;           // from the target. Default 6
  azimuth?: Animatable<number>;            // degrees round it: 0 in front (+z), 90 to its right (+x). Default 0
  elevation?: Animatable<number>;          // degrees above its level. Default 15
}
// A camera on a sphere round its target: orbit({ azimuth: t => t * 20 }) goes round it
export function orbit({ distance = 6, azimuth = 0, elevation = 15, target = [0, 0, 0], ...rest }: OrbitOptions = {}): CameraOptions {
  return {
    ...rest, target,
    position: (time, info) => {
      const d = resolve(distance, time, info), a = resolve(azimuth, time, info) * rad, e = resolve(elevation, time, info) * rad, at = resolve(target, time, info);
      return [at[0] + d * Math.sin(a) * Math.cos(e), at[1] + d * Math.sin(e), at[2] + d * Math.cos(a) * Math.cos(e)];
    }
  };
}
// A turn at an even pace, for `rotation`: spin({ speed: 40 }) turns about y, 40 degrees a second
export const spin = ({ axis = 'y', speed = 30, from = [0, 0, 0] }: { axis?: 'x' | 'y' | 'z'; speed?: number; from?: Vec3 } = {}): Animatable<Vec3> =>
  time => { const at: V3 = [from[0], from[1], from[2]]; at['xyz'.indexOf(axis)] += speed * time; return at; };

// ---- the scene --------------------------------------------------------------------------------------------------------
export interface FogOptions {
  color?: Animatable<string>;              // Default '#ffffff'
  near?: Animatable<number>;               // where it begins, in units from the camera. Default 5
  far?: Animatable<number>;                // where nothing shows through it. Default 40
  density?: Animatable<number>;            // given: fog that thickens with distance at this rate, and near and far are not used
}
export interface SceneOptions {
  name?: string;
  size?: SizeLike;                         // Default: the size of what it is placed in
  duration?: number;                       // Default: as long as its layer
  objects: readonly SceneObject[];
  // Default: a sun from the upper right that casts shadows
  lights?: readonly Light[];
  camera?: CameraOptions;
  // What surrounds the scene, lighting it and showing in what is shiny. 'studio': a soft-lit room (three.js's own,
  // made by the engine, nothing loaded). A file: an .hdr or .exr panorama. false: none. Default 'studio'
  environment?: 'studio' | false | string;
  environmentIntensity?: Animatable<number>;   // Default 0.45
  environmentRotation?: Animatable<number>;    // degrees about y. Default 0
  // What is behind everything: a colour, or 'environment' for the surroundings themselves. Default: nothing: the
  // picture is clear there, and the scene lies over whatever layers are beneath it
  background?: Animatable<string>;
  backgroundBlur?: Animatable<number>;     // for 'environment': 0 sharp to 1. Default 0
  shadows?: 'soft' | 'hard' | false;       // Default 'soft'
  // How the scene's light becomes the picture's colours: 'neutral' keeps colours as they were chosen, 'aces' and
  // 'agx' are film-like, 'none' cuts off what is too bright. Default 'neutral'
  tone?: WireState['tone'];
  exposure?: Animatable<number>;           // Default 1
  fog?: FogOptions;
  // Pixels drawn for each pixel shown. 2 draws four times as many and scales them down, for cleaner edges; 0.5 is
  // a quick look. Default 1
  resolution?: number;
}
export interface SceneSource extends Source {
  // Where a place in the scene is in the picture at a time, in the picture's units ([0, 0] its top left), for
  // putting a 2D layer on a 3D thing. undefined behind the camera. `size`: the picture's, if the scene has none
  project(point: Vec3, time?: number, size?: SizeLike): Vec2 | undefined;
  // what the scene's models hold, by name (or file name), once prepared
  readonly models: Record<string, ModelInfo>;
}

interface Placed { id: string; object: SceneObject; children?: Placed[]; clips?: { index: number; duration: number; options: ClipOptions }[] }
interface Bound { key: string; source: Source; size?: Size; still: boolean; sent?: string }
interface Build { scene: number; runner: Runner; count: number; pictures: Bound[] }

const FORMATS = new Set(['gltf', 'glb', 'obj', 'stl', 'ply', 'fbx']);
function address(file: string, build: Build, what: string): string {
  if (/^(https?|data|blob):/i.test(file)) return file;
  const full = resolvePath(file);
  if (!existsSync(full)) throw new TenvideoError(`3D: there is no ${what} at ${full}`);
  return build.runner.address(full);
}
function wireTexture(value: TextureLike, build: Build): WireTexture {
  const options: TextureOptions = typeof value === 'string' ? { file: value } : isSource(value) ? { source: value } : value;
  const repeat = options.repeat ? ([options.repeat[0], options.repeat[1]] as [number, number]) : undefined;
  if (options.file) return { file: address(options.file, build, 'picture'), repeat };
  const source = options.source;
  if (!source) throw new TenvideoError('3D: a texture needs a `file` or a `source`');
  let bound = build.pictures.find(one => one.source === source);
  if (!bound) build.pictures.push((bound = { key: `s${build.scene}:${build.pictures.length}`, source, size: options.size ? toSize(options.size) : undefined, still: options.still ?? source.kind === 'image' }));
  return { key: bound.key, repeat };
}
function values(options: MaterialOptions, time: number, info: AnimationInfo): Record<string, number | string | boolean> {
  const out: Record<string, number | string | boolean> = {};
  for (const key of VALUES) { const value = options[key]; if (value !== undefined) out[key] = resolve(value as Animatable<number | string>, time, info); }
  return out;
}
function wireMaterial(options: MaterialOptions, build: Build): WireMaterial {
  const maps: Record<string, WireTexture> = {};
  for (const key of MAPS) { const value = options[key]; if (value !== undefined) maps[key] = wireTexture(value, build); }
  const physical = Object.keys(options).some(key => PHYSICAL.has(key) && options[key as keyof MaterialOptions] !== undefined);
  return {
    kind: options.kind ?? (physical ? 'physical' : 'standard'), side: options.side ?? 'front', flat: options.flat ?? false, wireframe: options.wireframe ?? false,
    transparent: options.transparent ?? maps.alphaMap !== undefined, maps, props: values(options, 0, { duration: Infinity, fps: 60 })
  };
}
function place(object: SceneObject, build: Build): { placed: Placed; wire: WireNode } {
  const id = `n${build.count++}`, options = object.options;
  const wire: WireNode = { id, kind: object.kind, name: options.name ?? '', cast: options.castShadow ?? true, receive: options.receiveShadow ?? true };
  const placed: Placed = { id, object };
  if (object.kind === 'mesh') {
    wire.geometry = typeof object.geometry === 'function' ? object.geometry() : object.geometry;
    wire.material = wireMaterial(object.material, build);
  } else if (object.kind === 'group') {
    const inside = object.children.map(child => place(child, build));
    placed.children = inside.map(one => one.placed);
    wire.children = inside.map(one => one.wire);
  } else if (object.kind === 'model') {
    const format = (object.options.format ?? extname(object.file.split(/[?#]/)[0]).slice(1)).toLowerCase();
    if (!FORMATS.has(format)) throw new TenvideoError(`3D: ${object.file}: models of the kind '${format}' are not read (there are: ${[...FORMATS].join(', ')})`);
    Object.assign(wire, { url: address(object.file, build, 'model'), format, fit: object.options.fit, center: object.options.center ?? false, ground: object.options.ground ?? false });
    wire.overrides = Object.fromEntries(Object.entries(object.options.materials ?? {}).map(([name, made]) => [name, wireMaterial(made, build)]));
    if (!wire.name) wire.name = object.file.split(/[\\/]/).pop()!;
  } else {
    wire.url = address(object.file, build, 'module');
  }
  return { placed, wire };
}
// which of a model's animations play, once it is known what it has
function clipsOf(object: Model, info: ModelInfo): Placed['clips'] {
  const wanted = object.options.animation;
  if (wanted === false || !info.clips.length && wanted === undefined) return [];
  const list: readonly ClipOptions[] = wanted === undefined ? [{}] : typeof wanted === 'string' || typeof wanted === 'number' ? [{ clip: wanted }] : Array.isArray(wanted) ? wanted : [wanted as ClipOptions];
  return list.map(options => {
    const index = options.clip === undefined ? 0 : typeof options.clip === 'number' ? options.clip : info.clips.findIndex(clip => clip.name === options.clip);
    if (!info.clips[index]) throw new TenvideoError(`3D: ${object.file} has no animation ${typeof options.clip === 'string' ? `called '${options.clip}'` : `number ${index}`}. It has: ${info.clips.map((clip, i) => `${i} '${clip.name}'`).join(', ') || 'none'}`);
    return { index, duration: info.clips[index].duration, options };
  });
}

function nodeStates(placed: Placed, time: number, info: AnimationInfo, opacity: number, out: Record<string, WireNodeState>): void {
  const object = placed.object, options = object.options;
  const own = opacity * Math.max(0, Math.min(1, resolve(options.opacity ?? 1, time, info)));
  const state: WireNodeState = {
    p: v3(resolve(options.position ?? [0, 0, 0], time, info)), r: v3(resolve(options.rotation ?? [0, 0, 0], time, info)), s: v3(resolve(options.scale ?? 1, time, info)),
    v: resolve(options.visible ?? true, time, info), o: own
  };
  if (object.kind === 'mesh') state.m = values(object.material, time, info);
  else if (object.kind === 'model') {
    const replaced = object.options.materials;
    if (replaced) state.mm = Object.fromEntries(Object.entries(replaced).map(([name, made]) => [name, values(made, time, info)]));
    state.a = (placed.clips ?? []).map(({ index, duration, options: clip }) => {
      const at = clip.time !== undefined ? resolve(clip.time, time, info) : time * (clip.speed ?? 1) + (clip.offset ?? 0);
      const within = duration <= 0 ? 0 : clip.loop === false ? Math.max(0, Math.min(duration - 1e-4, at)) : ((at % duration) + duration) % duration;
      return { clip: index, time: within, weight: resolve(clip.weight ?? 1, time, info) };
    });
  } else if (object.kind === 'custom') {
    state.props = Object.fromEntries(Object.entries(object.options.props ?? {}).map(([key, value]) => [key, resolve(value, time, info)]));
  }
  out[placed.id] = state;
  for (const child of placed.children ?? []) nodeStates(child, time, info, own, out);
}

const SHADOW: Required<ShadowOptions> = { size: 2048, area: 8, radius: 3, bias: -0.0005, normalBias: 0.03 };
function wireLight(light: Light, id: string): WireLight {
  const shadow = light.kind === 'sun' ? light.options.shadow ?? true : light.kind === 'point' || light.kind === 'spot' ? light.options.shadow ?? false : false;
  return { id, kind: light.kind, shadow: shadow ? { ...SHADOW, ...(shadow === true ? {} : shadow) } : undefined };
}
function lightState(light: Light, time: number, info: AnimationInfo): WireLightState {
  const at = <T>(value: Animatable<T>): T => resolve(value, time, info);
  switch (light.kind) {
    case 'ambient': return { color: at(light.options.color ?? '#ffffff'), intensity: at(light.options.intensity ?? 0.4) };
    case 'hemisphere': return { color: at(light.options.sky ?? '#ffffff'), ground: at(light.options.ground ?? '#444444'), intensity: at(light.options.intensity ?? 0.6) };
    case 'sun': return { color: at(light.options.color ?? '#ffffff'), intensity: at(light.options.intensity ?? 3), position: v3(at(light.options.direction ?? [3, 6, 4])), target: v3(at(light.options.target ?? [0, 0, 0])) };
    case 'point': return { color: at(light.options.color ?? '#ffffff'), intensity: at(light.options.intensity ?? 40), position: v3(at(light.options.position ?? [0, 3, 0])), distance: at(light.options.distance ?? 0), decay: at(light.options.decay ?? 2) };
    case 'spot': return {
      color: at(light.options.color ?? '#ffffff'), intensity: at(light.options.intensity ?? 80), position: v3(at(light.options.position ?? [0, 5, 0])), target: v3(at(light.options.target ?? [0, 0, 0])),
      distance: at(light.options.distance ?? 0), decay: at(light.options.decay ?? 2), angle: at(light.options.angle ?? 30), penumbra: at(light.options.penumbra ?? 0.4)
    };
  }
}
function cameraState(camera: CameraOptions, time: number, info: AnimationInfo): WireState['camera'] {
  return {
    kind: camera.kind ?? 'perspective', position: v3(resolve(camera.position ?? [0, 1.2, 6], time, info)), target: v3(resolve(camera.target ?? [0, 0, 0], time, info)), up: v3(camera.up ?? [0, 1, 0]),
    fov: resolve(camera.fov ?? 35, time, info), height: resolve(camera.height ?? 4, time, info), near: camera.near ?? 0.05, far: camera.far ?? 500
  };
}
// Where the camera puts a point of the scene in a picture of a size
export function projectPoint(eye: WireState['camera'], point: Vec3, size: Size): Vec2 | undefined {
  const sub = (a: Vec3, b: Vec3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a: Vec3, b: Vec3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a: V3): V3 => { const length = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / length, a[1] / length, a[2] / length]; };
  const forward = unit(sub(eye.target, eye.position)), right = unit(cross(forward, eye.up)), up = cross(right, forward), from = sub(point, eye.position);
  const x = dot(from, right), y = dot(from, up), z = dot(from, forward), aspect = size.width / size.height;
  if (z <= eye.near) return undefined;
  const half = eye.kind === 'orthographic' ? eye.height / 2 : z * Math.tan((eye.fov * rad) / 2);
  return [(x / (half * aspect) / 2 + 0.5) * size.width, (0.5 - y / half / 2) * size.height];
}

export function scene({
  name, size, duration, objects, lights = [sun()], camera = {}, environment = 'studio', environmentIntensity = 0.45, environmentRotation = 0, background, backgroundBlur = 0,
  shadows = 'soft', tone = 'neutral', exposure = 1, fog, resolution = 1
}: SceneOptions): SceneSource {
  if (!Array.isArray(objects)) throw new TenvideoError('scene: `objects` must be a list of objects (box, sphere, model…)');
  if (!(resolution > 0)) throw new TenvideoError('scene: `resolution` must be greater than 0');
  if (background === 'environment' && !environment) throw new TenvideoError("scene: background 'environment' needs an environment");
  const keep = keeper(), own = size ? toSize(size) : undefined;
  let runner: Runner | undefined, id = 0, tree: Placed[] = [], pictures: Bound[] = [], tail: Promise<unknown> = Promise.resolve();
  const models: Record<string, ModelInfo> = {};
  const still: AnimationInfo = { duration: duration ?? Infinity, fps: 60 };

  function stateAt(time: number, info: AnimationInfo): WireState {
    const nodes: Record<string, WireNodeState> = {}, lit: Record<string, WireLightState> = {};
    for (const placed of tree) nodeStates(placed, time, info, 1, nodes);
    lights.forEach((light, i) => { lit[`l${i}`] = lightState(light, time, info); });
    const behind = background === undefined ? null : resolve(background, time, info);
    return {
      time, camera: cameraState(camera, time, info), nodes, lights: lit, background: behind, backgroundBlur: resolve(backgroundBlur, time, info),
      environmentIntensity: resolve(environmentIntensity, time, info), environmentRotation: resolve(environmentRotation, time, info), tone, exposure: resolve(exposure, time, info),
      fog: fog ? { color: resolve(fog.color ?? '#ffffff', time, info), near: resolve(fog.near ?? 5, time, info), far: resolve(fog.far ?? 40, time, info), density: resolve(fog.density ?? 0, time, info) } : null
    };
  }

  return {
    kind: '3d', name, flat: true, duration, size: own, models,
    sources: () => pictures.map(one => one.source),
    async prepare(context: PrepareContext) {
      await keep.prepare(context);
      runner = await useRunner(context.log);
      id = runner.scene();
      const build: Build = { scene: id, runner, count: 0, pictures: [] };
      const placed = objects.map(object => place(object, build));
      tree = placed.map(one => one.placed);
      pictures = build.pictures;
      for (const one of pictures) await context.prepare(one.source);
      let surroundings: WireScene['environment'] = false;
      if (environment === 'studio') surroundings = { kind: 'studio' };
      else if (environment) {
        const format = extname(environment.split(/[?#]/)[0]).slice(1).toLowerCase();
        if (format !== 'hdr' && format !== 'exr') throw new TenvideoError(`scene: the environment ${environment} must be 'studio', or an .hdr or .exr file`);
        surroundings = { kind: 'file', url: address(environment, build, 'environment'), format };
      }
      const spec: WireScene = { nodes: placed.map(one => one.wire), lights: lights.map((light, i) => wireLight(light, `l${i}`)), environment: surroundings, shadows };
      const { header } = await runner.call({ op: 'create', scene: id, spec });
      const found = header.models as Record<string, ModelInfo>;
      const learn = (list: Placed[]) => {
        for (const one of list) {
          if (one.object.kind === 'model') {
            const info = found[one.id];
            one.object.info = info;
            one.clips = clipsOf(one.object, info);
            models[one.object.options.name ?? one.object.file.split(/[\\/]/).pop()!] = info;
          }
          if (one.children) learn(one.children);
        }
      };
      learn(tree);
    },
    async draw(ctx, frame) {
      const run = async () => {
        if (!runner) throw new TenvideoError('scene: draw() before prepare()');
        const { width, height } = frame.size, info: AnimationInfo = { duration: frame.duration, fps: frame.fps };
        const density = Math.min(frame.density * resolution * (frame.preview ? 0.5 : 1), Math.min(8192, runner.info.maxTexture) / Math.max(width, height));
        const w = Math.max(1, Math.round(width * density)), h = Math.max(1, Math.round(height * density));
        // (the pictures the scene shows: each drawn as it is now, and sent if it is not the one the engine has)
        for (const one of pictures) {
          const box = one.source.size ?? { width: 1024, height: 1024 }, into = one.size ?? { width: Math.round(box.width), height: Math.round(box.height) };
          const k = Math.min(1, 4096 / Math.max(into.width, into.height)), pw = Math.max(1, Math.round(into.width * k)), ph = Math.max(1, Math.round(into.height * k));
          const mark = `${pw}x${ph}`;
          if (one.still && one.sent === mark) continue;
          const surface = frame.pool.acquire(pw, ph);
          try {
            surface.ctx.setTransform(pw / box.width, 0, 0, ph / box.height, 0, 0);
            await one.source.draw(surface.ctx, { time: frame.time, frame: frame.frame, fps: frame.fps, size: box, duration: frame.duration, density: pw / box.width, pool: frame.pool, preview: frame.preview });
            surface.ctx.setTransform(1, 0, 0, 1, 0, 0);
            await runner.call({ op: 'picture', key: one.key, width: pw, height: ph }, surface.ctx.getImageData(0, 0, pw, ph).data);
          } finally { frame.pool.release(surface); }
          one.sent = mark;
        }
        const { payload } = await runner.call({ op: 'render', scene: id, width: w, height: h, state: stateAt(frame.time, info), shadows });
        const surface = frame.pool.acquire(w, h);
        try {
          surface.ctx.putImageData(new ImageData(new Uint8ClampedArray(payload!.buffer, payload!.byteOffset, payload!.byteLength), w, h), 0, 0);
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(surface.canvas, 0, 0, width, height);
          ctx.restore();
        } finally { frame.pool.release(surface); }
      };
      // (one frame at a time: a frame is its pictures and then its drawing, and another's must not come between)
      const done = tail.then(run, run);
      tail = done.catch(() => {});
      await done;
    },
    project(point, time = 0, into = own) {
      if (!into) throw new TenvideoError('scene.project: give the size of the picture (the scene has none of its own)');
      return projectPoint(cameraState(camera, time, still), point, toSize(into));
    },
    describe: () => `${objects.length} object${objects.length === 1 ? '' : 's'}, ${lights.length} light${lights.length === 1 ? '' : 's'}`,
    async dispose() {
      const used = runner;
      runner = undefined;
      for (const one of pictures) one.sent = undefined;
      if (used && id) {
        try { await used.call({ op: 'dispose', scene: id }); await used.call({ op: 'forget', prefix: `s${id}:` }); } catch { /* the runner has gone already */ }
      }
      await keep.dispose();
    }
  };
}

// What a model file holds: its animations, its materials' and meshes' names, its size. Starts the engine to
// find out (closeScenes() when done, if nothing is rendered after).
export async function modelInfo(file: string, format?: string): Promise<ModelInfo> {
  const runner = await useRunner(), id = runner.scene(), build: Build = { scene: id, runner, count: 0, pictures: [] };
  const { wire } = place(model(file, { format, animation: false }), build);
  try {
    const { header } = await runner.call({ op: 'create', scene: id, spec: { nodes: [wire], lights: [], environment: false, shadows: false } satisfies WireScene });
    return (header.models as Record<string, ModelInfo>)[wire.id];
  } finally { await runner.call({ op: 'dispose', scene: id }).catch(() => {}); }
}
