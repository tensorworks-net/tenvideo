import { audio, defineSegment, layer } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Audio', kind: 'layer',
  parameters: {
    asset: { type: 'asset', kind: 'audio' },
    trim: { type: 'number', min: 0, default: 0 },
    speed: { type: 'number', min: 0.001, default: 1 },
    loop: { type: 'boolean', default: false },
    volume: { type: 'animated', min: 0, default: 1 },
    fadeIn: { type: 'number', min: 0, default: 0 },
    fadeOut: { type: 'number', min: 0, default: 0 }
  }
}, ({ asset, trim, speed, loop, volume, fadeIn, fadeOut }) => ({
  layer: layer(audio(asset, { fadeIn, fadeOut }), { trim, speed, loop, volume })
}));
