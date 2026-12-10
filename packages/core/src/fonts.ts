// Fonts from files, URLs and Google Fonts, registered so text sources can use them by family name. Downloads are
// kept in the cache folder, so a font is fetched once and later renders work offline.
//
//   const inter = await googleFont('Inter', { weights: [400, 700] });
//   text('Hello', { font: inter, weight: 700 })
//
//   const brand = await loadFont('https://example.com/fonts/Brand.otf');     // the family named in the file
//   await loadFont('fonts/Display.ttf', 'Display');                          // or the name you give
//
// The cache is the render's: $TENVIDEO_CACHE, else .tenvideo in the working folder (fonts/ inside it).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { extname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { native } from './canvas.ts';
import { TenvideoError } from './types.ts';

export interface FontCacheOptions {
  cacheDir?: string;          // instead of the render's cache folder
}

export interface GoogleFontOptions extends FontCacheOptions {
  weights?: readonly number[];   // Default [400]
  italic?: boolean;              // the italics too, at each weight. Default false
}

// (the rule render.ts uses for its cache folder, repeated here so loading a font needs nothing from rendering)
const cacheRoot = (cacheDir?: string) => join(cacheDir ? resolvePath(cacheDir) : resolvePath(process.env.TENVIDEO_CACHE || '.tenvideo'), 'fonts');
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 20);

// a file written whole or not at all (another render may be reading the cache at the same moment)
function writeAtomically(file: string, data: string | Uint8Array): void {
  const temporary = `${file}.${process.pid}.${Date.now()}.part`;
  writeFileSync(temporary, data);
  renameSync(temporary, file);
}

async function download(url: string, what: string, cached: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { 'user-agent': 'tenvideo' } });
  } catch (error) {
    // (fetch's own message is only "fetch failed": what went wrong is in its cause)
    const reason = (error as Error & { cause?: Error }).cause?.message ?? (error as Error).message;
    throw new TenvideoError(`could not download ${what} from ${new URL(url).host} (${reason}). It is not in the cache (${cached}) either: connect to the internet once to fetch it, or register a font file with registerFont()`);
  }
  return response;
}

const registered = new Set<string>();
// (the face's weight and style are given as @font-face would give them: without them the canvas treats every face
// of a family alike, and the last one registered is drawn for every weight)
function register(file: string, family: string, face: { weight?: number; italic?: boolean } = fontInfo(readFileSync(file))): void {
  const key = `${file}\u0000${family}`;
  if (registered.has(key)) return;
  const descriptors = { weight: face.weight ?? 400, style: face.italic ? 'italic' as const : 'normal' as const };
  if (!native.GlobalFonts.registerFromPath(file, family, descriptors)) throw new TenvideoError(`could not register the font ${file}: the file may be damaged (delete it and it is downloaded again)`);
  registered.add(key);
}

