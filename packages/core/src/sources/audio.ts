// Sound from a file (anything FFmpeg reads), as a layer with nothing to see: place it in time with `start`, cut
// it with `trim` and `duration`, set its level with the layer's `volume`. Its fades are of what is heard: music
// that loops under a whole composition fades out where the composition ends.
//
//   layer(audio('music.mp3', { loop: true, fadeOut: 2 }), { volume: keyframes([[0, 1], [4, 1], [4.5, 0.3]]) })
//   audio('voice.wav', { pitch: -3 })        three semitones lower, at the same speed
import type { Animatable } from '../animate.ts';
import { audioClip, clipLevel, type AudioClip } from '../audio.ts';
import { probe } from '../ffmpeg.ts';
import { fileName } from '../files.ts';
import type { Source } from '../source.ts';
import { TenvideoError } from '../types.ts';

export interface AudioOptions {
  name?: string;
  volume?: Animatable<number>;   // 1 is the file's own level: a number, or a function of the sound's own time. Default 1
  fadeIn?: number;       // seconds, at the start of what is heard (the file's, or where its layer cuts in). Default 0
  fadeOut?: number;      // …and at its end
  loop?: boolean;        // repeat for as long as its layer lasts (give the layer a duration, or it runs to its group's end)
  pitch?: number;        // semitones higher (or lower, if negative), at the same speed. Default 0
}

export function audio(file: string, { name, volume = 1, fadeIn = 0, fadeOut = 0, loop = false, pitch = 0 }: AudioOptions = {}): Source {
  let length = 0;
  const self: Source = {
    kind: 'audio', name: name ?? fileName(file), flat: true,
    async prepare() {
      // (at once here; a browser has to wait for the file's length)
      const info = await probe(file);
      if (!info.audio) throw new TenvideoError(`${file} has no sound in it`);
      length = info.duration;
      self.duration = loop ? undefined : length;
    },
    draw() {},
    // (a looping file plays for a day here: the layer showing it cuts it to its own length)
    audio: (): AudioClip[] => [audioClip(file, {
      duration: loop ? 86_400 : length, ...clipLevel(volume, loop ? Infinity : length), fadeIn, fadeOut, loop, fadeAtCuts: true, ...(pitch ? { pitch } : {})
    })],
    describe: () => `${length.toFixed(2)}s${loop ? ', looping' : ''}${pitch ? `, ${pitch > 0 ? '+' : ''}${pitch} semitones` : ''}`
  };
  return self;
}
