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

// Plain data, also available in the browser without pulling in the renderer.
export const builtins = {
  solid: { id: 'solid', kind: 'layer', parameters: { color: { type: 'color' }, opacity } },
  text: { id: 'text', kind: 'layer', parameters: {
    text: { type: 'string' }, font: { type: 'font', default: 'sans-serif' }, size: { type: 'number', min: 1, default: 64 },
    weight: { type: 'number', min: 1, max: 1000, default: 400 }, italic: { type: 'boolean', default: false },
    color: { type: 'color', default: '#ffffff' }, background: { type: 'color', default: 'transparent' }, ...transform
  } },
  video: { id: 'video', kind: 'layer', parameters: { asset: { type: 'asset', kind: 'video' }, fit, ...playback, ...transform } },
  image: { id: 'image', kind: 'layer', parameters: { asset: { type: 'asset', kind: 'image' }, fit, ...transform } },
  audio: { id: 'audio', kind: 'layer', parameters: {
    asset: { type: 'asset', kind: 'audio' }, ...playback,
    fadeIn: { type: 'number', min: 0, default: 0 }, fadeOut: { type: 'number', min: 0, default: 0 }
  } },
  adjustment: { id: 'adjustment', kind: 'layer', parameters: {
    blur: { type: 'animated', min: 0, default: 0 }, saturation: { type: 'animated', min: 0, default: 1 }, opacity
  } },
  mask: { id: 'mask', kind: 'layer', parameters: {
    source: { type: 'segment' }, mask: { type: 'segment' }, invert: { type: 'boolean', default: false }
  } },
  transition: { id: 'transition', kind: 'transition', parameters: {
    effect: { type: 'choice', options: ['crossfade', 'wipe', 'push', 'dip'], default: 'crossfade' },
    direction: { type: 'choice', options: ['left', 'right', 'top', 'bottom'], default: 'left' },
    ease: { type: 'ease', default: 'linear', editor: 'easing' }
  } },
  control: { id: 'control', kind: 'control', parameters: { value: { type: 'animated' } }, outputs: ['value'] }
} as const satisfies Record<string, SegmentDefinition>;

// A video with an effect on one thing in it, followed as it moves. Not one of the built-ins, since following takes a
// model: a host gives the renderer objectScript() of @tensorworks-net/tenvideo-track for it.
export const objectDefinition = {
  id: 'object', kind: 'layer', parameters: {
    ...builtins.video.parameters,
    target: { type: 'target', default: null, editor: 'object', label: 'Object' },
    effect: { type: 'choice', options: ['outline', 'spotlight', 'cutout'], default: 'outline' },
    color: { type: 'color', default: '#ffffff' }
  }
} as const satisfies SegmentDefinition;

export const projectDefinitions: readonly SegmentDefinition[] = Object.values(builtins);
