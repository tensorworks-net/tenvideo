import { defineSegment, group, layer, placement } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Group', kind: 'layer',
  parameters: {
    videos: { type: 'video', list: true },
    trim: { type: 'number', min: 0, default: 0 },
    speed: { type: 'number', min: 0.001, default: 1 },
    volume: { type: 'animated', min: 0, default: 1 },
    opacity: { type: 'animated', min: 0, max: 1, default: 1 },
    scale: { type: 'animated', min: 0, default: 1 },
    rotation: { type: 'animated', default: 0 },
    x: { type: 'animated', default: 0.5 },
    y: { type: 'animated', default: 0.5 }
  }
}, (values, { project }) => {
  // `videos` are layers, each at its time, and the last is over the others
  const { videos, trim, speed, volume } = values;
  const all = group({ size: [project.width, project.height], layers: videos });
  return { layer: layer(all, { trim, speed, volume, ...placement(values, project) }) };
});
