import { crossfade, defineSegment, dip, push, wipe } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Transition', kind: 'transition',
  parameters: {
    effect: { type: 'choice', options: ['crossfade', 'wipe', 'push', 'dip'], default: 'crossfade' },
    direction: { type: 'choice', options: ['left', 'right', 'top', 'bottom'], default: 'left', when: { effect: ['wipe', 'push'] } },
    ease: { type: 'ease', default: 'linear', editor: 'easing' }
  }
}, ({ effect, direction, ease }, { segment }) => {
  const make = { crossfade, wipe, push, dip }[effect];
  return { transition: make({ duration: segment.duration, from: direction, ease }) };
});
