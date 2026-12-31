import { defineSegment, layer, placement, video } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Video', kind: 'layer',
  parameters: {
    asset: { type: 'asset', kind: 'video' },
    fit: { type: 'choice', options: ['contain', 'cover', 'fill', 'none'], default: 'contain' },
    trim: { type: 'number', min: 0, default: 0 },
    speed: { type: 'number', min: 0.001, default: 1 },
    loop: { type: 'boolean', default: false },
    volume: { type: 'animated', min: 0, default: 1 },
    opacity: { type: 'animated', min: 0, max: 1, default: 1 },
    scale: { type: 'animated', min: 0, default: 1 },
    rotation: { type: 'animated', default: 0 },
    x: { type: 'animated', default: 0.5 },
    y: { type: 'animated', default: 0.5 }
  }
}, (values, { project }) => {
  const { asset, fit, trim, speed, loop, volume } = values;
  return { layer: layer(video(asset), { fit, trim, speed, loop, volume, ...placement(values, project) }) };
});
