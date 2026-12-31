import { defineSegment, layer, rect } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Script', kind: 'layer',
  // Each of these is a field in the sidebar
  parameters: {
    color: { type: 'color', default: '#ffb020' },
    size: { type: 'number', min: 1, default: 200 },
    turns: { type: 'number', default: 1 }
  }
}, ({ color, size, turns }, { project, segment }) => ({
  // `time` is in seconds from the start of the clip
  layer: layer(rect({ size: [size, size], radius: size / 5, fill: color }), {
    position: [project.width / 2, project.height / 2],
    rotation: time => 360 * turns * time / segment.duration
  })
}));
