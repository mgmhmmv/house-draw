/**
 * A light 3D face model of the building, made for drawing rather than rendering.
 *
 * Every surface is a planar polygon (optionally with holes) tagged with what it is. The
 * elevation and section views project these faces onto a picture plane and paint them
 * far-to-near, so hidden surfaces are covered naturally and the result stays pure vector.
 *
 * Axes: x = east, y = south (same as the plan), z = up. Metres.
 */
import {
  getDesignConfig,
  getRoofDrainageConfig,
  getSolarConfig,
  GUTTER_PROFILE_META,
  WATER_COLLECTION_META,
  type BuildingProject,
  type FloorLevel,
  type Opening,
} from '../../../model/types';
import { FACADE_MATERIAL_OPTIONS, ROOF_MATERIAL_OPTIONS } from '../../../components/Viewport3D';
import { wallFrame } from '../plan/kernel';
import polygonClipping, { type MultiPolygon, type Polygon as PCPolygon } from 'polygon-clipping';
import { computeSolarArrayLayout } from '../../../engine/geometry';
import { hasGlassRailings } from '../../../engine/railings';
import { inPoly, roofParts, sectionOverhangs } from '../../../engine/roofParts';
import { tiedRuns } from '../../../engine/structure';

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export type FaceKind = 'wall' | 'glass' | 'door' | 'frame' | 'sill' | 'roof' | 'fascia' | 'slab' | 'plinth' | 'reveal' | 'gutter' | 'downpipe' | 'tank' | 'solar';

export interface Face {
  kind: FaceKind;
  pts: V3[];
  holes?: V3[][];
  /** Outward normal. */
  n: V3;
  /** Extra linework that belongs to the face (window mullions, panel lines). */
  lines?: [V3, V3][];
  /** Dashed opening-direction lines (casement sashes, door swings). */
  sash?: [V3, V3][];
  /** Opening mark (W1, D2) on the outward face of an exterior opening. */
  tag?: string;
  /** Raised seams / courses on a roof plane, built as real geometry in 3D. */
  ribs?: { a: V3; b: V3; width: number; height: number }[];
  fill: string;
  /** Solar faces: which panel of the layout this is. */
  panel?: number;
  /** Painter's tie-break when depths are equal: higher draws later. */
  order: number;
}

export interface BuildingFrame {
  faces: Face[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  eaveZ: number;
  ridgeZ: number;
  groundFloorZ: number;
  roofPlanes: { pts: V3[] }[];
  /** Material notes for callouts, by surface kind. */
  notes: Partial<Record<FaceKind, string>>;
  /** Ridge and hip lines, for caps in 3D. */
  ridgeEdges: [V3, V3][];
  /** Rainwater goods, for round geometry in 3D (the faces carry the drawing version). */
  drainage: Drainage | null;
}

export interface Drainage {
  color: string;
  halfRound: boolean;
  gutters: { a: V3; b: V3; out: { x: number; y: number } }[];
  downpipes: { top: V3; wall: { x: number; y: number }; out: { x: number; y: number } }[];
  collection: { mode: string; x: number; y: number; radius: number; height: number } | null;
  /** Downpipes run out onto the garden over splash blocks. */
  garden?: boolean;
}

const v = (x: number, y: number, z: number): V3 => ({ x, y, z });

/** Mix a hex colour toward white. */
export function tint(hex: string, toWhite: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.max(0, Math.min(255, Math.round(c + (255 - c) * toWhite))));
  return '#' + ch.map((c) => c.toString(16).padStart(2, '0')).join('');
}

const GLASS = '#D3DEE6';
const PLINTH = '#D9D5CC';

export function levelBounds(level: FloorLevel) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const w of level.walls) {
    const t = w.thickness / 2;
    xs.push(w.start.x - t, w.end.x - t, w.start.x + t, w.end.x + t);
    ys.push(w.start.y - t, w.end.y - t, w.start.y + t, w.end.y + t);
  }
  if (!xs.length) return { minX: 0, minY: 0, maxX: 10, maxY: 8 };
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/**
 * A floor's outline: every room and wall, joined. An L-shaped plan gives an L-shaped slab,
 * and balconies and terraces sit on the slab rather than outside it.
 */
export function levelOutline(level: FloorLevel, includeRoom: (r: FloorLevel['rooms'][number]) => boolean = () => true, fullHeightWallsOnly = false): MultiPolygon {
  const parts: PCPolygon[] = [];
  const rect = (x0: number, y0: number, x1: number, y1: number): PCPolygon => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
  // Rooms, widened to the outside face of an exterior wall, give a clean slab edge: column stubs
  // and wall ends don't poke out of it, and corners don't leave notches.
  const EXT = 0.115;
  const roomRects: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const r of level.rooms) {
    if (r.polygon.length < 3 || !includeRoom(r)) continue;
    const xs = r.polygon.map((p) => p.x);
    const ys = r.polygon.map((p) => p.y);
    const axisRect = r.polygon.length === 4 && r.polygon.every((p) => xs.some((x) => Math.abs(x - p.x) < 1e-6)) && new Set(xs.map((x) => x.toFixed(3))).size === 2 && new Set(ys.map((y) => y.toFixed(3))).size === 2;
    if (axisRect) {
      const q = { x0: Math.min(...xs) - EXT, y0: Math.min(...ys) - EXT, x1: Math.max(...xs) + EXT, y1: Math.max(...ys) + EXT };
      roomRects.push(q);
      parts.push(rect(q.x0, q.y0, q.x1, q.y1));
    } else parts.push([[...r.polygon.map((p) => [p.x, p.y] as [number, number]), [r.polygon[0].x, r.polygon[0].y]]]);
  }
  // Walls only where no room accounts for them (a drawing with walls but no rooms, a free-standing wall).
  const covered = (x: number, y: number) => roomRects.some((q) => x >= q.x0 - 1e-6 && x <= q.x1 + 1e-6 && y >= q.y0 - 1e-6 && y <= q.y1 + 1e-6);
  // A roof rests on the storey's full-height walls, never on a parapet or a low terrace wall.
  const tallest = Math.max(0, ...level.walls.map((w) => w.height));
  for (const w of level.walls) {
    if (covered(w.start.x, w.start.y) && covered(w.end.x, w.end.y)) continue;
    if (fullHeightWallsOnly && w.height < tallest - 0.3) continue;
    const t = w.thickness / 2;
    parts.push(rect(Math.min(w.start.x, w.end.x) - t, Math.min(w.start.y, w.end.y) - t, Math.max(w.start.x, w.end.x) + t, Math.max(w.start.y, w.end.y) + t));
  }
  if (!parts.length) return [];
  try {
    return polygonClipping.union(parts[0], ...parts.slice(1));
  } catch {
    const b = levelBounds(level);
    return [rect(b.minX, b.minY, b.maxX, b.maxY)];
  }
}

/** Parapet walls, `t` thick, standing just inside the edge of a roof of this shape. */
function parapetRing(outline: MultiPolygon, t = 0.15): MultiPolygon {
  const strips: PCPolygon[] = outline.flat().flatMap((ring) =>
    ring.slice(0, -1).map((p, i): PCPolygon => {
      const q = ring[i + 1];
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const [ux, uy] = [((q[0] - p[0]) / L) * t, ((q[1] - p[1]) / L) * t];
      const at = (e: [number, number], along: number, side: number): [number, number] => [e[0] + ux * along - uy * side, e[1] + uy * along + ux * side];
      const a = at(p, -1, -1);
      return [[a, at(q, 1, -1), at(q, 1, 1), at(p, -1, 1), a]];
    })
  );
  if (!strips.length) return [];
  try {
    return polygonClipping.intersection(outline, polygonClipping.union(strips[0], ...strips.slice(1)));
  } catch {
    return [];
  }
}

/** A flat roof: the slab from its soffit, and the parapet round it. */
function flatRoofFaces(outline: MultiPolygon, soffit: number, parapet: number, fill: string): Face[] {
  const top = soffit + 0.2;
  return [...slabFaces(outline, soffit, top, 'fascia', fill), ...(parapet > 0.05 ? slabFaces(parapetRing(outline), top, top + parapet, 'fascia', fill) : [])].map((f) => ({ ...f, order: 2 }));
}

const inRing = (ring: [number, number][], x: number, y: number) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
    if (ring[i][1] > y !== ring[j][1] > y && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) inside = !inside;
  return inside;
};

/** Flat roofs over the lower floors' rooms that no floor stands on (a single-storey wing beside a taller block). */
export function lowerFlatRoofs(model: BuildingProject): { level: number; soffit: number; outline: MultiPolygon }[] {
  if (model.roof.type !== 'flat' || model.roof.sections?.length) return [];
  return model.levels.slice(0, -1).flatMap((lvl, level) => {
    const rooms = levelOutline({ ...lvl, walls: [] }, (r) => r.category !== 'balcony' && r.category !== 'porch');
    const above = levelOutline(model.levels[level + 1]);
    if (!rooms.length) return [];
    let left: MultiPolygon = [];
    try {
      left = above.length ? polygonClipping.difference(rooms, above) : rooms;
    } catch {
      return [];
    }
    // Slivers along a set-back wall are not roofs.
    const outline = left.filter((poly) => {
      const xs = poly[0].map((p) => p[0]);
      const ys = poly[0].map((p) => p[1]);
      return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) > 0.6;
    });
    return outline.length ? [{ level, soffit: lvl.elevation + Math.max(...lvl.walls.map((w) => w.height), 2.4), outline }] : [];
  });
}

/** A flat slab the shape of `outline`, from z0 to z1: sides, top and soffit. */
function slabFaces(outline: MultiPolygon, z0: number, z1: number, kind: FaceKind, fill: string): Face[] {
  const out: Face[] = [];
  for (const poly of outline) {
    const rings = poly.map((ring) => ring.slice(0, -1).map(([x, y]) => ({ x, y })));
    if (!rings.length || rings[0].length < 3) continue;
    for (const ring of rings) {
      // Outward normal from the ring's winding (outer rings come counter-clockwise, holes clockwise).
      let area = 0;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        area += a.x * b.y - b.x * a.y;
      }
      const sgn = area > 0 ? 1 : -1;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < 1e-6) continue;
        const n = v((sgn * dy) / len, (-sgn * dx) / len, 0);
        out.push({ kind, fill, order: 0, n, pts: [v(a.x, a.y, z0), v(b.x, b.y, z0), v(b.x, b.y, z1), v(a.x, a.y, z1)] });
      }
    }
    const [outer, ...holes] = rings;
    out.push({ kind, fill, order: 0, n: v(0, 0, 1), pts: outer.map((p) => v(p.x, p.y, z1)), holes: holes.map((h) => h.map((p) => v(p.x, p.y, z1))) });
    out.push({ kind, fill, order: 0, n: v(0, 0, -1), pts: [...outer].reverse().map((p) => v(p.x, p.y, z0)), holes: holes.map((h) => [...h].reverse().map((p) => v(p.x, p.y, z0))) });
  }
  return out;
}

/** A stair's plan rectangle, and the edge you step off at the top. */
export function stairFootprint(s: FloorLevel['stairs'][number]) {
  const along = s.direction === 'N' || s.direction === 'S';
  const w = along ? s.width : s.length;
  const h = along ? s.length : s.width;
  const x0 = s.origin.x;
  const y0 = s.origin.y;
  // A U-stair turns back and arrives on its starting side; a straight one arrives at the far end.
  const opposite = { N: 'S', S: 'N', E: 'W', W: 'E' } as const;
  const arrival = s.shape === 'u_shape' ? opposite[s.direction] : s.direction;
  return { x0, y0, x1: x0 + w, y1: y0 + h, arrival };
}

/**
 * Concrete steps for a stair, from z0 up `rise` metres: one block per tread (a waist under each
 * step), and for a U-stair two flights side by side with a half landing at the far end.
 */
