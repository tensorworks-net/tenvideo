// Ready-made transitions drawn by shaders, written the gl-transitions way (transition(uv), progress, ratio,
// getFromColor, getToColor), so each is also an example of writing one. Each goes between two clips in a sequence:
//
//   sequence([intro, pageCurl(), demo, filmBurnCut({ duration: 1.2 }), outro])
//
// Points are fractions of the frame from its top left and angles are degrees clockwise, as everywhere in
// Tenvideo; the functions turn them into what the shader counts in (uv from the bottom left, radians).
import type { Transition, TransitionOptions, Vec2 } from '@tensorworks-net/tenvideo';
import { shaderTransition } from '../shader.ts';
import { edgePoint, BURN } from './generators.ts';
import { NOISE } from './shared.ts';

// a point as fractions from the top left, as uv from the bottom left
const uvOf = ([x, y]: Vec2): number[] => [x, 1 - y];
const rad = (degrees: number) => (degrees * Math.PI) / 180;

export const PAGE_CURL = `
uniform float angle;
uniform float radius;
uniform float shadow;
uniform float backside;
uniform vec3 paper;
const float PI = 3.14159265;
bool onPage(vec2 q) { return q.x >= 0.0 && q.x <= ratio && q.y >= 0.0 && q.y <= 1.0; }
// how far along dir the frame reaches on the line through base
float rowEnd(vec2 base, vec2 dir) {
  float far = 1e5;
  if (abs(dir.x) > 1e-5) far = min(far, max(-base.x / dir.x, (ratio - base.x) / dir.x));
  if (abs(dir.y) > 1e-5) far = min(far, max(-base.y / dir.y, (1.0 - base.y) / dir.y));
  return far;
}
vec4 transition(vec2 uv) {
  // In a frame ratio wide and 1 high, the page is lifted from the side where s (the distance along dir) is
  // largest and rolls over a cylinder of the given radius whose line of contact, at s = L, moves the other way.
  // Unrolled, a point u along the page is: flat for u < L; on the roll for u up to L + pi R; beyond that it lies
  // flat again on top, face down.
  vec2 dir = vec2(cos(angle), sin(angle)), across = vec2(-dir.y, dir.x);
  vec2 p = vec2(uv.x * ratio, uv.y);
  float s = dot(p, dir), t = dot(p, across), R = radius;
  float first = min(min(0.0, dir.x * ratio), min(dir.y, dir.x * ratio + dir.y));
  float last = max(max(0.0, dir.x * ratio), max(dir.y, dir.x * ratio + dir.y));
  float L = mix(last, first - R * 1.05, progress);
  vec2 base = across * t;
  // the turned-over part, lying face down
  if (s < L) {
    vec2 q = base + dir * (2.0 * L + PI * R - s);
    if (onPage(q)) return vec4(mix(paper, getFromColor(vec2(q.x / ratio, q.y)).rgb, backside) * 0.96, 1.0);
  }
  if (s >= L && s <= L + R) {
    float a = asin(clamp((s - L) / R, 0.0, 1.0));
    // the top of the roll: the back of the page, darkening towards the roll's edge
    vec2 q = base + dir * (L + R * (PI - a));
    if (onPage(q)) return vec4(mix(paper, getFromColor(vec2(q.x / ratio, q.y)).rgb, backside) * mix(0.6, 1.0, cos(a)), 1.0);
    // its underside, where the page has not reached the top: the front, curling away from the light
    q = base + dir * (L + R * a);
    if (onPage(q)) return vec4(getFromColor(vec2(q.x / ratio, q.y)).rgb * mix(0.45, 1.0, cos(a)), 1.0);
  }
  if (s < L) {
    // the page still flat, in the shadow of the turned part's edge
    float edge = 2.0 * L + PI * R - rowEnd(base, dir);
    float dark = shadow * 0.7 * exp(-max(edge - s, 0.0) / (R * 0.5)) * step(s, edge);
    return vec4(getFromColor(uv).rgb * (1.0 - dark), 1.0);
  }
  // the next picture, in the roll's shadow
  float dark = shadow * exp(-max(s - L - R, 0.0) / (R * 0.9));
  return vec4(getToColor(uv).rgb * (1.0 - dark), 1.0);
}
`;
export interface PageCurlOptions extends TransitionOptions {
  angle?: number;        // which way the page is pulled, in degrees: 0 from the right edge to the left, 30 from low on the right. Default 25
  radius?: number;       // of the roll, as a fraction of the frame's height. Default 0.12
  shadow?: number;       // how dark the shadows it casts, 0 to 1. Default 0.5
  backside?: number;     // how much of the picture shows through on the back of the page, 0 to 1. Default 0.25
  paper?: string;        // the colour of the back of the page. Default '#f3f0ea'
}
// The first clip turned over like a page, its back showing, the second underneath
export function pageCurl({ angle = 25, radius = 0.12, shadow = 0.5, backside = 0.25, paper = '#f3f0ea', duration = 1.1, ease }: PageCurlOptions = {}): Transition {
  return shaderTransition(PAGE_CURL, { name: 'page curl', duration, ease, uniforms: { angle: rad(-angle), radius, shadow, backside, paper } });
}

