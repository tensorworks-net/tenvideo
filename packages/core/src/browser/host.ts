import type { Source } from '../source.ts';

// What a page gives the engine in a browser, where it cannot open files: the scripts run in a worker, and the page they
// belong to has the media elements. A file is named by whatever resolveAsset() of compileProject said it is, and a name is always
// that of the same file: what was found out about one is not asked again.
export interface BrowserHost {
  // how long a video or a sound is and, for a video or a picture, how large
  probe(file: string): Promise<{ duration: number; width?: number; height?: number }>;
  image(file: string): Promise<ImageBitmap>;
  // The picture of a video at a time in it, at most `width` pixels wide if it can be made smaller. `player` says which of
  // the sources that show it asks, always the same for the same one: each plays on from its last picture.
  frame(file: string, time: number, player: string, width: number): Promise<ImageBitmap>;
  // It will be asked for that soon, as the film plays: what takes a while can be done before then
  ready?(file: string, time: number, player: string): void;
}

let current: BrowserHost | undefined;
export const useHost = (host: BrowserHost): void => { current = host; };
export const host = (): BrowserHost => {
  if (!current) throw new Error('useHost() has not been called');
  return current;
};

// What a source does to have its picture ready for a time in it that is about to be drawn
type Ready = (time: number, frame: number) => void;
const readying = new WeakMap<Source, Ready>();
export const whenReady = (source: Source, ready: Ready): void => { readying.set(source, ready); };
export const makeReady = (source: Source, time: number, frame: number): void => readying.get(source)?.(time, frame);
