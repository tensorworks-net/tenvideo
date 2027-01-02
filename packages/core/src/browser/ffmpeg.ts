// ffmpeg.ts in a browser: what is known of a file is what the page's media elements say
import type { MediaInfo } from '../ffmpeg.ts';
import { host } from './host.ts';

const known = new Map<string, Promise<MediaInfo>>();
export function probe(file: string): Promise<MediaInfo> {
  let info = known.get(file);
  if (!info) {
    // (pictures written out in a script are files too, and can be others each time)
    if (known.size > 5_000) known.clear();
    known.set(file, (info = ask(file)));
    info.catch(() => known.delete(file));
  }
  return info;
}
async function ask(file: string): Promise<MediaInfo> {
  const { duration, width, height } = await host().probe(file);
  // (no browser says whether a file has sound: it is taken to have, and is silent if not)
  return {
    duration, start: 0, bytes: 0, bitRate: 0, audio: { codec: '', sampleRate: 0, channels: 0 },
    ...(width && height ? { video: { codec: '', profile: '', pixelFormat: '', width, height, fps: 0, fpsRatio: '', frames: 0, color: '', alpha: false } } : {})
  };
}
