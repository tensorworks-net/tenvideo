// Everything at once: a title card, a browser recording set in a window on a backdrop, captions and a Lottie burst
// timed by moments in the recording, an end card, transitions between them; and its sound, all synthesized: music
// written from a seed, a click for every click and a key for every keystroke of the recording, a chime when the
// box is ticked.
//
//   npx playwright install chromium        (once)
//   npx tenvideo render examples/promo.ts
//   npx tenvideo render examples/promo.ts --set title="Ship list" --set task="Tell everyone" --set music.style=house
//
// Its scenes are exported for other scripts, each with its words and colours as options. Two work with any
// browser recording: `windowed` sets one in a rounded window with a shadow, and `inputSounds` gives its clicks
// and keystrokes their sounds.
import {
  clipRect, composition, crossfade, dropShadow, fade, group, grow, layer, linearGradient, radialGradient, rect, sequence, slide,
  solid, text, timeOf, zoom, type Composition, type Fill, type Layer, type Source, type Vec2
} from '@tensorworks-net/tenvideo';
import type { BrowserSource } from '@tensorworks-net/tenvideo-browser';
import { cues, generate, sfx, song, type GenerateOptions } from '@tensorworks-net/tenvideo-synth';
import { launchList } from './browser.ts';
import { burst } from './lottie.ts';

const font = 'Inter, sans-serif';
export const sky: Fill = linearGradient(['#4338ca', '#7c3aed', '#db2777'], { angle: 120 });
// a soft light from above, over any background
export const glow = (): Source => solid(radialGradient(['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0)'], { center: [0.5, 0.35], radius: 0.8 }));

// ---- 1. the title ----
export function titleScene({ title = 'Launch list', subtitle = 'everything before you press the button', background = sky, seconds = 2.4 }: { title?: string; subtitle?: string; background?: Fill; seconds?: number } = {}): Layer {
  return layer(group({
    layers: [
      solid(background), glow(),
      layer(text(title, { size: 190, weight: 800, font, letterSpacing: -4 }), { position: [960, 480], enter: slide({ distance: 70, duration: 0.9 }) }),
      layer(text(subtitle, { size: 50, font, fill: 'rgba(255, 255, 255, 0.8)' }), { position: [960, 650], start: 0.35, enter: fade({ duration: 0.8 }) })
    ]
  }), { duration: seconds });
}

// ---- 2. the recording, in a window ----
export interface WindowOptions {
  shown?: number;          // the recording's scale. Default 0.78
  middle?: Vec2;           // where its middle sits. Default [960, 500]
  radius?: number;         // of its corners. Default 28
}
// A recording with rounded corners, a pale border and a shadow: the border and the window itself, as two layers
export function windowed(recording: Source, { shown = 0.78, middle = [960, 500], radius = 28 }: WindowOptions = {}): { border: Layer; screen: Layer } {
  const { width, height } = recording.size ?? { width: 1920, height: 1080 };
  return {
    // (a little larger than the window)
    border: layer(rect({ size: [width * shown + 16, height * shown + 16], radius: radius + 8, fill: 'rgba(255, 255, 255, 0.22)' }), { position: middle, enter: grow({ from: 0.94, duration: 0.8 }) }),
    screen: layer(recording, {
      position: middle, scale: shown,
      mask: clipRect({ radius }),
      effects: [dropShadow({ y: 40, blur: 90, color: 'rgba(15, 23, 42, 0.55)' })],
      enter: grow({ from: 0.94, duration: 0.8 })
    })
  };
}

// What a recording did, heard: a click for each of its clicks and a key for each keystroke, each key a little
// different from the last; and `last`, if given, just after its final click. The clicks and keystrokes are known once
// the recording has been made, so this goes in the same group as the recording, after it.
export function inputSounds(recording: BrowserSource, { clicks = 0.7, keys = 0.45, last }: { clicks?: number; keys?: number; last?: { sound: ReturnType<typeof sfx.click>; volume?: number } } = {}): Source {
  return cues(() => {
    const final = recording.moments.filter(moment => moment.type === 'click').at(-1);
    return [
      ...recording.moments.map((moment, i) => moment.type === 'click'
        ? { at: moment.time, sound: sfx.click(), volume: clicks }
        : { at: moment.time, sound: sfx.key({ pitch: [0, 2, -1, 1, -2][i % 5] }), volume: keys }),
      ...(last && final ? [{ at: final.time + 0.08, sound: last.sound, volume: last.volume ?? 0.6 }] : [])
    ];
  }, { name: 'input sounds' });
}

