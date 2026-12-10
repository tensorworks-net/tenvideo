// A shader ready to draw frames: its code wrapped for its dialect, its passes in order, its uniforms and textures
// worked out for each frame. The source, the effect and the transition (shader.ts) are three ways of calling this.
import {
  clamp, drawLayer, TenvideoError, isLayer, isSource, layerSources, parseColor, resolve, toLayer,
  type Animatable, type AnimationInfo, type Layer, type LayerLike, type PrepareContext, type Size, type Source, type SurfacePool, type Vec2
} from '@tensorworks-net/tenvideo';
import type { Filter, PassRequest, UniformInfo, Wrap } from './engine.ts';
import { declaredUniforms, detectDialect, explain, isfDefaults, isfSize, readIsf, uniformDefaults, wrap, type Dialect, type IsfHeader, type Stage } from './glsl.ts';
import { ShaderCompileError, useRunner, type Program, type Runner } from './runner.ts';

// A number, a truth, a colour ('#8cb0ff', for a vec3 or a vec4) or a list of numbers (a vector, a matrix, an array)
export type UniformValue = number | boolean | string | readonly number[];

// what a uniform's function is told besides the time
export interface ShaderInfo extends AnimationInfo {
  density: number;       // device pixels per unit: multiply a length in units by it for the shader's pixels
  inset: number;         // pixels of room around the box in the picture (an effect's padding; 0 otherwise)
  size: Size;            // the box being drawn, in units
  pixels: Size;          // the picture being drawn, in pixels
  progress: number;      // a transition's progress; for a layer, how far through its life it is (0 if it has no end)
}
// A uniform's value: fixed, or a function of the seconds since the layer began (or the transition)
export type UniformInput = UniformValue | ((time: number, info: ShaderInfo) => UniformValue);

// RGBA bytes, not premultiplied, the top row first
export interface Pixels { data: Uint8Array | Uint8ClampedArray; width: number; height: number }

// A picture for a sampler, and how it is sampled. One of `source`, `pixels` and `buffer`.
export interface TextureOptions {
  source?: LayerLike;      // a source is used whole, at its own size; a layer is drawn in the shader's box, like a matte
  pixels?: Pixels;         // bytes as they are (sent once)
  buffer?: string;         // one of the shader's buffers, by name
  filter?: Filter;         // Default 'linear'
  wrap?: Wrap;             // past its edges. Default 'clamp'
  still?: boolean;         // it never changes: drawn and sent once. Default: true for an image file
  scale?: number;          // pixels per unit for a source used whole. Default: 1 when still, else as sharp as the frame
}
export type TextureInput = LayerLike | TextureOptions;
// What a Shadertoy channel reads: a picture, one of the shader's buffers by name ('A'), or what the shader is
// applied to ('input' in an effect, 'from' and 'to' in a transition)
export type ChannelInput = TextureInput | string | null | undefined;

export interface BufferOptions {
  code: string;
  channels?: ChannelInput[];
  uniforms?: Record<string, UniformInput | TextureInput>;
  float?: boolean;         // 32-bit float channels, which hold any number. Default: true for Shadertoy code
  filter?: Filter;         // Default 'linear'
  wrap?: Wrap;             // Default 'clamp'
  scale?: number;          // its size, as a fraction of the picture's. Default 1
}

// What every way of using a shader takes
export interface ShaderCode {
  name?: string;
  // what the code is written for. Default: told from the code (see glsl.ts)
  dialect?: Dialect;
  // Values for the shader's uniforms, by name. A layer, a source or { source, filter, wrap } fills a sampler.
  uniforms?: Record<string, UniformInput | TextureInput>;
  // Shadertoy's iChannel0 to iChannel3
  channels?: ChannelInput[];
  // More passes, drawn in this order before the picture, each into a buffer that keeps its contents from frame to
  // frame (Shadertoy's Buffer A to D). A pass that reads its own buffer, or a later one, reads the frame before.
  buffers?: Record<string, string | BufferOptions>;
  // code put before every pass (Shadertoy's Common tab)
  common?: string;
  // Shadertoy's iMouse: a point in units from the top left, or [x, y, clickX, clickY]
  mouse?: Animatable<Vec2 | readonly [number, number, number, number]>;
  // The shader is given pictures with their colour multiplied by their alpha, and its result is taken the same
  // way. A shader that moves, scales or blurs a picture with transparent parts needs this for clean edges: mixing
  // plain colours across an edge drags in the invisible pixels' black. For Shadertoy and gl-transitions code;
  // most code from those collections assumes opaque pictures, where it makes no difference. Default false
  premultiplied?: boolean;
}

