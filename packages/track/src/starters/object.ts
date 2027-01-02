import { defineSegment, group, layer, matte, placement, video } from '@tensorworks-net/tenvideo';
import { follow, outline, silhouette, spotlight } from '@tensorworks-net/tenvideo-track';

export default defineSegment({
  label: 'Video', kind: 'layer',
  parameters: {
    target: { type: 'target', default: null, editor: 'object', label: 'Object' },
    effect: { type: 'choice', options: ['outline', 'spotlight', 'cutout'], default: 'outline', when: { target: true } },
    color: { type: 'color', default: '#ffffff', when: { target: true, effect: ['outline'] } },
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
}, async (values, { segment, project }) => {
  const { asset, target, effect, color, fit, trim, speed, loop, volume } = values;
  const props = { fit, trim, speed, loop, volume, ...placement(values, project) };
  const footage = video(asset);
  if (!target) return { layer: layer(footage, props) };

  // Followed through all that is shown, and the frame it was pointed out in, which can since have been trimmed away
  const from = loop ? 0 : Math.min(trim, target.at);
  const to = loop ? Infinity : Math.max(trim + segment.duration * speed, target.at + 0.001);
  const tracked = await follow(asset, { ...target, from, to });
  const { size } = tracked;
  const layers = effect === 'cutout'
    ? [layer(footage, { mask: matte(silhouette(tracked)) })]
    : [footage, effect === 'spotlight' ? spotlight(tracked) : outline(tracked, { color, width: Math.max(size.width, size.height) / 240 })];
  // (as long as the video itself, whose sound can go on when its picture is over)
  return { layer: layer(group({ size, layers }), props) };
});
