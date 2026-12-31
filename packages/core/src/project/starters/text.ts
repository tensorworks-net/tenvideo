import { defineSegment, layer, placement, text } from '@tensorworks-net/tenvideo';

export default defineSegment({
  label: 'Text', kind: 'layer',
  parameters: {
    text: { type: 'string' },
    font: { type: 'font', default: 'sans-serif' },
    size: { type: 'number', min: 1, default: 64 },
    weight: { type: 'number', min: 1, max: 1000, default: 400, editor: 'bold', label: 'Bold' },
    italic: { type: 'boolean', default: false },
    color: { type: 'color', default: '#ffffff' },
    background: { type: 'color', default: 'transparent' },
    opacity: { type: 'animated', min: 0, max: 1, default: 1 },
    scale: { type: 'animated', min: 0, default: 1 },
    rotation: { type: 'animated', default: 0 },
    x: { type: 'animated', default: 0.5 },
    y: { type: 'animated', default: 0.5 }
  }
}, (values, { project }) => {
  const { font, size, weight, italic, color, background } = values;
  const words = text(values.text, {
    font, size, weight, italic, fill: color,
    background: background === 'transparent' ? undefined : { fill: background }
  });
  return { layer: layer(words, placement(values, project)) };
});