export function stairFaces(s: FloorLevel['stairs'][number], z0: number, rise: number, fill: string): Face[] {
  const out: Face[] = [];
  const n = Math.max(2, s.risers);
  const r = rise / n;
  const fp = stairFootprint(s);
  const along = s.direction === 'N' || s.direction === 'S';
  // Work in stair coordinates: u across the stair, t up the run (0 at the start).
  const U = along ? fp.x1 - fp.x0 : fp.y1 - fp.y0;
  const T = along ? fp.y1 - fp.y0 : fp.x1 - fp.x0;
  const toPlan = (u: number, t: number) => {
    switch (s.direction) {
      case 'N': return { x: fp.x0 + u, y: fp.y1 - t };
      case 'S': return { x: fp.x0 + u, y: fp.y0 + t };
      case 'E': return { x: fp.x0 + t, y: fp.y0 + u };
      default: return { x: fp.x1 - t, y: fp.y0 + u };
    }
  };
  const block = (u0: number, u1: number, t0: number, t1: number, zb: number, zt: number) => {
    const a = toPlan(u0, t0);
    const b = toPlan(u1, t1);
    out.push(...box(Math.min(a.x, b.x), Math.min(a.y, b.y), zb, Math.max(a.x, b.x), Math.max(a.y, b.y), zt, 'slab', fill));
  };
  const waist = 0.18;
  // Balustrade: a handrail 900 mm above the nosings and a mid rail, on steel posts about every
  // metre, each standing on a tread. It runs past the floor above, level over the last tread.
  const STEEL = '#3A3F44';
  const pt = (u: number, t: number, z: number) => { const q = toPlan(u, t); return v(q.x, q.y, z); };
  const post = (u: number, t: number, z: number, zt: number) => {
    const q = toPlan(u, t);
    out.push(...box(q.x - 0.02, q.y - 0.02, z, q.x + 0.02, q.y + 0.02, zt, 'frame', STEEL, 2));
  };
  /** Rail beside a flight of `count` steps of going `g` from t0 (dir -1: back towards the start), rising from za. */
  const flightRail = (u: number, t0: number, dir: 1 | -1, g: number, count: number, za: number) => {
    const sloped = (count - 1) * g;
    const at = (d: number) => t0 + dir * d;
    const nosing = (d: number) => za + r + (Math.min(d, sloped) / g) * r;
    for (const [h, size] of [[0.9, 0.05], [0.45, 0.03]]) {
      if (count > 1) out.push(...slopedMember(pt(u, at(0), nosing(0) + h), pt(u, at(sloped), nosing(sloped) + h), size, size, 'frame', STEEL));
      out.push(...slopedMember(pt(u, at(sloped), nosing(sloped) + h), pt(u, at(sloped + g), nosing(sloped) + h), size, size, 'frame', STEEL));
    }
    // Posts in the middle of the first and last treads, and evenly between.
    const k = Math.max(1, Math.round(sloped / 1.0));
    for (let i = 0; i <= k; i++) {
      const step = Math.round(((count - 1) * i) / k);
      const d = (step + 0.5) * g;
      post(u, at(d), za + (step + 1) * r, nosing(d) + 0.88);
    }
  };
  /** Level rail along the side of a half landing. */
  const levelRail = (u: number, t0: number, t1: number, z: number) => {
    out.push(...slopedMember(pt(u, t0, z + 0.9), pt(u, t1, z + 0.9), 0.05, 0.05, 'frame', STEEL));
    out.push(...slopedMember(pt(u, t0, z + 0.45), pt(u, t1, z + 0.45), 0.03, 0.03, 'frame', STEEL));
  };
  const landingRail = (t: number, u0: number, u1: number, z: number) => {
    const a = toPlan(u0, t);
    const b = toPlan(u1, t);
    out.push(...box(Math.min(a.x, b.x) - 0.025, Math.min(a.y, b.y) - 0.025, z + 0.85, Math.max(a.x, b.x) + 0.025, Math.max(a.y, b.y) + 0.025, z + 0.9, 'frame', STEEL, 2));
    out.push(...box(Math.min(a.x, b.x) - 0.015, Math.min(a.y, b.y) - 0.015, z + 0.43, Math.max(a.x, b.x) + 0.015, Math.max(a.y, b.y) + 0.015, z + 0.46, 'frame', STEEL, 2));
    for (const q of [a, b, toPlan((u0 + u1) / 2, t)]) out.push(...box(q.x - 0.02, q.y - 0.02, z, q.x + 0.02, q.y + 0.02, z + 0.9, 'frame', STEEL, 2));
  };
  const edge = 0.04;
  if (s.shape === 'u_shape') {
    const half = U / 2;
    const landing = Math.min(Math.max(1.0, half), T * 0.4);
    const run = T - landing;
    const n1 = Math.ceil(n / 2);
    const n2 = n - n1;
    const g1 = run / n1;
    for (let k = 0; k < n1; k++) block(0, half - 0.02, k * g1, (k + 1) * g1, z0 + Math.max(0, (k + 1) * r - waist - r), z0 + (k + 1) * r);
    block(0, U, run, T, z0 + n1 * r - waist, z0 + n1 * r);
    const g2 = run / Math.max(1, n2);
    for (let k = 0; k < n2; k++) {
      const zt = z0 + (n1 + k + 1) * r;
      block(half + 0.02, U, run - (k + 1) * g2, run - k * g2, zt - waist - r, zt);
    }
    // Both sides of each flight (the well between them and the outer edges), and all three outer edges of the half landing.
    const zl = z0 + n1 * r;
    flightRail(edge, 0, 1, g1, n1, z0);
    flightRail(half - edge, 0, 1, g1, n1, z0);
    flightRail(half + edge, run, -1, g2, n2, zl);
    flightRail(U - edge, run, -1, g2, n2, zl);
    levelRail(edge, run, T - edge, zl);
    levelRail(U - edge, run, T - edge, zl);
    landingRail(T - edge, edge, U - edge, zl);
  } else {
    const g = T / n;
    for (let k = 0; k < n; k++) block(0, U, k * g, (k + 1) * g, z0 + Math.max(0, (k + 1) * r - waist - r), z0 + (k + 1) * r);
    flightRail(edge, 0, 1, g, n, z0);
    flightRail(U - edge, 0, 1, g, n, z0);
  }
  return out;
}

/** `outline` with the stair openings cut out. */
function cutStairs(outline: MultiPolygon, stairs: FloorLevel['stairs']): MultiPolygon {
  if (!stairs.length || !outline.length) return outline;
  const holes: PCPolygon[] = stairs.map((s) => {
    const f = stairFootprint(s);
    return [[[f.x0, f.y0], [f.x1, f.y0], [f.x1, f.y1], [f.x0, f.y1], [f.x0, f.y0]]];
  });
  try {
    return polygonClipping.difference(outline, ...holes);
  } catch {
    return outline;
  }
}

/**
 * Glass balustrade along the edges of a deck: 12 mm toughened glass between steel posts at no
 * more than 1.2 m, a base channel and a round-section handrail, 1.1 m high, set 100 mm in from
 * the edge. Edges listed in `skip` (the stair arrival) are left open.
 */
function glassRailingFaces(outline: MultiPolygon, z: number, skip: (a: { x: number; y: number }, b: { x: number; y: number }) => boolean): Face[] {
  const out: Face[] = [];
  const H = 1.1;
  const inset = 0.1;
  const steel = '#3A3F44';
  const glass = '#CFE3EA';
  for (const poly of outline)
    for (const ring0 of poly) {
      const ring = ring0.slice(0, -1).map(([x, y]) => ({ x, y }));
      let area = 0;
      for (let i = 0; i < ring.length; i++) area += ring[i].x * ring[(i + 1) % ring.length].y - ring[(i + 1) % ring.length].x * ring[i].y;
      const sgn = area > 0 ? 1 : -1;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const horiz = Math.abs(a.y - b.y) < 1e-6;
        const vert = Math.abs(a.x - b.x) < 1e-6;
        if (!horiz && !vert) continue;
        if (skip(a, b)) continue;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 0.3) continue;
        // Inward = opposite the outward normal of the solid.
        const nx = (sgn * (b.y - a.y)) / len;
        const ny = (-sgn * (b.x - a.x)) / len;
        const ox = -nx * inset;
        const oy = -ny * inset;
        const p = (q: { x: number; y: number }, t: number) => ({ x: q.x + (b.x - a.x) * t + ox, y: q.y + (b.y - a.y) * t + oy });
        const bar = (t0: number, t1: number, thick: number, z0: number, z1: number, kind: FaceKind, fill: string) => {
          const s0 = p(a, t0);
          const s1 = p(a, t1);
          const h = thick / 2;
          out.push(...box(Math.min(s0.x, s1.x) - (horiz ? 0 : h), Math.min(s0.y, s1.y) - (vert ? 0 : h), z0, Math.max(s0.x, s1.x) + (horiz ? 0 : h), Math.max(s0.y, s1.y) + (vert ? 0 : h), z1, kind, fill, 2));
        };
        const e = 0.06 / len; // keep corners tidy
        bar(e, 1 - e, 0.06, z, z + 0.1, 'frame', steel); // base channel
        bar(e, 1 - e, 0.012, z + 0.1, z + H - 0.06, 'glass', glass); // glass panels
        bar(e, 1 - e, 0.06, z + H - 0.06, z + H, 'frame', steel); // handrail
        const posts = Math.max(1, Math.ceil(len / 1.2));
        for (let k = 0; k <= posts; k++) {
          const t = Math.min(1 - e, Math.max(e, k / posts));
          const c = p(a, t);
          out.push(...box(c.x - 0.025, c.y - 0.025, z, c.x + 0.025, c.y + 0.025, z + H, 'frame', steel, 2));
        }
      }
    }
  return out;
}

/** Six faces of an axis-aligned box. */
/**
 * Railings round the open edges of an upper floor's balconies and terraces: steel posts at no
 * more than 1.5 m, top and bottom rails and vertical bars with gaps under 100 mm, 1.1 m high, set
 * 50 mm in from the slab edge. Edges against a wall (the building, or a parapet) have none, and
 * neither does the stretch where a stair from the floor below arrives. A level whose railings are
 * the glass kind gets toughened glass between posts at no more than 1.2 m, in a base channel under
 * a handrail.
 */
export function balconyRailingFaces(level: FloorLevel, stairsBelow: FloorLevel['stairs'] = []): Face[] {
  const arrivals = stairsBelow.map((s) => {
    const f = stairFootprint(s);
    const horiz = f.arrival === 'N' || f.arrival === 'S';
    const at = f.arrival === 'N' ? f.y0 : f.arrival === 'S' ? f.y1 : f.arrival === 'W' ? f.x0 : f.x1;
    return { horiz, at, span: (horiz ? [f.x0, f.x1] : [f.y0, f.y1]) as [number, number] };
  });
  const out: Face[] = [];
  const H = 1.1;
  const inset = 0.05;
  const steel = '#3A3F44';
  const glazed = hasGlassRailings(level);
  const z = level.elevation;
  for (const r of level.rooms) {
    if ((r.category !== 'balcony' && r.category !== 'porch') || r.polygon.length < 3) continue;
    const poly = r.polygon;
    const cx = poly.reduce((a, q) => a + q.x, 0) / poly.length;
    const cy = poly.reduce((a, q) => a + q.y, 0) / poly.length;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const horiz = Math.abs(a.y - b.y) < 1e-3;
      const vert = Math.abs(a.x - b.x) < 1e-3;
      if (!horiz && !vert) continue;
      const lo0 = horiz ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
      const hi0 = horiz ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
      const at = horiz ? a.y : a.x;
      // The stretches of this edge that no wall (or other room) runs along.
      const cover: [number, number][] = [];
      for (const w of level.walls) {
        const wh = Math.abs(w.start.y - w.end.y) < 0.05;
        const wv = Math.abs(w.start.x - w.end.x) < 0.05;
        if ((horiz && !wh) || (vert && !wv)) continue;
        const wat = horiz ? (w.start.y + w.end.y) / 2 : (w.start.x + w.end.x) / 2;
        if (Math.abs(wat - at) > w.thickness / 2 + 0.08) continue;
        cover.push(horiz ? [Math.min(w.start.x, w.end.x), Math.max(w.start.x, w.end.x)] : [Math.min(w.start.y, w.end.y), Math.max(w.start.y, w.end.y)]);
      }
      for (const o of level.rooms) {
        if (o === r || o.polygon.length < 3) continue;
        for (let k = 0; k < o.polygon.length; k++) {
          const p = o.polygon[k];
          const q = o.polygon[(k + 1) % o.polygon.length];
          if (horiz && Math.abs(p.y - at) < 0.05 && Math.abs(q.y - at) < 0.05) cover.push([Math.min(p.x, q.x), Math.max(p.x, q.x)]);
          if (vert && Math.abs(p.x - at) < 0.05 && Math.abs(q.x - at) < 0.05) cover.push([Math.min(p.y, q.y), Math.max(p.y, q.y)]);
        }
      }
      for (const st of arrivals) if (st.horiz === horiz && Math.abs(st.at - at) < 0.1) cover.push(st.span);
      cover.sort((p, q) => p[0] - q[0]);
      const free: [number, number][] = [];
      let cur = lo0;
      for (const [c0, c1] of cover) {
        if (c1 <= cur) continue;
        if (c0 > cur) free.push([cur, Math.min(c0, hi0)]);
        cur = Math.max(cur, c1);
        if (cur >= hi0) break;
      }
      if (cur < hi0) free.push([cur, hi0]);
      // Inward: towards the room's middle.
      const side = horiz ? Math.sign(cy - at) || 1 : Math.sign(cx - at) || 1;
      const line = at + side * inset;
      for (const [s0, s1] of free) {
        const len = s1 - s0;
        if (len < 0.3) continue;
        const bar = (u0: number, u1: number, t: number, z0: number, z1: number, kind: FaceKind = 'frame', fill = steel) =>
          out.push(...(horiz ? box(u0, line - t / 2, z0, u1, line + t / 2, z1, kind, fill, 2) : box(line - t / 2, u0, z0, line + t / 2, u1, z1, kind, fill, 2)));
        bar(s0, s1, 0.05, z + H - 0.05, z + H); // top rail
        if (glazed) bar(s0, s1, 0.06, z, z + 0.1); // base channel
        else bar(s0, s1, 0.04, z + 0.08, z + 0.12); // bottom rail
        const posts = Math.max(1, Math.ceil(len / (glazed ? 1.2 : 1.5)));
        for (let k = 0; k <= posts; k++) {
          const u = s0 + (len * k) / posts;
          bar(Math.max(s0, u - 0.025), Math.min(s1, u + 0.025), 0.05, z, z + H - 0.05);
        }
        if (glazed) {
          for (let k = 0; k < posts; k++) bar(s0 + (len * k) / posts + 0.03, s0 + (len * (k + 1)) / posts - 0.03, 0.012, z + 0.1, z + H - 0.05, 'glass', '#CFE3EA');
          continue;
        }
        const n = Math.ceil(len / 0.11);
        for (let k = 1; k < n; k++) {
          const u = s0 + (len * k) / n;
          bar(u - 0.01, u + 0.01, 0.02, z + 0.12, z + H - 0.05);
        }
      }
    }
  }
  // A door on an upper floor that opens onto nothing (a full-height slider in an end wall): a
  // guard rail across it, just outside the wall, as a Juliet balcony.
  const inside = (x: number, y: number) =>
    level.rooms.some((rm) => {
      let ins = false;
      const pl = rm.polygon;
      for (let i = 0, j = pl.length - 1; i < pl.length; j = i++) if (pl[i].y > y !== pl[j].y > y && x < ((pl[j].x - pl[i].x) * (y - pl[i].y)) / (pl[j].y - pl[i].y) + pl[i].x) ins = !ins;
      return ins;
    });
  for (const o of level.openings) {
    if (o.kind !== 'door' || o.open) continue;
    const w = level.walls.find((x) => x.id === o.wallId);
    if (!w || !w.isExterior) continue;
    const dx = w.end.x - w.start.x;
    const dy = w.end.y - w.start.y;
    const L = Math.hypot(dx, dy) || 1;
    const ux = dx / L;
    const uy = dy / L;
    const c = { x: w.start.x + dx * o.offset, y: w.start.y + dy * o.offset };
    const d = w.thickness / 2 + 0.4;
    const pA = inside(c.x - uy * d, c.y + ux * d);
    const pB = inside(c.x + uy * d, c.y - ux * d);
    if (pA === pB) continue;
    const s = pA ? -1 : 1; // outward normal sign
    const off = w.thickness / 2 + 0.05;
    const ox = -uy * off * s;
    const oy = ux * off * s;
    const half = o.width / 2 + 0.05;
    const a = { x: c.x - ux * half + ox, y: c.y - uy * half + oy };
    const b = { x: c.x + ux * half + ox, y: c.y + uy * half + oy };
    const rail = (z0: number, z1: number, t: number, p: { x: number; y: number }, q: { x: number; y: number }) =>
      out.push(...box(Math.min(p.x, q.x) - t / 2, Math.min(p.y, q.y) - t / 2, z0, Math.max(p.x, q.x) + t / 2, Math.max(p.y, q.y) + t / 2, z1, 'frame', steel, 2));
    rail(z + H - 0.05, z + H, 0.05, a, b);
    rail(z + 0.08, z + 0.12, 0.04, a, b);
    const n = Math.ceil(o.width / 0.11);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      rail(z, z + H - 0.05, k === 0 || k === n ? 0.05 : 0.02, p, p);
    }
  }
  return out;
}

