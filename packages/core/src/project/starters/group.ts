import { defineSegment, layer, placement } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Group', kind: 'layer',
  parameters: {
    trim: { type: 'number', min: 0, default: 0 },
    speed: { type: 'number', min: 0.001, default: 1 },
    volume: { type: 'animated', min: 0, default: 1 },
    opacity: { type: 'animated', min: 0, max: 1, default: 1 },
    scale: { type: 'animated', min: 0, default: 1 },
    rotation: { type: 'animated', default: 0 },
    x: { type: 'animated', default: 0.5 },
    y: { type: 'animated', default: 0.5 }
  }
}, (values, { project, content }) => {
  const { trim, speed, volume } = values;
  // `content` is all that the group holds, as one picture with its sound
  return { layer: layer(content, { trim, speed, volume, ...placement(values, project) }) };
});