// A family from Google Fonts (fonts.google.com), downloaded once into the cache and registered. Returns the family
// name, for a text's `font`.
export async function googleFont(family: string, { weights = [400], italic = false, cacheDir }: GoogleFontOptions = {}): Promise<string> {
  if (!family.trim()) throw new TenvideoError('googleFont(): give a family name, as fonts.google.com shows it ("Inter", "Playfair Display")');
  const list = [...new Set(weights)].sort((a, b) => a - b);
  if (!list.length || list.some(w => !Number.isInteger(w) || w < 1 || w > 1000)) throw new TenvideoError(`googleFont(): weights are whole numbers from 1 to 1000, such as 400 and 700 (they were ${weights.join(', ')})`);
  const axes = italic ? `ital,wght@${[0, 1].flatMap(i => list.map(w => `${i},${w}`)).join(';')}` : `wght@${list.join(';')}`;
  const url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family.trim()).replace(/%20/g, '+')}:${axes}`;
  const dir = join(cacheRoot(cacheDir), 'google');
  const sheet = join(dir, `${hash(url)}.css`);

  // the stylesheet says which files the family is: kept, so a cached family needs no network at all
  let css = existsSync(sheet) ? readFileSync(sheet, 'utf8') : undefined;
  const faces = (text: string) => [...text.matchAll(/@font-face\s*{([^}]*)}/g)].map(([, body]) => ({
    src: /src:\s*url\(([^)]+)\)/.exec(body)?.[1]?.replace(/["']/g, ''),
    weight: /font-weight:\s*([^;]+)/.exec(body)?.[1]?.trim(),
    style: /font-style:\s*([^;]+)/.exec(body)?.[1]?.trim()
  })).filter(face => face.src);
  const fileOf = (src: string) => join(dir, `${hash(src)}${extname(new URL(src).pathname) || '.ttf'}`);
  if (!css || !faces(css).every(face => existsSync(fileOf(face.src!)))) {
    const response = await download(url, `the font "${family}"`, dir);
    if (!response.ok) {
      const reason = response.status === 400 ? `Google Fonts has no family "${family}"${list.length > 1 || list[0] !== 400 || italic ? ` in weights ${list.join(', ')}${italic ? ' with italics' : ''}` : ''} (check the name and weights on fonts.google.com)` : `Google Fonts answered ${response.status} ${response.statusText}`;
      throw new TenvideoError(`googleFont(): ${reason}`);
    }
    css = await response.text();
    if (!faces(css).length) throw new TenvideoError(`googleFont(): Google Fonts sent no font files for "${family}"`);
    mkdirSync(dir, { recursive: true });
    for (const face of faces(css)) {
      const file = fileOf(face.src!);
      if (existsSync(file)) continue;
      const font = await download(face.src!, `the font "${family}" (${face.style ?? 'normal'} ${face.weight ?? ''})`, dir);
      if (!font.ok) throw new TenvideoError(`googleFont(): could not download ${face.src} (${font.status} ${font.statusText})`);
      writeAtomically(file, new Uint8Array(await font.arrayBuffer()));
    }
    writeAtomically(sheet, css);
  }
  for (const face of faces(css)) register(fileOf(face.src!), family.trim(), { weight: Number.parseInt(face.weight ?? '400', 10) || 400, italic: face.style === 'italic' });
  return family.trim();
}

// A font from a file or a URL (http, https or file), registered under `family`, or under the family name written
// in the font itself. A URL is downloaded once into the cache. Returns the family name.
export async function loadFont(source: string | URL, family?: string, { cacheDir }: FontCacheOptions = {}): Promise<string> {
  const href = source instanceof URL ? source.href : source;
  let file: string;
  if (/^https?:\/\//i.test(href)) {
    const dir = join(cacheRoot(cacheDir), 'url');
    file = join(dir, `${hash(href)}${extname(new URL(href).pathname).toLowerCase() || '.ttf'}`);
    if (!existsSync(file)) {
      const response = await download(href, `the font ${href}`, dir);
      if (!response.ok) throw new TenvideoError(`loadFont(): could not download ${href} (${response.status} ${response.statusText})`);
      mkdirSync(dir, { recursive: true });
      writeAtomically(file, new Uint8Array(await response.arrayBuffer()));
    }
  } else {
    file = /^file:/i.test(href) ? fileURLToPath(href) : resolvePath(href);
    if (!existsSync(file)) throw new TenvideoError(`loadFont(): there is no font file at ${file}`);
  }
  const info = fontInfo(readFileSync(file));
  let name = family ?? info.family;
  if (!name) {
    // (a format whose names cannot be read here: registered as it is, and its name found by what appeared)
    const before = new Set(native.GlobalFonts.families.map(f => f.family));
    if (!native.GlobalFonts.registerFromPath(file)) throw new TenvideoError(`loadFont(): could not register the font ${file}`);
    name = native.GlobalFonts.families.map(f => f.family).find(f => !before.has(f));
    if (!name) throw new TenvideoError(`loadFont(): could not tell the family name of ${file}: give it as loadFont(file, 'Family')`);
  }
  register(file, name, info);
  return name;
}

// What a TrueType or OpenType font (or a collection's first, or a WOFF) says it is: its family name, weight and
// whether it is italic, as far as they can be read
export function fontInfo(data: Uint8Array): { family?: string; weight?: number; italic?: boolean } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (at: number) => String.fromCharCode(data[at], data[at + 1], data[at + 2], data[at + 3]);
  try {
    const tables = new Map<string, Uint8Array>();
    if (tag(0) === 'wOFF') {
      // (WOFF: the same tables, each perhaps compressed)
      const count = view.getUint16(12);
      for (let i = 0; i < count; i++) {
        const at = 44 + i * 20, name = tag(at);
        if (name !== 'name' && name !== 'OS/2') continue;
        const offset = view.getUint32(at + 4), compressed = view.getUint32(at + 8), length = view.getUint32(at + 12);
        const raw = data.subarray(offset, offset + compressed);
        tables.set(name, compressed < length ? new Uint8Array(inflateSync(raw)) : raw);
      }
    } else {
      const start = tag(0) === 'ttcf' ? view.getUint32(12) : 0;
      const count = view.getUint16(start + 4);
      for (let i = 0; i < count; i++) {
        const at = start + 12 + i * 16, offset = view.getUint32(at + 8);
        tables.set(tag(at), data.subarray(offset, offset + view.getUint32(at + 12)));
      }
    }
    const info: { family?: string; weight?: number; italic?: boolean } = {};
    const os2 = tables.get('OS/2');
    if (os2 && os2.length >= 64) {
      const v = new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
      info.weight = v.getUint16(4);
      // (fsSelection: bit 0 italic, bit 9 oblique)
      info.italic = (v.getUint16(62) & 0x201) !== 0;
    }
    const table = tables.get('name');
    if (!table) return info;
    const names = new DataView(table.buffer, table.byteOffset, table.byteLength);
    const count = names.getUint16(2), strings = names.getUint16(4);
    const found: { id: number; platform: number; language: number; value: string }[] = [];
    for (let i = 0; i < count; i++) {
      const at = 6 + i * 12, platform = names.getUint16(at), language = names.getUint16(at + 4), id = names.getUint16(at + 6);
      if (id !== 1 && id !== 16) continue;
      const length = names.getUint16(at + 8), offset = strings + names.getUint16(at + 10), bytes = table.subarray(offset, offset + length);
      // (Windows and Unicode names are UTF-16, big-endian; old Mac ones are one byte a character)
      let value = '';
      if (platform === 1) value = String.fromCharCode(...bytes);
      else for (let k = 0; k + 1 < bytes.length; k += 2) value += String.fromCharCode((bytes[k] << 8) | bytes[k + 1]);
      if (value.trim()) found.push({ id, platform, language, value: value.trim() });
    }
    // the typographic family (16) over the legacy one (1, which names weights other than regular and bold apart)
    const rank = (n: (typeof found)[number]) => (n.id === 16 ? 0 : 10) + (n.platform === 3 ? (n.language === 0x409 ? 0 : 1) : n.platform === 0 ? 2 : 3);
    info.family = found.sort((a, b) => rank(a) - rank(b))[0]?.value;
    return info;
  } catch {
    return {};
  }
}