export const caption = (words: string, timing: { start?: () => number; end?: () => number } = {}): Layer =>
  layer(text(words, { size: 46, weight: 600, font }), { position: [960, 990], ...timing, enter: slide({ distance: 24, duration: 0.45 }), exit: fade({ duration: 0.3 }) });

// The launch-list recording in its window, with a caption for each of its three steps and a burst when the box is ticked
export function demoScene({ recording = launchList(), captions = ['Type what has to happen', 'It joins the list', 'Check it off when it is done'], background = sky, ...frame }: { recording?: BrowserSource; captions?: [string, string, string]; background?: Fill } & WindowOptions = {}): Layer {
  const { shown = 0.78, middle = [960, 500] as Vec2 } = frame;
  const { border, screen } = windowed(recording, frame);
  // (moments named in the recording, in this scene's time: usable before the recording has been made)
  const added = timeOf(screen, recording.marker('added')), done = timeOf(screen, recording.marker('done'));
  return layer(group({
    layers: [
      solid(background), glow(),
      border, screen,
      caption(captions[0], { end: added }),
      caption(captions[1], { start: added, end: done }),
      caption(captions[2], { start: done }),
      layer(inputSounds(recording, { last: { sound: sfx.success() } })),
      // a burst where the pointer is when the box is ticked: the pointer's place in the recording, through the
      // window's own position and scale
      layer(burst(), {
        start: done,
        scale: 0.9,
        position: () => {
          const pointer = recording.pointerAt(recording.markers!.done) ?? { x: 960, y: 540 };
          return [middle[0] + (pointer.x - 960) * shown, middle[1] + (pointer.y - 540) * shown];
        }
      })
    ]
  }));
}

// ---- 3. the end ----
export function endScene({ title = 'Made with Tenvideo', subtitle = 'video from code', colors = ['#a5b4fc', '#f9a8d4'], seconds = 2.6 }: { title?: string; subtitle?: string; colors?: string[]; seconds?: number } = {}): Layer {
  return layer(group({
    layers: [
      solid('#0f172a'), glow(),
      layer(text(title, { size: 110, weight: 800, font, fill: linearGradient(colors, { angle: 90 }) }), { position: [960, 500], enter: grow({ from: 0.9, duration: 0.8 }) }),
      layer(text(subtitle, { size: 44, font, fill: '#94a3b8', letterSpacing: 6 }), { position: [960, 640], start: 0.3, enter: fade({ duration: 0.8 }) })
    ]
  }), { duration: seconds });
}

export interface PromoOptions {
  title?: string;
  subtitle?: string;
  task?: string;                           // what the recording types into the list
  captions?: [string, string, string];
  ending?: string;                         // the end card's title
  music?: GenerateOptions;                 // Default { style: 'corporate', seed: 12 }
  volume?: number;                         // of the music. Default 0.4
}

export function promo({ title, subtitle, task, captions, ending, music = {}, volume = 0.4 }: PromoOptions = {}): Composition {
  const opening = titleScene({ title, subtitle });
  return composition({
    size: [1920, 1080],
    fps: 60,
    layers: [
      sequence([opening, zoom({ duration: 0.7 }), demoScene({ recording: launchList({ task }), captions }), crossfade({ duration: 0.6 }), endScene({ title: ending })]),
      layer(song(generate({ style: 'corporate', seed: 12, ...music }), { name: 'promo music', loop: true, fadeIn: 0.4, fadeOut: 1.5 }), { volume }),
      layer(sfx.whoosh({ volume: 0.5 }), { start: 1.9 })
    ]
  });
}

export default promo;
