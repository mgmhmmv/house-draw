/** Cold and hot water pipes on a floor, along the walls from the incoming main (or riser) to each fitting. */
import type { FloorLevel, MEPNode, Point2D } from '../model/types';
import { computeInWallPath2D } from './mepEngine';

export interface WaterRun {
  hot: boolean;
  points: Point2D[];
}
const COLD: MEPNode['kind'][] = ['plumb_wc', 'plumb_basin', 'plumb_shower', 'plumb_sink', 'water_heater'];
const HOT: MEPNode['kind'][] = ['plumb_shower', 'plumb_basin'];
const length = (p: Point2D[]) => p.slice(1).reduce((t, q, i) => t + Math.hypot(q.x - p[i].x, q.y - p[i].y), 0);

export function waterRoutes(level: FloorLevel): WaterRun[] {
  const out: WaterRun[] = [];
  // Along walls only: an open side of a room has nothing to carry a pipe.
  const walled: FloorLevel = { ...level, rooms: [] };
  const main = level.mepNodes.find((n) => n.kind === 'water_main');
  const fit = level.mepNodes.filter((n) => COLD.includes(n.kind));
  if (!main || !fit.length || !level.walls.length) return out;
  // Branch to the nearest fitting each time, from wherever the pipe already runs closest.
  const on: Point2D[] = [main.position];
  const left = [...fit];
  while (left.length) {
    let best: { i: number; path: Point2D[]; len: number } | null = null;
    left.forEach((n, i) => {
      const from = [...on].sort((a, b) => Math.hypot(a.x - n.position.x, a.y - n.position.y) - Math.hypot(b.x - n.position.x, b.y - n.position.y))[0];
      const path = computeInWallPath2D(from, n.position, walled);
      const len = length(path);
      if (!best || len < best.len) best = { i, path, len };
    });
    const b = best as unknown as { i: number; path: Point2D[] };
    out.push({ hot: false, points: b.path });
    on.push(...b.path);
    left.splice(b.i, 1);
  }
  // Each heater feeds the shower and basin of its own room.
  for (const h of level.mepNodes.filter((n) => n.kind === 'water_heater'))
    for (const n of level.mepNodes.filter((q) => HOT.includes(q.kind) && q.roomId && q.roomId === h.roomId)) out.push({ hot: true, points: computeInWallPath2D(h.position, n.position, walled) });
  return out;
}
