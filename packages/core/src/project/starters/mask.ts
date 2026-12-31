import { defineSegment, layer, matte } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Mask', kind: 'layer',
  parameters: {
    source: { type: 'segment' },
    mask: { type: 'segment' },
    invert: { type: 'boolean', default: false }
  }
}, ({ source, mask, invert }) => ({
  layer: layer(source, { mask: matte(mask, { invert }) })
}));
