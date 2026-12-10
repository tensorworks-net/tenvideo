// What the visualizer sources share: getting their sound ready when the render prepares, and the sound's clock.
import { isSource, read, type DrawContext, type Lazy, type PrepareContext } from '@tensorworks-net/tenvideo';
import { loadAudioNow, type AudioData, type AudioInput, type DecodeOptions } from './audio.ts';

// Prepares a source with sound first (once, however many layers use it), then decodes its sound into the render's
// cache folder.
export async function prepareSound(input: AudioInput, context: PrepareContext, options: DecodeOptions, who: string): Promise<AudioData> {
  if (isSource(input)) await context.prepare(input);
  return loadAudioNow(input, { ...options, cacheDir: options.cacheDir ?? context.cacheDir }, who);
}

// Seconds into the sound at a source's frame
export const soundTime = (frame: DrawContext, offset: Lazy<number>) => frame.time + read(offset);

export const describeSound = (input: AudioInput) => (typeof input === 'string' ? input : 'name' in input && input.name ? input.name : 'kind' in input ? input.kind : 'sound');
