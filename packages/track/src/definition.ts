import type { SegmentDefinition } from '@tensorworks-net/tenvideo/project';

export const subjectDefinition = {
  id: 'subject', label: 'Track subject', kind: 'layer',
  parameters: {
    asset: { type: 'asset', kind: 'video' },
    subject: { type: 'box', editor: 'subject-box', label: 'Select subject' },
    at: { type: 'number', min: 0, default: 0 },
    trim: { type: 'number', min: 0, default: 0 },
    fit: { type: 'choice', options: ['contain', 'cover', 'fill', 'none'], default: 'contain' },
    effect: { type: 'choice', options: ['outline', 'aura', 'spotlight', 'mask'], default: 'outline' },
    color: { type: 'color', default: '#ffffff' },
    width: { type: 'animated', min: 0, default: 6 },
    glow: { type: 'number', min: 0, default: 0 },
    opacity: { type: 'animated', min: 0, max: 1, default: 1 }
  }
} as const satisfies SegmentDefinition;
