import { adjustment, blur, defineSegment, saturate } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Adjustment', kind: 'layer',
  parameters: {
    blur: { type: 'animated', min: 0, default: 0 },
    saturation: { type: 'animated', min: 0, default: 1 },
    opacity: { type: 'animated', min: 0, max: 1, default: 1 }
  }
}, ({ blur: radius, saturation, opacity }) => ({
  layer: adjustment([blur(radius), saturate(saturation)], { opacity })
}));
