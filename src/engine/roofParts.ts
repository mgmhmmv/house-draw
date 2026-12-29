/**
 * A roof made of sections (`model.roof.sections`), one part per section: its outline, slope, eaves,
 * the floor it stands on and where its trusses go. The roof loads, the 3D framing, the roof plan and
 * the bills all read the roof from here, so they agree. A roof without sections has no parts: it
 * covers the whole top floor.
 */
import { getRoofStructure, type BuildingProject, type Point2D, type RoofMaterial, type RoofSection } from '../model/types';

export interface PlanBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface TrussLine {
  /** Position along the building, and the ends on the wall lines, across it. */
  s: number;
  t0: number;
  t1: number;
  /** The strip of roof it carries. */
  s0: number;
  s1: number;
}

export interface RoofPart {
  /** 1, 2… in the order the sections are listed. */
  no: number;
  section: RoofSection;
  /** False for a level slab: no trusses, no slope. */
  pitched: boolean;
  /** Shape for the wind coefficients; a single sloping plane acts as a mono-pitch. */
  shape: 'hip' | 'gable' | 'shed' | 'flat';
  pitchDeg: number;
  material: RoofMaterial;
  /** Roof edge in plan, overhang included, and the box round it. */
  outline: Point2D[];
  eave: PlanBox;
  /** The wall lines it stands on. */
  wall: PlanBox;
  overhang: number;
  /** Side the water runs to (mono-pitch only). */
  slopeTo?: 'N' | 'S' | 'E' | 'W';
  /** Trusses stand side by side along x (each spans y), or the other way round. */
  alongX: boolean;
  eaveZ: number;
  topZ: number;
  /** Floor whose walls carry it. */
  level: number;
  /** On plan, and along the slope (m²). */
  area: number;
  slopeArea: number;
  /** Length of the low edges, where gutters go (m). */
  eaveLength: number;
}

export const isSectioned = (m: BuildingProject) => !!m.roof.sections?.length;

export function polyArea(p: Point2D[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    a += p[i].x * q.y - q.x * p[i].y;
  }
  return Math.abs(a) / 2;
}

/** The part of a plan polygon inside a box (Sutherland–Hodgman). */
export function clipToBox(poly: Point2D[], b: PlanBox): Point2D[] {
  const edges: [(p: Point2D) => number][] = [[(p) => p.x - b.x0], [(p) => b.x1 - p.x], [(p) => p.y - b.y0], [(p) => b.y1 - p.y]];
  let out = poly;
  for (const [d] of edges) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const p = src[i];
      const q = src[(i + 1) % src.length];
      const dp = d(p);
      const dq = d(q);
      if (dp >= 0) out.push(p);
      if (dp >= 0 !== dq >= 0) {
        const t = dp / (dp - dq);
        out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    }
  }
  return out;
}

export const inPoly = (poly: Point2D[], p: Point2D) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};

/** Below this a section is a level slab (drainage falls only). */
const LEVEL_DEG = 2;

/** How far a section's roof runs past its walls on each side (m). */
export function sectionOverhangs(sec: RoofSection, usual: number): Record<'N' | 'S' | 'E' | 'W', number> {
  const all = sec.overhang ?? usual;
  return { N: all, S: all, E: all, W: all, ...sec.overhangSides };
}

