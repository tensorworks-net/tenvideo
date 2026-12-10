// Spoken words, captioned as they are said: a short vertical clip with a voice and karaoke captions.
//
//   npx tenvideo render examples/captions.ts
//   npx tenvideo render examples/captions.ts --set look=pop
//   npx tenvideo render examples/captions.ts --set look=subtitles --set size='[1920,1080]'
//   npx tenvideo render examples/captions.ts --set transcribe=true      transcribed here, by whisper.cpp
//
// The voice (assets/speech.m4a) was made with eSpeak NG, and assets/speech.json is what whisper.cpp's tiny.en
// model heard in it, so the clip renders without whisper.cpp. With transcribe=true the words come from
// transcription() instead: whisper.cpp is built the first time (git, CMake and a C++ compiler are needed), and
// the transcript is kept in the cache folder.
//
// Exported: the captions as a layer (`spokenCaptions`) and the clip (`captionsFilm`). To put .srt and .vtt files
// next to the video, writeCaptionFiles('out/captions.mp4', readCaptions(SPEECH_CAPTIONS)) after rendering.
import { join } from 'node:path';
import { audio, composition, ellipse, fade, layer, linearGradient, solid, text, wiggle, type Composition, type Layer, type SizeLike, type Vec2 } from '@tensorworks-net/tenvideo';
import { captions, transcription, type CaptionLook, type CaptionsOptions } from '@tensorworks-net/tenvideo-captions';

export const SPEECH = join(import.meta.dirname, 'assets/speech.m4a');
export const SPEECH_CAPTIONS = join(import.meta.dirname, 'assets/speech.json');

export interface SpokenCaptionsOptions extends CaptionsOptions {
  file?: string;             // the speech. Default: the example's
  transcribe?: boolean;      // transcribe it with whisper.cpp rather than read SPEECH_CAPTIONS. Default false
  model?: string;            // whisper.cpp's model, when transcribing. Default 'tiny.en'
}

// The captions of a recording, as a layer
export function spokenCaptions({ file = SPEECH, transcribe = false, model = 'tiny.en', ...style }: SpokenCaptionsOptions = {}): Layer {
  return layer(captions(transcribe ? transcription(file, { model }) : SPEECH_CAPTIONS, style));
}

export interface CaptionsFilmOptions {
  look?: CaptionLook;        // Default 'karaoke'
  size?: SizeLike;           // Default [1080, 1920], upright for short-form video
  transcribe?: boolean;
  model?: string;
  colors?: [string, string]; // the background's gradient
  highlight?: string;        // the spoken word's box. Default violet
}

export function captionsFilm({ look = 'karaoke', size = [1080, 1920], transcribe = false, model = 'tiny.en', colors = ['#0f172a', '#1e1b4b'], highlight = '#7c3aed' }: CaptionsFilmOptions = {}): Composition {
  const [width, height] = Array.isArray(size) ? size as Vec2 : [(size as { width: number }).width, (size as { height: number }).height];
  const shorter = Math.min(width, height);
  const font = 'Inter, sans-serif';
  const driftX = wiggle(0.15, shorter * 0.08, { seed: 3 }), driftY = wiggle(0.12, shorter * 0.06, { seed: 9 });
  // (the karaoke look with a box that moves from word to word; the others as they come)
  const style: CaptionsOptions = look === 'karaoke'
    ? { look, font, uppercase: true, highlight: { box: highlight, color: '#ffffff', move: 0.12 }, stroke: false }
    : { look, font };
  return composition({
    size: [width, height],
    fps: 30,
    duration: 14.5,
    layers: [
      solid(linearGradient(colors, { angle: 160 })),
      // something slow behind the words, so the frame is not empty
      layer(ellipse({ size: [shorter * 0.9, shorter * 0.9], fill: 'rgba(124, 58, 237, 0.18)' }), { position: (time, info) => [width * 0.5 + driftX(time, info), height * 0.36 + driftY(time, info)] }),
      layer(text('@tensorworks-net/tenvideo-captions', { size: Math.round(shorter * 0.04), weight: 600, font, fill: 'rgba(255, 255, 255, 0.6)' }), { position: [width / 2, height * 0.08], enter: fade() }),
      layer(audio(SPEECH)),
      spokenCaptions({ transcribe, model, ...style })
    ]
  });
}

export default captionsFilm;
