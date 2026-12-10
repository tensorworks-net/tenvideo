// @tensorworks-net/tenvideo-lottie: Lottie animations as Tenvideo sources.
//
//   import { lottie } from '@tensorworks-net/tenvideo-lottie';
//   layer(lottie('confetti.json'), { start: 2, scale: 2 })
//   lottie('intro.json', { segment: 'logo', speed: 1.5, text: { Title: 'Hello' } })
//   animatedEmoji('🎉')
//
// The animation is played by Skia's own Lottie player (Skottie), from its vectors, at the size in pixels it is
// shown at: sharp at any scale, and placed, timed (`speed`, `trim`, `loop`), masked and filtered like any other
// layer. Its size in units is the animation's own width and height; its length is the animation's (or the
// stretch of it that `segment` names, at the speed asked for).
import { readFileSync } from 'node:fs';
import { basename, dirname, extname, resolve as resolvePath } from 'node:path';
import { clamp, TenvideoError, native, toSize, type Fit, type SizeLike, type Source } from '@tensorworks-net/tenvideo';

export interface LottieOptions {
  name?: string;
  size?: SizeLike | number;   // units to draw it in (a number: a square). Default: the animation's own size
  // how the animation fills `size` when its shape is not the same: 'contain' (Default), 'cover', 'fill', 'none'
  fit?: Fit;
  // where the animation's external images are looked for, when it is given as data. Default: the file's folder
  assets?: string;
  speed?: number;         // Default 1
  reverse?: boolean;      // played from its end to its start. Default false
  // true to play round and round (it then lasts as long as its layer), or how many times to play. Default 1
  loop?: boolean | number;
  // Only a stretch of it: a marker's name (its start and length), or [start, end] in seconds of the animation
  segment?: string | readonly [start: number, end: number];
  // Text layers' text, by the layer's name: { Title: 'Hello' }. A new line is '\n'
  text?: Record<string, string>;
  // Images put in place of the animation's own, by the asset's id ('image_0') or its file name ('img_0.png'): a
  // path or the bytes of a PNG, JPEG, WebP or GIF
  images?: Record<string, string | Uint8Array>;
}

export interface LottieMarker { name: string; time: number; duration: number }   // in seconds of the animation's own time

export interface LottieSource extends Source {
  // the animation's own frame rate, frame count and markers, once prepared (it is drawn at the render's rate, whatever its own)
  info?: { fps: number; frames: number; version: string; markers: LottieMarker[] };
}

// ---- the JSON, read and changed before the player sees it ----
type Json = Record<string, any>;

// A marker's name: Lottie keeps it in `cm`, which some exporters fill with JSON of their own ({"name": "intro"})
function markerName(comment: unknown): string {
  const text = String(comment ?? '');
  if (text.trimStart().startsWith('{')) { try { const parsed = JSON.parse(text); if (typeof parsed?.name === 'string') return parsed.name; } catch { /* the text itself, then */ } }
  return text;
}
export function lottieMarkers(data: Json): LottieMarker[] {
  const fps = Number(data.fr) || 30;
  return (Array.isArray(data.markers) ? data.markers : []).map((marker: Json) => ({ name: markerName(marker.cm), time: (Number(marker.tm) || 0) / fps, duration: (Number(marker.dr) || 0) / fps }));
}

// Every layer list in the animation: its own and those of its precompositions
function* layerLists(data: Json): Generator<Json[]> {
  if (Array.isArray(data.layers)) yield data.layers;
  for (const asset of Array.isArray(data.assets) ? data.assets : []) if (Array.isArray(asset.layers)) yield asset.layers;
}