function partOf(m: BuildingProject, sec: RoofSection, no: number): RoofPart {
  const wall: PlanBox = { x0: Math.min(sec.x0, sec.x1), x1: Math.max(sec.x0, sec.x1), y0: Math.min(sec.y0, sec.y1), y1: Math.max(sec.y0, sec.y1) };
  const ohs = sectionOverhangs(sec, m.roof.overhang);
  const oh = Math.max(ohs.N, ohs.S, ohs.E, ohs.W);
  const material = sec.material ?? m.roof.material;
  // The floor whose head is nearest the section's eave.
  const head = (i: number) => m.levels[i].elevation + m.levels[i].floorToFloorHeight;
  const level = m.levels.reduce((best, _, i) => (Math.abs(head(i) - sec.eaveZ) <= Math.abs(head(best) - sec.eaveZ) ? i : best), 0);
  const base = { no, section: sec, material, wall, level };

  if (sec.type === 'plane' && sec.pts && sec.pts.length >= 3) {
    const pts = sec.pts;
    const outline = pts.map((p) => ({ x: p.x, y: p.y }));
    const eave = { x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)) };
    const [a, b, c] = pts;
    const n = { x: (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y), y: (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z), z: (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) };
    const s = n.z < 0 ? -1 : 1;
    const down = { x: n.x * s, y: n.y * s };
    const pitchDeg = (Math.atan2(Math.hypot(down.x, down.y), Math.abs(n.z)) * 180) / Math.PI;
    const pitched = pitchDeg >= LEVEL_DEG;
    const eaveZ = Math.min(...pts.map((p) => p.z));
    const area = polyArea(outline);
    const low = pts.reduce((t, p, i) => {
      const q = pts[(i + 1) % pts.length];
      return Math.abs(p.z - eaveZ) < 0.02 && Math.abs(q.z - eaveZ) < 0.02 ? t + Math.hypot(q.x - p.x, q.y - p.y) : t;
    }, 0);
    const vertical = Math.abs(down.y) >= Math.abs(down.x);
    return {
      ...base,
      pitched,
      shape: pitched ? 'shed' : 'flat',
      pitchDeg: pitched ? pitchDeg : 0,
      outline,
      eave,
      overhang: Math.max(0, wall.x0 - eave.x0, eave.x1 - wall.x1, wall.y0 - eave.y0, eave.y1 - wall.y1),
      slopeTo: !pitched ? undefined : vertical ? (down.y > 0 ? 'S' : 'N') : down.x > 0 ? 'E' : 'W',
      alongX: vertical,
      eaveZ,
      topZ: Math.max(...pts.map((p) => p.z)),
      area,
      slopeArea: area / Math.cos((pitchDeg * Math.PI) / 180),
      eaveLength: pitched ? low : 0,
    };
  }

  const eave: PlanBox = { x0: wall.x0 - ohs.W, x1: wall.x1 + ohs.E, y0: wall.y0 - ohs.N, y1: wall.y1 + ohs.S };
  const outline = [{ x: eave.x0, y: eave.y0 }, { x: eave.x1, y: eave.y0 }, { x: eave.x1, y: eave.y1 }, { x: eave.x0, y: eave.y1 }];
  const W = eave.x1 - eave.x0;
  const D = eave.y1 - eave.y0;
  const area = W * D;
  // A plane without its corners is a level slab over its box.
  if (sec.type === 'plane') return { ...base, pitched: false, shape: 'flat', pitchDeg: 0, outline, eave, overhang: oh, alongX: W >= D, eaveZ: sec.eaveZ, topZ: sec.eaveZ, area, slopeArea: area, eaveLength: 0 };
  // The same least pitch the 3D roof is drawn with.
  const pitchDeg = Math.max(2, sec.pitchDeg);
  const tan = Math.tan((pitchDeg * Math.PI) / 180);
  const shed = sec.type === 'shed';
  const slopeTo = shed ? sec.slopeTo ?? 'S' : undefined;
  // Mono-pitch trusses run down the slope, under level purlins; others cross the short span under the ridge.
  const alongX = shed ? slopeTo === 'N' || slopeTo === 'S' : W >= D;
  const run = shed ? (alongX ? D : W) : Math.min(W, D) / 2;
  return {
    ...base,
    pitched: true,
    shape: sec.type,
    pitchDeg,
    outline,
    eave,
    overhang: oh,
    slopeTo,
    alongX,
    eaveZ: sec.eaveZ,
    topZ: sec.eaveZ + run * tan,
    area,
    slopeArea: area / Math.cos((pitchDeg * Math.PI) / 180),
    eaveLength: sec.type === 'hip' ? 2 * (W + D) : (shed ? 1 : 2) * (alongX ? W : D),
  };
}

const memo = new WeakMap<BuildingProject, RoofPart[]>();
/** The parts of a sectioned roof; empty for a roof without sections. */
export function roofParts(m: BuildingProject): RoofPart[] {
  if (!isSectioned(m) || !m.levels.length) return [];
  let p = memo.get(m);
  if (!p) memo.set(m, (p = m.roof.sections!.map((s, i) => partOf(m, s, i + 1))));
  return p;
}

/** The roof part over a point at the head of a floor, if there is one. */
export const partOver = (m: BuildingProject, level: number, p: Point2D) => roofParts(m).find((q) => q.level === level && inPoly(q.outline, p));

/** Truss (or rafter) lines of a part, evenly spaced between its walls at no more than the set spacing. */
export function trussLines(m: BuildingProject, part: RoofPart): TrussLine[] {
  if (!part.pitched) return [];
  const { wall, eave, alongX, outline } = part;
  const max = Math.min(2.4, Math.max(0.3, getRoofStructure(m.roof).spacing));
  const a = alongX ? Math.max(wall.x0, eave.x0) : Math.max(wall.y0, eave.y0);
  const b = alongX ? Math.min(wall.x1, eave.x1) : Math.min(wall.y1, eave.y1);
  const n = Math.max(2, Math.ceil((b - a) / max - 1e-6) + 1);
  const step = (b - a) / (n - 1);
  const w0 = alongX ? wall.y0 : wall.x0;
  const w1 = alongX ? wall.y1 : wall.x1;
  const out: TrussLine[] = [];
  for (let i = 0; i < n; i++) {
    const s = a + step * i;
    // Where the roof edge crosses this line: a plane may be cut at an angle.
    const hits: number[] = [];
    const at = Math.min(b - 1e-4, Math.max(a + 1e-4, s));
    outline.forEach((p, k) => {
      const q = outline[(k + 1) % outline.length];
      const [ps, pt, qs, qt] = alongX ? [p.x, p.y, q.x, q.y] : [p.y, p.x, q.y, q.x];
      if (ps > at !== qs > at) hits.push(pt + ((at - ps) / (qs - ps)) * (qt - pt));
    });
    if (hits.length < 2) continue;
    const t0 = Math.max(w0, Math.min(...hits));
    const t1 = Math.min(w1, Math.max(...hits));
    if (t1 - t0 < 0.3) continue;
    out.push({ s, t0, t1, s0: i === 0 ? (alongX ? eave.x0 : eave.y0) : s - step / 2, s1: i === n - 1 ? (alongX ? eave.x1 : eave.y1) : s + step / 2 });
  }
  return out;
}
