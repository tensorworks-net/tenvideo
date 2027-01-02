// ffmpeg.ts in a browser: what is known of a file is what the page's media elements say
import type { MediaInfo } from '../ffmpeg.ts';
import { host } from './host.ts';

export async function probe(file: string): Promise<MediaInfo> {
  const { duration, width, height } = await host().probe(file);
  // (no browser says whether a file has sound: it is taken to have, and is silent if not)
  return {
    duration, start: 0, bytes: 0, bitRate: 0, audio: { codec: '', sampleRate: 0, channels: 0 },
    ...(width && height ? { video: { codec: '', profile: '', pixelFormat: '', width, height, fps: 0, fpsRatio: '', frames: 0, color: '', alpha: false } } : {})
  };
}
