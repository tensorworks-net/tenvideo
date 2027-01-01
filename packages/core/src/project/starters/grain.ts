import { defineSegment, grain, layer } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Film grain', kind: 'layer',
  parameters: {
    video: { type: 'video' },
    amount: { type: 'animated', min: 0, max: 1, default: 0.1 },
    size: { type: 'animated', min: 0.5, default: 2 },
    color: { type: 'boolean', default: false },
    trim: { type: 'number', min: 0, default: 0 },
    speed: { type: 'number', min: 0.001, default: 1 }
  }
}, ({ video, amount, size, color, trim, speed }) => ({
  layer: layer(video, { trim, speed, effects: [grain({ amount, size, monochrome: !color })] })
}));
