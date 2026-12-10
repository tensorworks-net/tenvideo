// The dialects: what a piece of shader code is written for, and what has to be put around it before a WebGL2
// compiler will take it.
//
//  - shadertoy     `void mainImage(out vec4 fragColor, in vec2 fragCoord)`, with iTime, iResolution, iChannel0–3…
//                  (shadertoy.com, the largest collection there is). GLSL ES 3.00.
//  - transition    `vec4 transition(vec2 uv)`, with getFromColor(), getToColor(), `progress` and `ratio`
//                  (gl-transitions.com). GLSL ES 1.00.
//  - isf           a JSON description in a comment, then a `main()` using TIME, RENDERSIZE, IMG_PIXEL()…
//                  (the Interactive Shader Format, isf.video). GLSL ES 1.00.
//  - plain         a whole fragment shader with its own `main()`, either version (The Book of Shaders, GLSL
//                  Sandbox, three.js-style code). The usual names for time and size are filled in when it has them.
import { TenvideoError } from '@tensorworks-net/tenvideo';
import type { ShaderCompileError } from './runner.ts';

export type Dialect = 'shadertoy' | 'transition' | 'isf' | 'plain';

export interface IsfInput {
  NAME: string;
  TYPE: 'event' | 'bool' | 'long' | 'float' | 'point2D' | 'color' | 'image' | 'audio' | 'audioFFT' | (string & {});
  DEFAULT?: unknown;
  MIN?: unknown;
  MAX?: unknown;
  LABEL?: string;
  VALUES?: number[];
  LABELS?: string[];
}
export interface IsfPass { TARGET?: string; PERSISTENT?: boolean; FLOAT?: boolean; WIDTH?: string | number; HEIGHT?: string | number }
export interface IsfHeader {
  DESCRIPTION?: string;
  CREDIT?: string;
  ISFVSN?: string;
  CATEGORIES?: string[];
  INPUTS?: IsfInput[];
  PASSES?: IsfPass[];
}

// One program's two shaders, and what to call the pieces of the fragment shader in an error
export interface Stage { vertex: string; fragment: string; parts: string[] }

const ISF_START = /^\s*\/\*\s*(\{[\s\S]*?\})\s*\*\//;

export function detectDialect(code: string): Dialect {
  const header = ISF_START.exec(code);
  if (header && /"(ISFVSN|INPUTS|PASSES|CATEGORIES|CREDIT|DESCRIPTION)"/.test(header[1])) return 'isf';
  const bare = stripComments(code);
  if (/\bvoid\s+mainImage\s*\(/.test(bare)) return 'shadertoy';
  if (/\bvec4\s+transition\s*\(\s*(?:in\s+)?vec2\b/.test(bare)) return 'transition';
  if (/\bvoid\s+main\s*\(/.test(bare)) return 'plain';
  throw new TenvideoError('shader: this code has no mainImage(), transition() or main(): it is not a fragment shader Tenvideo knows how to run');
}

// the code with its comments blanked out (line breaks kept, so positions and line numbers hold)
export function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, found => found.replace(/[^\n]/g, ' '));
}

// The uniforms a piece of code declares, by name, with their types
export function declaredUniforms(code: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, type, names] of stripComments(code).matchAll(/\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;]+);/g))
    for (const name of names.split(',')) { const clean = /^\s*(\w+)/.exec(name); if (clean) found.set(clean[1], type); }
  return found;
}

