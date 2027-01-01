import { defineSegment, group, layer } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Group', kind: 'layer',
  parameters: {
    sounds: { type: 'audio', list: true },
    trim: { type: 'number', min: 0, default: 0 },
    speed: { type: 'number', min: 0.001, default: 1 },
    volume: { type: 'animated', min: 0, default: 1 }
  }
}, ({ sounds, trim, speed, volume }) => ({ layer: layer(group({ layers: sounds }), { trim, speed, volume }) }));
