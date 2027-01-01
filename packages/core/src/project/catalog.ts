import type { SegmentDefinition } from './model.ts';

const opacity = { type: 'animated', min: 0, max: 1, default: 1 } as const;
const volume = { type: 'animated', min: 0, default: 1 } as const;
const fit = { type: 'choice', options: ['contain', 'cover', 'fill', 'none'], default: 'contain' } as const;
const playback = {
  trim: { type: 'number', min: 0, default: 0 },
  speed: { type: 'number', min: 0.001, default: 1 },
  loop: { type: 'boolean', default: false },
  volume
} as const;
const transform = {
  opacity, scale: { type: 'animated', min: 0, default: 1 }, rotation: { type: 'animated', default: 0 },
  x: { type: 'animated', default: 0.5 }, y: { type: 'animated', default: 0.5 }
} as const;

// What the scripts in starters/ say of themselves, as plain data: for a browser, without pulling in the renderer.
export const builtins = {
  solid: { id: 'solid', label: 'Color', kind: 'layer', parameters: { color: { type: 'color' }, opacity } },
  text: { id: 'text', label: 'Text', kind: 'layer', parameters: {
    text: { type: 'string' }, font: { type: 'font', default: 'sans-serif' }, size: { type: 'number', min: 1, default: 64 },
    weight: { type: 'number', min: 1, max: 1000, default: 400, editor: 'bold', label: 'Bold' }, italic: { type: 'boolean', default: false },
    color: { type: 'color', default: '#ffffff' }, background: { type: 'color', default: 'transparent' }, ...transform
  } },
  video: { id: 'video', label: 'Video', kind: 'layer', parameters: { asset: { type: 'asset', kind: 'video' }, fit, ...playback, ...transform } },
  image: { id: 'image', label: 'Image', kind: 'layer', parameters: { asset: { type: 'asset', kind: 'image' }, fit, ...transform } },
  audio: { id: 'audio', label: 'Audio', kind: 'layer', parameters: {
    asset: { type: 'asset', kind: 'audio' }, ...playback,
    fadeIn: { type: 'number', min: 0, default: 0 }, fadeOut: { type: 'number', min: 0, default: 0 }
  } },
  film: { id: 'film', label: 'Film', kind: 'layer', parameters: { video: { type: 'video' }, audio: { type: 'audio' } } },
  group: { id: 'group', label: 'Group', kind: 'layer', parameters: { videos: { type: 'video', list: true }, trim: playback.trim, speed: playback.speed, volume, ...transform } },
  mix: { id: 'mix', label: 'Group', kind: 'layer', parameters: { sounds: { type: 'audio', list: true }, trim: playback.trim, speed: playback.speed, volume } },
  grain: { id: 'grain', label: 'Film grain', kind: 'layer', parameters: {
    video: { type: 'video' }, amount: { type: 'animated', min: 0, max: 1, default: 0.1 }, size: { type: 'animated', min: 0.5, default: 2 },
    color: { type: 'boolean', default: false }, trim: playback.trim, speed: playback.speed
  } },
  mask: { id: 'mask', label: 'Mask', kind: 'layer', parameters: {
    video: { type: 'video' }, mask: { type: 'video', default: null }, invert: { type: 'boolean', default: false }, trim: playback.trim, speed: playback.speed
  } },
  adjustment: { id: 'adjustment', label: 'Adjustment', kind: 'layer', parameters: {
    blur: { type: 'animated', min: 0, default: 0 }, saturation: { type: 'animated', min: 0, default: 1 }, opacity
  } },
  transition: { id: 'transition', label: 'Transition', kind: 'transition', parameters: {
    effect: { type: 'choice', options: ['crossfade', 'wipe', 'push', 'dip'], default: 'crossfade' },
    direction: { type: 'choice', options: ['left', 'right', 'top', 'bottom'], default: 'left', when: { effect: ['wipe', 'push'] } },
    ease: { type: 'ease', default: 'linear', editor: 'easing' }
  } },
  control: { id: 'control', label: 'Control', kind: 'control', parameters: { value: { type: 'animated' } }, outputs: ['value'] }
} as const satisfies Record<string, SegmentDefinition>;

// A video with an effect on one thing in it, followed as it moves. Not one of the built-ins, since following takes a
// model: a host gives the renderer objectScript of @tensorworks-net/tenvideo-track for it.
export const objectDefinition = {
  id: 'object', label: 'Video', kind: 'layer', parameters: {
    target: { type: 'target', default: null, editor: 'object', label: 'Object' },
    effect: { type: 'choice', options: ['outline', 'spotlight', 'cutout'], default: 'outline', when: { target: true } },
    color: { type: 'color', default: '#ffffff', when: { target: true, effect: ['outline'] } },
    ...builtins.video.parameters
  }
} as const satisfies SegmentDefinition;

export const projectDefinitions: readonly SegmentDefinition[] = Object.values(builtins);