// Defaults written beside uniforms, the way gl-transitions does it:
//   uniform float smoothness; // = 0.3
//   uniform vec2 direction; // = vec2(0.0, 1.0)
export function uniformDefaults(code: string): Record<string, number | number[]> {
  const found: Record<string, number | number[]> = {};
  for (const [, type, name, text] of code.matchAll(/^[ \t]*uniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(\w+)\s*;[ \t]*(?:\/\/|\/\*)[ \t]*=[ \t]*([^;\n*]+)/gm)) {
    const value = text.trim();
    if (/^(true|false)\b/.test(value)) { found[name] = value.startsWith('true') ? 1 : 0; continue; }
    const numbers = (value.replace(/^[a-z]*vec\d|^mat\d/, '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
    if (!numbers.length) continue;
    const count = /vec([234])$/.exec(type)?.[1];
    found[name] = count ? (numbers.length === 1 ? Array<number>(+count).fill(numbers[0]) : numbers) : numbers.length === 1 ? numbers[0] : numbers;
  }
  return found;
}

// An ISF file taken apart: its description, the GLSL after it, and the line that GLSL starts on
export function readIsf(code: string): { header: IsfHeader; body: string; line: number } {
  const found = ISF_START.exec(code);
  if (!found) throw new TenvideoError('shader: an ISF shader begins with its description, as JSON in a /* … */ comment');
  let header: IsfHeader;
  try { header = JSON.parse(found[1]) as IsfHeader; } catch (error) { throw new TenvideoError(`shader: the ISF description is not valid JSON: ${(error as Error).message}`); }
  return { header, body: code.slice(found[0].length), line: found[0].split('\n').length };
}

const ISF_TYPES: Record<string, string> = { event: 'bool', bool: 'bool', long: 'int', float: 'float', point2D: 'vec2', color: 'vec4', image: 'sampler2D', audio: 'sampler2D', audioFFT: 'sampler2D' };

// What an ISF description gives its inputs to start with
export function isfDefaults(header: IsfHeader): Record<string, number | number[]> {
  const found: Record<string, number | number[]> = {};
  for (const input of header.INPUTS ?? []) {
    const value = input.DEFAULT;
    if (typeof value === 'number') found[input.NAME] = value;
    else if (typeof value === 'boolean') found[input.NAME] = value ? 1 : 0;
    else if (Array.isArray(value) && value.every(n => typeof n === 'number')) found[input.NAME] = value as number[];
  }
  return found;
}

// ---- what goes around the code ----
// (`#line n s`: the line after it is counted as line n of piece s, so the compiler's complaints point into the
// code as its author wrote it)
const line = (number: number, piece: number) => `#line ${number} ${piece}\n`;

const SHADERTOY = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define HW_PERFORMANCE 1
uniform vec3 iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform float iFrameRate;
uniform int iFrame;
uniform float iChannelTime[4];
uniform vec3 iChannelResolution[4];
uniform vec4 iMouse;
uniform vec4 iDate;
uniform float iSampleRate;
uniform float iProgress;
uniform float iDensity;
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;
out vec4 fw_color;
`;

const TRANSITION = `precision highp float;
varying vec2 fw_uv;
uniform sampler2D fw_from;
uniform sampler2D fw_to;
uniform float progress;
uniform float ratio;
vec4 getFromColor(vec2 uv) { return texture2D(fw_from, uv); }
vec4 getToColor(vec2 uv) { return texture2D(fw_to, uv); }
`;

const ISF = `precision highp float;
precision highp int;
uniform vec2 RENDERSIZE;
uniform float TIME;
uniform float TIMEDELTA;
uniform int FRAMEINDEX;
uniform int PASSINDEX;
uniform vec4 DATE;
varying vec2 isf_FragNormCoord;
#define vv_FragNormCoord isf_FragNormCoord
vec4 fw_pixel(sampler2D image, vec2 size, vec2 at) { return texture2D(image, at / size); }
`;

// The vertex shader that goes with a fragment shader: one triangle over the whole target, and every vec2 (3, 4)
// the fragment shader expects from it filled with the position in the picture, 0 to 1 from the bottom left.
function vertexFor(fragment: string, es3: boolean): string {
  const bare = stripComments(fragment);
  const wanted = es3
    ? [...bare.matchAll(/^[ \t]*(?:(?:smooth|flat|centroid)\s+)?in\s+(?:(?:highp|mediump|lowp)\s+)?(vec[234])\s+(\w+)\s*;/gm)]
    : [...bare.matchAll(/\bvarying\s+(?:(?:highp|mediump|lowp)\s+)?(vec[234])\s+(\w+)\s*;/g)];
  const declare = wanted.map(([, type, name]) => `${es3 ? 'out' : 'varying'} ${type} ${name};\n`).join('');
  const fill = wanted.map(([, type, name]) => `  ${name} = ${type === 'vec2' ? 'at' : type === 'vec3' ? 'vec3(at, 0.0)' : 'vec4(at, 0.0, 1.0)'};\n`).join('');
  return `${es3 ? '#version 300 es\nin' : 'attribute'} vec2 fw_corner;\n${declare}void main() {\n  vec2 at = fw_corner * 0.5 + 0.5;\n${fill}  gl_Position = vec4(fw_corner, 0.0, 1.0);\n}\n`;
}

export interface WrapOptions {
  common?: string;         // code put before it (Shadertoy's Common tab)
  // the code works in colour multiplied by alpha, and this pass draws the picture: its result is divided back out
  unmultiply?: boolean;
  isf?: { header: IsfHeader; body: string; line: number; targets: string[] };
}

export function wrap(code: string, dialect: Dialect, { common, isf, unmultiply }: WrapOptions = {}): Stage {
  const out = unmultiply ? 'vec4(fw_made.rgb / max(fw_made.a, 0.0001), fw_made.a)' : 'fw_made';
  let fragment: string, es3: boolean;
  const parts = ['the shader', 'the common code'];
  if (dialect === 'shadertoy') {
    es3 = true;
    fragment = `${SHADERTOY}${common ? `${line(1, 1)}${common}\n` : ''}${line(1, 0)}${code}\nvoid main() {\n  vec4 fw_made = vec4(0.0, 0.0, 0.0, 1.0);\n  mainImage(fw_made, gl_FragCoord.xy);\n  fw_color = ${out};\n}\n`;
  } else if (dialect === 'transition') {
    es3 = false;
    fragment = `${TRANSITION}${common ? `${line(1, 1)}${common}\n` : ''}${line(1, 0)}${code}\nvoid main() {\n  vec4 fw_made = transition(fw_uv);\n  gl_FragColor = ${out};\n}\n`;
  } else if (dialect === 'isf') {
    if (!isf) throw new TenvideoError('shader: an ISF shader is wrapped with its description');
    es3 = false;
    const images = [...(isf.header.INPUTS ?? []).filter(input => ISF_TYPES[input.TYPE] === 'sampler2D').map(input => input.NAME), ...isf.targets];
    const declare = [
      ...(isf.header.INPUTS ?? []).map(input => {
        const type = ISF_TYPES[input.TYPE];
        if (!type) throw new TenvideoError(`shader: ISF input "${input.NAME}" has the type "${input.TYPE}", which is not one Tenvideo knows`);
        return `uniform ${type} ${input.NAME};\n`;
      }),
      ...isf.targets.map(name => `uniform sampler2D ${name};\n`),
      ...images.map(name => `uniform vec2 _${name}_size;\n`)
    ].join('');
    // (ISF's picture macros paste names together, which GLSL ES 1.00 cannot do: they are written out here)
    const body = isf.body
      .replace(/\bIMG_SIZE\s*\(\s*(\w+)\s*\)/g, '_$1_size')
      .replace(/\bIMG_PIXEL\s*\(\s*(\w+)\s*,/g, 'fw_pixel($1, _$1_size,')
      .replace(/\bIMG_NORM_PIXEL\s*\(\s*(\w+)\s*,/g, 'texture2D($1,')
      .replace(/\bIMG_(?:THIS_NORM|NORM_THIS|THIS)_PIXEL\s*\(\s*(\w+)\s*\)/g, 'texture2D($1, isf_FragNormCoord)');
    fragment = `${ISF}${declare}${line(isf.line, 0)}${body}\n`;
  } else {
    const version = /^\s*#version\s+300\s+es\b/.exec(code);
    es3 = !!version;
    // (a whole shader is given as it is; one for GLSL ES 1.00 that sets no precision for floats is given one)
    fragment = es3 || /\bprecision\s+(?:highp|mediump|lowp)\s+float\b/.test(stripComments(code)) ? code : `precision highp float;\n${line(1, 0)}${code}`;
  }
  return { vertex: vertexFor(fragment, es3), fragment, parts };
}

// A compiler's complaint, for the shader's author: which shader, which piece of it, which line, what
export function explain(error: ShaderCompileError, label: string, parts: string[]): string {
  const lines = error.log.split('\n').map(text => text.trim()).filter(Boolean).map(text => {
    const found = /^(ERROR|WARNING):\s*(\d+):(\d+):\s*(.*)$/.exec(text);
    if (!found) return text;
    return `${found[1] === 'WARNING' ? 'warning, ' : ''}${+found[2] > 0 ? `${parts[+found[2]] ?? `piece ${found[2]}`}, ` : ''}line ${found[3]}: ${found[4]}`;
  });
  const shown = lines.slice(0, 8);
  if (lines.length > shown.length) shown.push(`… and ${lines.length - shown.length} more`);
  const what = error.stage === 'link' ? 'did not link' : error.stage === 'vertex' ? 'did not compile (the vertex shader made for it)' : 'did not compile';
  return `${label} ${what}:\n  ${shown.join('\n  ') || 'the compiler gave no reason'}`;
}

// An ISF pass's width or height: a number, or arithmetic over $WIDTH, $HEIGHT and the inputs' names
export function isfSize(expression: string | number | undefined, fallback: number, values: Record<string, number>): number {
  if (expression === undefined) return fallback;
  if (typeof expression === 'number') return Math.max(1, Math.round(expression));
  const text = expression.replace(/\$(\w+)/g, (_, name: string) => {
    const value = values[name];
    if (typeof value !== 'number') throw new TenvideoError(`shader: the ISF pass size "${expression}" uses $${name}, which is not a number here`);
    return `(${value})`;
  });
  // (numbers, arithmetic and a few functions: nothing else is run)
  if (!/^(?:[\d.eE+\-*/%(),\s]|\b(?:floor|ceil|round|max|min|abs)\b)*$/.test(text)) throw new TenvideoError(`shader: the ISF pass size "${expression}" is not arithmetic Tenvideo can work out`);
  const result = Number(new Function('floor', 'ceil', 'round', 'max', 'min', 'abs', `return (${text});`)(Math.floor, Math.ceil, Math.round, Math.max, Math.min, Math.abs));
  if (!Number.isFinite(result)) throw new TenvideoError(`shader: the ISF pass size "${expression}" does not come to a number`);
  return Math.max(1, Math.round(result));
}