export const PIXEL_DISSOLVE = `
uniform float blocks;
uniform float softness;
vec4 transition(vec2 uv) {
  // each square goes over at a moment of its own
  vec2 cell = floor(vec2(uv.x * ratio, uv.y) * blocks);
  float when = hash21(cell + 0.37);
  float at = progress * (1.0 + 2.0 * softness) - softness;
  return mix(getFromColor(uv), getToColor(uv), smoothstep(when - softness, when + softness, at));
}
`;
export interface PixelDissolveOptions extends TransitionOptions {
  blocks?: number;       // squares from top to bottom. Default 24
  softness?: number;     // 0, each square switches at once; more fades each over a while. Default 0
}
// Square by square, in no order, the first clip is replaced by the second
export function pixelDissolve({ blocks = 24, softness = 0, duration = 0.8, ease }: PixelDissolveOptions = {}): Transition {
  return shaderTransition(PIXEL_DISSOLVE, { name: 'pixel dissolve', common: NOISE, duration, ease, uniforms: { blocks, softness: Math.max(0.0001, softness) } });
}

export const CROSS_ZOOM = `
uniform float strength;
uniform vec2 center;
vec4 transition(vec2 uv) {
  // the first picture rushes towards the viewer, the second arrives from behind it: both blurred along lines
  // from the centre, most at the cut
  float e = progress, heat = sin(3.14159265 * e);
  float zoomFrom = 1.0 + strength * 1.5 * e * e, zoomTo = 1.0 + strength * 1.5 * (1.0 - e) * (1.0 - e);
  float blend = smoothstep(0.38, 0.62, e), reach = strength * 0.35 * heat;
  vec2 d = uv - center;
  vec4 sum = vec4(0.0);
  // (each pixel starts its samples at a different place, so the steps between them show as fine grain, not bands)
  float start = hash21(uv * 731.0);
  for (int i = 0; i < 24; i++) {
    float k = 1.0 - reach * (float(i) + start) / 24.0;
    vec4 a = getFromColor(center + d * k / zoomFrom), b = getToColor(center + d * k / zoomTo);
    sum += mix(a, b, blend);
  }
  return sum / 24.0;
}
`;
export interface CrossZoomOptions extends TransitionOptions {
  strength?: number;     // how far it zooms and how much it blurs. Default 0.6
  center?: Vec2;         // what it zooms into, as fractions of the frame. Default [0.5, 0.5]
}
// A rush into the first clip that blurs into the second as it settles
export function crossZoom({ strength = 0.6, center = [0.5, 0.5], duration = 0.8, ease }: CrossZoomOptions = {}): Transition {
  return shaderTransition(CROSS_ZOOM, { name: 'cross zoom', common: NOISE, duration, ease, uniforms: { strength, center: uvOf(center) } });
}

export const DREAMY_ZOOM = `
uniform float turn;
uniform float zoom;
uniform float blur;
vec2 mirror(vec2 v) { return 1.0 - abs(mod(v, 2.0) - 1.0); }
vec4 transition(vec2 uv) {
  // in towards the middle, turning, and out again as the other picture, turning back the same way
  float e = progress, rise = smoothstep(0.0, 1.0, e < 0.5 ? e * 2.0 : (1.0 - e) * 2.0);
  float a = turn * rise * (e < 0.5 ? 1.0 : -1.0), z = 1.0 + (zoom - 1.0) * rise;
  vec2 d = (uv - 0.5) * vec2(ratio, 1.0);
  d = vec2(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a)) / z;
  vec2 at = d / vec2(ratio, 1.0) + 0.5;
  float blend = smoothstep(0.4, 0.6, e);
  // softened as it goes, most in the middle
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 9; i++) {
    float r = float(i) * 2.39996323;
    vec2 off = vec2(cos(r), sin(r)) * sqrt(float(i) / 9.0) * blur * rise;
    sum += mix(getFromColor(mirror(at + off)), getToColor(mirror(at + off)), blend);
  }
  return sum / 9.0;
}
`;
export interface DreamyZoomOptions extends TransitionOptions {
  rotation?: number;     // how far it turns at the middle, in degrees. Default 6
  zoom?: number;         // how far in it goes at the middle. Default 1.4
  blur?: number;         // how soft it gets at the middle, as a fraction of the frame. Default 0.012
}
// In towards the middle, turning a little and softening, and out again as the second clip
export function dreamyZoom({ rotation = 6, zoom = 1.4, blur = 0.012, duration = 1, ease }: DreamyZoomOptions = {}): Transition {
  return shaderTransition(DREAMY_ZOOM, { name: 'dreamy zoom', duration, ease, uniforms: { turn: rad(rotation), zoom, blur } });
}

