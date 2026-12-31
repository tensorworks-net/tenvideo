import { axes, map, type Animatable } from '../animate.ts';
import type { VideoProject } from './model.ts';

export interface Placement {
  x: Animatable<number>;          // of the video's width and height: 0.5 is the middle
  y: Animatable<number>;
  scale: Animatable<number>;
  rotation: Animatable<number>;   // degrees
  opacity: Animatable<number>;
}

// Where a script's layer goes, for one with these five parameters: `layer(source, placement(values, project))`
export function placement({ x, y, scale, rotation, opacity }: Placement, project: VideoProject) {
  const position = axes(map(x, v => v * project.width), map(y, v => v * project.height));
  return { position, scale, rotation, opacity };
}
