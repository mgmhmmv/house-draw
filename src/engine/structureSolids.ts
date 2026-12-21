/**
 * The designed frame as solids: foundations, columns, beams and slabs at their real sizes and
 * levels. The 3D structure view and the sections are both made from these.
 */
import type { BuildingProject, Point2D } from '../model/types';
import { polygonClippingDifference } from './polyDiff';
import { structuralDesign, type BeamSpan } from './structure';

export type StructurePart = 'foundations' | 'columns' | 'beams' | 'slabs' | 'stairs' | 'roof';

export interface BoxSolid {
  part: StructurePart;
  /** Level it belongs to (−1 below ground). */
  level: number;
  label: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  z0: number;
  z1: number;
}
export interface SlabSolid {
  part: 'slabs';
  level: number;
  label: string;
  rings: Point2D[][];
  z0: number;
  z1: number;
}

const GROUND_SLAB = 0.1;

/** Top of the wall plate: where the roof beams are. */
export function headLevel(m: BuildingProject, i: number): number {
  const l = m.levels[i];
  if (i < m.levels.length - 1) return m.levels[i + 1].elevation;
  if (m.roof.type === 'flat') return l.elevation + l.floorToFloorHeight;
  return l.elevation + Math.max(2.4, ...l.walls.map((w) => w.height));
}

const beamBox = (b: BeamSpan, part: StructurePart, level: number, top: number): BoxSolid => {
  const h = b.width / 2;
  return b.h
    ? { part, level, label: b.type, x0: Math.min(b.a.x, b.b.x), x1: Math.max(b.a.x, b.b.x), y0: b.a.y - h, y1: b.a.y + h, z0: top - b.depth, z1: top }
    : { part, level, label: b.type, y0: Math.min(b.a.y, b.b.y), y1: Math.max(b.a.y, b.b.y), x0: b.a.x - h, x1: b.a.x + h, z0: top - b.depth, z1: top };
};

export function structureSolids(m: BuildingProject): { boxes: BoxSolid[]; slabs: SlabSolid[] } {
  const d = structuralDesign(m);
  const boxes: BoxSolid[] = [];
  const slabs: SlabSolid[] = [];
  const g0 = m.levels[0];
  if (!g0) return { boxes, slabs };
  const size = (label: string, i: number) => {
    const c = d.columns.find((x) => x.level === i && x.label === label);
    return c ? { w: c.modelWidth, d: c.modelDepth } : null;
  };

  /* Below ground */
  const under = g0.elevation - GROUND_SLAB;
  let padTop = -d.depth + 0.3;
  if (d.raft) {
    const b = d.raft.box;
    padTop = -d.depth + d.raft.thickness;
    boxes.push({ part: 'foundations', level: -1, label: 'Raft', x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, z0: -d.depth, z1: padTop });
    for (const f of d.raft.beams) boxes.push(beamBox(f, 'foundations', -1, -d.depth + f.depth));
  } else {
    for (const f of d.footings) boxes.push({ part: 'foundations', level: -1, label: f.type, x0: f.center.x - f.w / 2, x1: f.center.x + f.w / 2, y0: f.center.y - f.d / 2, y1: f.center.y + f.d / 2, z0: -d.depth, z1: -d.depth + f.t });
    for (const b of d.groundBeams) boxes.push(beamBox(b, 'beams', -1, under));
  }
  for (const c of g0.columns) {
    const s = size(c.label, 0) ?? { w: c.width, d: c.depth };
    const pad = d.raft ? null : d.footings.find((f) => f.columns.includes(c.label));
    const from = d.raft ? padTop : pad ? -d.depth + pad.t : -d.depth;
    boxes.push({ part: 'columns', level: -1, label: c.label, x0: c.position.x - s.w / 2, x1: c.position.x + s.w / 2, y0: c.position.y - s.d / 2, y1: c.position.y + s.d / 2, z0: from, z1: g0.elevation });
  }
  for (const r of g0.rooms) slabs.push({ part: 'slabs', level: 0, label: 'Ground slab', rings: [r.polygon], z0: g0.elevation - GROUND_SLAB, z1: g0.elevation });

  /* Floor by floor */
  m.levels.forEach((l, i) => {
    const top = headLevel(m, i);
    for (const c of l.columns) {
      const s = size(c.label, i) ?? { w: c.width, d: c.depth };
      boxes.push({ part: 'columns', level: i, label: c.label, x0: c.position.x - s.w / 2, x1: c.position.x + s.w / 2, y0: c.position.y - s.d / 2, y1: c.position.y + s.d / 2, z0: l.elevation, z1: top });
    }
    for (const b of d.beams[i] ?? []) boxes.push(beamBox(b, 'beams', i, top));
    const panels = d.slabs[i] ?? [];
    // Under a pitched roof only a level slab section has a slab over the top floor.
    const pitchedTop = i === m.levels.length - 1 && m.roof.type !== 'flat';
    if (pitchedTop && !panels.length) return;
    const base = panels.length ? Math.min(...panels.map((p) => p.h)) : 130;
    const roofOnly = i === m.levels.length - 1;
    for (const r of l.rooms) {
      const xs = r.polygon.map((p) => p.x);
      const ys = r.polygon.map((p) => p.y);
      const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      const p = panels.find((q) => mid.x > q.box.x0 && mid.x < q.box.x1 && mid.y > q.box.y0 && mid.y < q.box.y1);
      const stairRoom = l.stairs.length > 0 && l.stairs.some((s) => { const a = s.direction === 'N' || s.direction === 'S'; return s.origin.x > Math.min(...xs) - 0.3 && s.origin.x + (a ? s.width : s.length) < Math.max(...xs) + 0.3 && s.origin.y > Math.min(...ys) - 0.3 && s.origin.y + (a ? s.length : s.width) < Math.max(...ys) + 0.3; });
      // A verandah beside the floor above has no slab over it.
      if (!p && (pitchedTop || !stairRoom)) continue;
      const holes = roofOnly ? [] : l.stairs.map((s) => {
        const a = s.direction === 'N' || s.direction === 'S';
        const w = a ? s.width : s.length;
        const h = a ? s.length : s.width;
        return [{ x: s.origin.x, y: s.origin.y }, { x: s.origin.x + w, y: s.origin.y }, { x: s.origin.x + w, y: s.origin.y + h }, { x: s.origin.x, y: s.origin.y + h }];
      });
      for (const rings of polygonClippingDifference(r.polygon, holes)) slabs.push({ part: 'slabs', level: i, label: p?.mark ?? 'Landing', rings, z0: top - (p?.h ?? base) / 1000, z1: top });
    }
  });
  return { boxes, slabs };
}
