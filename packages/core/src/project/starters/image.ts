import { defineSegment, image, layer, placement } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Image', kind: 'layer',
  parameters: {
    asset: { type: 'asset', kind: 'image' },
    fit: { type: 'choice', options: ['contain', 'cover', 'fill', 'none'], default: 'contain' },
    opacity: { type: 'animated', min: 0, max: 1, default: 1 },
    scale: { type: 'animated', min: 0, default: 1 },
    rotation: { type: 'animated', default: 0 },
    x: { type: 'animated', default: 0.5 },
    y: { type: 'animated', default: 0.5 }
  }
}, (values, { project }) => ({
  layer: layer(image(values.asset), { fit: values.fit, ...placement(values, project) })
}));