export type Role = 'source' | 'effect' | 'transition';
type Given = 'input' | 'from' | 'to';

interface Texture extends TextureOptions {
  id: number;
  layer?: Layer;
  bare: boolean;           // given as a source, not as a layer
  given?: Given;
}
interface Pass {
  index: number;
  label: string;
  stage: Stage;
  target?: string;
  float: boolean;
  filter?: Filter;
  wrap?: Wrap;
  size(width: number, height: number, numbers: Record<string, number>): [number, number];
  made: [number, number];
  channels: (Texture | undefined)[];
  uniforms: Record<string, UniformInput | Texture>;
  program?: Program;
  refs: Map<string, Texture>;
}
interface Bound { ref: { texture?: string; buffer?: string }; width: number; height: number }

export interface FrameArgs {
  time: number;
  frame: number;
  fps: number;
  duration: number;
  size: Size;              // the box, in units
  density: number;
  width: number;           // the picture, in pixels
  height: number;
  inset?: number;          // pixels of room around the box in the picture (an effect's padding)
  pool: SurfacePool;
  preview: boolean;
  given?: Partial<Record<Given, Pixels>>;
  // The pictures it is applied to as they were at an earlier time (seconds, as \`time\`), for a shader whose
  // buffers remember: a frame drawn out of order replays the frames before it, each with its own input. Without
  // it, the replayed frames are given this frame's pictures.
  redraw?: (time: number) => Promise<Partial<Record<Given, Pixels>>>;
  progress?: number;
  // a transition's progress at another time, for the same replay
  progressAt?: (time: number) => number;
}

const GUESSES: Record<Given, string[]> = {
  input: ['inputImage', 'image', 'u_image', 'tex', 'u_tex', 'texture', 'u_texture', 'tDiffuse', 'source', 'src', 'iChannel0', 'u_sampler', 'sampler'],
  from: ['from', 'u_from', 'tFrom', 'fromTexture', 'startImage', 'tex0', 'texture1', 'u_texture1', 'iChannel0'],
  to: ['to', 'u_to', 'tTo', 'toTexture', 'endImage', 'tex1', 'texture2', 'u_texture2', 'iChannel1']
};
const COUNTS: Record<string, number> = { float: 1, int: 1, uint: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4, ivec2: 2, ivec3: 3, ivec4: 4, uvec2: 2, uvec3: 3, uvec4: 4, bvec2: 2, bvec3: 3, bvec4: 4, mat2: 4, mat3: 9, mat4: 16 };

const isTexture = (value: unknown): value is Texture => !!value && typeof value === 'object' && !Array.isArray(value) && 'id' in value && 'bare' in value;
const isTextureInput = (value: unknown): value is TextureInput =>
  isLayer(value) || isSource(value) || (!!value && typeof value === 'object' && !Array.isArray(value) && ('source' in value || 'pixels' in value || 'buffer' in value));

