// What everything drawn on a map is told each frame, and the contract for things drawn on one. An item is to a
// map what a source is to a composition: anything with a `draw` that takes the map's frame. The ones in items.ts
// are written against this and nothing else, so anyone can write another.
import type { GeoPath, GeoPermissibleObjects, GeoProjection } from 'd3-geo';
import type { AnimationInfo, Context2D, Size, Vec2 } from '@tensorworks-net/tenvideo';
import type { Detail, LonLat, Place, World } from './data.ts';
import type { View } from './projection.ts';
import type { MapStyle } from './style.ts';

export interface MapFrame {
  readonly time: number;           // seconds into the map (or into the item, inside timed())
  readonly info: AnimationInfo;    // for resolve(): the layer's length and the frame rate
  readonly size: Size;             // the map's box, in units
  readonly density: number;        // device pixels per unit
  readonly view: View;             // where the camera is
  readonly projection: GeoProjection;
  // draws any GeoJSON into the context as a path, cut to what is in view (d3's geoPath, on this frame's context)
  readonly path: GeoPath<unknown, GeoPermissibleObjects>;
  readonly style: MapStyle;
  readonly world: World;
  readonly detail: Detail;
  // where a place is in the picture, in units; undefined when it cannot be seen (the far side of a globe)
  project(place: Place): Vec2 | undefined;
  // how squarely a place faces the viewer: 1 at the middle of a globe, 0 at its edge, and 1 everywhere on a flat map
  facing(at: LonLat): number;
  // the ground at a place, as a transform for the context: after ctx.transform(...it), what is drawn at (0, 0) lies
  // on the map there, turned with it and leaning away with it. Undefined when the place cannot be seen
  ground(place: Place): [number, number, number, number, number, number] | undefined;
}

export interface MapItem {
  readonly kind: string;
  // drawn beneath the borders, coasts and labels (areas of colour) and not above them (lines and markers)
  readonly under?: boolean;
  // loads what it needs, once, before the first frame
  prepare?(): void | Promise<void>;
  // draws it for this frame. The context arrives in the map's units, and perhaps faded (timed() fades by its
  // globalAlpha: multiply that, never set it outright); leave it as it was found
  draw(ctx: Context2D, frame: MapFrame): void;
}