function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: FaceKind, fill: string, order = 0): Face[] {
  return [
    { kind, fill, order, n: v(0, -1, 0), pts: [v(x0, y0, z0), v(x1, y0, z0), v(x1, y0, z1), v(x0, y0, z1)] },
    { kind, fill, order, n: v(0, 1, 0), pts: [v(x1, y1, z0), v(x0, y1, z0), v(x0, y1, z1), v(x1, y1, z1)] },
    { kind, fill, order, n: v(-1, 0, 0), pts: [v(x0, y1, z0), v(x0, y0, z0), v(x0, y0, z1), v(x0, y1, z1)] },
    { kind, fill, order, n: v(1, 0, 0), pts: [v(x1, y0, z0), v(x1, y1, z0), v(x1, y1, z1), v(x1, y0, z1)] },
    { kind, fill, order, n: v(0, 0, 1), pts: [v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1)] },
  ];
}

interface Palette {
  wall: string;
  frame: string;
  door: string;
}

const FRAME_COLOR: Record<string, string> = {
  anthracite: '#3A3F44',
  bronze: '#6B5640',
  silver_anodized: '#A3A9AF',
  timber_oak: '#9C7A54',
  matte_black: '#26282A',
};
const DOOR_COLOR: Record<string, string> = {
  walnut: '#7A5A44',
  oak: '#B8925E',
  matte_black: '#3A3B3D',
  frosted_glass: '#DCE3E7',
  white_lacquer: '#F1F0EC',
};

/** A flat rectangle in the wall's frame (s along the wall, z up) at offset `off` from the centreline. */
function wallRect(P: (s: number, off: number, z: number) => V3, s0: number, s1: number, z0: number, z1: number, off: number, side: number) {
  return side > 0 ? [P(s0, off, z0), P(s1, off, z0), P(s1, off, z1), P(s0, off, z1)] : [P(s1, off, z0), P(s0, off, z0), P(s0, off, z1), P(s1, off, z1)];
}

function openingFaces(level: FloorLevel, o: Opening, pal: Palette, exterior: boolean, center: { x: number; y: number }): Face[] {
  // A colour chosen for this opening overrides the project's frame / door finish.
  if (o.frameColor) pal = { ...pal, frame: o.frameColor, door: o.kind === 'door' ? o.frameColor : pal.door };
  const w = level.walls.find((x) => x.id === o.wallId);
  if (!w) return [];
  const f = wallFrame(w);
  const z0 = level.elevation + (o.kind === 'door' ? 0 : o.sillHeight);
  const z1 = z0 + o.height;
  const c = o.offset * f.length;
  const P = (s: number, off: number, z: number) => v(w.start.x + f.dir.x * s + f.n.x * off, w.start.y + f.dir.y * s + f.n.y * off, z);
  const s0 = c - o.width / 2;
  const s1 = c + o.width / 2;
  const t = w.thickness / 2;
  const faces: Face[] = [];
  const fw = o.kind === 'window' ? 0.055 : 0.07; // frame width
  const bar = 0.04; // mullion / transom

  for (const side of [1, -1]) {
    const n = v(f.n.x * side, f.n.y * side, 0);
    const back = side * 0.02; // glass / leaf plane, set back in the reveal
    const front = side * 0.035; // frame plane, just proud of the glass
    const R = (a0: number, a1: number, b0: number, b1: number, off: number) => wallRect(P, a0, a1, b0, b1, off, side);
    const mid = P(c, 0, 0);
    const outward = (mid.x - center.x) * n.x + (mid.y - center.y) * n.y > 0;
    const tag = exterior && outward && o.label ? o.label : undefined;

    if (o.open) continue; // a plain void: only the reveals below
    if (o.kind === 'window') {
      faces.push({ kind: 'glass', pts: R(s0, s1, z0, z1, back), n, fill: GLASS, order: 1 });
      // Frame: outer rectangle with the daylight opening cut out, plus mullion and transom bars.
      const holes: V3[][] = [];
      const panes: [number, number, number, number][] = [];
      const split = o.style === 'casement' || o.style === 'sliding' ? 2 : o.style === 'bay' ? 3 : 1;
      // Casements get a top light; a floor-to-ceiling fixed pane is divided at mid-height.
      const transom = o.style === 'casement' && o.height > 1.25 ? z1 - fw - 0.42 : o.style === 'picture' && o.height > 2.6 ? z0 + o.height / 2 - bar / 2 : null;
      const inner0 = s0 + fw;
      const inner1 = s1 - fw;
      const paneW = (inner1 - inner0 - bar * (split - 1)) / split;
      for (let i = 0; i < split; i++) {
        const a0 = inner0 + i * (paneW + bar);
        const a1 = a0 + paneW;
        if (transom !== null) {
          panes.push([a0, a1, z0 + fw, transom], [a0, a1, transom + bar, z1 - fw]);
        } else panes.push([a0, a1, z0 + fw, z1 - fw]);
      }
      for (const [a0, a1, b0, b1] of panes) holes.push(R(a0, a1, b0, b1, front));
      // Casement sashes: dashed lines meeting at the hinge side (the conventional opening mark).
      const sash: [V3, V3][] = [];
      if (o.style === 'casement') {
        const lower = panes.filter((p) => p[2] === z0 + fw);
        lower.forEach(([a0, a1, b0, b1], i) => {
          const hingeAtLeft = (i === 0) === (side > 0);
          const hx = hingeAtLeft ? a0 : a1;
          const ox = hingeAtLeft ? a1 : a0;
          sash.push([P(ox, front, b0), P(hx, front, (b0 + b1) / 2)], [P(hx, front, (b0 + b1) / 2), P(ox, front, b1)]);
        });
      }
      faces.push({ kind: 'frame', pts: R(s0, s1, z0, z1, front), holes, n, fill: pal.frame, order: 2, sash, tag });
      // Sill: a slim projecting ledge under the window.
      const sz = z0 - 0.06;
      faces.push({ kind: 'sill', pts: R(s0 - 0.06, s1 + 0.06, sz, z0, side * (t + 0.05)), n, fill: '#F4F3EF', order: 3 });
    } else {
      // Door frame (head + jambs) and leaf.
      faces.push({ kind: 'frame', pts: R(s0, s1, z0, z1, front), holes: [R(s0 + fw, s1 - fw, z0, z1 - fw, front)], n, fill: pal.frame, order: 2 });
      const lines: [V3, V3][] = [];
      const lz1 = z1 - fw;
      if (o.glazed) {
        // Glass leaf in a slim frame; above a 2.4 m leaf, a fixed glass transom up to the head.
        const leafTop = o.height > 2.6 ? z0 + 2.4 : lz1;
        const a0 = s0 + fw;
        const a1 = s1 - fw;
        faces.push({ kind: 'glass', pts: R(a0, a1, z0, lz1, back), n, fill: GLASS, order: 1 });
        const stile = 0.09;
        const holes = [R(a0 + stile, a1 - stile, z0 + 0.14, leafTop - stile, back + side * 0.006)];
        if (leafTop < lz1 - 0.05) holes.push(R(a0, a1, leafTop + bar, lz1, back + side * 0.006));
        const hx = o.hinge === 'end' ? a0 + stile + 0.06 : a1 - stile - 0.06;
        faces.push({ kind: 'door', pts: R(a0, a1, z0, lz1, back + side * 0.006), holes, n, fill: pal.door, order: 1, lines: [[P(hx, back + side * 0.01, z0 + 0.98), P(hx, back + side * 0.01, z0 + 1.12)]], tag });
        continue;
      }
      if (o.style === 'garage') {
        for (let z = z0 + 0.25; z < lz1 - 0.05; z += 0.25) lines.push([P(s0 + fw, back, z), P(s1 - fw, back, z)]);
      } else {
        if (o.style === 'double' || o.style === 'sliding') lines.push([P(c, back, z0), P(c, back, lz1)]);
        // Recessed panels on each leaf.
        const leaves = o.style === 'double' || o.style === 'sliding' ? [[s0 + fw, c], [c, s1 - fw]] : [[s0 + fw, s1 - fw]];
        for (const [a0, a1] of leaves) {
          const m = 0.12;
          const pz0 = z0 + 0.15;
          const pz1 = lz1 - 0.15;
          const mid = (pz0 + pz1) / 2;
          for (const [b0, b1] of [[pz0, mid - 0.05], [mid + 0.05, pz1]])
            lines.push([P(a0 + m, back, b0), P(a1 - m, back, b0)], [P(a1 - m, back, b0), P(a1 - m, back, b1)], [P(a1 - m, back, b1), P(a0 + m, back, b1)], [P(a0 + m, back, b1), P(a0 + m, back, b0)]);
        }
        const hx = o.style === 'double' ? c - 0.1 : o.hinge === 'end' ? s0 + fw + 0.1 : s1 - fw - 0.1;
        lines.push([P(hx, back, z0 + 0.98), P(hx, back, z0 + 1.12)]);
      }
      faces.push({ kind: 'door', pts: R(s0 + fw, s1 - fw, z0, lz1, back), n, fill: pal.door, order: 1, lines, tag });
    }
  }
  // A void is lined right through the wall: both jambs, the head and the cill.
  if (o.open) {
    const a = t;
    const b = -t;
    faces.push({ kind: 'reveal', fill: pal.wall, order: 0, n: v(f.dir.x, f.dir.y, 0), pts: [P(s0, a, z0), P(s0, b, z0), P(s0, b, z1), P(s0, a, z1)] });
    faces.push({ kind: 'reveal', fill: pal.wall, order: 0, n: v(-f.dir.x, -f.dir.y, 0), pts: [P(s1, b, z0), P(s1, a, z0), P(s1, a, z1), P(s1, b, z1)] });
    faces.push({ kind: 'reveal', fill: pal.wall, order: 0, n: v(0, 0, -1), pts: [P(s0, a, z1), P(s0, b, z1), P(s1, b, z1), P(s1, a, z1)] });
    faces.push({ kind: 'reveal', fill: pal.wall, order: 0, n: v(0, 0, 1), pts: [P(s1, a, z0), P(s1, b, z0), P(s0, b, z0), P(s0, a, z0)] });
    return faces;
  }
  // Reveals from the wall face back to the glass.
  for (const side of [1, -1]) {
    const a = side * t;
    const b = side * 0.02;
    faces.push({ kind: 'reveal', fill: pal.wall, order: 0, n: v(f.dir.x, f.dir.y, 0), pts: [P(s0, a, z0), P(s0, b, z0), P(s0, b, z1), P(s0, a, z1)] });
    faces.push({ kind: 'reveal', fill: pal.wall, order: 0, n: v(-f.dir.x, -f.dir.y, 0), pts: [P(s1, b, z0), P(s1, a, z0), P(s1, a, z1), P(s1, b, z1)] });
  }
  return faces;
}

