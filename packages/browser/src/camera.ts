// The camera: which part of the page each frame shows, and how big. Zooming does not enlarge pixels: the frame
// is captured with CDP's clip + scale, which has Chromium draw that region at the higher scale (text and
// vectors are re-rasterized), so a 2× zoom of a 3840×2160 render is still 3840×2160 real pixels. The page never
// sees it (no resize, no visualViewport change); input coordinates stay the page's own.
//
// Moves are declared over frames (zoomTo/reset start one and return), so the camera can move while the pointer
// does. Zoom is interpolated in log space (each frame grows by the same ratio), the centre linearly.
import { easeInOutCubic, type Ease, type Rect, type Size } from '@tensorworks-net/tenvideo';

export interface Shot { cx: number; cy: number; zoom: number }
export type { Rect };
export interface Clip extends Rect { scale: number }

// `inner` lies wholly within `outer` (to within `slack` CSS px)
export const contains = (outer: Rect, inner: Rect, slack = 0) =>
  inner.x >= outer.x - slack && inner.y >= outer.y - slack &&
  inner.x + inner.width <= outer.x + outer.width + slack && inner.y + inner.height <= outer.y + outer.height + slack;

export class Camera {
  readonly viewport: Size;
  maxZoom = 3;
  private from: Shot;
  private to: Shot;
  private start = 0;
  private frames = 0;
  private ease: Ease = easeInOutCubic;

  constructor(viewport: Size) {
    this.viewport = viewport;
    this.from = this.to = { cx: viewport.width / 2, cy: viewport.height / 2, zoom: 1 };
  }

  at(frame: number): Shot {
    if (this.frames <= 0 || frame >= this.start + this.frames) return this.to;
    if (frame <= this.start) return this.from;
    const t = this.ease((frame - this.start) / this.frames);
    const zoom = Math.exp(Math.log(this.from.zoom) + (Math.log(this.to.zoom) - Math.log(this.from.zoom)) * t);
    return { cx: this.from.cx + (this.to.cx - this.from.cx) * t, cy: this.from.cy + (this.to.cy - this.from.cy) * t, zoom };
  }

  moving(frame: number) { return this.frames > 0 && frame > this.start && frame < this.start + this.frames; }

  // a move to `shot`, beginning at `frame` and lasting `frames`
  move(frame: number, shot: Shot, frames: number, ease: Ease = easeInOutCubic) {
    this.from = this.at(frame);
    this.to = this.clamp({ ...shot, zoom: Math.min(this.maxZoom, Math.max(1, shot.zoom)) });
    this.start = frame;
    this.frames = Math.max(0, Math.round(frames));
    this.ease = ease;
  }

  // the shot that frames `rect` with `padding` CSS px around it, centred on it: as close as that allows, or at
  // `zoom` if that's less (a zoom is a most, never a reason to cut into what's framed)
  framing(rect: Rect, { zoom, padding = 48 }: { zoom?: number; padding?: number } = {}): Shot {
    const fit = this.fit(rect, padding);
    return { cx: rect.x + rect.width / 2, cy: rect.y + rect.height / 2, zoom: Math.min(zoom ?? fit, fit) };
  }

  // the closest zoom that shows all of `rect` with `margin` CSS px round it
  fit(rect: Rect, margin = 0) {
    return Math.min(this.viewport.width / (rect.width + margin * 2), this.viewport.height / (rect.height + margin * 2));
  }

  // where the camera is going (or is)
  get target(): Shot { return this.clamp(this.to); }

  // the page region a shot shows
  view(shot: Shot): Rect {
    const s = this.clamp(shot), width = this.viewport.width / s.zoom, height = this.viewport.height / s.zoom;
    return { x: s.cx - width / 2, y: s.cy - height / 2, width, height };
  }

  // the shot nearest `shot` (no closer, its centre moved as little as it can be) that shows all of `rect` with
  // `margin` round it
  including(shot: Shot, rect: Rect, margin = 0): Shot {
    const zoom = Math.max(1, Math.min(shot.zoom, this.fit(rect, margin)));
    const w = this.viewport.width / zoom, h = this.viewport.height / zoom;
    let { cx, cy } = this.clamp({ ...shot, zoom });
    if (rect.x - margin < cx - w / 2) cx = rect.x - margin + w / 2;
    else if (rect.x + rect.width + margin > cx + w / 2) cx = rect.x + rect.width + margin - w / 2;
    if (rect.y - margin < cy - h / 2) cy = rect.y - margin + h / 2;
    else if (rect.y + rect.height + margin > cy + h / 2) cy = rect.y + rect.height + margin - h / 2;
    return this.clamp({ cx, cy, zoom });
  }

  // the centre moved so the view stays inside the page
  private clamp(shot: Shot): Shot {
    const w = this.viewport.width / shot.zoom, h = this.viewport.height / shot.zoom;
    return { zoom: shot.zoom, cx: Math.min(this.viewport.width - w / 2, Math.max(w / 2, shot.cx)), cy: Math.min(this.viewport.height - h / 2, Math.max(h / 2, shot.cy)) };
  }

  // the region to capture for `frame`, or undefined for the whole page at 1×
  clip(frame: number): Clip | undefined {
    const shot = this.clamp(this.at(frame));
    if (Math.abs(shot.zoom - 1) < 1e-4) return undefined;
    const width = this.viewport.width / shot.zoom, height = this.viewport.height / shot.zoom;
    return { x: shot.cx - width / 2, y: shot.cy - height / 2, width, height, scale: shot.zoom };
  }
}