export class ShaderProgram {
  readonly dialect: Dialect;
  readonly label: string;
  // an ISF shader's own description: its inputs, their ranges and defaults
  readonly isf: IsfHeader | undefined;
  // true once compiled, if a pass reads what an earlier frame left: frames must then be drawn in order
  stateful = false;
  private readonly passes: Pass[] = [];
  private readonly textures: Texture[] = [];
  private readonly defaults: Record<string, number | number[]>;
  private readonly role: Role;
  private readonly names: Partial<Record<Given, string>>;
  private readonly mouse: ShaderCode['mouse'];
  private readonly premultiplied: boolean;
  private runner: Runner | undefined;
  private prefix = '';
  private ready = false;
  private sent = new Map<Texture, string>();
  // For a shader whose buffers remember, one set of buffers for each use of it (the same effect on two layers is
  // two uses), each with the last frame it drew
  private uses = new Map<string, { index: number; prefix: string }>();
  private calls = { frame: Number.NaN, counts: new Map<string, number>() };

  constructor(code: string, options: ShaderCode = {}, role: Role = 'source', names: Partial<Record<Given, string>> = {}) {
    if (typeof code !== 'string' || !code.trim()) throw new TenvideoError('shader: give the shader\'s code as text');
    this.dialect = options.dialect ?? detectDialect(code);
    this.label = options.name ? `shader "${options.name}"` : 'shader';
    this.role = role;
    this.names = names;
    this.mouse = options.mouse;
    this.premultiplied = options.premultiplied ?? false;
    if (this.premultiplied && this.dialect !== 'shadertoy' && this.dialect !== 'transition') throw new TenvideoError(`${this.label}: \`premultiplied\` is for Shadertoy and gl-transitions code; this is ${this.dialect === 'isf' ? 'an ISF shader' : 'a plain fragment shader'}, which can do the same itself`);
    const shared = this.normalise(options.uniforms);
    const whole = (scale = 1) => (width: number, height: number): [number, number] => [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
    const pass = (rest: Omit<Pass, 'index' | 'made' | 'refs'>, index = this.passes.length) => this.passes.push({ ...rest, index, made: [1, 1], refs: new Map() });

    if (this.dialect === 'isf') {
      const isf = readIsf(code);
      this.isf = isf.header;
      // (every pass runs the same code, told which pass it is. The last draws the picture.)
      const all = isf.header.PASSES?.length ? isf.header.PASSES : [{}];
      const targets = [...new Set(all.slice(0, -1).map(each => each.TARGET).filter((name): name is string => !!name))];
      const stage = wrap(code, 'isf', { isf: { ...isf, targets } });
      all.forEach((each, index) => {
        const last = index === all.length - 1;
        if (!last && !each.TARGET) return;
        pass({
          label: this.label, stage, target: last ? undefined : each.TARGET, float: !!each.FLOAT, filter: 'linear', wrap: 'clamp', channels: [], uniforms: shared,
          size: (width, height, numbers) => { const known = { ...numbers, WIDTH: width, HEIGHT: height }; return [isfSize(each.WIDTH, width, known), isfSize(each.HEIGHT, height, known)]; }
        }, index);
      });
      this.defaults = { ...isfDefaults(isf.header), ...uniformDefaults(code) };
    } else {
      this.defaults = {};
      for (const [name, given] of Object.entries(options.buffers ?? {})) {
        const buffer = typeof given === 'string' ? { code: given } : given;
        if (!/^\w+$/.test(name) || name === 'input' || name === 'from' || name === 'to') throw new TenvideoError(`${this.label}: "${name}" cannot be a buffer's name`);
        const dialect = detectDialect(buffer.code);
        if (dialect === 'isf' || dialect === 'transition') throw new TenvideoError(`${this.label}: buffer ${name} is ${dialect === 'isf' ? 'an ISF shader' : 'a transition'}: a buffer is Shadertoy code or a plain fragment shader`);
        pass({
          label: `${this.label}, buffer ${name}`, stage: wrap(buffer.code, dialect, { common: options.common }), target: name,
          float: buffer.float ?? dialect === 'shadertoy', filter: buffer.filter ?? 'linear', wrap: buffer.wrap ?? 'clamp', size: whole(buffer.scale),
          channels: (buffer.channels ?? []).map(channel => this.texture(channel)), uniforms: { ...shared, ...this.normalise(buffer.uniforms) }
        });
        Object.assign(this.defaults, uniformDefaults(buffer.code));
      }
      const channels = (options.channels ?? []).map(channel => this.texture(channel));
      // (a Shadertoy shader used on a picture reads it where Shadertoy would have put one: channel 0, and 1)
      if (this.dialect === 'shadertoy' && role === 'effect') channels[0] ??= this.texture('input');
      if (this.dialect === 'shadertoy' && role === 'transition') { channels[0] ??= this.texture('from'); channels[1] ??= this.texture('to'); }
      pass({ label: this.label, stage: wrap(code, this.dialect, { common: options.common, unmultiply: this.premultiplied }), float: false, size: whole(), channels, uniforms: shared });
      Object.assign(this.defaults, uniformDefaults(code));
    }

    // a name that is in none of the code is a mistake worth saying so about (one that is declared but unused is not)
    const declared = new Set(this.passes.flatMap(each => [...declaredUniforms(each.stage.fragment).keys()]));
    for (const each of this.passes) for (const name of Object.keys(each.uniforms))
      if (!declared.has(name)) throw new TenvideoError(`${this.label}: it has no uniform named "${name}". Its uniforms: ${[...declared].filter(known => !/^(fw_|i[A-Z]|_)/.test(known)).join(', ') || 'none of its own'}`);
  }

  private normalise(uniforms: Record<string, UniformInput | TextureInput> | undefined): Record<string, UniformInput | Texture> {
    const out: Record<string, UniformInput | Texture> = {};
    for (const [name, value] of Object.entries(uniforms ?? {})) if (value !== undefined) out[name] = isTextureInput(value) ? this.texture(value)! : (value as UniformInput);
    return out;
  }

  private texture(input: ChannelInput): Texture | undefined {
    if (input === undefined || input === null) return undefined;
    let made: Texture;
    if (input === 'input' || input === 'from' || input === 'to') {
      // (one texture for each, however many samplers read it)
      const before = this.textures.find(texture => texture.given === input);
      if (before) return before;
      made = { id: 0, bare: false, given: input };
    } else if (typeof input === 'string') made = { id: 0, bare: false, buffer: input };
    else if (isLayer(input)) made = { id: 0, bare: false, layer: input };
    else if (isSource(input)) made = { id: 0, bare: true, layer: toLayer(input) };
    else {
      const set = [input.source, input.pixels, input.buffer].filter(value => value !== undefined).length;
      if (set !== 1) throw new TenvideoError(`${this.label}: a texture is one of { source }, { pixels } and { buffer }`);
      made = { ...input, id: 0, bare: !!input.source && !isLayer(input.source), layer: input.source ? toLayer(input.source) : undefined };
    }
    made.id = this.textures.push(made);
    return made;
  }

  // the sources its textures are drawn from, to be prepared and disposed of with whatever uses the shader
  sources(): Source[] {
    return this.textures.flatMap(texture => (texture.layer ? [...layerSources(texture.layer)] : []));
  }

  // What a render's prepare does for it: its textures' sources made ready, and its code compiled, so that a
  // mistake in it is reported before the first frame
  async prepare(context: PrepareContext): Promise<void> {
    for (const source of this.sources()) await context.prepare(source);
    await this.compile(await useRunner(context.log));
  }

  private async compile(runner: Runner): Promise<void> {
    if (this.runner !== runner) {
      // (a runner started since this was last drawn knows none of it)
      this.runner = runner;
      this.prefix = runner.instance();
      this.ready = false;
      this.sent.clear();
      this.uses.clear();
    }
    if (this.ready) return;
    for (const pass of this.passes) {
      try { pass.program = await runner.compile(pass.stage.vertex, pass.stage.fragment); }
      catch (error) { throw error instanceof ShaderCompileError ? new TenvideoError(explain(error, pass.label, pass.stage.parts)) : error; }
    }
    this.stateful = false;
    for (const pass of this.passes) {
      const samplers = pass.program!.uniforms.filter(uniform => uniform.type.startsWith('sampler'));
      const unsupported = samplers.find(uniform => uniform.type !== 'sampler2D');
      if (unsupported) throw new TenvideoError(`${pass.label}: "${unsupported.name}" is a ${unsupported.type}. Only flat pictures (sampler2D) can be given to a shader so far`);
      pass.refs = new Map();
      for (const { name } of samplers) { const texture = this.refOf(pass, name); if (texture) pass.refs.set(name, texture); }
      // what the shader is applied to, where nothing has said which sampler that is: by the usual names, then by the order they are declared in
      const wanted: Given[] = pass.target ? [] : this.role === 'effect' ? ['input'] : this.role === 'transition' ? ['from', 'to'] : [];
      const order = [...declaredUniforms(pass.stage.fragment).keys()];
      for (const given of wanted) {
        if (this.passes.some(other => [...other.refs.values()].some(texture => texture.given === given))) continue;
        const free = samplers.map(uniform => uniform.name).filter(name => !pass.refs.has(name)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
        // (a shader that reads no picture at all is still an effect: it replaces the layer's)
        const name = GUESSES[given].find(guess => free.includes(guess)) ?? free[0];
        if (name) pass.refs.set(name, this.texture(given)!);
      }
      for (const texture of pass.refs.values()) {
        if (!texture.buffer) continue;
        const maker = this.passes.findIndex(other => other.target === texture.buffer);
        if (maker < 0) throw new TenvideoError(`${pass.label}: it reads a buffer named "${texture.buffer}", and there is none. Buffers: ${this.passes.filter(other => other.target).map(other => other.target).join(', ') || 'none'}`);
        if (maker >= this.passes.indexOf(pass)) this.stateful = true;
      }
    }
    this.ready = true;
  }

  private refOf(pass: Pass, name: string): Texture | undefined {
    const own = pass.uniforms[name];
    if (isTexture(own)) return own;
    const channel = /^iChannel([0-3])$/.exec(name);
    if (channel && pass.channels[+channel[1]]) return pass.channels[+channel[1]];
    const given = (Object.keys(this.names) as Given[]).find(key => this.names[key] === name)
      ?? (name === 'fw_from' || (this.dialect === 'isf' && name === 'startImage') ? 'from' : name === 'fw_to' || (this.dialect === 'isf' && name === 'endImage') ? 'to' : this.dialect === 'isf' && name === 'inputImage' ? 'input' : undefined);
    if (given) return this.texture(given);
    if (this.passes.some(other => other.target === name)) return this.texture(name);
    return undefined;
  }

  // Draws the frame at `args.time` and gives back its pixels
  async render(args: FrameArgs): Promise<Pixels> {
    const runner = await useRunner();
    await this.compile(runner);
    const limit = Math.min(8192, runner.info.maxTexture);
    if (args.width > limit || args.height > limit) throw new TenvideoError(`${this.label}: a ${args.width}×${args.height} picture was asked for; ${limit} pixels a side is the most a shader can draw`);
    const once = new Map<Texture, Bound>();
    let data: Buffer | undefined;
    if (!this.stateful) data = await this.step(runner, args, args.time, true, true, once, this.prefix, args.given);
    else {
      // Its buffers hold what earlier frames left: every frame up to this one has to have been drawn, in order.
      // A render asks for them in order and each costs one step; a jump back (or a first still at 5 seconds)
      // starts over from frame 0, each frame replayed with its own input where the caller can redraw it.
      const index = Math.max(0, Math.round(args.time * args.fps));
      const use = this.use(args, index);
      if (index < use.index) { await runner.forget(use.prefix, true); use.index = -1; }
      for (let earlier = use.index + 1; earlier < index; earlier++) {
        const time = earlier / args.fps;
        await this.step(runner, args, time, false, true, once, use.prefix, args.redraw ? await args.redraw(time) : args.given);
      }
      data = await this.step(runner, args, index / args.fps, true, index !== use.index, once, use.prefix, args.given);
      use.index = index;
    }
    if (!data) throw new TenvideoError(`${this.label}: nothing came back from the shader engine`);
    return { data, width: args.width, height: args.height };
  }

  // Which use of the shader this call is. A use is told by the size it draws at and the output frame its time
  // began on (a layer's start, a transition's); uses alike in both are told apart by the order they are drawn in
  // within a frame, which is the same from frame to frame.
  private use(args: FrameArgs, index: number): { index: number; prefix: string } {
    if (args.frame !== this.calls.frame) this.calls = { frame: args.frame, counts: new Map() };
    const base = `${args.width}x${args.height}@${args.frame - index}`, nth = this.calls.counts.get(base) ?? 0;
    this.calls.counts.set(base, nth + 1);
    const key = `${base}#${nth}`;
    let use = this.uses.get(key);
    if (!use) { use = { index: -1, prefix: `${this.prefix}u${this.uses.size}/` }; this.uses.set(key, use); }
    return use;
  }

  private async step(runner: Runner, args: FrameArgs, time: number, read: boolean, buffers: boolean, once: Map<Texture, Bound>, prefix: string, given: FrameArgs['given']): Promise<Buffer | undefined> {
    const info: ShaderInfo = {
      duration: args.duration, fps: args.fps, density: args.density, inset: args.inset ?? 0, size: args.size, pixels: { width: args.width, height: args.height },
      progress: (args.progressAt ? args.progressAt(time) : args.progress) ?? (Number.isFinite(args.duration) && args.duration > 0 ? clamp(time / args.duration) : 0)
    };
    // every pass's values and size first: a pass may read a buffer that a later one makes
    const values = this.passes.map(pass => {
      const found: Record<string, UniformValue> = {};
      for (const uniform of pass.program!.uniforms) {
        const given = pass.uniforms[uniform.name];
        if (given !== undefined && !isTexture(given)) found[uniform.name] = typeof given === 'function' ? given(time, info) : given;
        else if (this.defaults[uniform.name] !== undefined) found[uniform.name] = this.defaults[uniform.name];
      }
      if (pass.target) pass.made = pass.size(args.width, args.height, Object.fromEntries(Object.entries(found).filter((entry): entry is [string, number] => typeof entry[1] === 'number')));
      return found;
    });

    const drawn = new Map<Texture, Bound>();
    const requests: PassRequest[] = [];
    for (const [at, pass] of this.passes.entries()) {
      if (pass.target ? !buffers : !read) continue;
      const [width, height] = pass.target ? pass.made : [args.width, args.height];
      const samplers: PassRequest['samplers'] = {}, sizes: Record<string, [number, number]> = {};
      // (sizes are told even of pictures the shader never samples: it may only ask how big one is)
      for (const other of this.passes) if (other.target) sizes[other.target] = other.made;
      if (this.dialect === 'isf' && given?.input) sizes.inputImage = [given.input.width, given.input.height];
      const asksSizes = pass.program!.uniforms.some(uniform => uniform.name === 'iChannelResolution');
      for (const [n, texture] of pass.channels.entries()) {
        if (!texture || !asksSizes || pass.refs.has(`iChannel${n}`)) continue;
        const bound = await this.bind(runner, texture, args, time, once, drawn, prefix, given);
        sizes[`iChannel${n}`] = [bound.width, bound.height];
      }
      for (const [name, texture] of pass.refs) {
        const bound = await this.bind(runner, texture, args, time, once, drawn, prefix, given);
        samplers[name] = bound.ref;
        sizes[name] = [bound.width, bound.height];
      }
      const standard = this.standard(pass, time, info, args, width, height, sizes);
      const uniforms: PassRequest['uniforms'] = {};
      for (const uniform of pass.program!.uniforms) {
        if (uniform.type.startsWith('sampler')) continue;
        uniforms[uniform.name] = this.wire(pass, uniform, values[at][uniform.name] ?? standard[uniform.name] ?? 0);
      }
      requests.push({
        program: pass.program!.id, target: pass.target ? `${prefix}${pass.target}` : undefined, width, height,
        float: pass.float, filter: pass.filter, wrap: pass.wrap, uniforms, samplers
      });
    }
    return runner.render(args.width, args.height, requests, read);
  }

  // The values of the names shaders usually give to time, size and the rest, whichever of them this one has
  private standard(pass: Pass, time: number, info: ShaderInfo, args: FrameArgs, width: number, height: number, sizes: Record<string, [number, number]>): Record<string, number | number[]> {
    const frame = Math.max(0, Math.round(time * args.fps)), size = [width, height, 1];
    let mouse = [0, 0, 0, 0];
    if (this.mouse !== undefined) {
      // (units from the top left, to pixels from the bottom left)
      const inset = args.inset ?? 0, kx = (args.width - inset * 2) / args.size.width, ky = (args.height - inset * 2) / args.size.height;
      const [x, y, clickX = x, clickY = y] = resolve(this.mouse, time, info);
      mouse = [x * kx + inset, args.height - (y * ky + inset), clickX * kx + inset, args.height - (clickY * ky + inset)].map(value => (value * width) / args.width);
    }
    const out: Record<string, number | number[]> = {
      iResolution: size, resolution: size, u_resolution: size, uResolution: size, RENDERSIZE: size,
      iTime: time, time, u_time: time, uTime: time, TIME: time, iGlobalTime: time,
      iTimeDelta: 1 / args.fps, TIMEDELTA: 1 / args.fps, iFrameRate: args.fps, iFrame: frame, FRAMEINDEX: frame, frame, u_frame: frame,
      iMouse: mouse, mouse: [mouse[0] / width, mouse[1] / height], u_mouse: [mouse[0], mouse[1]],
      iDate: [1970, 0, 1, time], DATE: [1970, 0, 1, time], iSampleRate: 44100,
      iProgress: info.progress, progress: info.progress, ratio: width / height, iDensity: (args.density * width) / args.width, PASSINDEX: pass.index,
      iChannelTime: [time, time, time, time],
      iChannelResolution: [0, 1, 2, 3].flatMap(n => [...(sizes[`iChannel${n}`] ?? [0, 0]), 1])
    };
    for (const [name, [w, h]] of Object.entries(sizes)) out[`_${name}_size`] = out[`${name}_size`] = out[`${name}Size`] = out[`${name}Resolution`] = [w, h, 1];
    return out;
  }

  // a value as the numbers its uniform takes
  private wire(pass: Pass, uniform: UniformInfo, value: UniformValue): number | number[] {
    const each = COUNTS[uniform.type];
    if (!each) throw new TenvideoError(`${pass.label}: uniform "${uniform.name}" is a ${uniform.type}, which cannot be set from here`);
    const count = each * uniform.size;
    let list: readonly number[];
    if (typeof value === 'boolean') list = [value ? 1 : 0];
    else if (typeof value === 'number') list = count === 1 || uniform.size > 1 || uniform.type.startsWith('mat') ? [value] : Array<number>(count).fill(value);
    else if (typeof value === 'string') {
      if (uniform.type !== 'vec3' && uniform.type !== 'vec4') throw new TenvideoError(`${pass.label}: uniform "${uniform.name}" is a ${uniform.type}, and was given the text "${value}". A colour goes in a vec3 or a vec4`);
      const [r, g, b, a] = parseColor(value);
      list = [r / 255, g / 255, b / 255, a];
    } else list = value;
    if (list.length < count) throw new TenvideoError(`${pass.label}: uniform "${uniform.name}" (${uniform.type}${uniform.size > 1 ? `[${uniform.size}]` : ''}) takes ${count} number${count === 1 ? '' : 's'}, and was given ${list.length}`);
    if (list.some(number => typeof number !== 'number' || Number.isNaN(number))) throw new TenvideoError(`${pass.label}: uniform "${uniform.name}" was given something that is not a number`);
    return count === 1 ? list[0] : list.slice(0, count);
  }

  private async bind(runner: Runner, texture: Texture, args: FrameArgs, time: number, once: Map<Texture, Bound>, drawn: Map<Texture, Bound>, prefix: string, given: FrameArgs['given']): Promise<Bound> {
    if (texture.buffer) {
      const maker = this.passes.find(pass => pass.target === texture.buffer)!;
      return { ref: { buffer: `${prefix}${texture.buffer}` }, width: maker.made[0], height: maker.made[1] };
    }
    const before = once.get(texture) ?? drawn.get(texture);
    if (before) return before;
    const key = `${this.prefix}t${texture.id}`, sampling = { filter: texture.filter ?? 'linear', wrap: texture.wrap ?? 'clamp', premultiply: this.premultiplied && !texture.pixels };
    const limit = Math.min(8192, runner.info.maxTexture);
    let bound: Bound;

    if (texture.given) {
      const picture = given?.[texture.given];
      if (!picture) throw new TenvideoError(`${this.label}: it reads "${texture.given}", which only ${texture.given === 'input' ? 'an effect' : 'a transition'} has: use it with ${texture.given === 'input' ? 'shaderEffect()' : 'shaderTransition()'}`);
      await runner.texture(key, picture.data, picture.width, picture.height, sampling);
      bound = { ref: { texture: key }, width: picture.width, height: picture.height };
      // (sent again for each frame of a replay, which may have pictures of its own)
      drawn.set(texture, bound);
      return bound;
    }
    if (texture.pixels) {
      const { data, width, height } = texture.pixels;
      if (data.length !== width * height * 4) throw new TenvideoError(`${this.label}: a texture's pixels are ${data.length} bytes, which is not ${width}×${height} of RGBA`);
      if (!this.sent.has(texture)) { await runner.texture(key, data, width, height, sampling); this.sent.set(texture, 'pixels'); }
      bound = { ref: { texture: key }, width, height };
      once.set(texture, bound);
      return bound;
    }

    const item = texture.layer!, own = texture.bare ? item.source.size : undefined;
    const still = texture.still ?? (texture.bare && item.source.kind === 'image');
    let width: number, height: number, pixelsPerUnit = 1;
    if (own) {
      pixelsPerUnit = Math.min(texture.scale ?? (still ? 1 : args.density), limit / Math.max(own.width, own.height));
      width = Math.max(1, Math.round(own.width * pixelsPerUnit));
      height = Math.max(1, Math.round(own.height * pixelsPerUnit));
    } else { width = args.width; height = args.height; }
    bound = { ref: { texture: key }, width, height };
    const mark = `${width}x${height}`;
    if (!still || this.sent.get(texture) !== mark) {
      const surface = args.pool.acquire(width, height);
      try {
        const ctx = surface.ctx;
        if (own) {
          ctx.scale(width / own.width, height / own.height);
          await item.source.draw(ctx, { time, frame: args.frame, fps: args.fps, size: own, duration: args.duration, density: pixelsPerUnit, pool: args.pool, preview: args.preview });
        } else {
          // (in the shader's own box and time, lined up with the picture the shader is drawing)
          const inset = args.inset ?? 0;
          ctx.setTransform((width - inset * 2) / args.size.width, 0, 0, (height - inset * 2) / args.size.height, inset, inset);
          await drawLayer(ctx, item, { time, size: args.size, duration: args.duration, frame: args.frame, fps: args.fps, pool: args.pool, preview: args.preview });
        }
        await runner.texture(key, surface.ctx.getImageData(0, 0, width, height).data, width, height, sampling);
      } finally { args.pool.release(surface); }
      this.sent.set(texture, mark);
    }
    (still ? once : drawn).set(texture, bound);
    return bound;
  }

  // frees what it holds in the engine
  async dispose(): Promise<void> {
    const runner = this.runner;
    this.runner = undefined;
    this.ready = false;
    this.sent.clear();
    this.uses.clear();
    if (runner) await runner.forget(this.prefix).catch(() => {});
  }
}
