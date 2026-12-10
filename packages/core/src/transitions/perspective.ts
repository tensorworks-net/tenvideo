// Transitions in space: the clips as the faces of a card that turns over, or of a cube that turns. Drawn in true
// perspective (warp.ts), with the faces darkening as they turn from the camera.
//
//   sequence([one, flip(), two, cube({ from: 'bottom' }), three])
//
// Each costs about one to two corner pins a frame: 40–100 ms at 1920×1080.
import type { Context2D } from '../canvas.ts';
import { easeInOutCubic } from '../ease.ts';
import type { Side } from '../motion.ts';
import type { Size, Vec2 } from '../types.ts';
import { clamp } from '../types.ts';
import { drawQuad, projectPoint, quadArea, rotatePoint, type Quad, type Vec3 } from '../warp.ts';
import { defineTransition, type Transition, type TransitionFrame, type TransitionOptions, type TransitionSide } from './transition.ts';
import { sidePicture } from './wipes.ts';

export interface TurnTransitionOptions extends TransitionOptions {
  from?: Side;             // flip: the edge that lifts towards the camera first; cube: the side the second clip comes round from. Default right
  distance?: number;       // the camera's distance from the picture, units: nearer is a stronger perspective. Default twice the box's longer side
  depth?: number;          // how far it moves away from the camera half way through, as a part of the box's size, so the near edge stays in frame. Default 0.2 (flip), 0.3 (cube)
  shade?: number;          // how dark a face gets when edge on to the camera, 0 to 1. Default 0.5
}

// one side, as a picture, drawn into a quad in space if it faces the camera
function drawFace(ctx: Context2D, side: TransitionSide, frame: TransitionFrame, corners: readonly Vec3[], normal: Vec3, distance: number, shade: number): void {
  const { size } = frame, center: Vec2 = [size.width / 2, size.height / 2];
  const quad = corners.map(p => projectPoint(p, distance, center));
  if (!quad.every(Boolean) || quadArea(quad as unknown as Quad) <= 0) return;
  // (lit from the camera: full brightness face on, `shade` darker edge on)
  const facing = clamp(-normal[2]);
  const picture = sidePicture(side, frame);
  drawQuad(ctx, picture.canvas, quad as unknown as Quad, { pool: frame.pool, shade: shade * (1 - facing) });
  frame.pool.release(picture);
}

const boxCorners = ({ width: w, height: h }: Size): Vec3[] => [[0, 0, 0], [w, 0, 0], [w, h, 0], [0, h, 0]];

// A card turning over: the first clip on its front, the second on its back
export const flip = ({ from: side = 'right', distance, depth = 0.2, shade = 0.5, ...options }: TurnTransitionOptions = {}): Transition =>
  defineTransition('flip', { duration: 0.8, ...options }, easeInOutCubic, (ctx, frame) => {
    const { size, progress } = frame, across = side === 'left' || side === 'right';
    const d = distance ?? 2 * Math.max(size.width, size.height);
    // (the lifting edge comes towards the camera: for the right edge that is a negative turn about the vertical axis)
    const sign = side === 'right' || side === 'top' ? -1 : 1;
    const angle = sign * 180 * progress;
    const about: Vec3 = [size.width / 2, size.height / 2, 0];
    const back = depth * Math.max(size.width, size.height) * Math.sin(Math.PI * progress);
    const turn = (degrees: number) => (across ? { rotateY: degrees } : { rotateX: degrees });
    const face = (target: TransitionSide, degrees: number) => {
      const corners = boxCorners(size).map(p => { const q = rotatePoint(p, turn(degrees), about); return [q[0], q[1], q[2] + back] as Vec3; });
      drawFace(ctx, target, frame, corners, rotatePoint([0, 0, -1], turn(degrees)), d, shade);
    };
    // (the back is the second clip the right way round, turned the other half of the way)
    if (Math.abs(angle) <= 90) face(frame.from, angle); else face(frame.to, angle - sign * 180);
  });

// The two clips as faces of a cube that turns to bring the second round to the front
export const cube = ({ from: side = 'right', distance, depth = 0.3, shade = 0.5, ...options }: TurnTransitionOptions = {}): Transition =>
  defineTransition('cube', { duration: 0.8, ...options }, easeInOutCubic, (ctx, frame) => {
    const { size, progress } = frame, { width: w, height: h } = size, across = side === 'left' || side === 'right';
    const edge = across ? w : h, d = distance ?? 2 * Math.max(w, h);
    const about: Vec3 = [w / 2, h / 2, edge / 2];
    // the second clip's face, where it starts: the cube's side, top or bottom, its edge against the first's
    const start: Record<Side, Vec3[]> = {
      right: [[w, 0, 0], [w, 0, w], [w, h, w], [w, h, 0]],
      left: [[0, 0, w], [0, 0, 0], [0, h, 0], [0, h, w]],
      bottom: [[0, h, 0], [w, h, 0], [w, h, h], [0, h, h]],
      top: [[0, 0, h], [w, 0, h], [w, 0, 0], [0, 0, 0]]
    };
    const normals: Record<Side, Vec3> = { right: [1, 0, 0], left: [-1, 0, 0], bottom: [0, 1, 0], top: [0, -1, 0] };
    const sign = side === 'right' || side === 'top' ? -1 : 1;
    const turn = across ? { rotateY: sign * 90 * progress } : { rotateX: sign * 90 * progress };
    const back = depth * edge * Math.sin(Math.PI * progress);
    const place = (corners: Vec3[]) => corners.map(p => { const q = rotatePoint(p, turn, about); return [q[0], q[1], q[2] + back] as Vec3; });
    drawFace(ctx, frame.from, frame, place(boxCorners(size)), rotatePoint([0, 0, -1], turn), d, shade);
    drawFace(ctx, frame.to, frame, place(start[side]), rotatePoint(normals[side], turn), d, shade);
  });
