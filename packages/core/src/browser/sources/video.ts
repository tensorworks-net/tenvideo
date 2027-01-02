// sources/video.ts in a browser: the page's own players decode, and give a picture when asked for one
import { audioClip, clipLevel } from '../../audio.ts';
import { drawPicture } from '../../canvas.ts';
import { probe } from '../../ffmpeg.ts';
import { fileName } from '../../files.ts';
import type { Source } from '../../source.ts';
import type { VideoOptions } from '../../sources/video.ts';
import { TenvideoError, toSize } from '../../types.ts';
import { host, whenReady } from '../host.ts';

// The players of a composition are told apart by the order in which it makes its videos, so that one that is made again after a
// change goes on with the same players.
let made = new Map<string, number>();
export const beginPlayers = (): void => { made = new Map(); };

export function video(file: string, { name, size, muted = false, volume = 1, pitch = 0, loop = false }: VideoOptions = {}): Source {
  const count = made.get(file) ?? 0, player = `${file}/${count}`;
  made.set(file, count + 1);
  let length = 0, wrong: unknown;
  const within = (time: number) => loop && length > 0 ? ((time % length) + length) % length : Math.min(length, Math.max(0, time));
  const self: Source = {
    kind: 'video', name: name ?? fileName(file), flat: true,
    size: size ? toSize(size) : undefined,
    async prepare() {
      // (one that this browser cannot play is missed where it would be seen, and nowhere else: it can still be rendered)
      try {
        const { video, duration } = await probe(file);
        if (!video) throw new TenvideoError('This browser finds no picture in that video.');
        self.size ??= { width: video.width, height: video.height };
        length = duration;
        self.duration = loop ? undefined : length;
      } catch (error) { wrong = error; self.size ??= { width: 16, height: 9 }; }
    },
    async draw(ctx, frame) {
      if (wrong) throw wrong;
      const picture = await host().frame(file, within(frame.time), player, Math.ceil(frame.size.width * frame.density));
      drawPicture(ctx, picture as unknown as Parameters<typeof drawPicture>[1], frame.size.width, frame.size.height, frame.density);
      picture.close();
    },
    audio: () => (muted || wrong || (typeof volume === 'number' && volume <= 0) ? [] : [audioClip(file, {
      duration: loop ? 86_400 : length, ...clipLevel(volume, loop ? Infinity : length), ...(pitch ? { pitch } : {}), ...(loop ? { cycle: { from: 0, length } } : {})
    })]),
    describe: () => (self.size ? `${self.size.width}×${self.size.height}, ${length.toFixed(2)}s${loop ? ', looping' : ''}` : '')
  };
  whenReady(self, time => { if (!wrong) host().ready?.(file, within(time), player); });
  return self;
}
