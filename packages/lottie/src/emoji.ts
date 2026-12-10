// Google's Noto animated emoji, played as Lottie animations.
//
//   animatedEmoji('🎉')
//   animatedEmoji('thumbs-up', { size: 200, speed: 1.5 })
//   layer(animatedEmoji('fire'), { position: [960, 540], duration: 3 })
//
// The animations come from Google's fonts CDN (fonts.gstatic.com/s/e/notoemoji/latest/<codepoints>/lottie.json),
// fetched the first time one is used and kept in the cache folder after that, so a render needs the network only
// once. Google publishes them under CC BY 4.0: a video that shows them should credit "Noto Emoji animations by
// Google". An emoji is named by its character, by one of the names below, or by any of the names Google's own list
// gives it (fetched once and kept too, for names this file does not know).
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultCacheDir, TenvideoError, type PrepareContext } from '@tensorworks-net/tenvideo';
import { lottie, type LottieOptions, type LottieSource } from './index.ts';

const CDN = 'https://fonts.gstatic.com/s/e/notoemoji/latest';
const LIST = 'https://googlefonts.github.io/noto-emoji-animation/data/api.json';

// Common emoji by name (Google's names for them, and a few more), as the CDN's codepoint paths
const NAMES: Record<string, string> = {
  'smile': '1f600', 'smile-with-big-eyes': '1f603', 'grin': '1f604', 'laughing': '1f606', 'joy': '1f602', 'rofl': '1f923', 'wink': '1f609', 'blush': '1f60a',
  'heart-eyes': '1f60d', 'heart-face': '1f970', 'star-struck': '1f929', 'partying-face': '1f973', 'melting': '1fae0', 'upside-down-face': '1f643', 'hug-face': '1f917',
  'thinking-face': '1f914', 'shushing-face': '1f92b', 'zany-face': '1f92a', 'woozy': '1f974', 'pleading': '1f97a', 'mind-blown': '1f92f', 'screaming': '1f631',
  'loudly-crying': '1f62d', 'cry': '1f622', 'angry': '1f620', 'rage': '1f621', 'sunglasses-face': '1f60e', 'nerd-face': '1f913', 'sleep': '1f634', 'yawn': '1f971',
  'salute': '1fae1', 'raised-eyebrow': '1f928', 'rolling-eyes': '1f644', 'x-eyes': '1f635', 'skull': '1f480', 'ghost': '1f47b', 'alien': '1f47d', 'robot': '1f916',
  'clown': '1f921', 'poop': '1f4a9', 'money-face': '1f911', 'thumbs-up': '1f44d', 'thumbs-down': '1f44e', 'clap': '1f44f', 'wave': '1f44b', 'pray': '1f64f',
  'muscle': '1f4aa', 'victory': '270c_fe0f', 'crossed-fingers': '1f91e', 'heart-hands': '1faf6', 'red-heart': '2764_fe0f', 'broken-heart': '1f494',
  'sparkling-heart': '1f496', 'fire': '1f525', 'sparkles': '2728', 'party-popper': '1f389', 'confetti-ball': '1f38a', 'rocket': '1f680', '100': '1f4af',
  'check-mark': '2705', 'cross-mark': '274c', 'warning': '26a0_fe0f', 'light-bulb': '1f4a1', 'trophy': '1f3c6', 'star': '2b50', 'glowing-star': '1f31f',
  'rainbow': '1f308', 'eyes': '1f440', 'bell': '1f514', 'alarm-clock': '23f0', 'hourglass': '23f3', 'birthday-cake': '1f382', 'gift': '1f381', 'balloon': '1f388',
  'fireworks': '1f386', 'money-with-wings': '1f4b8', 'lightning': '26a1', 'snowflake': '2744_fe0f',
  // (other names for some of them)
  'heart': '2764_fe0f', 'tada': '1f389', 'party': '1f973', 'thinking': '1f914', 'cool': '1f60e', 'laugh': '1f602', 'love': '1f60d', 'sob': '1f62d', 'cake': '1f382'
};
// The names this file knows, for lists and errors
export const emojiNames: readonly string[] = Object.keys(NAMES);

// The CDN's path for an emoji character: its codepoints in hexadecimal, joined by '_'
export function emojiCodepoints(emoji: string): string {
  return [...emoji].map(char => char.codePointAt(0)!.toString(16)).join('_');
}
const normal = (name: string) => name.trim().toLowerCase().replace(/^:|:$/g, '').replace(/[\s_]+/g, '-');
const isEmoji = (text: string) => /[^\u0000-ɏ]/.test(text);

