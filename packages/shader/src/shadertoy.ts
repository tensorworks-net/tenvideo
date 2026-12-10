// Shaders as Shadertoy stores them: every tab of one (Image, Buffer A to D, Common) and what each channel reads,
// in one JSON object. It is what the site's API gives (https://www.shadertoy.com/howto#q2) and what the
// export tools save.
//
//   shadertoy('ocean.json')
//   shadertoy(exported, { media: { 'Image.1': image('wood.jpg') } })
//
// A shader's licence is its author's (on Shadertoy, CC BY-NC-SA 3.0 unless the shader says otherwise): check it
// before you publish what you render.
import { readFileSync } from 'node:fs';
import { TenvideoError, seeded } from '@tensorworks-net/tenvideo';
import type { Filter, Wrap } from './engine.ts';
import type { BufferOptions, ChannelInput, Pixels, TextureInput, TextureOptions } from './program.ts';
import { shader, type ShaderOptions, type ShaderSource } from './shader.ts';

interface ToyInput { id?: string | number; channel: number; type?: string; ctype?: string; src?: string; filepath?: string; sampler?: { filter?: string; wrap?: string } }
interface ToyPass { name?: string; type: string; code: string; inputs?: ToyInput[]; outputs?: { id?: string | number; channel?: number }[] }
interface Toy { info?: { name?: string; username?: string; id?: string }; renderpass: ToyPass[] }

export interface NoiseOptions {
  size?: number;           // pixels a side. Default 256
  seed?: number;
  gray?: boolean;          // one value in all of red, green and blue. Default false: four different channels
  filter?: Filter;         // Default 'mipmap'
  wrap?: Wrap;             // Default 'repeat'
}
// Random pixels, the same every time for a seed: what Shadertoy's noise textures are for
export function noiseTexture({ size = 256, seed = 1, gray = false, filter = 'mipmap', wrap = 'repeat' }: NoiseOptions = {}): TextureOptions {
  const random = seeded(seed), data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    const value = Math.floor(random() * 256);
    data[i] = value;
    data[i + 1] = gray ? value : Math.floor(random() * 256);
    data[i + 2] = gray ? value : Math.floor(random() * 256);
    data[i + 3] = gray ? 255 : Math.floor(random() * 256);
  }
  return { pixels: { data, width: size, height: size }, filter, wrap };
}

// one black pixel: what a channel reads when there is nothing for it
const BLACK: Pixels = { data: new Uint8Array([0, 0, 0, 255]), width: 1, height: 1 };

export interface ShadertoyOptions extends Omit<ShaderOptions, 'dialect' | 'buffers' | 'common' | 'channels'> {
  // Pictures for the channels that read Shadertoy's own files (textures, videos), which Tenvideo does not have:
  // by tab and channel ('Image.0', 'Buffer A.2'). Without one, a texture channel gets noise and anything else black.
  media?: Record<string, TextureInput>;
}
export interface ShadertoySource extends ShaderSource {
  // what could not be brought over as it is on Shadertoy (also logged when it is rendered)
  readonly notes: readonly string[];
  readonly credit: string | undefined;
}