// Puts `text` into the text layers of those names. Says which names were not found
function replaceText(data: Json, text: Record<string, string>): string[] {
  const found = new Set<string>();
  for (const layers of layerLists(data))
    for (const item of layers) {
      if (item.ty !== 5 || !(item.nm in text)) continue;
      found.add(item.nm);
      // (Lottie breaks lines with a carriage return)
      const value = text[item.nm].replace(/\r?\n/g, '\r');
      for (const key of Array.isArray(item.t?.d?.k) ? item.t.d.k : []) if (key?.s) key.s.t = value;
    }
  return Object.keys(text).filter(name => !found.has(name));
}

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
function mimeOf(bytes: Uint8Array, path?: string): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif';
  if (bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
  return (path && MIME[extname(path).toLowerCase()]) || 'image/png';
}

// Embeds the images given in place of the assets of those ids or file names. Says which were not found
function replaceImages(data: Json, images: Record<string, string | Uint8Array>): string[] {
  const used = new Set<string>();
  for (const asset of Array.isArray(data.assets) ? data.assets : []) {
    if (asset.layers || asset.p === undefined) continue;
    const key = asset.id in images ? asset.id : asset.p in images ? asset.p : undefined;
    if (key === undefined) continue;
    used.add(key);
    const from = images[key];
    let bytes: Uint8Array;
    try { bytes = typeof from === 'string' ? readFileSync(resolvePath(from)) : from; }
    catch (error) { throw new TenvideoError(`lottie: could not read the image for '${key}': ${(error as Error).message}`); }
    asset.u = '';
    asset.p = `data:${mimeOf(bytes, typeof from === 'string' ? from : undefined)};base64,${Buffer.from(bytes).toString('base64')}`;
    asset.e = 1;
  }
  return Object.keys(images).filter(key => !used.has(key));
}

