// Smooth curves through points, for spectrum lines and waveforms: a Catmull–Rom spline drawn as cubic Béziers.
//
//   ctx.beginPath(); traceSmooth(ctx, points); ctx.stroke();
//   path(smoothPath(points), { stroke: '#fff' })             // as SVG path data, for the core's path() or a Path2D
import type { Vec2 } from '@tensorworks-net/tenvideo';

// What a curve can be drawn into: a canvas context, a Path2D, or the string builder smoothPath uses
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
}

export interface SmoothOptions {
  tension?: number;       // 0 is straight lines from point to point; 1 the usual curve. Default 1
  // Let the curve swing past a point's height between points, as a spline does. Default false: it stays between
  // the heights of the two points it joins, so a curve over bars never dips below the bottom
  overshoot?: boolean;
  move?: boolean;         // start with a moveTo (false to carry on from where the path is). Default true
}

export function traceSmooth(sink: PathSink, points: readonly Vec2[], { tension = 1, overshoot = false, move = true }: SmoothOptions = {}): void {
  if (!points.length) return;
  const [x0, y0] = points[0];
  if (move) sink.moveTo(x0, y0); else sink.lineTo(x0, y0);
  const k = tension / 6;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
    let c1y = p1[1] + (p2[1] - p0[1]) * k, c2y = p2[1] - (p3[1] - p1[1]) * k;
    if (!overshoot) {
      const low = Math.min(p1[1], p2[1]), high = Math.max(p1[1], p2[1]);
      c1y = Math.min(high, Math.max(low, c1y));
      c2y = Math.min(high, Math.max(low, c2y));
    }
    sink.bezierCurveTo(p1[0] + (p2[0] - p0[0]) * k, c1y, p2[0] - (p3[0] - p1[0]) * k, c2y, p2[0], p2[1]);
  }
}

const n = (value: number) => +value.toFixed(2);

// The same curve as SVG path data
export function smoothPath(points: readonly Vec2[], options: Omit<SmoothOptions, 'move'> = {}): string {
  const parts: string[] = [];
  traceSmooth({
    moveTo: (x, y) => parts.push(`M${n(x)} ${n(y)}`),
    lineTo: (x, y) => parts.push(`L${n(x)} ${n(y)}`),
    bezierCurveTo: (a, b, c, d, x, y) => parts.push(`C${n(a)} ${n(b)} ${n(c)} ${n(d)} ${n(x)} ${n(y)}`)
  }, points, options);
  return parts.join('');
}