/** True when a wall end meets another wall (so its end cap is buried and must not be drawn). */
function endIsJoined(level: FloorLevel, wallId: string, p: { x: number; y: number }): boolean {
  for (const o of level.walls) {
    if (o.id === wallId) continue;
    const f = wallFrame(o);
    if (f.length < 1e-3) continue;
    const rx = p.x - o.start.x;
    const ry = p.y - o.start.y;
    const s = rx * f.dir.x + ry * f.dir.y;
    const d = Math.abs(rx * f.n.x + ry * f.n.y);
    if (s >= -o.thickness && s <= f.length + o.thickness && d <= o.thickness / 2 + 0.02) return true;
  }
  return false;
}

function wallFaces(level: FloorLevel, pal: Palette): Face[] {
  const faces: Face[] = [];
  const lb = levelBounds(level);
  const center = { x: (lb.minX + lb.maxX) / 2, y: (lb.minY + lb.maxY) / 2 };
  for (const w of level.walls) {
    const f = wallFrame(w);
    if (f.length < 0.01) continue;
    const t = w.thickness / 2;
    // Ends extend by half the thickness so corners close, as in the plan kernel.
    const sA = -t;
    const sB = f.length + t;
    const z0 = level.elevation;
    const z1 = z0 + w.height;
    const P = (s: number, off: number, z: number) => v(w.start.x + f.dir.x * s + f.n.x * off, w.start.y + f.dir.y * s + f.n.y * off, z);
    const openings = level.openings.filter((o) => o.wallId === w.id);
    const fill = w.color ? tint(w.color, 0.15) : w.isExterior ? pal.wall : '#F2F0EB';
    for (const side of [1, -1]) {
      const off = side * t;
      const n = v(f.n.x * side, f.n.y * side, 0);
      const holes = openings.map((o) => {
        const c = o.offset * f.length;
        const oz0 = z0 + (o.kind === 'door' ? 0 : o.sillHeight);
        return wallRect(P, c - o.width / 2, c + o.width / 2, oz0, oz0 + o.height, off, side);
      });
      faces.push({ kind: 'wall', pts: wallRect(P, sA, sB, z0, z1, off, side), holes, n, fill, order: 0 });
    }
    faces.push({ kind: 'wall', fill, order: 0, n: v(0, 0, 1), pts: [P(sA, -t, z1), P(sB, -t, z1), P(sB, t, z1), P(sA, t, z1)] });
    // End caps only where the wall stops freely; buried caps would draw false seams.
    if (!endIsJoined(level, w.id, w.start))
      faces.push({ kind: 'wall', fill, order: 0, n: v(-f.dir.x, -f.dir.y, 0), pts: [P(sA, t, z0), P(sA, -t, z0), P(sA, -t, z1), P(sA, t, z1)] });
    if (!endIsJoined(level, w.id, w.end))
      faces.push({ kind: 'wall', fill, order: 0, n: v(f.dir.x, f.dir.y, 0), pts: [P(sB, -t, z0), P(sB, t, z0), P(sB, t, z1), P(sB, -t, z1)] });
    for (const o of openings) faces.push(...openingFaces(level, o, pal, w.isExterior, center));
  }
  return faces;
}