export interface AnimatedEmojiOptions extends LottieOptions {
  // Default true: an emoji's animation is a loop, played for as long as its layer lasts
  loop?: boolean | number;
  // where the animations are kept. Default: the render's cache folder
  cacheDir?: string;
}

async function download(url: string, signal?: AbortSignal): Promise<Buffer | undefined> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const reply = await fetch(url, { headers: { 'User-Agent': 'tenvideo-lottie' }, signal });
      if (reply.status === 404) return undefined;
      if (!reply.ok) throw new Error(`the server answered ${reply.status}`);
      return Buffer.from(await reply.arrayBuffer());
    } catch (error) {
      last = error;
      if (signal?.aborted) break;
      await new Promise(done => setTimeout(done, 400 * (attempt + 1)));
    }
  }
  throw new TenvideoError(`animatedEmoji: could not fetch ${url}: ${(last as Error)?.message ?? last}`);
}

// Google's list of the animated emoji (codepoints and names), from the cache when it is there (a month at most)
async function googleList(dir: string, context: PrepareContext | undefined): Promise<{ codepoint: string; tags: string[] }[] | undefined> {
  const file = join(dir, 'list.json');
  try { if (context?.reuse || Date.now() - statSync(file).mtimeMs < 30 * 86400000) return JSON.parse(readFileSync(file, 'utf8')).icons; } catch { /* not kept yet */ }
  try {
    const bytes = await download(LIST, context?.signal);
    if (!bytes) return undefined;
    const icons = JSON.parse(bytes.toString('utf8')).icons;
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify({ icons }));
    return icons;
  } catch (error) {
    // (an old list is better than none)
    try { return JSON.parse(readFileSync(file, 'utf8')).icons; } catch { if (error instanceof TenvideoError) return undefined; throw error; }
  }
}

// The codepoint paths worth trying for what was asked, most likely first
async function candidates(wanted: string, dir: string, context: PrepareContext | undefined): Promise<string[]> {
  if (isEmoji(wanted)) {
    const exact = emojiCodepoints(wanted.trim()), bare = exact.split('_').filter(cp => cp !== 'fe0f').join('_');
    // (Google keeps the variation selector in some names and not in others; its list says which)
    const list = await googleList(dir, context).catch(() => undefined);
    const known = list?.map(icon => icon.codepoint) ?? [];
    const listed = [exact, bare, `${bare}_fe0f`].filter(path => known.includes(path));
    return [...new Set([...listed, exact, bare])];
  }
  const name = normal(wanted);
  if (NAMES[name]) return [NAMES[name]];
  const list = await googleList(dir, context);
  const found = list?.find(icon => icon.tags.some(tag => normal(tag) === name));
  if (found) return [found.codepoint];
  throw new TenvideoError(`animatedEmoji: no animated emoji is named '${wanted}'. Give the emoji itself ('🎉'), or a name: ${emojiNames.slice(0, 24).join(', ')}… (all of Google's names are at https://googlefonts.github.io/noto-emoji-animation/)`);
}

// One of Google's animated emoji, by its character or its name, as a Lottie source
export function animatedEmoji(emoji: string, { cacheDir, loop = true, name, ...options }: AnimatedEmojiOptions = {}): LottieSource {
  let inner: LottieSource | undefined;
  const self: LottieSource = {
    kind: 'emoji', name: name ?? emoji, flat: true,
    async prepare(context) {
      const dir = join(cacheDir ?? context?.cacheDir ?? defaultCacheDir(), 'lottie', 'emoji');
      let file: string | undefined;
      for (const path of await candidates(emoji, dir, context)) {
        const kept = join(dir, `${path}.json`);
        if (existsSync(kept)) { file = kept; break; }
        const bytes = await download(`${CDN}/${path}/lottie.json`, context?.signal);
        if (!bytes) continue;
        mkdirSync(dir, { recursive: true });
        writeFileSync(kept, bytes);
        file = kept;
        break;
      }
      if (!file) throw new TenvideoError(`animatedEmoji: Google has no animation of '${emoji}' (codepoints ${emojiCodepoints(emoji)}). The ones there are: https://googlefonts.github.io/noto-emoji-animation/`);
      inner = lottie(file, { ...options, loop, name: name ?? emoji });
      await context.prepare(inner);
      Object.assign(self, { size: inner.size, duration: inner.duration, info: inner.info, markers: inner.markers });
    },
    draw: (ctx, frame) => inner?.draw(ctx, frame),
    describe: () => `${emoji}${inner?.describe ? `, ${inner.describe()}` : ''}`,
    dispose: () => inner?.dispose?.()
  };
  return self;
}