// A Lottie animation from a .json file's path, the JSON as text or bytes, or the parsed object
export function lottie(animation: string | Buffer | object, options: LottieOptions = {}): LottieSource {
  const { name, size, fit = 'contain', assets, speed = 1, reverse = false, loop = false, segment, text, images } = options;
  const isPath = typeof animation === 'string' && !animation.trimStart().startsWith('{');
  if (!(speed > 0)) throw new TenvideoError('lottie: speed must be more than 0 (to play it backwards, set `reverse: true`)');
  let player: InstanceType<typeof native.LottieAnimation> | undefined;
  // the stretch played, in seconds of the animation's own time, and how many times (Infinity: round and round)
  let from = 0, to = 0, times = 1;
  const self: LottieSource = {
    kind: 'lottie', name: name ?? (isPath ? basename(animation as string) : undefined), flat: true,
    size: typeof size === 'number' ? { width: size, height: size } : size ? toSize(size) : undefined,
    prepare() {
      if (!native.LottieAnimation) throw new TenvideoError('this build of @napi-rs/canvas has no Lottie player');
      let data: Json, raw: string | Buffer;
      const file = isPath ? resolvePath(animation as string) : undefined;
      try {
        if (file && /\.lottie$/i.test(file)) throw new TenvideoError('dotLottie (.lottie) archives are not read yet: unzip it and use the .json inside');
        raw = file ? readFileSync(file) : typeof animation === 'string' || Buffer.isBuffer(animation) ? animation : JSON.stringify(animation);
        data = typeof animation === 'object' && !Buffer.isBuffer(animation) ? structuredClone(animation as Json) : JSON.parse(raw.toString());
      } catch (error) {
        if (error instanceof TenvideoError) throw error;
        throw new TenvideoError(`could not load the Lottie animation${isPath ? ` ${animation}` : ''}: ${(error as Error).message}`);
      }
      // (the JSON is given to the player again only when something in it was changed)
      let changed = false;
      if (text && Object.keys(text).length) {
        const missing = replaceText(data, text);
        if (missing.length) throw new TenvideoError(`lottie: no text layer is named ${missing.map(n => `'${n}'`).join(', ')} (its text layers: ${[...layerLists(data)].flat().filter(l => l.ty === 5).map(l => `'${l.nm}'`).join(', ') || 'none'})`);
        changed = true;
      }
      if (images && Object.keys(images).length) {
        const missing = replaceImages(data, images);
        if (missing.length) throw new TenvideoError(`lottie: no image asset has the id or file name ${missing.map(n => `'${n}'`).join(', ')} (its images: ${(data.assets ?? []).filter((a: Json) => !a.layers && a.p !== undefined).map((a: Json) => `'${a.id}' (${a.p.startsWith('data:') ? 'embedded' : a.p})`).join(', ') || 'none'})`);
        changed = true;
      }
      try {
        const where = assets ?? (file ? dirname(file) : undefined);
        player = native.LottieAnimation.loadFromData(changed ? JSON.stringify(data) : raw, where ? { resourcePath: where } : undefined);
      } catch (error) {
        throw new TenvideoError(`could not load the Lottie animation${isPath ? ` ${animation}` : ''}: ${(error as Error).message}`);
      }
      const markers = lottieMarkers(data);
      self.size ??= { width: player.width, height: player.height };
      self.info = { fps: player.fps, frames: player.frames, version: player.version, markers };

      from = 0; to = player.duration;
      if (typeof segment === 'string') {
        const marker = markers.find(one => one.name === segment);
        if (!marker) throw new TenvideoError(`lottie: no marker is named '${segment}' (its markers: ${markers.map(one => `'${one.name}'`).join(', ') || 'none'})`);
        from = marker.time; to = marker.time + marker.duration;
      } else if (segment) [from, to] = [clamp(segment[0], 0, player.duration), clamp(segment[1], 0, player.duration)];
      if (!(to > from)) throw new TenvideoError(`lottie: the segment is empty (${from.toFixed(3)} s to ${to.toFixed(3)} s)`);
      times = loop === true ? Infinity : loop === false ? 1 : Math.max(1, loop);
      const once = (to - from) / speed;
      self.duration = times === Infinity ? undefined : once * times;
      // its markers in its own time as played: within the segment, at the speed, the right way round
      self.markers = Object.fromEntries(markers.filter(one => one.time >= from && one.time <= to).map(one => [one.name, (reverse ? to - one.time : one.time - from) / speed]));
    },
    draw(ctx, frame) {
      if (!player || !(player.duration > 0)) return;
      const length = to - from;
      let t = frame.time * speed;
      // round and round, or the last frame held at and past the end
      t = times > 1 && t < length * times ? t % length : clamp(t, 0, length);
      player.seek(clamp((reverse ? to - t : from + t) / player.duration, 0, 1));
      // (the player draws to a canvas's pixels, whatever transform, clip or opacity its context has, and always in
      // its own shape: so it draws to a surface of its own, at the density the layer is shown at, and that is
      // placed in the box, stretched there if `fit` is 'fill')
      const { width, height } = frame.size;
      let sx = 1, sy = 1;
      if (fit === 'fill') { sx = width / player.width; sy = height / player.height; }
      else if (fit === 'contain' || fit === 'cover') sx = sy = (fit === 'contain' ? Math.min : Math.max)(width / player.width, height / player.height);
      const dw = player.width * sx, dh = player.height * sy, scale = Math.max(sx, sy) * frame.density;
      const w = Math.max(1, Math.ceil(player.width * scale)), h = Math.max(1, Math.ceil(player.height * scale));
      const surface = frame.pool.acquire(w, h);
      player.render(surface.ctx, { x: 0, y: 0, width: w, height: h });
      ctx.save();
      // (what 'cover' and 'none' put outside the box is cut off)
      ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip();
      ctx.drawImage(surface.canvas, 0, 0, w, h, (width - dw) / 2, (height - dh) / 2, dw, dh);
      ctx.restore();
      frame.pool.release(surface);
    },
    describe: () => (player ? `${player.width}×${player.height}, ${player.duration.toFixed(2)}s at ${+player.fps.toFixed(2)} fps` : ''),
    dispose() { player = undefined; }
  };
  return self;
}

export { animatedEmoji, emojiCodepoints, emojiNames, type AnimatedEmojiOptions } from './emoji.ts';