function roofFaces(model: BuildingProject, top: FloorLevel, eaveZ: number): { faces: Face[]; ridgeZ: number; planes: { pts: V3[] }[] } {
  const r = model.roof;
  const b = levelBounds(top);
  const topLevel = top;
  const oh = r.overhang;
  const x0 = b.minX - oh;
  const x1 = b.maxX + oh;
  const y0 = b.minY - oh;
  const y1 = b.maxY + oh;
  const roofColor = ROOF_MATERIAL_OPTIONS.find((o) => o.id === r.material)?.base ?? '#64748b';
  const fill = tint(roofColor, 0.55);
  const wallFill = tint(FACADE_MATERIAL_OPTIONS.find((o) => o.id === getDesignConfig(model).exteriorFacade)?.base ?? '#eef2f6', 0.35);
  const tan = Math.tan((Math.max(2, r.pitchDeg) * Math.PI) / 180);
  const faces: Face[] = [];
  const planes: { pts: V3[] }[] = [];
  const fasciaH = 0.2;
  const plane = (pts: V3[], matId = r.material, fillCol = fill) => {
    // Normal from the first three points; flip so it points up.
    const a = pts[0], bb = pts[1], c = pts[2];
    const u = v(bb.x - a.x, bb.y - a.y, bb.z - a.z);
    const w = v(c.x - a.x, c.y - a.y, c.z - a.z);
    let n = v(u.y * w.z - u.z * w.y, u.z * w.x - u.x * w.z, u.x * w.y - u.y * w.x);
    if (n.z < 0) n = v(-n.x, -n.y, -n.z);
    const l = Math.hypot(n.x, n.y, n.z) || 1;
    const nn = v(n.x / l, n.y / l, n.z / l);
    const pat = roofPattern(pts, nn, matId);
    faces.push({ kind: 'roof', pts, n: nn, fill: fillCol, order: 2, lines: pat.lines, ribs: pat.ribs });
    planes.push({ pts });
  };

  // Multi-wing / multi-level pitched roof sections (e.g. L-shaped hip roof + lower-floor shed roof)
  if (r.sections && r.sections.length > 0) {
    let maxRidge = eaveZ;
    for (const sec of r.sections) {
      const soh = sectionOverhangs(sec, r.overhang);
      const sx0 = sec.x0 - soh.W;
      const sx1 = sec.x1 + soh.E;
      const sy0 = sec.y0 - soh.N;
      const sy1 = sec.y1 + soh.S;
      const sW = sx1 - sx0;
      const sD = sy1 - sy0;
      const sTan = Math.tan((Math.max(2, sec.pitchDeg) * Math.PI) / 180);
      const ez = sec.eaveZ;
      const sMat = sec.material ?? r.material;
      const sColor = ROOF_MATERIAL_OPTIONS.find((o) => o.id === sMat)?.base ?? roofColor;
      const sFill = tint(sColor, 0.55);

      if (sec.type === 'plane' && sec.pts && sec.pts.length >= 3) {
        const pts3 = sec.pts.map((p) => v(p.x, p.y, p.z));
        for (const p of pts3) maxRidge = Math.max(maxRidge, p.z);
        plane(pts3, sMat, sFill);
        // Add fascia along horizontal eave edges of the custom plane
        for (let i = 0; i < pts3.length; i++) {
          const a = pts3[i];
          const b2 = pts3[(i + 1) % pts3.length];
          if (Math.abs(a.z - ez) < 0.02 && Math.abs(b2.z - ez) < 0.02) {
            const dx = b2.x - a.x;
            const dy = b2.y - a.y;
            const L = Math.hypot(dx, dy) || 1;
            const n = v(dy / L, -dx / L, 0);
            faces.push({ kind: 'fascia', fill: '#FFFFFF', order: 3, n, pts: [v(a.x, a.y, ez - fasciaH), v(b2.x, b2.y, ez - fasciaH), v(b2.x, b2.y, ez), v(a.x, a.y, ez)] });
          }
        }
        // Close requested gable / clerestory edges down to eaveZ with solid wall faces (both sides)
        for (const [ia, ib] of sec.gableEdges ?? []) {
          const a = pts3[ia];
          const b2 = pts3[ib];
          if (!a || !b2) continue;
          const dx = b2.x - a.x;
          const dy = b2.y - a.y;
          const L = Math.hypot(dx, dy) || 1;
          const n = v(dy / L, -dx / L, 0);
          const quad = [v(a.x, a.y, ez), v(b2.x, b2.y, ez), v(b2.x, b2.y, b2.z), v(a.x, a.y, a.z)];
          faces.push({ kind: 'wall', fill: wallFill, order: 1, n, pts: quad });
          faces.push({ kind: 'wall', fill: wallFill, order: 1, n: v(-n.x, -n.y, 0), pts: [...quad].reverse() });
        }
        continue;
      }

      if (sec.type === 'shed') {
        const dir = sec.slopeTo ?? 'S';
        // The walls are carried up to the roof: the high side and both sloping sides are closed
        // from the eave level up to the underside of the roof, along the walls' line.
        const zAt = (x: number, y: number) =>
          ez + sTan * (dir === 'S' ? sy1 - y : dir === 'N' ? y - sy0 : dir === 'E' ? sx1 - x : x - sx0);
        const c = [v(sec.x0, sec.y0, 0), v(sec.x1, sec.y0, 0), v(sec.x1, sec.y1, 0), v(sec.x0, sec.y1, 0)];
        for (let k = 0; k < 4; k++) {
          const a = c[k];
          const b2 = c[(k + 1) % 4];
          const za = zAt(a.x, a.y);
          const zb = zAt(b2.x, b2.y);
          if (za < ez + 0.02 && zb < ez + 0.02) continue;
          const dx = b2.x - a.x;
          const dy = b2.y - a.y;
          const L = Math.hypot(dx, dy) || 1;
          const n = v(dy / L, -dx / L, 0);
          const quad = [v(a.x, a.y, ez), v(b2.x, b2.y, ez), v(b2.x, b2.y, zb), v(a.x, a.y, za)];
          faces.push({ kind: 'wall', fill: wallFill, order: 1, n, pts: quad });
          faces.push({ kind: 'wall', fill: wallFill, order: 1, n: v(-n.x, -n.y, 0), pts: [...quad].reverse() });
        }
        if (dir === 'S') {
          const hz = ez + sD * sTan;
          maxRidge = Math.max(maxRidge, hz);
          plane([v(sx0, sy1, ez), v(sx1, sy1, ez), v(sx1, sy0, hz), v(sx0, sy0, hz)], sMat, sFill);
          faces.push(...box(sx0, sy1 - 0.02, ez - fasciaH, sx1, sy1, ez, 'fascia', '#FFFFFF', 3));
        } else if (dir === 'N') {
          const hz = ez + sD * sTan;
          maxRidge = Math.max(maxRidge, hz);
          plane([v(sx1, sy0, ez), v(sx0, sy0, ez), v(sx0, sy1, hz), v(sx1, sy1, hz)], sMat, sFill);
          faces.push(...box(sx0, sy0, ez - fasciaH, sx1, sy0 + 0.02, ez, 'fascia', '#FFFFFF', 3));
        } else if (dir === 'E') {
          const hz = ez + sW * sTan;
          maxRidge = Math.max(maxRidge, hz);
          plane([v(sx1, sy1, ez), v(sx1, sy0, ez), v(sx0, sy0, hz), v(sx0, sy1, hz)], sMat, sFill);
          faces.push(...box(sx1 - 0.02, sy0, ez - fasciaH, sx1, sy1, ez, 'fascia', '#FFFFFF', 3));
        } else {
          const hz = ez + sW * sTan;
          maxRidge = Math.max(maxRidge, hz);
          plane([v(sx0, sy0, ez), v(sx0, sy1, ez), v(sx1, sy1, hz), v(sx1, sy0, hz)], sMat, sFill);
          faces.push(...box(sx0, sy0, ez - fasciaH, sx0 + 0.02, sy1, ez, 'fascia', '#FFFFFF', 3));
        }
        continue;
      }

      const sAlongX = sW >= sD;
      const sSpan = sAlongX ? sD : sW;
      const sRise = (sSpan / 2) * sTan;
      const sRz = ez + sRise;
      const sCy = (sy0 + sy1) / 2;
      const sCxm = (sx0 + sx1) / 2;
      maxRidge = Math.max(maxRidge, sRz);

      if (sAlongX) {
        if (sec.type === 'gable') {
          plane([v(sx0, sy0, ez), v(sx1, sy0, ez), v(sx1, sCy, sRz), v(sx0, sCy, sRz)], sMat, sFill);
          plane([v(sx1, sy1, ez), v(sx0, sy1, ez), v(sx0, sCy, sRz), v(sx1, sCy, sRz)], sMat, sFill);
          const gz = ez + ((sec.y1 - sec.y0) / 2) * sTan;
          faces.push({ kind: 'wall', fill: wallFill, order: 1, n: v(-1, 0, 0), pts: [v(sec.x0, sec.y1, ez), v(sec.x0, sec.y0, ez), v(sec.x0, sCy, gz)] });
          faces.push({ kind: 'wall', fill: wallFill, order: 1, n: v(1, 0, 0), pts: [v(sec.x1, sec.y0, ez), v(sec.x1, sec.y1, ez), v(sec.x1, sCy, gz)] });
        } else {
          const h = sD / 2;
          plane([v(sx0, sy0, ez), v(sx1, sy0, ez), v(sx1 - h, sCy, sRz), v(sx0 + h, sCy, sRz)], sMat, sFill);
          plane([v(sx1, sy1, ez), v(sx0, sy1, ez), v(sx0 + h, sCy, sRz), v(sx1 - h, sCy, sRz)], sMat, sFill);
          plane([v(sx0, sy1, ez), v(sx0, sy0, ez), v(sx0 + h, sCy, sRz)], sMat, sFill);
          plane([v(sx1, sy0, ez), v(sx1, sy1, ez), v(sx1 - h, sCy, sRz)], sMat, sFill);
        }
      } else {
        if (sec.type === 'gable') {
          plane([v(sx0, sy1, ez), v(sx0, sy0, ez), v(sCxm, sy0, sRz), v(sCxm, sy1, sRz)], sMat, sFill);
          plane([v(sx1, sy0, ez), v(sx1, sy1, ez), v(sCxm, sy1, sRz), v(sCxm, sy0, sRz)], sMat, sFill);
        } else {
          const h = sW / 2;
          plane([v(sx0, sy1, ez), v(sx0, sy0, ez), v(sCxm, sy0 + h, sRz), v(sCxm, sy1 - h, sRz)], sMat, sFill);
          plane([v(sx1, sy0, ez), v(sx1, sy1, ez), v(sCxm, sy1 - h, sRz), v(sCxm, sy0 + h, sRz)], sMat, sFill);
          plane([v(sx0, sy0, ez), v(sx1, sy0, ez), v(sCxm, sy0 + h, sRz)], sMat, sFill);
          plane([v(sx1, sy1, ez), v(sx0, sy1, ez), v(sCxm, sy1 - h, sRz)], sMat, sFill);
        }
      }
      // Eave fascia
      if (sec.type === 'hip' || sAlongX) {
        faces.push({ kind: 'fascia', fill: '#FFFFFF', order: 3, n: v(0, -1, 0), pts: [v(sx0, sy0, ez - fasciaH), v(sx1, sy0, ez - fasciaH), v(sx1, sy0, ez), v(sx0, sy0, ez)] });
        faces.push({ kind: 'fascia', fill: '#FFFFFF', order: 3, n: v(0, 1, 0), pts: [v(sx1, sy1, ez - fasciaH), v(sx0, sy1, ez - fasciaH), v(sx0, sy1, ez), v(sx1, sy1, ez)] });
      }
      if (sec.type === 'hip' || !sAlongX) {
        faces.push({ kind: 'fascia', fill: '#FFFFFF', order: 3, n: v(-1, 0, 0), pts: [v(sx0, sy1, ez - fasciaH), v(sx0, sy0, ez - fasciaH), v(sx0, sy0, ez), v(sx0, sy1, ez)] });
        faces.push({ kind: 'fascia', fill: '#FFFFFF', order: 3, n: v(1, 0, 0), pts: [v(sx1, sy0, ez - fasciaH), v(sx1, sy1, ez - fasciaH), v(sx1, sy1, ez), v(sx1, sy0, ez)] });
      }
    }
    return { faces, ridgeZ: maxRidge, planes };
  }

  if (r.type === 'flat') {
    const top = eaveZ + 0.2;
    const para = top + Math.max(0, r.parapetHeight);
    // The roof slab covers the top floor's rooms and walls, but not its open terraces (balconies);
    // a covered deck (porch) on the top floor is under it.
    const covered = levelOutline(topLevel, (rm) => rm.category !== 'balcony', true);
    const outline = r.deck ? cutStairs(covered, topLevel.stairs) : covered;
    // A deck's floor is level with the top of its edge; any other flat roof lies behind its parapet.
    faces.push(...(r.deck ? slabFaces(outline, eaveZ, para, 'fascia', wallFill).map((f) => ({ ...f, order: 2 })) : flatRoofFaces(outline, eaveZ, r.parapetHeight, wallFill)));
    for (const low of lowerFlatRoofs(model)) faces.push(...flatRoofFaces(low.outline, low.soffit, r.parapetHeight, wallFill));
    if (r.deck) {
      // Leave the balustrade open where the stair arrives on the deck.
      const arrivals = topLevel.stairs.map(stairFootprint);
      const onArrival = (a: { x: number; y: number }, b: { x: number; y: number }) =>
        arrivals.some((f) => {
          const c = f.arrival === 'N' ? { y: f.y0 } : f.arrival === 'S' ? { y: f.y1 } : f.arrival === 'W' ? { x: f.x0 } : { x: f.x1 };
          if ('y' in c && c.y !== undefined) return Math.abs(a.y - c.y) < 0.02 && Math.abs(b.y - c.y) < 0.02 && Math.min(a.x, b.x) >= f.x0 - 0.02 && Math.max(a.x, b.x) <= f.x1 + 0.02;
          return Math.abs(a.x - c.x!) < 0.02 && Math.abs(b.x - c.x!) < 0.02 && Math.min(a.y, b.y) >= f.y0 - 0.02 && Math.max(a.y, b.y) <= f.y1 + 0.02;
        });
      faces.push(...glassRailingFaces(outline, para, onArrival));
    }
    // Panels over the roof stand on it; panels moved out over the open terrace below stand on the terrace floor.
    const onRoof = (x: number, y: number) =>
      covered.some((poly) => inRing(poly[0], x, y));
    faces.push(...flatSolarFaces(model, r.deck ? para : top, !!r.deck, onRoof, topLevel.elevation));
    planes.push({ pts: [v(b.minX, b.minY, top), v(b.maxX, b.minY, top), v(b.maxX, b.maxY, top), v(b.minX, b.maxY, top)] });
    for (const low of lowerFlatRoofs(model)) for (const poly of low.outline) planes.push({ pts: poly[0].slice(0, -1).map(([x, y]) => v(x, y, low.soffit + 0.2)) });
    return { faces, ridgeZ: para, planes };
  }

  const W = x1 - x0;
  const D = y1 - y0;
  const alongX = W >= D;
  const span = alongX ? D : W;
  const rise = (span / 2) * tan;
  const rz = eaveZ + rise;
  const cy = (y0 + y1) / 2;
  const cxm = (x0 + x1) / 2;

  if (r.type === 'shed') {
    const hz = eaveZ + D * tan;
    plane([v(x0, y1, eaveZ), v(x1, y1, eaveZ), v(x1, y0, hz), v(x0, y0, hz)]);
    // Side infill above the wall plate.
    const sides = [b.minX, b.maxX];
    for (const x of sides) {
      const pts = [v(x, b.maxY, eaveZ), v(x, b.minY, eaveZ), v(x, b.minY, eaveZ + (b.maxY - b.minY + oh) * tan)];
      faces.push({ kind: 'wall', pts: x === b.minX ? pts : [...pts].reverse(), n: v(x === b.minX ? -1 : 1, 0, 0), fill: wallFill, order: 1 });
    }
    faces.push(...box(x0, y1 - 0.02, eaveZ - fasciaH, x1, y1, eaveZ, 'fascia', '#FFFFFF', 3));
    return { faces, ridgeZ: hz, planes };
  }

  if (alongX) {
    if (r.type === 'gable') {
      plane([v(x0, y0, eaveZ), v(x1, y0, eaveZ), v(x1, cy, rz), v(x0, cy, rz)]);
      plane([v(x1, y1, eaveZ), v(x0, y1, eaveZ), v(x0, cy, rz), v(x1, cy, rz)]);
      const gz = eaveZ + ((b.maxY - b.minY) / 2) * tan;
      faces.push({ kind: 'wall', fill: wallFill, order: 1, n: v(-1, 0, 0), pts: [v(b.minX, b.maxY, eaveZ), v(b.minX, b.minY, eaveZ), v(b.minX, cy, gz)] });
      faces.push({ kind: 'wall', fill: wallFill, order: 1, n: v(1, 0, 0), pts: [v(b.maxX, b.minY, eaveZ), v(b.maxX, b.maxY, eaveZ), v(b.maxX, cy, gz)] });
    } else {
      const h = D / 2;
      plane([v(x0, y0, eaveZ), v(x1, y0, eaveZ), v(x1 - h, cy, rz), v(x0 + h, cy, rz)]);
      plane([v(x1, y1, eaveZ), v(x0, y1, eaveZ), v(x0 + h, cy, rz), v(x1 - h, cy, rz)]);
      plane([v(x0, y1, eaveZ), v(x0, y0, eaveZ), v(x0 + h, cy, rz)]);
      plane([v(x1, y0, eaveZ), v(x1, y1, eaveZ), v(x1 - h, cy, rz)]);
    }
  } else {
    if (r.type === 'gable') {
      plane([v(x0, y1, eaveZ), v(x0, y0, eaveZ), v(cxm, y0, rz), v(cxm, y1, rz)]);
      plane([v(x1, y0, eaveZ), v(x1, y1, eaveZ), v(cxm, y1, rz), v(cxm, y0, rz)]);
      const gz = eaveZ + ((b.maxX - b.minX) / 2) * tan;
      faces.push({ kind: 'wall', fill: wallFill, order: 1, n: v(0, -1, 0), pts: [v(b.minX, b.minY, eaveZ), v(b.maxX, b.minY, eaveZ), v(cxm, b.minY, gz)] });
      faces.push({ kind: 'wall', fill: wallFill, order: 1, n: v(0, 1, 0), pts: [v(b.maxX, b.maxY, eaveZ), v(b.minX, b.maxY, eaveZ), v(cxm, b.maxY, gz)] });
    } else {
      const h = W / 2;
      plane([v(x0, y1, eaveZ), v(x0, y0, eaveZ), v(cxm, y0 + h, rz), v(cxm, y1 - h, rz)]);
      plane([v(x1, y0, eaveZ), v(x1, y1, eaveZ), v(cxm, y1 - h, rz), v(cxm, y0 + h, rz)]);
      plane([v(x0, y0, eaveZ), v(x1, y0, eaveZ), v(cxm, y0 + h, rz)]);
      plane([v(x1, y1, eaveZ), v(x0, y1, eaveZ), v(cxm, y1 - h, rz)]);
    }
  }
  // Fascia boards along the eaves only. A gable end has no eave: it gets sloping barge boards
  // under its verges instead (a level fascia there would run straight across the gable).
  const hip = r.type === 'hip';
  if (hip || alongX) {
    faces.push({ kind: 'fascia', fill: '#FFFFFF', order: 3, n: v(0, -1, 0), pts: [v(x0, y0, eaveZ - fasciaH), v(x1, y0, eaveZ - fasciaH), v(x1, y0, eaveZ), v(x0, y0, eaveZ)] });
    faces.push({ kind: 'fascia', fill: '#FFFFFF', order: 3, n: v(0, 1, 0), pts: [v(x1, y1, eaveZ - fasciaH), v(x0, y1, eaveZ - fasciaH), v(x0, y1, eaveZ), v(x1, y1, eaveZ)] });
  }
  if (hip || !alongX) {
    faces.push({ kind: 'fascia', fill: '#FFFFFF', order: 3, n: v(-1, 0, 0), pts: [v(x0, y1, eaveZ - fasciaH), v(x0, y0, eaveZ - fasciaH), v(x0, y0, eaveZ), v(x0, y1, eaveZ)] });
    faces.push({ kind: 'fascia', fill: '#FFFFFF', order: 3, n: v(1, 0, 0), pts: [v(x1, y0, eaveZ - fasciaH), v(x1, y1, eaveZ - fasciaH), v(x1, y1, eaveZ), v(x1, y0, eaveZ)] });
  }
  if (r.type === 'gable') {
    const barge = (a: V3, c: V3, n: V3) => faces.push({ kind: 'fascia', fill: '#FFFFFF', order: 3, n, pts: [v(a.x, a.y, a.z - fasciaH), v(c.x, c.y, c.z - fasciaH), c, a] });
    if (alongX) {
      // Gable ends at x0 and x1; verges run eave → ridge (y = cy) → eave.
      for (const [x, nx] of [[x0, -1], [x1, 1]] as [number, number][]) {
        barge(v(x, y0, eaveZ), v(x, cy, rz), v(nx, 0, 0));
        barge(v(x, cy, rz), v(x, y1, eaveZ), v(nx, 0, 0));
      }
    } else {
      for (const [y, ny] of [[y0, -1], [y1, 1]] as [number, number][]) {
        barge(v(x0, y, eaveZ), v(cxm, y, rz), v(0, ny, 0));
        barge(v(cxm, y, rz), v(x1, y, eaveZ), v(0, ny, 0));
      }
    }
  }
  return { faces, ridgeZ: rz, planes };
}

/**
 * Roof covering pattern for one plane. Sheets run straight down the slope and courses run
 * parallel to the eave, so every line is parallel to an edge of the plane and is clipped to
 * the plane's outline (never fanned to a point). pts[0]→pts[1] is always the eave.
 */