export const RIPPLE_WIPE = `
uniform vec2 center;
uniform float amplitude;
uniform float waves;
uniform float softness;
vec4 transition(vec2 uv) {
  vec2 d = (uv - center) * vec2(ratio, 1.0);
  float r = length(d);
  vec2 corner = max(center, 1.0 - center) * vec2(ratio, 1.0);
  // a ring spreads outwards: inside it the second picture, and behind its front, waves dying away
  float front = progress * (length(corner) + 0.2), behind = front - r;
  float rings = smoothstep(0.0, 0.04, behind) * exp(-max(behind, 0.0) * 5.0) * (1.0 - progress * 0.7);
  float wave = sin((r - front) * waves * 6.2831853) * amplitude * rings;
  vec2 at = uv + (d / max(r, 0.0001)) * wave / vec2(ratio, 1.0);
  vec4 c = mix(getFromColor(at), getToColor(at), smoothstep(-softness, softness, behind));
  // light catching the crests
  return vec4(c.rgb + wave / max(amplitude, 0.0001) * 0.06 * rings, c.a);
}
`;
export interface RippleWipeOptions extends TransitionOptions {
  center?: Vec2;         // where the ripple starts, as fractions of the frame. Default [0.5, 0.5]
  amplitude?: number;    // how far the waves push the picture, as a fraction of the frame. Default 0.02
  waves?: number;        // how close together they are: crests across the frame's height. Default 14
  softness?: number;     // of the ring's front, as a fraction of the frame. Default 0.03
}
// A ripple spreading from a point like a drop in water, the second clip inside it
export function rippleWipe({ center = [0.5, 0.5], amplitude = 0.02, waves = 14, softness = 0.03, duration = 1.1, ease }: RippleWipeOptions = {}): Transition {
  return shaderTransition(RIPPLE_WIPE, { name: 'ripple wipe', duration, ease, uniforms: { center: uvOf(center), amplitude, waves, softness } });
}

export const FILM_BURN_CUT = `
uniform vec2 origin;
uniform float charring;
uniform float seed;
vec4 transition(vec2 uv) {
  vec2 p = (uv - 0.5) * vec2(ratio, 1.0), o = (origin - 0.5) * vec2(ratio, 1.0);
  float t = progress * 3.0;
  if (progress < 0.5) {
    // the burn spreads over the first clip until all is white
    vec4 burn = burnAt(p, o, progress * 2.0, ratio, t, charring, seed);
    return vec4(mix(getFromColor(uv).rgb, burn.rgb, burn.a), 1.0);
  }
  // then the white clears in patches from the second, warm at their edges
  float clear = (progress - 0.5) * 2.0;
  vec4 burn = burnAt(p, o, 1.0, ratio, t, 0.0, seed);
  float n = fbm(p * 2.2 + seed * 1.3 + vec2(0.0, t * 0.1));
  float level = clear * 1.3 - 0.15;
  float keep = smoothstep(level - 0.12, level + 0.12, n);
  // (the rims glow, adding light, rather than mixing to brown)
  float rim = keep * (1.0 - keep) * 4.0 * (1.0 - clear);
  return vec4(mix(getToColor(uv).rgb, burn.rgb, keep) + vec3(1.0, 0.42, 0.08) * rim * 0.7, 1.0);
}
`;
export interface FilmBurnCutOptions extends TransitionOptions {
  origin?: Vec2;         // where the burn starts, as fractions of the frame. Default: a place on the left or right edge, from the seed
  charring?: number;     // the dark line at the burn's edge, 0 to 1. Default 0.6
  seed?: number;
}
// The film burns through to white from an edge, and the white clears to the second clip
export function filmBurnCut({ origin, charring = 0.6, seed = 0, duration = 1.2, ease }: FilmBurnCutOptions = {}): Transition {
  return shaderTransition(FILM_BURN_CUT, { name: 'film burn cut', common: NOISE + BURN, duration, ease, uniforms: { origin: uvOf(origin ?? edgePoint(seed)), charring, seed: seed % 97 } });
}

