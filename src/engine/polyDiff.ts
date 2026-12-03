import polygonClipping, { type Polygon as PCPolygon } from 'polygon-clipping';
import type { Point2D } from '../model/types';

const ring = (p: Point2D[]): [number, number][] => [...p.map((q) => [q.x, q.y] as [number, number]), [p[0].x, p[0].y]];

/** A polygon with holes cut out: each result is an outer ring followed by its own holes. */
export function polygonClippingDifference(outer: Point2D[], holes: Point2D[][]): Point2D[][][] {
  if (outer.length < 3) return [];
  if (!holes.length) return [[outer]];
  try {
    return polygonClipping.difference([ring(outer)] as PCPolygon, ...holes.map((h) => [ring(h)] as PCPolygon)).map((poly) => poly.map((r) => r.slice(0, -1).map(([x, y]) => ({ x, y }))));
  } catch {
    return [[outer]];
  }
}