const PATTERN: Record<string, { along?: number; across?: number; rib?: [number, number] }> = {
  standing_seam: { along: 0.5, rib: [0.035, 0.035] },
  marine_metal: { along: 0.25, rib: [0.04, 0.018] },
  corrugated_metal: { along: 0.15, rib: [0.06, 0.012] },
  clay_tile: { across: 0.32, along: 0.28, rib: [0.06, 0.02] },
  natural_slate: { across: 0.24 },
  asphalt_shingle: { across: 0.2 },
  cedar_shake: { across: 0.22, rib: [0.03, 0.012] },
  thatch_palm: { along: 0.1, across: 0.45 },
  green_roof: {},
  concrete_slab: {},
};

function roofPattern(pts: V3[], n: V3, material: string): { lines: [V3, V3][]; ribs: { a: V3; b: V3; width: number; height: number }[] } {
  const spec = PATTERN[material] ?? { along: 0.5 };
  // The eave: the longest level edge at the plane's lowest height, whichever way the points run.
  const zLow = Math.min(...pts.map((p) => p.z));
  let e0 = 0;
  let eLen = -1;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    if (Math.abs(p.z - zLow) < 0.02 && Math.abs(q.z - zLow) < 0.02 && l > eLen) {
      e0 = i;
      eLen = l;
    }
  });
  const p0 = pts[e0];
  const p1 = pts[(e0 + 1) % pts.length];
  const ex = p1.x - p0.x;
  const ey = p1.y - p0.y;
  const el = Math.hypot(ex, ey) || 1;
  const u = v(ex / el, ey / el, 0); // along the eave
  // Up-slope direction in the plane: n × u, flipped to climb.
  let w = v(n.y * u.z - n.z * u.y, n.z * u.x - n.x * u.z, n.x * u.y - n.y * u.x);
  if (w.z < 0) w = v(-w.x, -w.y, -w.z);
  const wl = Math.hypot(w.x, w.y, w.z) || 1;
  w = v(w.x / wl, w.y / wl, w.z / wl);
  const loc = pts.map((p) => {
    const d = v(p.x - p0.x, p.y - p0.y, p.z - p0.z);
    return [d.x * u.x + d.y * u.y + d.z * u.z, d.x * w.x + d.y * w.y + d.z * w.z] as [number, number];
  });
  const at = (s: number, t: number) => v(p0.x + u.x * s + w.x * t, p0.y + u.y * s + w.y * t, p0.z + u.z * s + w.z * t);
  /** Range of the other coordinate where a constant-coordinate line crosses the (convex) plane. */
  const span = (axis: 0 | 1, c: number): [number, number] | null => {
    const hits: number[] = [];
    for (let i = 0; i < loc.length; i++) {
      const a = loc[i];
      const b = loc[(i + 1) % loc.length];
      if ((a[axis] - c) * (b[axis] - c) <= 0 && a[axis] !== b[axis]) {
        const t = (c - a[axis]) / (b[axis] - a[axis]);
        hits.push(a[1 - axis] + (b[1 - axis] - a[1 - axis]) * t);
      }
    }
    return hits.length >= 2 ? [Math.min(...hits), Math.max(...hits)] : null;
  };
  const sMin = Math.min(...loc.map((q) => q[0]));
  const sMax = Math.max(...loc.map((q) => q[0]));
  const tMax = Math.max(...loc.map((q) => q[1]));
  const lines: [V3, V3][] = [];
  const ribs: { a: V3; b: V3; width: number; height: number }[] = [];

  // Courses parallel to the eave (tiles, shingles, slate).
  if (spec.across) {
    for (let t = spec.across; t < tMax - 0.05; t += spec.across) {
      const r = span(1, t);
      if (!r) continue;
      lines.push([at(r[0], t), at(r[1], t)]);
      if (spec.rib && material !== 'clay_tile') ribs.push({ a: at(r[0], t), b: at(r[1], t), width: spec.rib[0], height: spec.rib[1] });
    }
  }
  // Sheets / tile columns straight down the slope.
  if (spec.along) {
    const start = Math.ceil(sMin / spec.along) * spec.along;
    for (let s = start; s <= sMax - 0.02; s += spec.along) {
      const r = span(0, s);
      if (!r || r[1] - r[0] < 0.05) continue;
      if (material !== 'clay_tile') lines.push([at(s, r[0]), at(s, r[1])]);
      if (spec.rib) ribs.push({ a: at(s, r[0]), b: at(s, r[1]), width: spec.rib[0], height: spec.rib[1] });
    }
  }
  return { lines, ribs };
}

/* ── Rainwater goods and solar ─────────────────────────────────────── */

const GUTTER_COLOR: Record<string, string> = { half_round_pvc: '#E9EBEE', k_style_alu: '#4A5361', box_concealed: '#5A6270', copper_half_round: '#B26A2E' };

function drainageFor(model: BuildingProject, top: FloorLevel, eaveZ: number): { faces: Face[]; drainage: Drainage | null } {
  const r = model.roof;
  const cfg = getRoofDrainageConfig(r);
  if (!cfg.gutterEnabled || r.type === 'flat') return { faces: [], drainage: null };
  const b = levelBounds(top);
  const oh = r.overhang;
  const x0 = b.minX - oh, x1 = b.maxX + oh, y0 = b.minY - oh, y1 = b.maxY + oh;
  const W = x1 - x0, D = y1 - y0;
  const alongX = W >= D;
  const color = GUTTER_COLOR[cfg.gutterProfile] ?? '#E9EBEE';
  const go = 0.09; // gutter centre, outward from the fascia
  type Edge = { a: V3; b: V3; out: { x: number; y: number } };
  const edges: Edge[] = [];
  const zg = eaveZ - 0.09;
  const N: Edge = { a: v(x0, y0 - go, zg), b: v(x1, y0 - go, zg), out: { x: 0, y: -1 } };
  const S: Edge = { a: v(x0, y1 + go, zg), b: v(x1, y1 + go, zg), out: { x: 0, y: 1 } };
  const Wd: Edge = { a: v(x0 - go, y0, zg), b: v(x0 - go, y1, zg), out: { x: -1, y: 0 } };
  const E: Edge = { a: v(x1 + go, y0, zg), b: v(x1 + go, y1, zg), out: { x: 1, y: 0 } };
  if (r.type === 'shed') edges.push(S);
  else if (r.type === 'gable') edges.push(...(alongX ? [N, S] : [Wd, E]));
  else edges.push(N, S, Wd, E);

  // Downpipes: corners first, then evenly along the longest gutter.
  const corners = [
    { gx: x0 + 0.2, gy: y1 + go, wx: b.minX + 0.12, wy: b.maxY + 0.06, out: { x: 0, y: 1 } },
    { gx: x1 - 0.2, gy: y1 + go, wx: b.maxX - 0.12, wy: b.maxY + 0.06, out: { x: 0, y: 1 } },
    { gx: x1 - 0.2, gy: y0 - go, wx: b.maxX - 0.12, wy: b.minY - 0.06, out: { x: 0, y: -1 } },
    { gx: x0 + 0.2, gy: y0 - go, wx: b.minX + 0.12, wy: b.minY - 0.06, out: { x: 0, y: -1 } },
  ].filter((c) => (r.type === 'shed' ? c.out.y > 0 : r.type === 'gable' && !alongX ? true : true));
  const count = Math.max(1, Math.min(8, cfg.downpipeCount));
  const pipes: Drainage['downpipes'] = corners.slice(0, Math.min(count, corners.length)).map((c) => ({ top: v(c.gx, c.gy, zg), wall: { x: c.wx, y: c.wy }, out: c.out }));
  for (let i = pipes.length; i < count; i++) {
    // Spread over the two long gutters (one on a mono-pitch), evenly between the corner pipes.
    const k = i - corners.length;
    const two = r.type !== 'shed';
    const onFirst = !two || k % 2 === 0;
    const extra = count - corners.length;
    const mine = two ? Math.ceil((extra - (onFirst ? 0 : 1)) / 2) : extra;
    const t = ((two ? Math.floor(k / 2) : k) + 1) / (mine + 1);
    if (alongX || !two) {
      const x = x0 + W * t;
      const s = onFirst;
      pipes.push({ top: v(x, s ? y1 + go : y0 - go, zg), wall: { x: Math.min(b.maxX, Math.max(b.minX, x)), y: s ? b.maxY + 0.06 : b.minY - 0.06 }, out: { x: 0, y: s ? 1 : -1 } });
    } else {
      const y = y0 + D * t;
      const s = onFirst;
      pipes.push({ top: v(s ? x1 + go : x0 - go, y, zg), wall: { x: s ? b.maxX + 0.06 : b.minX - 0.06, y: Math.min(b.maxY, Math.max(b.minY, y)) }, out: { x: s ? 1 : -1, y: 0 } });
    }
  }

  // Each pipe's top sits on a gutter that exists (gable roofs only have gutters on two sides).
  for (const pipe of pipes) {
    let best: { pt: V3; d: number } | null = null;
    for (const e of edges) {
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const L = Math.hypot(dx, dy) || 1;
      const t = Math.max(0.2, Math.min(L - 0.2, ((pipe.top.x - e.a.x) * dx + (pipe.top.y - e.a.y) * dy) / L));
      const pt = v(e.a.x + (dx * t) / L, e.a.y + (dy * t) / L, zg);
      const d = Math.hypot(pt.x - pipe.top.x, pt.y - pipe.top.y);
      if (!best || d < best.d) best = { pt, d };
    }
    if (best) pipe.top = best.pt;
  }

  // Every downpipe runs down a real outside wall. At an open corner (a verandah or patio under
  // the roof) there is no wall to fix it to: slide it along its gutter to the nearest wall face.
  const ext = top.walls.filter((w) => w.isExterior);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const wallFace = (p: { x: number; y: number }) => {
    let best: { q: { x: number; y: number }; d: number } | null = null;
    for (const w of ext) {
      const dx = w.end.x - w.start.x;
      const dy = w.end.y - w.start.y;
      const L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - w.start.x) * dx + (p.y - w.start.y) * dy) / L2));
      const c = { x: w.start.x + dx * t, y: w.start.y + dy * t };
      // Out to the wall's outer face, away from the middle of the house.
      const L = Math.sqrt(L2);
      let n = { x: -dy / L, y: dx / L };
      if ((c.x - cx) * n.x + (c.y - cy) * n.y < 0) n = { x: -n.x, y: -n.y };
      const off = w.thickness / 2 + 0.06;
      const q = { x: c.x + n.x * off, y: c.y + n.y * off };
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (!best || d < best.d) best = { q, d };
    }
    return best;
  };
  if (ext.length)
    for (const pipe of pipes) {
      const here = wallFace(pipe.wall);
      if (here && here.d < 0.2) continue;
      // Gutter points from this pipe outwards, nearest first; take the first above a wall face.
      const samples: { pt: V3; dist: number }[] = [];
      for (const e of edges) {
        const L = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
        for (let t = 0.3; t <= L - 0.3; t += 0.25) {
          const pt = v(e.a.x + ((e.b.x - e.a.x) * t) / L, e.a.y + ((e.b.y - e.a.y) * t) / L, zg);
          samples.push({ pt, dist: Math.hypot(pt.x - pipe.top.x, pt.y - pipe.top.y) });
        }
      }
      samples.sort((p1, p2) => p1.dist - p2.dist);
      for (const smp of samples) {
        const f = wallFace(smp.pt);
        if (f && f.d <= oh + go + 0.35) {
          pipe.top = smp.pt;
          pipe.wall = f.q;
          const ox = f.q.x - smp.pt.x;
          const oy = f.q.y - smp.pt.y;
          pipe.out = Math.abs(ox) > Math.abs(oy) ? { x: ox > 0 ? -1 : 1, y: 0 } : { x: 0, y: oy > 0 ? -1 : 1 };
          break;
        }
      }
    }

  const faces: Face[] = [];
  for (const e of edges) {
    const minx = Math.min(e.a.x, e.b.x) - (e.out.x ? 0.075 : 0);
    const maxx = Math.max(e.a.x, e.b.x) + (e.out.x ? 0.075 : 0);
    const miny = Math.min(e.a.y, e.b.y) - (e.out.y ? 0.075 : 0);
    const maxy = Math.max(e.a.y, e.b.y) + (e.out.y ? 0.075 : 0);
    faces.push(...box(minx, miny, eaveZ - 0.16, maxx, maxy, eaveZ - 0.03, 'gutter', color, 4));
  }
  const pr = 0.045;
  for (const p of pipes) {
    // Vertical run down the wall to a shoe just above ground.
    faces.push(...box(p.wall.x - pr, p.wall.y - pr, 0.12, p.wall.x + pr, p.wall.y + pr, eaveZ - 0.3, 'downpipe', color, 4));
    // Gooseneck under the soffit back to the gutter.
    faces.push(...box(Math.min(p.wall.x, p.top.x) - pr, Math.min(p.wall.y, p.top.y) - pr, eaveZ - 0.34, Math.max(p.wall.x, p.top.x) + pr, Math.max(p.wall.y, p.top.y) + pr, eaveZ - 0.24, 'downpipe', color, 4));
  }

  let collection: Drainage['collection'] = null;
  const lead = pipes[0];
  if (lead) {
    const cx = lead.wall.x + lead.out.x * 0.9;
    const cy = lead.wall.y + lead.out.y * 0.9 + 0.0;
    if (cfg.waterCollectionMode === 'garden_redirect') {
      // A splash block at the foot of every pipe; nothing is stored.
      for (const p of pipes) {
        const x = p.wall.x + p.out.x * 0.35;
        const y = p.wall.y + p.out.y * 0.35;
        const hx = p.out.x ? 0.3 : 0.2;
        const hy = p.out.x ? 0.2 : 0.3;
        faces.push(...box(x - hx, y - hy, 0, x + hx, y + hy, 0.05, 'tank', '#9A968C', 4));
      }
    } else if (cfg.waterCollectionMode === 'harvesting_tank') {
      const h = 1.8;
      const radius = Math.min(1.2, Math.max(0.45, Math.sqrt(cfg.harvestingTankLiters / 1000 / (Math.PI * h))));
      const ty = lead.wall.y + lead.out.y * (radius + 0.25);
      collection = { mode: cfg.waterCollectionMode, x: lead.wall.x + 0.2, y: ty, radius, height: h };
      faces.push(...box(lead.wall.x + 0.2 - radius, ty - radius, 0, lead.wall.x + 0.2 + radius, ty + radius, h, 'tank', '#5F7A6A', 4));
    } else {
      collection = { mode: cfg.waterCollectionMode, x: cx, y: cy, radius: 0.45, height: 0.06 };
      faces.push(...box(cx - 0.45, cy - 0.45, 0, cx + 0.45, cy + 0.45, 0.06, 'tank', '#9A968C', 4));
    }
  }
  return { faces, drainage: { color, halfRound: cfg.gutterProfile.includes('half_round'), gutters: edges, downpipes: pipes, collection, garden: cfg.waterCollectionMode === 'garden_redirect' } };
}