export const SWIRL = `
uniform float strength;
uniform float radius;
vec4 transition(vec2 uv) {
  // twisted about the middle, most at the cut and most near the centre, then untwisted as the other picture
  vec2 d = (uv - 0.5) * vec2(ratio, 1.0);
  float r = length(d), heat = pow(sin(3.14159265 * progress), 3.0);
  float twist = strength * heat * pow(max(1.0 - r / radius, 0.0), 2.0);
  d = vec2(d.x * cos(twist) - d.y * sin(twist), d.x * sin(twist) + d.y * cos(twist));
  vec2 at = d / vec2(ratio, 1.0) + 0.5;
  return mix(getFromColor(at), getToColor(at), smoothstep(0.35, 0.65, progress));
}
`;
export interface SwirlOptions extends TransitionOptions {
  strength?: number;     // how far the middle turns at the cut, in degrees (negative the other way). Default 540
  radius?: number;       // how far the twist reaches, as a fraction of the frame's height. Default 0.9
}
// The first clip twisted down like water going down a drain, untwisting as the second
export function swirl({ strength = 540, radius = 0.9, duration = 1, ease }: SwirlOptions = {}): Transition {
  return shaderTransition(SWIRL, { name: 'swirl', duration, ease, uniforms: { strength: rad(strength), radius } });
}

export const DOORWAY = `
uniform float depth;
uniform float back;
// what of a door hinged at the left edge, opened by angle a towards the viewer, is at screen point xy (x from
// the hinge); the door's own uv, or nothing (-1)
vec2 door(vec2 xy, float a) {
  float f = 2.0 * xy.x / (cos(a) + (xy.x - 0.5) * depth * sin(a));
  float k = 1.0 / (1.0 - depth * 0.5 * f * sin(a));
  float y = 0.5 + (xy.y - 0.5) / k;
  return (f >= 0.0 && f <= 1.0 && y >= 0.0 && y <= 1.0) ? vec2(0.5 * f, y) : vec2(-1.0);
}
vec4 transition(vec2 uv) {
  float e = progress, a = 1.5707963 * smoothstep(0.0, 1.0, e);
  // the doors: the first clip cut down the middle, each half swinging open towards the viewer
  vec2 left = door(uv, a), right = door(vec2(1.0 - uv.x, uv.y), a);
  float shade = 1.0 - 0.6 * sin(a);
  if (left.x >= 0.0) return vec4(getFromColor(left).rgb * shade, 1.0);
  if (right.x >= 0.0) return vec4(getFromColor(vec2(1.0 - right.x, right.y)).rgb * shade, 1.0);
  // behind them, the second clip coming forward out of the dark
  float z = mix(back, 1.0, e);
  vec2 at = 0.5 + (uv - 0.5) / z;
  float inside = step(0.0, at.x) * step(at.x, 1.0) * step(0.0, at.y) * step(at.y, 1.0);
  return vec4(getToColor(at).rgb * inside * mix(0.15, 1.0, smoothstep(0.0, 0.8, e)), 1.0);
}
`;
export interface DoorwayOptions extends TransitionOptions {
  depth?: number;        // how strong the perspective is as the doors swing towards the viewer, 0 to about 1.5. Default 0.9
  back?: number;         // how small the second clip starts, behind the doors. Default 0.7
}
// The first clip opens down the middle like a pair of doors, and the second comes forward through them
export function doorway({ depth = 0.9, back = 0.7, duration = 1.2, ease }: DoorwayOptions = {}): Transition {
  return shaderTransition(DOORWAY, { name: 'doorway', duration, ease, uniforms: { depth, back } });
}

export const transitionsGlsl = {
  pageCurl: PAGE_CURL, pixelDissolve: PIXEL_DISSOLVE, crossZoom: CROSS_ZOOM, dreamyZoom: DREAMY_ZOOM, rippleWipe: RIPPLE_WIPE, filmBurnCut: FILM_BURN_CUT, swirl: SWIRL, doorway: DOORWAY
};
