import { defineSegment, group, layer } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Film', kind: 'layer',
  parameters: {
    video: { type: 'video' },
    audio: { type: 'audio' }
  }
}, ({ video, audio }) => ({ layer: layer(group({ layers: [audio, video] })) }));
