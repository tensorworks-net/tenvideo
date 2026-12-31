import { defineSegment } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Control', kind: 'control', outputs: ['value'],
  parameters: {
    value: { type: 'animated' }
  }
}, ({ value }) => ({ outputs: { value } }));