/** Solar panels sitting on the roof planes, using the engine's array layout. */
/** A straight member from a to b (its top edge on the line a–b), w wide and h deep, hanging below the line. */
function slopedMember(a: V3, b: V3, w: number, h: number, kind: FaceKind, fill: string): Face[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = Math.hypot(dx, dy) || 1;
  // Sideways (horizontal, across the member) and the top/bottom offset.
  const sx = (-dy / L) * (w / 2);
  const sy = (dx / L) * (w / 2);
  const P = (q: V3, side: number, down: number) => v(q.x + side * sx, q.y + side * sy, q.z - down);
  const tA = [P(a, -1, 0), P(a, 1, 0)];
  const tB = [P(b, -1, 0), P(b, 1, 0)];
  const bA = [P(a, -1, h), P(a, 1, h)];
  const bB = [P(b, -1, h), P(b, 1, h)];
  const mid = v((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2 - h / 2);
  const quad = (pts: V3[]): Face => {
    const [p0, p1, p2] = pts;
    const u = v(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
    const t = v(p2.x - p0.x, p2.y - p0.y, p2.z - p0.z);
    let n = v(u.y * t.z - u.z * t.y, u.z * t.x - u.x * t.z, u.x * t.y - u.y * t.x);
    const l = Math.hypot(n.x, n.y, n.z) || 1;
    n = v(n.x / l, n.y / l, n.z / l);
    // Point the normal away from the member's centre.
    const fc = v(pts.reduce((q, p) => q + p.x, 0) / 4, pts.reduce((q, p) => q + p.y, 0) / 4, pts.reduce((q, p) => q + p.z, 0) / 4);
    if (n.x * (fc.x - mid.x) + n.y * (fc.y - mid.y) + n.z * (fc.z - mid.z) < 0) return { kind, fill, order: 2, n: v(-n.x, -n.y, -n.z), pts: [...pts].reverse() };
    return { kind, fill, order: 2, n, pts };
  };
  return [
    quad([tA[0], tA[1], tB[1], tB[0]]),
    quad([bA[1], bA[0], bB[0], bB[1]]),
    quad([tA[0], tB[0], bB[0], bA[0]]),
    quad([tB[1], tA[1], bA[1], bB[1]]),
    quad([tA[1], tA[0], bA[0], bA[1]]),
    quad([tB[0], tB[1], bB[1], bB[0]]),
  ];
}

type SolarPanel = ReturnType<typeof computeSolarArrayLayout>['panels'][number];

/**
 * Panels moved apart (e.g. a few over another part of the roof) get their own canopy. Rows
 * (panels sharing a y) join a canopy only when they line up with it, end to end, and sit next to it.
 */
function canopyGroups(panels: SolarPanel[]): SolarPanel[][] {
  const byRow = new Map<number, SolarPanel[]>();
  for (const p of panels) {
    const k = Math.round(p.y * 20) / 20;
    byRow.set(k, [...(byRow.get(k) ?? []), p]);
  }
  const ext = (ps: SolarPanel[]) => ({ x0: Math.min(...ps.map((p) => p.x - p.width / 2)), x1: Math.max(...ps.map((p) => p.x + p.width / 2)), y0: Math.min(...ps.map((p) => p.y - p.depth / 2)), y1: Math.max(...ps.map((p) => p.y + p.depth / 2)) });
  const groups: SolarPanel[][] = [];
  for (const [, row] of [...byRow.entries()].sort((q, r) => q[0] - r[0])) {
    const e = ext(row);
    const g = groups.find((gr) => {
      const c = ext(gr);
      return Math.abs(c.x0 - e.x0) < 0.7 && Math.abs(c.x1 - e.x1) < 0.7 && e.y0 - c.y1 < 0.7;
    });
    if (g) g.push(...row);
    else groups.push([...row]);
  }
  return groups;
}

/**
 * Solar on a flat roof. On a roof deck the array is a canopy on a steel frame, 2.6 m clear above
 * the deck so the deck stays usable (and shaded); otherwise the modules sit on low frames. Either
 * way they tilt 5° to the south so rain runs off.
 */
function flatSolarFaces(model: BuildingProject, roofZ: number, deck: boolean, onRoof: (x: number, y: number) => boolean = () => true, lowerZ = roofZ): Face[] {
  const cfg = getSolarConfig(model);
  if (!cfg.enabled) return [];
  const layout = computeSolarArrayLayout(model);
  if (!layout.panels.length) return [];
  const parapet = Math.max(0, model.roof.parapetHeight);
  const lows = lowerFlatRoofs(model);
  const lowAt = (p: SolarPanel) => lows.findIndex((r) => r.outline.some((poly) => inRing(poly[0], p.x, p.y)));
  const main = layout.panels.filter((p) => onRoof(p.x, p.y));
  const rest = layout.panels.filter((p) => !onRoof(p.x, p.y));
  return [
    ...canopyGroups(main).flatMap((g) => canopyFaces(g, roofZ, deck, deck ? 0 : parapet)),
    // On a lower flat roof: low frames there too.
    ...lows.flatMap((r, i) => canopyGroups(rest.filter((p) => lowAt(p) === i)).flatMap((g) => canopyFaces(g, r.soffit + 0.2, false, parapet))),
    // Off every roof: a canopy on the terrace floor below (always raised, so people walk under it).
    ...canopyGroups(rest.filter((p) => lowAt(p) < 0)).flatMap((g) => canopyFaces(g, lowerZ, true)),
  ];
}

/** One canopy (or low frame) under a group of panels. */
function canopyFaces(panels: ReturnType<typeof computeSolarArrayLayout>['panels'], roofZ: number, deck: boolean, parapet = 0): Face[] {
  const faces: Face[] = [];
  const tilt = Math.tan((5 * Math.PI) / 180);
  const ys = panels.flatMap((p) => [p.y - p.depth / 2, p.y + p.depth / 2]);
  const xs = panels.flatMap((p) => [p.x - p.width / 2, p.x + p.width / 2]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  // Behind a parapet the frame lifts the panels just clear of it, out of its shade.
  const base = roofZ + (deck ? 2.6 : parapet + 0.25);
  // Higher at the north edge, falling to the south.
  const zAt = (y: number) => base + (maxY - y) * tilt;
  for (const p of panels) {
    const rot = p.rotationDeg % 180 === 90 ? 0 : (p.rotationDeg * Math.PI) / 180; // a landscape panel's width/depth are already its plan size
    const hw = p.width / 2;
    const hd = p.depth / 2;
    const corner = (sx: number, sy: number) => {
      const x = p.x + sx * Math.cos(rot) - sy * Math.sin(rot);
      const y = p.y + sx * Math.sin(rot) + sy * Math.cos(rot);
      return v(x, y, zAt(y) + 0.04);
    };
    const pts = [corner(-hw, hd), corner(hw, hd), corner(hw, -hd), corner(-hw, -hd)];
    const lines: [V3, V3][] = [];
    const lerp = (q: V3, r: V3, t: number) => v(q.x + (r.x - q.x) * t, q.y + (r.y - q.y) * t, q.z + (r.z - q.z) * t);
    for (let i = 1; i < 3; i++) lines.push([lerp(pts[0], pts[1], i / 3), lerp(pts[3], pts[2], i / 3)]);
    for (let i = 1; i < 6; i++) lines.push([lerp(pts[0], pts[3], i / 6), lerp(pts[1], pts[2], i / 6)]);
    const l = Math.hypot(0, tilt, 1);
    faces.push({ kind: 'solar', pts, n: v(0, tilt / l, 1 / l), fill: '#23324A', panel: p.index, order: 5, lines });
  }
  // Mount, from the panels down: aluminium rails across the slope (two per module row) clamp the
  // modules; they sit on hot-dip galvanised (GI) steel rafters that follow the 5° tilt; the rafters
  // bear on level GI beams; GI posts carry the beams down to the roof slab.
  const GI = '#A3AAB0';
  const ALU = '#CDD2D6';
  const railH = 0.04;
  const rafterH = 0.15;
  const beamH = 0.15;
  const rows = [...new Set(panels.map((p) => Math.round(p.y * 100) / 100))].sort((a, b) => a - b);
  for (const ry of rows) {
    const d = panels.find((p) => Math.abs(p.y - ry) < 0.02)!.depth;
    for (const y of [ry - d / 4, ry + d / 4]) faces.push(...box(minX - 0.05, y - 0.02, zAt(y) - railH, maxX + 0.05, y + 0.02, zAt(y), 'frame', ALU, 2));
  }
  const spanX = maxX - minX;
  const bays = Math.max(1, Math.ceil(spanX / (deck ? 3.6 : 1.8)));
  const lineXs = Array.from({ length: bays + 1 }, (_, k) => minX + 0.2 + ((spanX - 0.4) * k) / bays);
  const y0 = minY + 0.1;
  const y1 = maxY - 0.1;
  // Rafters: sloped members, top face just under the rails.
  for (const x of lineXs) faces.push(...slopedMember(v(x, y0, zAt(y0) - railH), v(x, y1, zAt(y1) - railH), 0.075, rafterH, 'frame', GI));
  // Beams and posts on lines across the array (north, middle on a deck canopy, south): the
  // solar frame is its own steel structure, standing on the roof slab.
  // Low frames get a beam line at least every 2.6 m, so a frame several rows deep is not left spanning wall to wall.
  const spans = deck ? 2 : Math.max(1, Math.ceil((maxY - minY - 0.8) / 2.6));
  const beamYs = Array.from({ length: spans + 1 }, (_, k) => minY + 0.4 + ((maxY - minY - 0.8) * k) / spans);
  for (const y of beamYs) {
    const top = zAt(y) - railH - rafterH;
    faces.push(...box(minX + 0.1, y - 0.05, top - beamH, maxX - 0.1, y + 0.05, top, 'frame', GI, 2));
    for (const x of lineXs) faces.push(...box(x - 0.05, y - 0.05, roofZ, x + 0.05, y + 0.05, top - beamH, 'frame', GI, 2));
  }
  return faces;
}

function solarFaces(model: BuildingProject, planes: { pts: V3[] }[]): Face[] {
  const cfg = getSolarConfig(model);
  if (!cfg.enabled || !planes.length) return [];
  const layout = computeSolarArrayLayout(model);
  const faces: Face[] = [];
  const inPlan = (pts: V3[], x: number, y: number) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
      if (pts[i].y > y !== pts[j].y > y && x < ((pts[j].x - pts[i].x) * (y - pts[i].y)) / (pts[j].y - pts[i].y) + pts[i].x) inside = !inside;
    return inside;
  };
  const zOnPlane = (pts: V3[], x: number, y: number) => {
    const [a, b, c] = pts;
    let n = v((b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y), (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z), (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    if (n.z < 0) n = v(-n.x, -n.y, -n.z);
    return a.z - (n.x * (x - a.x) + n.y * (y - a.y)) / (n.z || 1);
  };
  // A panel off every roof plane but over an open terrace or deck sits on a raised canopy there,
  // 2.6 m clear above that floor, like the arrays on flat-roofed decks.
  const terraceZ = (x: number, y: number) => {
    let z: number | null = null;
    for (const lvl of model.levels)
      for (const r of lvl.rooms)
        if ((r.category === 'balcony' || r.category === 'porch') && r.polygon.length >= 3 && inPlan(r.polygon.map((q) => v(q.x, q.y, 0)), x, y)) z = Math.max(z ?? -Infinity, lvl.elevation);
    return z;
  };
  const onCanopy = new Map<number, number>();
  for (const p of layout.panels) {
    if (planes.some((pl) => inPlan(pl.pts, p.x, p.y))) continue;
    const z = terraceZ(p.x, p.y);
    if (z !== null) onCanopy.set(p.index, z);
  }
  if (onCanopy.size)
    for (const g of canopyGroups(layout.panels.filter((p) => onCanopy.has(p.index)))) faces.push(...canopyFaces(g, Math.min(...g.map((p) => onCanopy.get(p.index)!)), true));
  for (const p of layout.panels) {
    if (onCanopy.has(p.index)) continue;
    const hits = planes.filter((pl) => inPlan(pl.pts, p.x, p.y));
    const plane = hits.length
      ? hits.reduce((best, cur) => (zOnPlane(cur.pts, p.x, p.y) > zOnPlane(best.pts, p.x, p.y) ? cur : best))
      : planes[0];
    const [a, b, c] = plane.pts;
    let n = v((b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y), (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z), (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    if (n.z < 0) n = v(-n.x, -n.y, -n.z);
    const nl = Math.hypot(n.x, n.y, n.z) || 1;
    n = v(n.x / nl, n.y / nl, n.z / nl);
    const zAt = (x: number, y: number) => a.z - (n.x * (x - a.x) + n.y * (y - a.y)) / (n.z || 1) + 0.1;
    const rot = p.rotationDeg % 180 === 90 ? 0 : (p.rotationDeg * Math.PI) / 180; // a landscape panel's width/depth are already its plan size
    // Panels lie on the slope: seen from above, the side running up it is shortened by the pitch.
    const horiz = Math.abs(n.x) > Math.abs(n.y);
    const hw = (p.width / 2) * (p.fitted || !horiz || rot ? 1 : n.z);
    const hd = (p.depth / 2) * (p.fitted || (horiz && !rot) ? 1 : n.z);
    const corner = (sx: number, sy: number) => {
      const x = p.x + sx * Math.cos(rot) - sy * Math.sin(rot);
      const y = p.y + sx * Math.sin(rot) + sy * Math.cos(rot);
      return v(x, y, zAt(x, y));
    };
    const pts = [corner(-hw, hd), corner(hw, hd), corner(hw, -hd), corner(-hw, -hd)];
    const lines: [V3, V3][] = [];
    const lerp = (q: V3, r: V3, t: number) => v(q.x + (r.x - q.x) * t, q.y + (r.y - q.y) * t, q.z + (r.z - q.z) * t);
    for (let i = 1; i < 3; i++) lines.push([lerp(pts[0], pts[1], i / 3), lerp(pts[3], pts[2], i / 3)]);
    for (let i = 1; i < 6; i++) lines.push([lerp(pts[0], pts[3], i / 6), lerp(pts[1], pts[2], i / 6)]);
    faces.push({ kind: 'solar', pts, n, fill: '#23324A', panel: p.index, order: 5, lines });
  }
  return faces;
}

/** Is this point inside a wall that runs up to the slab or beam above? */
const inFullWall = (lvl: FloorLevel, x: number, y: number) =>
  lvl.walls.some((w) => {
    const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1;
    const t = ((x - w.start.x) * (w.end.x - w.start.x) + (y - w.start.y) * (w.end.y - w.start.y)) / len;
    const d = Math.abs((x - w.start.x) * (w.end.y - w.start.y) - (y - w.start.y) * (w.end.x - w.start.x)) / len;
    return w.height >= lvl.floorToFloorHeight - 0.4 && t > -0.12 && t < len + 0.12 && d < 0.12;
  });

/** Free-standing columns under an upper floor (an open ground floor, a lobby): no wall hides them there. */
export function openFloorColumns(model: BuildingProject, i: number, fill: string): Face[] {
  const lvl = model.levels[i];
  const above = model.levels[i + 1];
  if (!above) return [];
  const z0 = lvl.elevation;
  const z1 = above.elevation - lvl.slabThickness;
  return lvl.columns
    .filter(({ position: p }) => !inFullWall(lvl, p.x, p.y) && above.rooms.some((r) => r.polygon.length >= 3 && [[0, 0], [0.2, 0.2], [-0.2, 0.2], [0.2, -0.2], [-0.2, -0.2]].some(([dx, dy]) => inPoly(r.polygon, { x: p.x + dx, y: p.y + dy }))))
    .flatMap(({ position: p, width: w, depth: d }) => box(p.x - w / 2, p.y - d / 2, z0, p.x + w / 2, p.y + d / 2, z1, 'wall', fill, 1));
}

/**
 * The posts and beams that carry a sloping roof plane over open floor (a deck or terrace): nothing
 * else hides or holds it there. Where a full-height wall stands they are inside the wall.
 */
export function openRoofFrame(model: BuildingProject, fill: string): Face[] {
  const faces: Face[] = [];
  const seen = new Set<string>();
  const add = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    const key = [x0, y0, x1, y1].map((q) => q.toFixed(2)).join();
    if (seen.has(key)) return;
    seen.add(key);
    faces.push(...box(x0, y0, z0, x1, y1, z1, 'wall', fill, 1), { kind: 'wall', fill, order: 1, n: v(0, 0, -1), pts: [v(x0, y1, z0), v(x1, y1, z0), v(x1, y0, z0), v(x0, y0, z0)] });
  };
  for (const part of roofParts(model)) {
    if ((part.section.type !== 'plane' && part.section.type !== 'shed') || !part.pitched) continue;
    const lvl = model.levels[part.level];
    const head = lvl.elevation + lvl.floorToFloorHeight;
    const { eave: e, wall: w0 } = part;
    const walled = (x: number, y: number) => inFullWall(lvl, x, y);
    for (const r of tiedRuns(model, part.level)) {
      const [c0, c1, a0, a1] = r.h ? [e.y0, e.y1, w0.x0, w0.x1] : [e.x0, e.x1, w0.y0, w0.y1];
      if (r.c < c0 - 0.35 || r.c > c1 + 0.35) continue;
      // From post to post, as far as the trusses bear: an overhang alone does not carry the frame into the next bay.
      const posts = lvl.columns.filter((c) => Math.abs((r.h ? c.position.y : c.position.x) - r.c) < 0.15).map((c) => ({ c, t: r.h ? c.position.x : c.position.y })).sort((p, q) => p.t - q.t);
      const stops = [...new Set([r.a, r.b, ...posts.map((p) => p.t)])].filter((t) => t >= r.a - 0.05 && t <= r.b + 0.05).sort((p, q) => p - q);
      for (let i = 1; i < stops.length; i++) {
        const [a, b] = [stops[i - 1], stops[i]];
        if (b - a < 0.2 || b < a0 + 0.1 || a > a1 - 0.1) continue;
        const mid = (a + b) / 2;
        if (!walled(r.h ? mid : r.c, r.h ? r.c : mid)) add(r.h ? a : r.c - 0.1, r.h ? r.c - 0.1 : a, head - 0.25, r.h ? b : r.c + 0.1, r.h ? r.c + 0.1 : b, head);
        for (const p of posts) {
          const { x, y } = p.c.position;
          if ((Math.abs(p.t - a) < 0.05 || Math.abs(p.t - b) < 0.05) && !walled(x, y)) add(x - p.c.width / 2, y - p.c.depth / 2, lvl.elevation, x + p.c.width / 2, y + p.c.depth / 2, head);
        }
      }
    }
  }
  return faces;
}

export function buildFrame(model: BuildingProject): BuildingFrame {
  const facade = FACADE_MATERIAL_OPTIONS.find((o) => o.id === getDesignConfig(model).exteriorFacade)?.base ?? '#eef2f6';
  const wallFill = tint(facade, 0.35);
  const design = getDesignConfig(model);
  const pal: Palette = { wall: wallFill, frame: FRAME_COLOR[design.windowFrame] ?? '#3A3F44', door: tint(DOOR_COLOR[design.doorMaterial] ?? '#B8925E', 0.12) };
  const faces: Face[] = [];
  const first = model.levels[0];

  // Plinth from ground up to the ground-floor level.
  if (first && first.elevation > 0.02) faces.push(...slabFaces(levelOutline(first), 0, first.elevation, 'plinth', PLINTH));

  let eaveZ = 3;
  model.levels.forEach((lvl, i) => {
    faces.push(...wallFaces(lvl, pal), ...openFloorColumns(model, i, wallFill));
    if (i > 0) faces.push(...balconyRailingFaces(lvl, model.levels[i - 1].stairs));
    const top = lvl.elevation + Math.max(...lvl.walls.map((w) => w.height), 2.8);
    eaveZ = Math.max(eaveZ, top);
    if (i > 0) {
      // Slab edge is finished like the wall, so it merges into one facade with a single floor line.
      // The slab is open where the stair from the floor below comes up.
      faces.push(...slabFaces(cutStairs(levelOutline(lvl), model.levels[i - 1].stairs), lvl.elevation - lvl.slabThickness, lvl.elevation, 'wall', wallFill));
    }
    // Stairs up from this floor: to the next floor, or from the top floor up onto a roof deck.
    const next = model.levels[i + 1];
    const rise = next ? next.elevation - lvl.elevation : lvl.floorToFloorHeight + 0.2;
    if (next || (model.roof.type === 'flat' && model.roof.deck)) for (const st of lvl.stairs) faces.push(...stairFaces(st, lvl.elevation, rise, wallFill));
  });

  const top = model.levels[model.levels.length - 1];
  const roof = roofFaces(model, top, eaveZ);
  faces.push(...roof.faces, ...openRoofFrame(model, wallFill));
  const hasSections = !!(model.roof.sections && model.roof.sections.length);
  const rain = hasSections ? { faces: [], drainage: null } : drainageFor(model, top, eaveZ);
  faces.push(...rain.faces);
  if (model.roof.type !== 'flat' || hasSections) faces.push(...solarFaces(model, roof.planes));

  // Ridge and hip lines: every roof-plane edge except its eave, de-duplicated.
  const seen = new Set<string>();
  const ridgeEdges: [V3, V3][] = [];
  const eaveZs = hasSections ? model.roof.sections!.map((s) => s.eaveZ) : [eaveZ];
  if (model.roof.type !== 'flat' || hasSections)
    for (const pl of roof.planes)
      for (let i = 1; i < pl.pts.length; i++) {
        const a = pl.pts[i];
        const b2 = pl.pts[(i + 1) % pl.pts.length];
        if (Math.abs(a.z - b2.z) < 1e-3 && eaveZs.some((ez) => Math.abs(a.z - ez) < 1e-3)) continue; // eave
        const k = [a, b2].map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`).sort().join('|');
        if (seen.has(k)) continue;
        seen.add(k);
        // Gable verges (edge from eave straight up to the ridge end) are not capped.
        ridgeEdges.push([a, b2]);
      }

  const all = model.levels.map(levelBounds);
  return {
    faces,
    bounds: {
      minX: Math.min(...all.map((b) => b.minX)) - model.roof.overhang,
      minY: Math.min(...all.map((b) => b.minY)) - model.roof.overhang,
      maxX: Math.max(...all.map((b) => b.maxX)) + model.roof.overhang,
      maxY: Math.max(...all.map((b) => b.maxY)) + model.roof.overhang,
    },
    eaveZ,
    ridgeZ: roof.ridgeZ,
    groundFloorZ: first?.elevation ?? 0,
    roofPlanes: roof.planes,
    ridgeEdges,
    drainage: rain.drainage,
    notes: {
      roof: model.roof.type === 'flat' ? `${label(ROOF_MATERIAL_OPTIONS, model.roof.material)}, ${model.roof.parapetHeight > 0 ? 'parapet' : 'flat roof'}` : `${label(ROOF_MATERIAL_OPTIONS, model.roof.material)} roofing, ${model.roof.pitchDeg}° pitch`,
      wall: `${label(FACADE_MATERIAL_OPTIONS, design.exteriorFacade)} on ${model.levels[0]?.walls.find((w) => w.isExterior)?.material.replace(/_/g, ' ') ?? 'masonry'} walls`,
      frame: `${titleCase(design.windowFrame)} aluminium frames, clear glazing`,
      door: `${titleCase(design.doorMaterial)} door`,
      fascia: model.roof.type === 'flat' ? 'Parapet, finished to match walls' : 'Fascia board, painted white',
      plinth: 'Plinth, cement render',
      gutter: rain.drainage ? `${GUTTER_PROFILE_META[getRoofDrainageConfig(model.roof).gutterProfile]?.shortLabel ?? 'Gutter'} gutter & downpipes` : undefined,
      solar: getSolarConfig(model).enabled ? `${getSolarConfig(model).panelCount} × ${getSolarConfig(model).panelWattage} Wp solar PV panels` : undefined,
      tank: rain.drainage?.collection ? WATER_COLLECTION_META[getRoofDrainageConfig(model.roof).waterCollectionMode]?.shortLabel : undefined,
    },
  };
}

const label = (opts: { id: string; label: string }[], id: string) => opts.find((o) => o.id === id)?.label ?? titleCase(id);
const titleCase = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
