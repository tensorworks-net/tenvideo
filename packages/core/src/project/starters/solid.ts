import { defineSegment, layer, solid } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Color', kind: 'layer',
  parameters: {
    color: { type: 'color' },
    opacity: { type: 'animated', min: 0, max: 1, default: 1 }
  }
}, ({ color, opacity }) => ({
  layer: layer(solid(color), { opacity })
}));
