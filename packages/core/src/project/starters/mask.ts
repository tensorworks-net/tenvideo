import { defineSegment, layer, matte } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Mask', kind: 'layer',
  parameters: {
    video: { type: 'video' },
    mask: { type: 'video', default: null },
    invert: { type: 'boolean', default: false },
    trim: { type: 'number', min: 0, default: 0 },
    speed: { type: 'number', min: 0.001, default: 1 }
  }
}, ({ video, mask, invert, trim, speed }) => ({
  // (all of it is seen until there is a mask, which is trimmed and as fast as what it is over)
  layer: layer(video, { trim, speed, mask: mask ? matte(layer(mask, { trim, speed }), { invert }) : undefined })
}));