// A shader exported from Shadertoy: the JSON as text, as an object, or a file's path
export function shadertoy(exported: string | object, { media = {}, ...options }: ShadertoyOptions = {}): ShadertoySource {
  let data: unknown = exported;
  if (typeof exported === 'string') {
    const text = /^\s*[[{]/.test(exported) ? exported : readFileSync(exported, 'utf8');
    try { data = JSON.parse(text); } catch (error) { throw new TenvideoError(`shadertoy: not JSON: ${(error as Error).message}`); }
  }
  // (the API wraps it in { Shader }, an export of several is a list)
  let toy = (Array.isArray(data) ? data[0] : data) as Toy & { Shader?: Toy };
  if (toy?.Shader) toy = toy.Shader;
  if (!toy || !Array.isArray(toy.renderpass)) throw new TenvideoError('shadertoy: this is not a shader as Shadertoy exports it (it has no "renderpass" list)');

  const notes: string[] = [];
  const letter = (pass: ToyPass, n: number) => /([A-D])\s*$/i.exec(pass.name ?? '')?.[1]?.toUpperCase() ?? 'ABCD'[n];
  const buffers = toy.renderpass.filter(pass => pass.type === 'buffer');
  const names = new Map(buffers.map((pass, n) => [pass, letter(pass, n)]));
  const byOutput = new Map(buffers.flatMap(pass => (pass.outputs ?? []).map(output => [String(output.id), names.get(pass)!] as const)));
  const sampling = new Map<string, { filter?: Filter; wrap?: Wrap }>();
  const filterOf = (input: ToyInput): Filter | undefined => (input.sampler?.filter === 'nearest' ? 'nearest' : input.sampler?.filter === 'mipmap' ? 'mipmap' : input.sampler?.filter === 'linear' ? 'linear' : undefined);
  const wrapOf = (input: ToyInput): Wrap | undefined => (input.sampler?.wrap === 'repeat' ? 'repeat' : input.sampler?.wrap === 'clamp' ? 'clamp' : undefined);

  const channelsOf = (pass: ToyPass, tab: string): ChannelInput[] => {
    const channels: ChannelInput[] = [];
    for (const input of pass.inputs ?? []) {
      const kind = input.ctype ?? input.type ?? '', where = `${tab}.${input.channel}`, given = media[where];
      if (given) { channels[input.channel] = given; continue; }
      if (kind === 'buffer') {
        const name = byOutput.get(String(input.id));
        if (!name) { notes.push(`${where} reads a buffer this export does not have: it gets black`); channels[input.channel] = { pixels: BLACK }; continue; }
        // (a buffer is sampled one way, whoever reads it: the first reader's way)
        if (!sampling.has(name)) sampling.set(name, { filter: filterOf(input), wrap: wrapOf(input) });
        channels[input.channel] = name;
      } else if (kind === 'texture') {
        notes.push(`${where} reads one of Shadertoy's pictures (${input.filepath ?? input.src ?? 'unnamed'}): it gets noise instead. Give your own with media: { '${where}': … }`);
        channels[input.channel] = noiseTexture({ filter: filterOf(input) ?? 'mipmap', wrap: wrapOf(input) ?? 'repeat' });
      } else if (kind === 'cubemap' || kind === 'volume') {
        throw new TenvideoError(`shadertoy: ${where} reads a ${kind}, which Tenvideo's shaders cannot be given yet`);
      } else {
        if (kind !== 'keyboard') notes.push(`${where} reads ${kind || 'something'} (${input.filepath ?? input.src ?? 'unnamed'}): it gets black. Give a picture with media: { '${where}': … }`);
        channels[input.channel] = { pixels: BLACK };
      }
    }
    return channels;
  };

  const image = toy.renderpass.find(pass => pass.type === 'image');
  if (!image) throw new TenvideoError('shadertoy: the export has no Image tab');
  for (const pass of toy.renderpass) if (!['image', 'buffer', 'common'].includes(pass.type)) notes.push(`the ${pass.name ?? pass.type} tab (${pass.type}) is left out`);
  const common = toy.renderpass.filter(pass => pass.type === 'common').map(pass => pass.code).join('\n');
  const passes: Record<string, BufferOptions> = {};
  for (const pass of [...buffers].sort((a, b) => names.get(a)!.localeCompare(names.get(b)!))) passes[names.get(pass)!] = { code: pass.code, channels: channelsOf(pass, `Buffer ${names.get(pass)}`) };
  const channels = channelsOf(image, 'Image');
  for (const [name, how] of sampling) Object.assign(passes[name], how.filter ? { filter: how.filter === 'mipmap' ? 'linear' : how.filter } : {}, how.wrap ? { wrap: how.wrap } : {});

  const credit = toy.info?.name ? `${toy.info.name}${toy.info.username ? ` by ${toy.info.username}` : ''}` : undefined;
  const source = shader(image.code, { name: toy.info?.name, ...options, dialect: 'shadertoy', common: common || undefined, buffers: passes, channels });
  const prepare = source.prepare!.bind(source);
  return Object.assign(source, {
    notes, credit,
    async prepare(this: void, context: Parameters<typeof prepare>[0]) {
      for (const note of notes) context.log.warn(`shadertoy${toy.info?.name ? ` "${toy.info.name}"` : ''}: ${note}`);
      await prepare(context);
    }
  });
}
