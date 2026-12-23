/**
 * Preliminary structural design of the reinforced-concrete frame, for the structural drawings.
 *
 *  loads         BS 648 / BS 6399-1 (dead, imposed), BS 6399-2 (wind), roof coefficients BS EN 1991-1-4
 *  concrete      BS 8110-1, fcu 25 (30 in foundations), fy 460; columns unbraced (rc.ts)
 *  foundations   BS 8004, pads tied by ground beams, or a raft with foundation beams where pads
 *                would cover more than half the building
 *
 * The frame is read from the plan: beams follow the walls and room edges under each slab or roof,
 * slabs span room by room, and every load is taken down beam by beam to the columns and pads, so
 * the column loads add up to the loads applied. It is a design for drawing, pricing and approval
 * discussion: an engineer must check and sign it before construction.
 */
import { getRoofStructure, type BuildingProject, type FloorLevel, type Point2D, type Room, type StructuralColumn, type Wall, type WallMaterial } from '../model/types';
import { clipToBox, isSectioned, partOver, polyArea, roofParts, trussLines, type RoofPart } from './roofParts';
import { CPE_OVERHANG, CPI, roofCpe, siteClimate, windPressure, type RoofCpe, type SiteClimate, type WindPressure } from './climate';
import { asFor, barArea, barOptions, checkColumn, columnLinks, links as linkDesign, MAT, modFactor, vc, type ColumnCase, type ColumnSection } from './rc';
import { uid } from './geometry';

/* ── Basis ─────────────────────────────────────────────────────────── */

export { MAT } from './rc';
const LOAD = {
  finishes: 1.2, // screed and tiles 50 mm
  services: 0.25, // ceiling and services
  partitions: 1.0, // BS 6399-1 minimum for movable partitions
  floor: 1.5, // BS 6399-1 Table 1, self-contained dwelling
  stair: 1.5,
  stairDead: 6.5,
  roofAccess: 1.5,
  roofNoAccess: 0.6, // BS 6399-3, no access, pitch ≤ 30°
  waterproof: 1.5,
  solar: 0.15,
};
const ROOF_DEAD: Record<string, number> = { corrugated_metal: 0.12, marine_metal: 0.12, standing_seam: 0.12, asphalt_shingle: 0.25, cedar_shake: 0.25, thatch_palm: 0.4, clay_tile: 0.65, natural_slate: 0.55, green_roof: 1.5, concrete_slab: 0.5 };
/** Masonry unit weight with plaster both sides (kN/m²), by thickness. */
const DENSITY: Record<WallMaterial, number> = { brick: 19, cmu: 15, cinder_block: 14, coral_stone: 20, concrete: 24, timber: 5, drywall: 4 };
const wallKPa = (w: Wall) => DENSITY[w.material] * w.thickness + (w.material === 'timber' || w.material === 'drywall' ? 0 : 0.5);

const EPS = 0.12;
const r2 = (n: number) => Math.round(n * 100) / 100;

/* ── Frame geometry ────────────────────────────────────────────────── */

interface Line {
  h: boolean; // horizontal on plan (runs along x)
  c: number;
  a: number;
  b: number;
  wall: boolean;
  ext: boolean;
}
export interface BeamRun extends Line {
  id: string;
}

function merge(lines: Line[]): BeamRun[] {
  const out: BeamRun[] = [];
  for (const h of [true, false]) {
    // Cluster by line coordinate, walls' own coordinate first.
    const ls = lines.filter((l) => l.h === h).sort((p, q) => Number(q.wall) - Number(p.wall) || p.c - q.c);
    const groups: { c: number; ls: Line[] }[] = [];
    for (const l of ls) {
      const g = groups.find((x) => Math.abs(x.c - l.c) < EPS);
      if (g) g.ls.push(l);
      else groups.push({ c: l.c, ls: [l] });
    }
    for (const g of groups) {
      const s = [...g.ls].sort((p, q) => p.a - q.a);
      let cur: Line | null = null;
      for (const l of s) {
        if (cur && l.a <= cur.b + EPS) {
          cur.b = Math.max(cur.b, l.b);
          cur.wall = cur.wall || l.wall;
          cur.ext = cur.ext || l.ext;
        } else {
          if (cur) out.push({ ...cur, id: '' });
          cur = { ...l, c: g.c };
        }
      }
      if (cur) out.push({ ...cur, id: '' });
    }
  }
  const kept = out.filter((l) => l.b - l.a > 0.5).sort((p, q) => Number(q.h) - Number(p.h) || p.c - q.c || p.a - q.a);
  kept.forEach((l, i) => (l.id = `R${i + 1}`));
  return kept;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
function boxOf(r: Room): Box {
  const xs = r.polygon.map((p) => p.x);
  const ys = r.polygon.map((p) => p.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

function wallLines(lvl: FloorLevel): Line[] {
  return lvl.walls.flatMap((w) => {
    const h = Math.abs(w.start.y - w.end.y) < 0.05;
    const v = Math.abs(w.start.x - w.end.x) < 0.05;
    if (!h && !v) return [];
    return [h ? { h: true, c: w.start.y, a: Math.min(w.start.x, w.end.x), b: Math.max(w.start.x, w.end.x), wall: true, ext: w.isExterior } : { h: false, c: w.start.x, a: Math.min(w.start.y, w.end.y), b: Math.max(w.start.y, w.end.y), wall: true, ext: w.isExterior }];
  });
}
function roomLines(lvl: FloorLevel, keep: (r: Room) => boolean): Line[] {
  return lvl.rooms.filter(keep).flatMap((r) => {
    const b = boxOf(r);
    return [
      { h: true, c: b.y0, a: b.x0, b: b.x1, wall: false, ext: false },
      { h: true, c: b.y1, a: b.x0, b: b.x1, wall: false, ext: false },
      { h: false, c: b.x0, a: b.y0, b: b.y1, wall: false, ext: false },
      { h: false, c: b.x1, a: b.y0, b: b.y1, wall: false, ext: false },
    ];
  });
}
const outdoor = (r: Room) => r.category === 'porch' || r.category === 'balcony';
const centreOf = (r: Room): Point2D => {
  const b = boxOf(r);
  return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
};
/** Under a level slab section of a sectioned roof? */
const underSlab = (m: BuildingProject, i: number, r: Room) => partOver(m, i, centreOf(r))?.pitched === false;

/** A flat (slab) roof or another floor above this level? */
const slabAbove = (m: BuildingProject, i: number) => i < m.levels.length - 1 || m.roof.type === 'flat';

/** Beam lines at the head of a level: under the slab above, or the ring beam under a pitched roof. */
export function beamRuns(m: BuildingProject, i: number): BeamRun[] {
  const lvl = m.levels[i];
  // Under a pitched roof only the bearing walls need a ring beam; partitions stop at the ceiling.
  return slabAbove(m, i) ? merge([...wallLines(lvl), ...roomLines(lvl, () => true)]) : merge([...wallLines({ ...lvl, walls: lvl.walls.filter((w) => w.isExterior || w.isLoadBearing) }), ...roomLines(lvl, (r) => outdoor(r) || underSlab(m, i, r))]);
}
/** Longest roof tie, which carries only itself (m); the nearest beam or column is taken first. */
const MAX_TIE = 10;
/** A truss end further than this from a beam has nothing to bear on (m). */
const FAR_BEARING = 0.6;

/**
 * Cross beams at the head of the top floor under a pitched roof, where no slab holds the columns:
 * along the walls the columns stand in, and from any column top still free one way to the nearest
 * beam or column. Each column top ends up held in both directions, so the frame can share the wind.
 */
export function tiedRuns(m: BuildingProject, i: number): BeamRun[] {
  const lvl = m.levels[i];
  let runs = beamRuns(m, i);
  if (slabAbove(m, i) || !lvl.columns.length) return runs;
  const cols = lvl.columns.map((c) => c.position);
  const walls = merge(wallLines(lvl));
  const has = (p: Point2D, h: boolean) => runs.some((r) => r.h === h && onRun(r, p, 0.25) && (h ? p.x > r.a - 0.3 && p.x < r.b + 0.3 : p.y > r.a - 0.3 && p.y < r.b + 0.3));
  // Walls first, then the ties across rooms, so a tie stops at the nearest beam.
  for (let pass = 0; pass < 3; pass++)
    for (const p of cols)
      for (const h of [true, false]) {
        // A column with a beam on one side only still gets one along a wall on its other side.
        const one = has(p, h);
        const t0 = h ? p.x : p.y;
        const open = (dir: 1 | -1) => !runs.some((r) => r.h === h && onRun(r, p, 0.25) && t0 + dir * 0.5 > r.a && t0 + dir * 0.5 < r.b);
        if (one && (pass > 0 || (!open(1) && !open(-1)))) continue;
        const at = h ? p.y : p.x;
        const onWall = walls.filter((w) => w.h === h && Math.abs(w.c - at) < 0.3 && t0 > w.a - 0.3 && t0 < w.b + 0.3).sort((a, b) => Math.abs(a.c - at) - Math.abs(b.c - at))[0];
        // On the wall's line, or the line of a beam or column it should run into.
        const c = onWall?.c ?? runs.find((r) => r.h === h && Math.abs(r.c - at) < 0.25)?.c ?? at;
        const reach = (dir: 1 | -1) => {
          const stops = [
            ...runs.filter((r) => r.h !== h && c > r.a - EPS && c < r.b + EPS).map((r) => r.c),
            ...cols.filter((q) => q !== p && Math.abs((h ? q.y : q.x) - c) < 0.2).map((q) => (h ? q.x : q.y)),
          ].filter((t) => (t - t0) * dir > 0.4).sort((a, b) => (a - b) * dir);
          if (!stops.length) return null;
          const mid = (t0 + stops[0]) / 2;
          const len = Math.abs(stops[0] - t0);
          const walled = walls.some((w) => w.h === h && Math.abs(w.c - c) < 0.2 && mid > w.a && mid < w.b);
          // Must stay over the building.
          const q = h ? { x: mid, y: c } : { x: c, y: mid };
          const inside = walled || lvl.rooms.some((r) => { const b = boxOf(r); return q.x > b.x0 - 0.05 && q.x < b.x1 + 0.05 && q.y > b.y0 - 0.05 && q.y < b.y1 + 0.05; });
          return inside ? { t: stops[0], len, walled } : null;
        };
        const both = ([1, -1] as const).filter((dir) => !one || open(dir)).map(reach).filter((x): x is NonNullable<typeof x> => !!x);
        const use = one ? both.filter((x) => x.walled) : both.some((x) => x.walled) ? both.filter((x) => x.walled) : pass === 0 ? [] : both.filter((x) => x.len <= MAX_TIE).sort((a, b) => a.len - b.len).slice(0, 1);
        if (!use.length) continue;
        // A blade stands a little off its line; the beam starts at the column itself.
        runs = merge([...runs, ...use.map((x) => ({ h, c, a: Math.min(t0, x.t), b: Math.max(t0, x.t), wall: x.walled, ext: false }))]);
      }
  // A roof section ending where nothing stands under its trusses: a beam between the ties each side.
  for (const part of roofParts(m)) {
    if (!part.pitched || part.level !== i) continue;
    const h = part.alongX;
    const { x0, x1, y0, y1 } = part.wall;
    const [a, b, ends] = h ? [x0, x1, [y0, y1]] : [y0, y1, [x0, x1]];
    for (const c of ends) {
      if (runs.some((r) => r.h === h && Math.abs(r.c - c) <= FAR_BEARING && r.a <= a + 0.35 && r.b >= b - 0.35)) continue;
      const cross = runs.filter((r) => r.h !== h && c > r.a + EPS && c < r.b - EPS).map((r) => r.c);
      const lo = Math.max(...cross.filter((t) => t <= a + 0.35));
      const hi = Math.min(...cross.filter((t) => t >= b - 0.35));
      if (Number.isFinite(lo) && Number.isFinite(hi) && hi - lo > 0.4 && hi - lo <= MAX_OPEN_SPAN) runs = merge([...runs, { h, c, a: lo, b: hi, wall: false, ext: false }]);
    }
  }
  return runs;
}

/** Columns on the top floor whose heads no beam holds in one direction or the other. */
export function untiedColumns(m: BuildingProject): { label: string; way: 'x' | 'y' | 'both' }[] {
  const i = m.levels.length - 1;
  if (i < 0 || slabAbove(m, i)) return [];
  const runs = tiedRuns(m, i);
  return m.levels[i].columns.flatMap((c) => {
    const x = runs.some((r) => r.h && onRun(r, c.position));
    const y = runs.some((r) => !r.h && onRun(r, c.position));
    return x && y ? [] : [{ label: c.label, way: x ? ('y' as const) : y ? ('x' as const) : ('both' as const) }];
  });
}

/** Ground beams under the ground-floor walls and verandah edges. */
export const groundRuns = (m: BuildingProject): BeamRun[] => merge([...wallLines(m.levels[0]), ...roomLines(m.levels[0], outdoor)]);

const onRun = (r: BeamRun, p: Point2D, tol = 0.3) => (r.h ? Math.abs(p.y - r.c) < tol && p.x > r.a - tol && p.x < r.b + tol : Math.abs(p.x - r.c) < tol && p.y > r.a - tol && p.y < r.b + tol);
const pos = (r: BeamRun, p: Point2D) => (r.h ? p.x : p.y);
const ptOn = (r: BeamRun, t: number): Point2D => (r.h ? { x: t, y: r.c } : { x: r.c, y: t });

/* ── Column layout ─────────────────────────────────────────────────── */

const MAX_SPAN = 4.5;
const MAX_OPEN_SPAN = 6.5;

/**
 * Column positions for the whole building, continuous from roof to foundation: every outside
 * corner, wall junctions where spans would be long, and points along long walls clear of openings.
 * Never in the middle of a room, and nothing starts on a floor without a column under it.
 */
export function layoutColumns(m: BuildingProject): FloorLevel[] {
  const pts: { p: Point2D; top: number }[] = [];
  const runs = m.levels.map((_, i) => beamRuns(m, i));
  const ground = groundRuns(m);
  const exists = (p: Point2D, tol = 0.6) => pts.find((q) => Math.hypot(q.p.x - p.x, q.p.y - p.y) < tol);
  // A point can carry a column down if there is a wall or beam line at it on every floor below.
  const line = (i: number, p: Point2D) => (i < 0 ? ground : runs[i]).some((r) => onRun(r, p, 0.15));
  const inRoom = (i: number, p: Point2D) => m.levels[i].rooms.some((r) => { const b = boxOf(r); return p.x > b.x0 + 0.3 && p.x < b.x1 - 0.3 && p.y > b.y0 + 0.3 && p.y < b.y1 - 0.3; });
  const clear = (i: number, p: Point2D, free = false) => {
    for (let k = i; k >= 0; k--) if (inRoom(k, p) && !line(k, p)) return false;
    for (let k = i; k >= 0; k--) {
      const lvl = m.levels[k];
      for (const o of lvl.openings) {
        const w = lvl.walls.find((x) => x.id === o.wallId);
        // Doors are placed after the columns and slide clear of them.
        if (!w || (free && (o.open || (o.kind === 'door' && o.style === 'single' && !o.swingLocked && !w.isExterior)))) continue;
        const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1;
        const s = ((p.x - w.start.x) * (w.end.x - w.start.x) + (p.y - w.start.y) * (w.end.y - w.start.y)) / L;
        const d = Math.abs(((p.x - w.start.x) * (w.end.y - w.start.y) - (p.y - w.start.y) * (w.end.x - w.start.x)) / L);
        if (d < 0.2 && Math.abs(s - o.offset * L) < o.width / 2 + 0.125) return false;
      }
      // Open rooms: a run with no wall at this point on this floor is a free-standing post.
      const onWall = wallLines(lvl).some((l) => onRun({ ...l, id: '' }, p, 0.15));
      const edge = lvl.rooms.some((r) => outdoor(r) && (() => { const b = boxOf(r); return p.x > b.x0 - 0.1 && p.x < b.x1 + 0.1 && p.y > b.y0 - 0.1 && p.y < b.y1 + 0.1; })());
      const covered = lvl.rooms.some((r) => { const b = boxOf(r); return p.x > b.x0 - 0.1 && p.x < b.x1 + 0.1 && p.y > b.y0 - 0.1 && p.y < b.y1 + 0.1; });
      if (!free && !onWall && !edge && covered) return false;
    }
    return true;
  };
  const add = (p: Point2D, top: number) => {
    const e = exists(p);
    if (e) e.top = Math.max(e.top, top);
    else pts.push({ p: { x: r2(p.x), y: r2(p.y) }, top });
  };
  const isCorner = (rs: BeamRun[], r: BeamRun, t: number) => rs.some((o) => o.h !== r.h && Math.abs(o.c - t) < EPS && (Math.abs(o.a - r.c) < EPS || Math.abs(o.b - r.c) < EPS));

  // Roof down to the ground floor, then the ground beams.
  const passes = [...runs.map((rs, i) => ({ i, rs })).reverse(), { i: 0, rs: ground }];
  for (const { i, rs } of passes) {
    // Corners: where two runs both end. They come first and are always kept.
    for (const r of rs) for (const t of [r.a, r.b]) if (isCorner(rs, r, t)) add(ptOn(r, t), i);
    // Free ends (nothing to rest on).
    for (const r of rs) for (const t of [r.a, r.b]) if (!rs.some((o) => o.h !== r.h && Math.abs(o.c - t) < EPS && r.c > o.a - EPS && r.c < o.b + EPS)) add(ptOn(r, t), i);
    // Ends of outside-wall runs.
    for (const r of rs) if (r.ext) for (const t of [r.a, r.b]) if (clear(i, ptOn(r, t)) && !exists(ptOn(r, t), 1.2)) add(ptOn(r, t), i);
    // Long spans: junctions nearest the middle, else the wall itself.
    for (let guard = 0; guard < 60; guard++) {
      let worst: { r: BeamRun; a: number; b: number } | null = null;
      for (const r of rs) {
        const sup = supportsOf(r, rs, pts.filter((q) => q.top >= i).map((q) => q.p));
        for (let k = 1; k < sup.length; k++) {
          const span = sup[k] - sup[k - 1];
          if (span > MAX_SPAN + 0.05 && (!worst || span > worst.b - worst.a) && !(r as BeamRun & { done?: string[] }).done?.includes(`${r2(sup[k - 1])}`)) worst = { r, a: sup[k - 1], b: sup[k] };
        }
      }
      if (!worst) break;
      const { r, a, b } = worst;
      const mid = (a + b) / 2;
      // Wall junctions on any floor: a column there hides in the corner and carries both walls.
      const junction = [...rs, ...ground, ...runs.flat()].filter((o) => o.h !== r.h && r.c > o.a - EPS && r.c < o.b + EPS && o.c > a + 1 && o.c < b - 1).map((o) => o.c).sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid));
      const tries = [...junction, ...Array.from({ length: 21 }, (_, k) => mid + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.15).filter((t) => t > a + 1 && t < b - 1)];
      // Over open rooms a post is allowed only where the span would be too long without one, under a beam crossing.
      const t = tries.find((q) => clear(i, ptOn(r, q)) && !exists(ptOn(r, q), 0.9)) ?? (b - a > MAX_OPEN_SPAN ? [...junction, mid].find((q) => clear(i, ptOn(r, q), true) && !exists(ptOn(r, q), 0.9)) : undefined);
      if (t !== undefined) add(ptOn(r, t), i);
      else {
        const d = r as BeamRun & { done?: string[] };
        (d.done ??= []).push(`${r2(a)}`);
      }
    }
  }
  // Inside columns go on up to the roof wherever the walls above hide them, so the roof beams have
  // something to cross on.
  const last = m.levels.length - 1;
  if (!slabAbove(m, last))
    for (const q of pts) {
      if (q.top >= last) continue;
      let t = q.top;
      for (let i = q.top + 1; i <= last; i++) {
        const hidden = wallLines(m.levels[i]).some((l) => onRun({ ...l, id: '' }, q.p, 0.15));
        if (!hidden || !clear(i, q.p, true)) break;
        t = i;
      }
      if (t === last) q.top = last;
    }
  // Order by grid: north to south, west to east.
  pts.sort((p, q) => (Math.abs(p.p.y - q.p.y) > 0.3 ? p.p.y - q.p.y : p.p.x - q.p.x));
  return m.levels.map((lvl, i) => ({
    ...lvl,
    columns: pts.flatMap((q, n): StructuralColumn[] => (q.top >= i ? [{ id: uid('col'), position: { ...q.p }, width: 0.2, depth: 0.3, label: `C${n + 1}`, footingSize: 1.0, rebarSpec: '6T16 + R6@150' }] : [])),
  }));
}

/** Support positions along a run: columns on it, and crossing runs its ends rest on. */
function supportsOf(r: BeamRun, rs: BeamRun[], cols: Point2D[]): number[] {
  const out = cols.filter((p) => onRun(r, p)).map((p) => Math.min(r.b, Math.max(r.a, pos(r, p))));
  for (const t of [r.a, r.b]) {
    if (out.some((x) => Math.abs(x - t) < 0.4)) continue;
    if (rs.some((o) => o.h !== r.h && o.id !== r.id && Math.abs(o.c - t) < EPS && r.c > o.a - EPS && r.c < o.b + EPS)) out.push(t);
  }
  return [...new Set(out.map((x) => r2(x)))].sort((p, q) => p - q);
}

/* ── Load take-down ────────────────────────────────────────────────── */

interface GQ {
  g: number;
  q: number;
  /** Wind uplift (positive up), from suction on the roof. */
  u: number;
}
const zero = (): GQ => ({ g: 0, q: 0, u: 0 });
interface Udl extends GQ {
  a: number;
  b: number;
}
interface Pt extends GQ {
  t: number;
}
export interface BeamSpan {
  mark: string;
  run: string;
  h: boolean;
  a: Point2D;
  b: Point2D;
  span: number;
  /** Factored moments and shear (kNm, kN), 1.4G + 1.6Q. */
  sag: number;
  hog: number;
  shear: number;
  /** Characteristic total load (kN). */
  load: number;
  width: number;
  depth: number;
  bottom: string;
  top: string;
  links: string;
  ok: boolean;
  note: string;
  asReq: number;
  type: string;
}
export interface SlabPanel {
  room: string;
  mark: string;
  box: Box;
  lx: number;
  ly: number;
  twoWay: boolean;
  n: number;
  h: number;
  short: string;
  long: string;
  /** Top steel over the supports, and how far it runs into the panel (m). */
  top: string;
  topLen: number;
  spanH: boolean;
  provided: number;
  ok: boolean;
}
export interface ColumnDesign {
  label: string;
  level: number;
  position: Point2D;
  G: number;
  Q: number;
  U: number;
  N: number;
  M: number;
  width: number;
  depth: number;
  bars: string;
  links: string;
  capacity: number;
  ok: boolean;
  /** Biaxial check: governing case, slenderness, use of capacity. */
  govern: string;
  slender: number;
  use: number;
  /** As drawn in the model. */
  modelWidth: number;
  modelDepth: number;
}
export interface Footing {
  mark: string;
  type: string;
  columns: string[];
  center: Point2D;
  w: number; // along x
  d: number; // along y
  t: number;
  G: number;
  Q: number;
  U: number;
  bearing: number;
  mesh: string;
  ok: boolean;
  eccentric: boolean;
  note: string;
}
export interface Raft {
  thickness: number;
  area: number;
  box: Box;
  /** Service bearing pressure (kN/m²) and factored upward pressure. */
  bearing: number;
  up: number;
  bottom: string;
  top: string;
  beams: BeamSpan[];
  ok: boolean;
}
export interface TrussLoad {
  tag: string;
  a: Point2D;
  b: Point2D;
  dead: number;
  imposed: number;
  /** Characteristic wind uplift at each end (kN), before dead load. */
  uplift: number;
  /** Net design uplift each end, 1.4W − 1.0G. */
  net: number;
  end: boolean;
}
export interface RoofPartLoads {
  pitched: boolean;
  wind: WindPressure;
  cpe: RoofCpe;
  /** Net suction per zone, kN/m² (external + internal). */
  zone: Record<'F' | 'G' | 'H' | 'I' | 'J', number>;
  overhang: number;
  positive: number;
  dead: number;
  imposed: number;
  e: number;
  eave: Box;
  wall: Box;
  alongX: boolean;
  trusses: TrussLoad[];
  strap: string;
  anchor: string;
  purlin: { spanM: number; spacingEdge: number; spacingMid: number; momentEdge: number; momentMid: number; capacity: number | null; note: string };
  area: number;
  total: { dead: number; imposed: number; uplift: number };
  /** The section of a sectioned roof this is, and its truss spacing as set out (m). */
  part?: RoofPart;
  spacing?: number;
}
/**
 * The whole roof. For a roof made of sections the figures are the main (largest pitched) section's,
 * with every section's trusses, area and totals together; `parts` has each section on its own.
 */
export interface RoofLoads extends RoofPartLoads {
  parts: RoofPartLoads[];
}
export interface Quantity {
  part: string;
  /** Floor the part is built with: −1 below ground, 0 ground floor… */
  level: number;
  concrete: number;
  steel: number;
  formwork: number;
  /** kg by bar size. */
  bars: Record<string, number>;
}
export interface StructuralDesign {
  climate: SiteClimate;
  bearing: number;
  bearingSource: string;
  depth: number;
  groundwater: number;
  wind: WindPressure;
  baseShear: { x: number; y: number };
  roof: RoofLoads;
  beams: BeamSpan[][]; // per level
  groundBeams: BeamSpan[];
  slabs: SlabPanel[][];
  columns: ColumnDesign[];
  footings: Footing[];
  /** Set when the building stands on a raft instead of pads. */
  raft: Raft | null;
  issues: { text: string; ref: string; severity: 'fail' | 'review' }[];
  applied: { G: number; Q: number };
  /** Concrete (m³) and steel (kg) by part, for the bill. */
  quantities: Quantity[];
}

/* ── Section design, BS 8110 ───────────────────────────────────────── */

const BAR_SETS: { n: number; d: number }[] = [
  { n: 2, d: 12 }, { n: 3, d: 12 }, { n: 2, d: 16 }, { n: 3, d: 16 }, { n: 2, d: 20 }, { n: 4, d: 16 }, { n: 3, d: 20 }, { n: 2, d: 25 }, { n: 4, d: 20 }, { n: 5, d: 20 }, { n: 4, d: 25 }, { n: 6, d: 20 }, { n: 6, d: 25 },
];
function pickBars(As: number, b: number): { text: string; area: number } {
  const perRow = (d: number) => Math.max(2, Math.floor((b - 2 * MAT.cover.beam - 16 + 25) / (d + 25)));
  const s = BAR_SETS.filter((x) => x.n <= perRow(x.d) * 2).sort((p, q) => p.n * barArea(p.d) - q.n * barArea(q.d)).find((x) => x.n * barArea(x.d) >= As) ?? { n: 2 * perRow(25), d: 25 };
  return { text: `${s.n}T${s.d}`, area: s.n * barArea(s.d) };
}

function designBeam(span: number, sag: number, hog: number, V: number, b: number, hMin: number, continuous: boolean, fcu = MAT.fcu): Pick<BeamSpan, 'width' | 'depth' | 'bottom' | 'top' | 'links' | 'ok' | 'note' | 'asReq'> {
  let h = hMin;
  let ok = false;
  // Bars in two rows when heavily loaded: effective depth allowing for that.
  const dOf = (hh: number) => hh - MAT.cover.beam - 8 - 20;
  for (; h <= 750; h += 50) {
    const d = dOf(h);
    const sg = asFor(sag, b, d, fcu);
    const hg = asFor(hog, b, d, fcu);
    const pb = pickBars(sg.As, b);
    const pt = pickBars(hg.As, b);
    const ld = (continuous ? 26 : 20) * modFactor(sag, b, d, sg.As, pb.area);
    if (Math.max(sg.K, hg.K) <= 0.156 && (span * 1000) / d <= ld && linkDesign(V, b, d, pb.area, fcu).ok && pb.area >= sg.As && pt.area >= hg.As) {
      ok = true;
      break;
    }
  }
  h = Math.min(h, 750);
  const d = dOf(h);
  const min = 0.0013 * b * h;
  const As = Math.max(min, asFor(sag, b, d, fcu).As);
  const bottom = pickBars(As, b);
  const top = pickBars(Math.max(min, asFor(hog, b, d, fcu).As), b);
  return { width: b / 1000, depth: h / 1000, bottom: bottom.text, top: top.text, links: linkDesign(V, b, d, bottom.area, fcu).text, ok, note: ok ? '' : 'Beam too heavily loaded for a 750 deep section: add a column', asReq: As };
}

/** BS 8110 Table 3.14 (two adjacent edges discontinuous): short-span sagging and hogging. */
const BETA: [number, number, number][] = [[1, 0.036, 0.047], [1.1, 0.042, 0.056], [1.2, 0.047, 0.063], [1.3, 0.051, 0.069], [1.4, 0.055, 0.074], [1.5, 0.059, 0.078], [1.75, 0.065, 0.087], [2, 0.07, 0.093]];
function beta(ratio: number, k: 1 | 2) {
  for (let i = 1; i < BETA.length; i++) if (ratio <= BETA[i][0]) return BETA[i - 1][k] + ((ratio - BETA[i - 1][0]) / (BETA[i][0] - BETA[i - 1][0])) * (BETA[i][k] - BETA[i - 1][k]);
  return BETA[BETA.length - 1][k];
}
/** Slab steel: T10@150 both ways as the local minimum, closer or larger when needed. */
function meshText(As: number, h: number, start: number[] = [150, 125, 100]): string {
  const min = Math.max(As, 0.0013 * 1000 * h);
  for (const d of [10, 12, 16, 20]) for (const sp of start) if ((barArea(d) * 1000) / sp >= min) return `T${d}@${sp}`;
  return 'T20@100';
}
const meshArea = (t: string) => {
  const k = /T(\d+)@(\d+)/.exec(t);
  return k ? (barArea(Number(k[1])) * 1000) / Number(k[2]) : 0;
};
const SLABS = [130, 150, 175, 200, 225, 250, 275, 300];
/** Depth that meets span/depth with the tension-steel modification factor (BS 8110 3.4.6, 3.5.7); 130 minimum. */
function slabDepth(lx: number, ly: number, sdl: number, q: number): number {
  const twoWay = ly / lx <= 2;
  for (const h of SLABS) {
    const d = h - MAT.cover.slab - 5;
    const n = 1.4 * ((h / 1000) * MAT.gamma + sdl) + 1.6 * q;
    const M = twoWay ? beta(ly / lx, 1) * n * lx * lx : 0.086 * n * lx * lx;
    const req = asFor(M, 1000, d).As;
    const prov = meshArea(meshText(req, h));
    // Between simply supported (20) and continuous (26): outside panels are continuous on some edges only.
    if ((lx * 1000) / d <= 23 * modFactor(M, 1000, d, req, prov)) return h;
  }
  return SLABS[SLABS.length - 1];
}

/* ── The design ────────────────────────────────────────────────────── */

const memo = new WeakMap<BuildingProject, StructuralDesign>();
/** The structural design of a model (cached: the model is never edited in place). */
export function structuralDesign(m: BuildingProject): StructuralDesign {
  let d = memo.get(m);
  if (!d) memo.set(m, (d = compute(m)));
  return d;
}

function compute(m: BuildingProject): StructuralDesign {
  const climate = siteClimate(m);
  const issues: StructuralDesign['issues'] = [];
  const top = m.levels[m.levels.length - 1];
  const wallsBox = (lvl: FloorLevel): Box => {
    const xs = [...lvl.walls.flatMap((w) => [w.start.x, w.end.x]), ...lvl.rooms.flatMap((r) => r.polygon.map((p) => p.x))];
    const ys = [...lvl.walls.flatMap((w) => [w.start.y, w.end.y]), ...lvl.rooms.flatMap((r) => r.polygon.map((p) => p.y))];
    return xs.length ? { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) } : { x0: 0, x1: 8, y0: 0, y1: 8 };
  };
  const tb = wallsBox(top);
  const eaveZ = top.elevation + Math.max(2.4, ...top.walls.map((w) => w.height));
  const pitched = m.roof.type !== 'flat';
  const oh = m.roof.overhang;
  const shortSide = Math.min(tb.x1 - tb.x0, tb.y1 - tb.y0) + 2 * oh;
  const rise = pitched ? (m.roof.type === 'shed' ? shortSide : shortSide / 2) * Math.tan((m.roof.pitchDeg * Math.PI) / 180) : m.roof.parapetHeight || 0;
  const parts = roofParts(m);
  const H = parts.length ? Math.max(...parts.map((p) => p.topZ)) : eaveZ + rise;
  const wind = windPressure(climate.vb, H);
  const roof = parts.length ? sectionedRoofLoads(m, parts, wind) : roofLoads(m, tb, wind, H);
  const q = wind.q;

  const bearing = m.siteConditions?.bearingKPa ?? 100;
  const bearingSource = m.siteConditions?.bearingKPa ? 'Entered for this site' : 'Presumed, medium dense coral sand with groundwater within the pad width (BS 8004 Table 1); confirm by trial pits / plate test (BS 5930)';
  let depth = m.siteConditions?.foundationDepth ?? 1.0;
  const groundwater = m.siteConditions?.waterTable ?? 1.2;

  // Frame under wind, portal method: storey shear shared by the columns, inflection at mid-height.
  const face = (dirX: boolean, z0: number) => {
    let a = 0;
    m.levels.forEach((l) => {
      const b = wallsBox(l);
      const base = l.elevation;
      const topZ = l.elevation + l.floorToFloorHeight;
      const h = Math.max(0, topZ - Math.max(base, z0));
      a += h * (dirX ? b.y1 - b.y0 : b.x1 - b.x0);
    });
    // Sections: the raised part of each; the high side of a mono-pitch is a full wall, a verge half of one.
    if (parts.length)
      return a + parts.reduce((t, p) => t + (p.topZ - p.eaveZ) * (dirX ? p.eave.y1 - p.eave.y0 : p.eave.x1 - p.eave.x0) * (p.shape === 'shed' && p.alongX !== dirX ? 1 : 0.5), 0);
    return a + rise * (dirX ? tb.y1 - tb.y0 : tb.x1 - tb.x0) * (pitched ? 0.5 : 1);
  };
  const CF = 1.2; // windward + leeward
  const baseShear = { x: r2(CF * q * face(true, 0)), y: r2(CF * q * face(false, 0)) };

  /* Loads come down from the roof. */
  const beams: BeamSpan[][] = m.levels.map(() => []);
  const slabs: SlabPanel[][] = m.levels.map(() => []);
  const colLoad = new Map<string, GQ>(); // key level|label
  const applied = { G: 0, Q: 0 };
  const key = (i: number, c: StructuralColumn) => `${i}|${c.id}`;
  const load = (i: number, c: StructuralColumn) => {
    const k = key(i, c);
    if (!colLoad.has(k)) colLoad.set(k, zero());
    return colLoad.get(k)!;
  };

  interface RunLoad {
    run: BeamRun;
    udl: Udl[];
    pts: Pt[];
  }
  const wallUnder = (rs: BeamRun[], w: Wall) => {
    const h = Math.abs(w.start.y - w.end.y) < 0.05;
    const c = h ? w.start.y : w.start.x;
    const a = h ? Math.min(w.start.x, w.end.x) : Math.min(w.start.y, w.end.y);
    const b = h ? Math.max(w.start.x, w.end.x) : Math.max(w.start.y, w.end.y);
    return { h, c, a, b, run: rs.find((r) => r.h === h && Math.abs(r.c - c) < 0.2 && r.a <= a + 0.25 && r.b >= b - 0.25) };
  };

  /** Solve one floor of beams: distributes everything to columns, records the spans. */
  const colMoment = new Map<string, { x: number; y: number }>(); // column id → frame moments from the beams
  const solve = (loads: RunLoad[], cols: StructuralColumn[], into: (c: StructuralColumn) => GQ, mark: string, hMin: (r: BeamRun) => number, width: (r: BeamRun) => number, ring: boolean): BeamSpan[] => {
    const rs = loads.map((l) => l.run);
    const byRun = new Map(loads.map((l) => [l.run.id, l]));
    const P = cols.map((c) => c.position);
    const info = new Map<string, { sup: number[]; rest: Map<number, string> }>();
    for (const r of rs) {
      const sup = supportsOf(r, rs, P);
      const rest = new Map<number, string>();
      for (const t of sup) {
        if (cols.some((c) => onRun(r, c.position) && Math.abs(Math.min(r.b, Math.max(r.a, pos(r, c.position))) - t) < 0.02)) continue;
        const o = rs.find((x) => x.h !== r.h && Math.abs(x.c - t) < EPS && r.c > x.a - EPS && r.c < x.b + EPS);
        if (o) rest.set(t, o.id);
      }
      info.set(r.id, { sup, rest });
    }
    const done = new Set<string>();
    const out: BeamSpan[] = [];
    let seq = 0;
    while (done.size < rs.length) {
      // A run is ready when every run resting on it is done.
      let next = rs.find((r) => !done.has(r.id) && !rs.some((o) => !done.has(o.id) && o.id !== r.id && [...info.get(o.id)!.rest.values()].includes(r.id)));
      const forced = !next;
      next ??= rs.find((r) => !done.has(r.id))!;
      done.add(next.id);
      const r = next;
      const L = byRun.get(r.id)!;
      const { sup, rest } = info.get(r.id)!;
      if (forced) issues.push({ text: `${mark}: beams rest on each other near (${r2(ptOn(r, r.a).x)}, ${r2(ptOn(r, r.a).y)}); add a column at a junction`, ref: 'BS 8110', severity: 'fail' });
      if (sup.length < 2) {
        issues.push({ text: `${mark}: the beam from (${ptOn(r, r.a).x.toFixed(1)}, ${ptOn(r, r.a).y.toFixed(1)}) to (${ptOn(r, r.b).x.toFixed(1)}, ${ptOn(r, r.b).y.toFixed(1)}) has ${sup.length ? 'one support' : 'no support'}; add a column`, ref: 'BS 8110', severity: 'fail' });
        // Keep the loads in the take-down: to the nearest column.
        const near = [...cols].sort((p, w) => Math.hypot(p.position.x - ptOn(r, (r.a + r.b) / 2).x, p.position.y - ptOn(r, (r.a + r.b) / 2).y) - Math.hypot(w.position.x - ptOn(r, (r.a + r.b) / 2).x, w.position.y - ptOn(r, (r.a + r.b) / 2).y))[0];
        if (near) {
          const t = into(near);
          for (const u of L.udl) (t.g += u.g * (u.b - u.a)), (t.q += u.q * (u.b - u.a)), (t.u += u.u * (u.b - u.a));
          for (const p of L.pts) (t.g += p.g), (t.q += p.q), (t.u += p.u);
        }
        continue;
      }
      const react = sup.map(zero);
      const nSpans = sup.length - 1;
      for (let k = 0; k < nSpans; k++) {
        const x0 = sup[k];
        const x1 = sup[k + 1];
        const l = x1 - x0;
        // Loads whose position falls in this span; ends beyond the outer supports go with them.
        const lo = k === 0 ? -Infinity : x0;
        const hi = k === nSpans - 1 ? Infinity : x1;
        const w = width(r);
        const self = w * 0.4 * MAT.gamma;
        const parts: { x: number; g: number; q: number; u: number }[] = [];
        const N = 40;
        for (const u of [...L.udl, { a: x0, b: x1, g: self, q: 0, u: 0 }]) {
          const a = Math.max(u.a, lo);
          const b = Math.min(u.b, hi);
          if (b - a < 1e-6) continue;
          for (let j = 0; j < N; j++) {
            const dx = (b - a) / N;
            parts.push({ x: a + (j + 0.5) * dx, g: u.g * dx, q: u.q * dx, u: u.u * dx });
          }
        }
        applied.G += self * l;
        for (const p of L.pts) if (p.t >= lo && p.t < hi) parts.push({ x: p.t, g: p.g, q: p.q, u: p.u });
        for (const p of parts) {
          const f = Math.min(1, Math.max(0, (p.x - x0) / l));
          react[k].g += p.g * (1 - f);
          react[k].q += p.q * (1 - f);
          react[k].u += p.u * (1 - f);
          react[k + 1].g += p.g * f;
          react[k + 1].q += p.q * f;
          react[k + 1].u += p.u * f;
        }
        const ult = (p: GQ) => 1.4 * p.g + 1.6 * p.q;
        const RL = parts.reduce((s, p) => s + ult(p) * (1 - Math.min(1, Math.max(0, (p.x - x0) / l))), 0);
        let Mss = 0;
        for (let j = 1; j < 20; j++) {
          const x = x0 + (l * j) / 20;
          Mss = Math.max(Mss, RL * (x - x0) - parts.reduce((s, p) => s + (p.x < x ? ult(p) * (x - Math.max(p.x, x0)) : 0), 0));
        }
        const W = parts.reduce((s, p) => s + ult(p), 0);
        // BS 8110 Table 3.5 as a share of the simply supported moment.
        const inner = nSpans > 1 && k > 0 && k < nSpans - 1;
        const sag = nSpans === 1 ? Mss : inner ? 0.56 * Mss : 0.72 * Mss;
        const hog = nSpans === 1 ? 0.2 * Mss : inner ? 0.64 * Mss : 0.88 * Mss;
        const V = nSpans === 1 ? Math.max(RL, W - RL) : 1.2 * Math.max(RL, W - RL);
        // Beam end moments shared into the columns: 0.2 of the span moment at an end support, 0.05 inside.
        for (const [end, t] of [[0, x0], [1, x1]] as const) {
          const outer = (end === 0 && k === 0) || (end === 1 && k === nSpans - 1);
          const c = cols.find((q) => onRun(r, q.position) && Math.abs(Math.min(r.b, Math.max(r.a, pos(r, q.position))) - t) < 0.02);
          if (!c) continue;
          const cm = colMoment.get(c.id) ?? { x: 0, y: 0 };
          const m2 = (outer ? 0.2 : 0.05) * Mss;
          if (r.h) cm.x = Math.max(cm.x, m2);
          else cm.y = Math.max(cm.y, m2);
          colMoment.set(c.id, cm);
        }
        // Wind uplift may reverse a roof beam: top steel at mid-span.
        const net = parts.reduce((s, p) => s + 1.4 * p.u - p.g, 0);
        const rev = net > 0 ? (net * l) / 8 : 0;
        const ds = designBeam(l, sag, Math.max(hog, rev), V, w * 1000, hMin(r), nSpans > 1);
        out.push({ mark: `${mark}${++seq}`, run: r.id, h: r.h, a: ptOn(r, x0), b: ptOn(r, x1), span: r2(l), sag: r2(sag), hog: r2(Math.max(hog, rev)), shear: r2(V), load: r2(parts.reduce((s, p) => s + p.g + p.q, 0)), type: '', ...ds });
        if (!ds.ok) issues.push({ text: `${mark}${seq}: ${l.toFixed(2)} m span. ${ds.note}`, ref: 'BS 8110 3.4', severity: 'fail' });
        else if (l > MAX_OPEN_SPAN) issues.push({ text: `${mark}${seq}: ${l.toFixed(2)} m clear span, ${Math.round(ds.depth * 1000)} mm deep beam; a column would be more economical`, ref: 'BS 8110 3.4.6', severity: 'review' });
      }
      sup.forEach((t, k) => {
        const onto = rest.get(t);
        if (onto && !done.has(onto)) byRun.get(onto)!.pts.push({ t: r.c, ...react[k] });
        else {
          const c = cols.filter((x) => onRun(r, x.position)).sort((p, w) => Math.abs(pos(r, p.position) - t) - Math.abs(pos(r, w.position) - t))[0] ?? [...cols].sort((p, w) => Math.hypot(p.position.x - ptOn(r, t).x, p.position.y - ptOn(r, t).y) - Math.hypot(w.position.x - ptOn(r, t).x, w.position.y - ptOn(r, t).y))[0];
          if (c) {
            const z = into(c);
            z.g += react[k].g;
            z.q += react[k].q;
            z.u += react[k].u;
          }
        }
      });
    }
    void ring;
    return out;
  };

  let carry: { p: Point2D; gq: GQ }[] = []; // columns above with nothing under them
  for (let i = m.levels.length - 1; i >= 0; i--) {
    const lvl = m.levels[i];
    const rs = tiedRuns(m, i);
    const loads: RunLoad[] = rs.map((run) => ({ run, udl: [], pts: [] }));
    const L = (id: string) => loads.find((x) => x.run.id === id)!;
    const isTop = i === m.levels.length - 1;
    const above = isTop ? null : m.levels[i + 1];

    if (slabAbove(m, i) || parts.length) {
      // Slab panels: one per room below.
      const sdl = isTop ? LOAD.waterproof + LOAD.services : LOAD.finishes + LOAD.services + LOAD.partitions;
      let n = 0;
      for (const room of lvl.rooms) {
        const b = boxOf(room);
        const w = b.x1 - b.x0;
        const d = b.y1 - b.y0;
        const lx = Math.min(w, d);
        const ly = Math.max(w, d);
        if (lx < 0.4) continue;
        const stair = /stair/i.test(room.name) || lvl.stairs.some((s) => s.origin.x > b.x0 - 0.2 && s.origin.x < b.x1 && s.origin.y > b.y0 - 0.2 && s.origin.y < b.y1 && lx < 3.2);
        // Floor above this panel, a terrace, or the roof.
        const mid = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
        const over = above?.rooms.some((r) => { const q2 = boxOf(r); return mid.x > q2.x0 && mid.x < q2.x1 && mid.y > q2.y0 && mid.y < q2.y1; });
        if (above && !over && outdoor(room) && above.rooms.length > 0 && pitched && !parts.length) {
          // A verandah beside the upper floor under its own light roof.
          const g = 0.5 + 0.0;
          spread(loads, b, lx, ly, w >= d, g, LOAD.roofNoAccess, roof.zone.H);
          applied.G += g * w * d;
          applied.Q += LOAD.roofNoAccess * w * d;
          continue;
        }
        // A sectioned roof: trusses carry a pitched section, and what no section covers is open to the sky.
        const part = parts.length && !over ? partOver(m, i, mid) : undefined;
        if (parts.length && !over && (part ? part.pitched : isTop || outdoor(room))) continue;
        const roofUp = isTop ? (part ? roof.parts[part.no - 1].zone.H : roof.zone.H) : 0;
        const twoWay = ly / lx <= 2;
        const hReq = slabDepth(lx, ly, sdl, isTop ? (m.roof.deck ? LOAD.roofAccess : LOAD.roofNoAccess) : LOAD.floor);
        const g = stair && !isTop ? LOAD.stairDead : (hReq / 1000) * MAT.gamma + sdl;
        const qq = stair && !isTop ? LOAD.stair : isTop ? (m.roof.deck ? LOAD.roofAccess : LOAD.roofNoAccess) : LOAD.floor;
        // Walls of the floor above that stand on the slab rather than on a beam.
        let extra = 0;
        for (const wl of above?.walls ?? []) {
          const u = wallUnder(rs, wl);
          if (u.run) continue;
          const c = { x: (wl.start.x + wl.end.x) / 2, y: (wl.start.y + wl.end.y) / 2 };
          if (c.x > b.x0 && c.x <= b.x1 && c.y > b.y0 && c.y <= b.y1) extra += wallKPa(wl) * wl.height * Math.hypot(wl.end.x - wl.start.x, wl.end.y - wl.start.y);
        }
        const gT = g + extra / (w * d);
        spread(loads, b, lx, ly, w >= d, gT, qq, roofUp);
        applied.G += gT * w * d;
        applied.Q += qq * w * d;
        if (stair && !isTop) continue;
        const nult = 1.4 * gT + 1.6 * qq;
        const dEff = hReq - MAT.cover.slab - 6;
        const ms = twoWay ? beta(ly / lx, 1) * nult * lx * lx : 0.086 * nult * lx * lx;
        const ml = twoWay ? 0.034 * nult * lx * lx : 0;
        slabs[i].push({ room: room.name, mark: `S${i + 1}.${++n}`, box: b, lx: r2(lx), ly: r2(ly), twoWay, n: r2(nult), h: hReq, short: meshText(asFor(ms, 1000, dEff).As, hReq), long: meshText(asFor(ml, 1000, dEff - 10).As, hReq), top: meshText(asFor(twoWay ? beta(ly / lx, 2) * nult * lx * lx : 0.086 * nult * lx * lx, 1000, dEff).As, hReq), topLen: r2(Math.ceil((0.3 * lx) / 0.05) * 0.05), spanH: w <= d, provided: Math.round(lvl.slabThickness * 1000), ok: lvl.slabThickness * 1000 >= hReq - 1 });
      }
    }
    if (isTop && pitched && !parts.length) {
      // Pitched roof: each truss bears on the outermost lines it crosses.
      // The ties between them carry no roof.
      const base0 = beamRuns(m, i).map((b) => rs.find((r) => r.h === b.h && Math.abs(r.c - b.c) < EPS && r.a <= b.a + EPS && r.b >= b.b - EPS) ?? b).filter((r) => rs.includes(r));
      for (const t of roof.trusses) {
        const s = roof.alongX ? t.a.x : t.a.y;
        const half = roofSpacing(m) / 2;
        const bear = base0.filter((r) => r.h === roof.alongX && s > r.a - 0.15 && s < r.b + 0.15).map((r) => r).sort((p, w) => p.c - w.c);
        const ends = bear.length ? [bear[0], bear[bear.length - 1]] : [];
        for (const r of ends) {
          const a = Math.max(r.a, s - half);
          const b = Math.min(r.b, s + half);
          const l = Math.max(0.05, b - a);
          L(r.id).udl.push({ a, b, g: t.dead / l, q: t.imposed / l, u: t.uplift / l });
          applied.G += t.dead;
          applied.Q += t.imposed;
        }
      }
    }
    // Sections: each truss bears on the beams nearest its two ends.
    for (const pl of roof.parts.filter((p) => p.part?.pitched && p.part.level === i)) {
      const { alongX, no, wall } = pl.part!;
      const [s0, s1] = alongX ? [wall.x0, wall.x1] : [wall.y0, wall.y1];
      let far = 0;
      let lost = 0;
      for (const t of pl.trusses) {
        const s = alongX ? t.a.x : t.a.y;
        const half = pl.spacing! / 2;
        const under = rs.filter((r) => r.h === alongX && s > r.a - 0.15 && s < r.b + 0.15);
        for (const p of [t.a, t.b]) {
          const c = alongX ? p.y : p.x;
          const r = [...under].sort((q, w) => Math.abs(q.c - c) - Math.abs(w.c - c))[0];
          if (!r) {
            lost++;
            continue;
          }
          if (Math.abs(r.c - c) > 0.6) far++;
          const a = Math.max(r.a, s0, s - half);
          const b = Math.min(r.b, s1, s + half);
          const l = Math.max(0.05, b - a);
          L(r.id).udl.push({ a, b, g: t.dead / l, q: t.imposed / l, u: t.uplift / l });
          applied.G += t.dead;
          applied.Q += t.imposed;
        }
      }
      if (lost) issues.push({ text: `Roof section ${no}: ${lost} truss end${lost > 1 ? 's have' : ' has'} no beam to bear on`, ref: 'BS 8110', severity: 'fail' });
      else if (far) issues.push({ text: `Roof section ${no}: ${far} truss end${far > 1 ? 's are' : ' is'} more than 600 mm from a beam; add a beam or wall under the end`, ref: 'BS 8110', severity: 'review' });
    }
    // Parapet or roof edge, and the walls of the floor above on their beams.
    for (const wl of above?.walls ?? []) {
      const u = wallUnder(rs, wl);
      if (!u.run) {
        // Over no panel at all (beyond the rooms): to the nearest run.
        const c = { x: (wl.start.x + wl.end.x) / 2, y: (wl.start.y + wl.end.y) / 2 };
        const inPanel = lvl.rooms.some((r) => { const b = boxOf(r); return c.x > b.x0 && c.x <= b.x1 && c.y > b.y0 && c.y <= b.y1; });
        if (!inPanel && rs.length) {
          const G = wallKPa(wl) * wl.height * Math.hypot(wl.end.x - wl.start.x, wl.end.y - wl.start.y);
          const near = [...rs].sort((p, w) => Math.abs((p.h ? c.y : c.x) - p.c) - Math.abs((w.h ? c.y : c.x) - w.c))[0];
          L(near.id).pts.push({ t: Math.min(near.b, Math.max(near.a, near.h ? c.x : c.y)), g: G, q: 0, u: 0 });
          applied.G += G;
          issues.push({ text: `${above!.name}: a wall near (${c.x.toFixed(1)}, ${c.y.toFixed(1)}) has no floor or beam under it`, ref: 'BS 8110', severity: 'review' });
        }
        continue;
      }
      const g = wallKPa(wl) * wl.height;
      L(u.run.id).udl.push({ a: u.a, b: u.b, g, q: 0, u: 0 });
      applied.G += g * (u.b - u.a);
    }
    if (isTop && !pitched && m.roof.parapetHeight > 0.2)
      for (const r of rs.filter((x) => x.ext)) {
        const g = m.roof.deck ? 0.8 : m.roof.parapetHeight * 2.6;
        L(r.id).udl.push({ a: r.a, b: r.b, g, q: 0, u: 0 });
        applied.G += g * (r.b - r.a);
      }
    // Columns above with no column under them: a point load on the beam below.
    for (const c of carry) {
      const r = rs.find((x) => onRun(x, c.p, 0.35));
      if (r) L(r.id).pts.push({ t: pos(r, c.p), ...c.gq });
      else {
        const near = [...lvl.columns].sort((p, w) => Math.hypot(p.position.x - c.p.x, p.position.y - c.p.y) - Math.hypot(w.position.x - c.p.x, w.position.y - c.p.y))[0];
        if (near) {
          const z = load(i, near);
          z.g += c.gq.g;
          z.q += c.gq.q;
        }
      }
    }
    if (carry.length) issues.push({ text: `${above!.name}: ${carry.length} column${carry.length > 1 ? 's have' : ' has'} no column under ${carry.length > 1 ? 'them' : 'it'} (${lvl.name}); regenerate the structure or add columns`, ref: 'BS 8110 2.2.2.2', severity: 'fail' });

    if (!lvl.columns.length) issues.push({ text: `${lvl.name} has no columns`, ref: 'BS 8110', severity: 'fail' });
    beams[i] = solve(loads, lvl.columns, (c) => load(i, c), isTop && pitched ? 'RB' : isTop ? 'RF' : `B${i + 1}.`, (r) => (slabAbove(m, i) ? 400 : r.ext ? 300 : 250), () => 0.2, isTop);

    // Column self weight, then down to the next floor.
    carry = [];
    for (const c of lvl.columns) {
      const z = load(i, c);
      const self = Math.max(0.06, c.width * c.depth) * lvl.floorToFloorHeight * MAT.gamma;
      z.g += self;
      applied.G += self;
      if (i === 0) continue;
      const under = m.levels[i - 1].columns.find((k) => Math.hypot(k.position.x - c.position.x, k.position.y - c.position.y) < 0.35);
      if (under) {
        const t = load(i - 1, under);
        t.g += z.g;
        t.q += z.q;
        t.u += z.u;
      } else carry.push({ p: c.position, gq: { ...z } });
    }
  }

  // Ground beams carry the ground-floor walls to the footings.
  const g0 = m.levels[0];
  const gr = groundRuns(m);
  const gl: RunLoad[] = gr.map((run) => ({ run, udl: [], pts: [] }));
  for (const w of g0.walls) {
    const u = wallUnder(gr, w);
    if (!u.run) continue;
    const g = wallKPa(w) * (w.height + 0.3);
    gl.find((x) => x.run.id === u.run!.id)!.udl.push({ a: u.a, b: u.b, g, q: 0, u: 0 });
    applied.G += g * (u.b - u.a);
  }
  const footLoad = new Map<string, GQ>(g0.columns.map((c) => [c.id, { ...load(0, c) }]));
  const groundBeams = solve(gl, g0.columns, (c) => footLoad.get(c.id)!, 'GB', () => 400, () => 0.2, false);

  // Group beams into schedule types.
  const typeName = new Map<string, string>();
  const typed = (list: BeamSpan[], prefix: string) => {
    // One section per run (constant depth along a beam line).
    const byRun = new Map<string, number>();
    for (const b of list) byRun.set(b.run, Math.max(byRun.get(b.run) ?? 0, b.depth));
    for (const b of list) {
      const dep = byRun.get(b.run)!;
      if (dep > b.depth) Object.assign(b, designBeam(b.span, b.sag, b.hog, b.shear, b.width * 1000, dep * 1000, true));
      const k = `${prefix}|${b.width}|${b.depth}|${b.bottom}|${b.top}|${b.links}`;
      if (!typeName.has(k)) typeName.set(k, `${prefix}${[...typeName.keys()].filter((x) => x.startsWith(`${prefix}|`)).length + 1}`);
      b.type = typeName.get(k)!;
    }
  };
  beams.forEach((b, i) => typed(b, i === m.levels.length - 1 ? 'RB' : `B${i + 1}-`));
  typed(groundBeams, 'GB');

  // Columns: unbraced, biaxial, with slenderness (BS 8110 3.8; see rc.ts).
  const columns: ColumnDesign[] = [];
  m.levels.forEach((lvl, i) => {
    const h = lvl.floorToFloorHeight;
    const midZ = lvl.elevation + h / 2;
    const Vx = CF * q * face(true, midZ);
    const Vy = CF * q * face(false, midZ);
    // Storey shear shared by stiffness in each direction.
    const I = (c: StructuralColumn, x: boolean) => (x ? c.depth * Math.pow(c.width, 3) : c.width * Math.pow(c.depth, 3));
    const sx = lvl.columns.reduce((t, c) => t + I(c, true), 0) || 1;
    const sy = lvl.columns.reduce((t, c) => t + I(c, false), 0) || 1;
    const roofStorey = i === m.levels.length - 1;
    for (const c of lvl.columns) {
      const z = load(i, c);
      const b = colMoment.get(c.id) ?? { x: 0, y: 0 };
      // Moments from the beams: shared above and below except at the top storey.
      const fx = b.x * (roofStorey ? 1 : 0.5);
      const fy = b.y * (roofStorey ? 1 : 0.5);
      const wx = ((Vx * I(c, true)) / sx) * (h / 2);
      const wy = ((Vy * I(c, false)) / sy) * (h / 2);
      const N1 = 1.4 * z.g + 1.6 * z.q;
      const cases: ColumnCase[] = [
        { name: '1.4G+1.6Q', N: N1, Mx: fx, My: fy },
        { name: '1.2(G+Q+Wx)', N: 1.2 * (z.g + z.q), Mx: 0.8 * fx + 1.2 * wx, My: 0.8 * fy },
        { name: '1.2(G+Q+Wy)', N: 1.2 * (z.g + z.q), Mx: 0.8 * fx, My: 0.8 * fy + 1.2 * wy },
        { name: '1.0G+1.4Wx', N: z.g, Mx: 0.6 * fx + 1.4 * wx, My: 0.6 * fy },
        { name: '1.0G+1.4Wy', N: z.g, Mx: 0.6 * fx, My: 0.6 * fy + 1.4 * wy },
      ];
      const lo = Math.max(2, h - 0.4);
      // The section drawn first; then deeper blades the same way round; then thicker ones.
      const along = c.width >= c.depth ? 'x' : 'y';
      const bMin = Math.max(200, Math.round(Math.min(c.width, c.depth) * 1000));
      const hNow = Math.max(300, Math.round(Math.max(c.width, c.depth) * 1000));
      const tries: [number, number][] = [];
      for (const t of [bMin, 250, 300, 350, 400]) if (t >= bMin) for (const l of [hNow, 300, 350, 400, 450, 500, 550, 600, 700, 800]) if (l >= t && l >= hNow) tries.push([t, l]);
      let best: { sec: ColumnSection; r: ReturnType<typeof checkColumn>; t: number; l: number } | null = null;
      for (const [t, l] of tries) {
        for (const o of barOptions(t, l)) {
          const sec: ColumnSection = { bx: along === 'x' ? l : t, by: along === 'x' ? t : l, n: o.n, dia: o.dia };
          const r = checkColumn(sec, lo, cases);
          if (r.ok) {
            best = { sec, r, t, l };
            break;
          }
        }
        if (best) break;
      }
      const fb = best ?? (() => { const sec: ColumnSection = { bx: 400, by: 800, n: 16, dia: 25 }; return { sec, r: checkColumn(sec, lo, cases), t: 400, l: 800 }; })();
      columns.push({ label: c.label, level: i, position: c.position, G: r2(z.g), Q: r2(z.q), U: r2(z.u), N: r2(N1), M: r2(fb.r.govern.M), width: fb.sec.bx / 1000, depth: fb.sec.by / 1000, bars: `${fb.sec.n}T${fb.sec.dia}`, links: columnLinks(fb.sec.dia), capacity: r2(fb.r.govern.cap), ok: !!best, govern: fb.r.govern.name, slender: r2(Math.max(fb.r.govern.slenderX, fb.r.govern.slenderY)), use: r2(fb.r.use), modelWidth: c.width, modelDepth: c.depth });
      if (!best) issues.push({ text: `${lvl.name} ${c.label}: ${Math.round(N1)} kN is beyond a 400 × 800 column; add columns`, ref: 'BS 8110 3.8', severity: 'fail' });
    }
  });
  // A column never gets smaller on the way down.
  for (const c of columns.sort((a, b) => b.level - a.level)) {
    for (const k of columns) if (k.level > c.level && k.label === c.label) {
      c.width = Math.max(c.width, k.width);
      c.depth = Math.max(c.depth, k.depth);
    }
  }
  columns.sort((a, b) => a.level - b.level);

  // Footings.
  const footings: Footing[] = [];
  const plot = m.site?.plot;
  for (const c of g0.columns) {
    const z = footLoad.get(c.id)!;
    footings.push(padFor([c], z, c.position, bearing, columns.find((k) => k.level === 0 && k.label === c.label)));
  }
  // Pads that touch become one combined pad under the load centroid.
  for (let guard = 0; guard < 40; guard++) {
    let pair: [number, number] | null = null;
    for (let a = 0; a < footings.length && !pair; a++)
      for (let b = a + 1; b < footings.length; b++) {
        const A = footings[a];
        const B = footings[b];
        if (Math.abs(A.center.x - B.center.x) < (A.w + B.w) / 2 + 0.1 && Math.abs(A.center.y - B.center.y) < (A.d + B.d) / 2 + 0.1) {
          pair = [a, b];
          break;
        }
      }
    if (!pair) break;
    const ids = [...footings[pair[0]].columns, ...footings[pair[1]].columns];
    const cols = g0.columns.filter((c) => ids.includes(c.label));
    const z = zero();
    let cx = 0;
    let cy = 0;
    for (const c of cols) {
      const l = footLoad.get(c.id)!;
      const N = l.g + l.q;
      z.g += l.g;
      z.q += l.q;
      z.u += l.u;
      cx += c.position.x * N;
      cy += c.position.y * N;
    }
    const N = z.g + z.q || 1;
    footings.splice(pair[1], 1);
    footings.splice(pair[0], 1);
    footings.push(padFor(cols, z, { x: r2(cx / N), y: r2(cy / N) }, bearing, undefined));
  }
  // A pad that would lift (1.4W uplift against 1.0G with its own weight and the soil over it, BS
  // 6399-2) is enlarged until it holds down, up to 2.0 m; beyond that the check below fails it.
  const holdDown = (f: Footing) => f.G + f.w * f.d * (f.t * MAT.gamma + Math.max(0, depth - f.t) * 16);
  for (const f of footings) {
    if (f.columns.length > 1) continue;
    while (1.4 * f.U > holdDown(f) && f.w < 2.0 - 1e-6) {
      f.w = Math.round((f.w + 0.1) * 10) / 10;
      f.d = f.w;
    }
  }
  footings.sort((p, w) => (Math.abs(p.center.y - w.center.y) > 0.3 ? p.center.y - w.center.y : p.center.x - w.center.x));
  const ft = new Map<string, string>();
  const sizes = [...footings].sort((p, w) => p.w * p.d - w.w * w.d);
  for (const f of sizes) {
    const k = `${f.w}|${f.d}|${f.t}|${f.mesh}`;
    if (!ft.has(k)) ft.set(k, `${f.columns.length > 1 ? 'CF' : 'F'}${[...ft.values()].filter((v2) => v2.startsWith(f.columns.length > 1 ? 'CF' : 'F')).length + 1}`);
    f.type = ft.get(k)!;
  }
  for (const f of footings) {
    f.mark = f.type;
    if (plot) {
      const over = f.center.x - f.w / 2 < plot.x - 0.01 || f.center.x + f.w / 2 > plot.x + plot.w + 0.01 || f.center.y - f.d / 2 < plot.y - 0.01 || f.center.y + f.d / 2 > plot.y + plot.d + 0.01;
      if (over) {
        f.eccentric = true;
        f.note = 'Pad crosses the plot line: make it eccentric with a strap beam to the next pad';
        issues.push({ text: `Footing ${f.type} at ${f.columns.join(', ')} crosses the plot boundary: eccentric pad with strap beam needed`, ref: 'BS 8004', severity: 'review' });
      }
    }
    // 1.0G against 1.4W uplift.
    const self = f.w * f.d * (f.t * MAT.gamma + Math.max(0, depth - f.t) * 16);
    if (1.4 * f.U > f.G + self) {
      f.note = 'Wind uplift exceeds the dead load: deepen or enlarge';
      f.ok = false;
      issues.push({ text: `Footing ${f.type} at ${f.columns.join(', ')}: wind uplift ${(1.4 * f.U).toFixed(0)} kN exceeds dead load ${(f.G + self).toFixed(0)} kN`, ref: 'BS 6399-2', severity: 'fail' });
    }
  }
  // Pads over more than half the building: a raft stiffened by foundation beams instead.
  const padArea = footings.reduce((t, f) => t + f.w * f.d, 0);
  const foot = wallsBox(g0);
  const footArea = Math.max(1, g0.rooms.length ? g0.rooms.reduce((t, r) => { const b = boxOf(r); return t + (b.x1 - b.x0) * (b.y1 - b.y0); }, 0) : (foot.x1 - foot.x0) * (foot.y1 - foot.y0));
  const raft = padArea > 0.5 * footArea || m.siteConditions?.foundation === 'raft' ? (m.siteConditions?.foundation === 'pad' ? null : designRaft(m, g0, foot, footArea, footings, bearing, issues)) : null;
  if (raft) depth = m.siteConditions?.foundationDepth ?? 1.5;
  if (depth > groundwater) issues.push({ text: `Formation ${depth.toFixed(2)} m is below groundwater at ${groundwater.toFixed(2)} m: dewater, or found higher on compacted fill`, ref: 'BS 8004', severity: 'review' });
  if (!m.siteConditions?.bearingKPa) issues.push({ text: `Bearing capacity ${bearing} kN/m² is presumed. Trial pits are required for G+2 and higher, and advised for all`, ref: 'MNBC Approved Document B1 1.4.1; BS 5930', severity: 'review' });
  for (const s of slabs.flat()) if (!s.ok) issues.push({ text: `Slab over ${s.room}: ${s.h} mm needed for a ${s.lx.toFixed(2)} m span, ${s.provided} mm drawn`, ref: 'BS 8110 Table 3.9', severity: 'fail' });

  // The pads are not built under a raft.
  if (raft) for (let i = issues.length - 1; i >= 0; i--) if (/^Footing /.test(issues[i].text)) issues.splice(i, 1);
  const quantities = takeOff(m, { beams, groundBeams, slabs, columns, footings, raft }, depth);
  return { climate, bearing, bearingSource, depth, groundwater, wind, baseShear, roof, beams, groundBeams, slabs, columns, footings, raft, issues, applied: { G: r2(applied.G), Q: r2(applied.Q) }, quantities };
}

/** Panel load onto the four edges: 45° yield-line areas for two-way slabs, the long edges for one-way. */
function spread(loads: { run: BeamRun; udl: Udl[]; pts: Pt[] }[], b: Box, lx: number, ly: number, longH: boolean, g: number, q: number, u: number) {
  const twoWay = ly / lx <= 2;
  const onLong = twoWay ? (lx * (2 * ly - lx)) / 4 / ly : lx / 2; // area per metre of long edge
  const onShort = twoWay ? lx / 4 : 0;
  const edges: { h: boolean; c: number; a: number; b: number; trib: number }[] = [
    { h: true, c: b.y0, a: b.x0, b: b.x1, trib: longH ? onLong : onShort },
    { h: true, c: b.y1, a: b.x0, b: b.x1, trib: longH ? onLong : onShort },
    { h: false, c: b.x0, a: b.y0, b: b.y1, trib: longH ? onShort : onLong },
    { h: false, c: b.x1, a: b.y0, b: b.y1, trib: longH ? onShort : onLong },
  ];
  for (const e of edges) {
    if (!e.trib) continue;
    const l = loads.find((x) => x.run.h === e.h && Math.abs(x.run.c - e.c) < EPS + 0.02 && x.run.a <= e.a + 0.2 && x.run.b >= e.b - 0.2) ?? loads.find((x) => x.run.h === e.h && Math.abs(x.run.c - e.c) < 0.3);
    if (l) l.udl.push({ a: e.a, b: e.b, g: g * e.trib, q: q * e.trib, u: u * e.trib });
  }
}

function padFor(cols: StructuralColumn[], z: GQ, center: Point2D, qa: number, col?: ColumnDesign): Footing {
  const N = z.g + z.q;
  const A = (N * 1.1) / qa;
  let w: number;
  let d: number;
  if (cols.length === 1) {
    w = d = Math.max(0.9, Math.ceil(Math.sqrt(A) * 10 - 1e-6) / 10);
  } else {
    // Long enough to cover the columns with a projection, symmetrical about the load.
    const reachX = Math.max(...cols.map((c) => Math.abs(c.position.x - center.x)));
    const reachY = Math.max(...cols.map((c) => Math.abs(c.position.y - center.y)));
    const alongX = reachX >= reachY;
    const up = (v: number) => Math.ceil(v * 10 - 1e-6) / 10;
    const L = up(2 * Math.max(reachX, reachY) + 0.9);
    const B = Math.max(up(A / L), up(2 * Math.min(reachX, reachY) + 0.8), 0.9);
    w = alongX ? L : B;
    d = alongX ? B : L;
  }
  const Nu = 1.4 * z.g + 1.6 * z.q;
  const p = Nu / (w * d);
  const cw = col?.width ?? 0.23;
  const cant = (Math.max(w, d) - cw) / 2;
  let t = 0.3;
  let mesh = 'T12@150';
  for (; t < 0.9; t += 0.05) {
    const dE = t * 1000 - MAT.cover.footing - 12;
    const cEff = cols.length > 1 ? Math.max(0.5, Math.min(cant, (Math.min(w, d) - cw) / 2 + 0.3)) : cant;
    const Mx = (p * cEff * cEff) / 2;
    const { As, K } = asFor(Mx, 1000, dE, MAT.fcuFound);
    const AsP = Math.max(As, 0.0013 * 1000 * t * 1000);
    const v = (p * Math.max(0, cEff - dE / 1000)) / dE; // one-way shear at d
    const crit = 4 * (cw * 1000 + 3 * dE); // punching at 1.5d
    const inside2 = Math.pow(cw + (3 * dE) / 1000, 2);
    const Vp = (Nu / cols.length - p * Math.min(inside2, w * d)) * 1000;
    const vp = Math.max(0, Vp) / (crit * dE);
    const cap = vc(AsP, 1000, dE, MAT.fcuFound);
    if (K <= 0.156 && v <= cap && vp <= cap) {
      mesh = meshText(AsP, t * 1000).startsWith('T10') ? 'T12@150' : meshText(AsP, t * 1000);
      break;
    }
  }
  return { mark: '', type: '', columns: cols.map((c) => c.label), center, w: r2(w), d: r2(d), t: r2(t), G: r2(z.g), Q: r2(z.q), U: r2(z.u), bearing: r2(N / (w * d) + 8), mesh, ok: true, eccentric: false, note: '' };
}

export const roofSpacing = (m: BuildingProject) => {
  const s = getRoofStructure(m.roof).spacing;
  return Math.min(2.4, Math.max(0.3, s));
};

/** Roof loads of a roof over the whole top floor. */
function roofLoads(m: BuildingProject, wall: Box, wind: WindPressure, H: number): RoofLoads {
  const oh = m.roof.overhang;
  const eave: Box = { x0: wall.x0 - oh, x1: wall.x1 + oh, y0: wall.y0 - oh, y1: wall.y1 + oh };
  const W = eave.x1 - eave.x0;
  const D = eave.y1 - eave.y0;
  const alongX = W >= D;
  const pitched = m.roof.type !== 'flat';
  const s0 = alongX ? wall.x0 : wall.y0;
  const s1 = alongX ? wall.x1 : wall.y1;
  const t0 = alongX ? wall.y0 : wall.x0;
  const t1 = alongX ? wall.y1 : wall.x1;
  const n = Math.max(2, Math.ceil((s1 - s0) / roofSpacing(m)) + 1);
  const real = (s1 - s0) / (n - 1);
  const lines = !pitched
    ? []
    : Array.from({ length: n }, (_, i): LoadLine => {
        // A hipped end's trusses are shorter; taken as full (safe).
        const trib = i === 0 || i === n - 1 ? real / 2 + oh : real;
        return { s: s0 + real * i, t0, t1, inside: ((t1 - t0) / 2) * trib, outside: oh * trib };
      });
  const one = partLoads(m, { pitched, shape: m.roof.type, pitchDeg: m.roof.pitchDeg, material: m.roof.material, overhang: oh, eave, wall, alongX, area: W * D, H }, wind, lines, s0, s1, 1);
  return { ...one, parts: [one] };
}

/** Roof loads section by section; trusses are numbered straight through. */
function sectionedRoofLoads(m: BuildingProject, parts: RoofPart[], wind: WindPressure): RoofLoads {
  let first = 1;
  const each = parts.map((p): RoofPartLoads => {
    const lines = trussLines(m, p).map((l): LoadLine => {
      const strip = (b: Box) => clipToBox(p.outline, p.alongX ? { ...b, x0: Math.max(b.x0, l.s0), x1: Math.min(b.x1, l.s1) } : { ...b, y0: Math.max(b.y0, l.s0), y1: Math.min(b.y1, l.s1) });
      // Between the walls the truss spans it; what is beyond them is eaves. Verges count with the end truss.
      const across: Box = p.alongX ? { ...p.eave, y0: p.wall.y0, y1: p.wall.y1 } : { ...p.eave, x0: p.wall.x0, x1: p.wall.x1 };
      const inside = polyArea(strip(across));
      return { s: l.s, t0: l.t0, t1: l.t1, inside: inside / 2, outside: Math.max(0, polyArea(strip(p.eave)) - inside) / 2 };
    });
    const s0 = p.alongX ? p.wall.x0 : p.wall.y0;
    const s1 = p.alongX ? p.wall.x1 : p.wall.y1;
    const r = partLoads(m, { ...p, H: p.topZ }, wind, lines, s0, s1, first);
    first += lines.length;
    return { ...r, part: p, spacing: lines.length > 1 ? lines[1].s - lines[0].s : roofSpacing(m) };
  });
  const main = [...each].sort((a, b) => Number(b.pitched) - Number(a.pitched) || b.area - a.area)[0];
  const sum = (f: (p: RoofPartLoads) => number) => r2(each.reduce((t, p) => t + f(p), 0));
  const trusses = each.flatMap((p) => p.trusses);
  return { ...main, trusses, strap: strapFor(trusses), area: sum((p) => p.area), total: { dead: sum((p) => p.total.dead), imposed: sum((p) => p.total.imposed), uplift: sum((p) => p.total.uplift) }, parts: each };
}

/** A truss in plan, with the roof area at each end: over its span, and beyond the wall. */
interface LoadLine {
  s: number;
  t0: number;
  t1: number;
  inside: number;
  outside: number;
}

function strapFor(trusses: TrussLoad[]): string {
  const maxNet = Math.max(0, ...trusses.map((t) => t.net));
  return maxNet <= 0 ? 'Nominal 30×2.5 mm strap' : maxNet <= 4 ? '1 no. 30×2.5 mm 316 stainless strap' : maxNet <= 8 ? '2 no. 30×2.5 mm 316 stainless straps' : maxNet <= 16 ? 'Bolted cleat with 1 no. M12 A4-70 anchor' : maxNet <= 30 ? 'Bolted cleat with 2 no. M12 A4-70 anchors' : 'Engineered holding-down detail';
}

type LoadShape = Pick<RoofPart, 'pitched' | 'shape' | 'pitchDeg' | 'material' | 'overhang' | 'eave' | 'wall' | 'alongX' | 'area'> & { H: number };

function partLoads(m: BuildingProject, p: LoadShape, wind: WindPressure, lines: LoadLine[], s0: number, s1: number, first: number): RoofPartLoads {
  const { pitched, overhang: oh, eave, wall, alongX, area, H } = p;
  const W = eave.x1 - eave.x0;
  const D = eave.y1 - eave.y0;
  const cpe = roofCpe(p.shape, p.pitchDeg);
  const q = wind.q;
  const net = (c: number) => r2(q * (Math.abs(c) + CPI.up));
  const zone = { F: net(cpe.zone.F), G: net(cpe.zone.G), H: net(cpe.zone.H), I: net(cpe.zone.I), J: net(cpe.zone.J) };
  const cos = Math.cos((p.pitchDeg * Math.PI) / 180);
  const cover = ROOF_DEAD[p.material] ?? 0.15;
  // On a sectioned roof the panels lie on the slopes, not on its level slabs.
  const solar = (m.solar?.enabled ?? false) && (pitched || !isSectioned(m)) ? LOAD.solar : 0;
  // On plan: covering and structure along the slope, ceiling flat.
  const dead = pitched ? r2((cover + 0.15 + solar) / cos + 0.25) : r2(LOAD.waterproof + 0.15 * MAT.gamma + LOAD.services + solar);
  const imposed = pitched ? LOAD.roofNoAccess : m.roof.deck ? LOAD.roofAccess : LOAD.roofNoAccess;
  const b = Math.max(W, D);
  const e = Math.min(b, 2 * H);
  const trusses: TrussLoad[] = [];
  const spacing = roofSpacing(m);
  const overhang = r2(q * (Math.abs(cpe.zone.G) + CPE_OVERHANG));
  lines.forEach(({ s, t0, t1, inside, outside }, i) => {
    const inEdge = Math.min(s - s0, s1 - s) < e / 10 + oh;
    const suction = inEdge ? zone.G : Math.max(zone.H, zone.J * 0.2 + zone.H * 0.8);
    const dead1 = dead * inside + (dead - 0.25) * outside;
    const up = suction * inside + overhang * outside;
    const at2 = (t: number): Point2D => (alongX ? { x: s, y: t } : { x: t, y: s });
    trusses.push({ tag: `T${first + i}`, a: at2(t0), b: at2(t1), dead: r2(dead1), imposed: r2(imposed * (inside + outside)), uplift: r2(up), net: r2(Math.max(0, 1.4 * up - dead1)), end: inEdge });
  });
  const strap = strapFor(trusses);
  const st = getRoofStructure(m.roof);
  const pitchSin = st.purlinSpacing;
  const edgeP = zone.F;
  const midP = zone.H;
  const L = spacing;
  // BS 5268 purlin: C16, 50×75, very short-term (K3 = 1.75), load sharing (K8 = 1.1).
  const timber = st.system === 'timber_truss' || st.system === 'timber_rafter';
  const capacity = timber ? r2(((50 * 75 * 75) / 6) * 5.3 * 1.75 * 1.1 * 1e-6) : null;
  const mom = (p: number, s: number) => r2((p * s * L * L) / 10);
  let spacingEdge = pitchSin;
  if (capacity) while (spacingEdge > 0.3 && mom(edgeP, spacingEdge) > capacity) spacingEdge = r2(spacingEdge - 0.05);
  else spacingEdge = r2(Math.max(0.3, Math.min(pitchSin, pitchSin * Math.min(1, (midP * 1.15) / edgeP))));
  const purlin = {
    spanM: L,
    spacingEdge,
    spacingMid: pitchSin,
    momentEdge: mom(edgeP, spacingEdge),
    momentMid: mom(midP, pitchSin),
    capacity,
    note: capacity ? `50×75 C16 purlin capacity ${capacity} kNm (BS 5268-2, short term)` : 'Cold-formed section: supplier to prove the moment shown',
  };
  return { pitched, wind, cpe, zone, overhang, positive: r2(q * (cpe.positive + Math.abs(CPI.down))), dead, imposed, e: r2(e), eave, wall, alongX, trusses, strap, anchor: 'M12 A4-70 stainless anchors at 1.2 m centres, 600 mm from corners, cast 200 mm into the ring beam', purlin, area: r2(area), total: { dead: r2(dead * area), imposed: r2(imposed * area), uplift: r2(trusses.length ? trusses.reduce((s, t) => s + 2 * t.uplift, 0) : zone.H * area) } };
}

/** A raft under the whole building with foundation beams on the wall lines, as an inverted floor. */
function designRaft(m: BuildingProject, g0: FloorLevel, box: Box, area: number, footings: Footing[], qa: number, issues: StructuralDesign['issues']): Raft {
  const G = footings.reduce((t, f) => t + f.G, 0);
  const Q = footings.reduce((t, f) => t + f.Q, 0);
  const edge = 0.15; // the raft runs out to the outside face of the walls
  const A = area + 2 * edge * (box.x1 - box.x0 + box.y1 - box.y0);
  const up = (1.4 * G + 1.6 * Q) / A;
  const runs = merge([...wallLines(g0), ...roomLines(g0, () => true)]);
  const cols = g0.columns.map((c) => c.position);
  const loads: { run: BeamRun; udl: Udl[]; pts: Pt[] }[] = runs.map((run) => ({ run, udl: [], pts: [] }));
  let t = 0.3;
  const panels: { lx: number; ly: number }[] = [];
  for (const r of g0.rooms) {
    const b = boxOf(r);
    const w = b.x1 - b.x0;
    const d = b.y1 - b.y0;
    const lx = Math.min(w, d);
    const ly = Math.max(w, d);
    if (lx < 0.4) continue;
    spread(loads, b, lx, ly, w >= d, up, 0, 0);
    panels.push({ lx, ly });
  }
  // Panels: hogging at the beams is at the bottom, sagging at mid-panel is at the top. Shear at d from the beam face.
  const design = (t2: number) => {
    const dE = t2 * 1000 - 70;
    const n = Math.max(0, up - MAT.gamma * t2);
    let aT = 0;
    let aB = 0;
    let ok = true;
    for (const { lx, ly } of panels) {
      const k = (i: 1 | 2) => (ly / lx <= 2 ? beta(ly / lx, i) : 0.086) * n * lx * lx;
      const sT = asFor(k(1), 1000, dE, MAT.fcuFound);
      const sB = asFor(k(2), 1000, dE, MAT.fcuFound);
      aT = Math.max(aT, sT.As);
      aB = Math.max(aB, sB.As);
      const v = (n * Math.max(0, 0.5 * lx - 0.15 - dE / 1000)) / dE;
      if (sB.K > 0.1 || v > vc(Math.max(sB.As, 1.3 * t2 * 1000), 1000, dE, MAT.fcuFound)) ok = false;
    }
    return { ok, aT, aB };
  };
  while (t < 0.8 && !design(t).ok) t = r2(t + 0.05);
  const fin = design(t);
  if (!fin.ok) issues.push({ text: 'Raft slab beyond 800 mm: add foundation beams or piles', ref: 'BS 8110 3.5', severity: 'fail' });
  const mat = (As: number) => {
    const need = Math.max(As, 0.0013 * 1000 * t * 1000);
    for (const d of [12, 16, 20, 25]) for (const sp of [200, 150, 125]) if ((barArea(d) * 1000) / sp >= need && (d > 12 || sp <= 150)) return `T${d}@${sp}`;
    return 'T25@100';
  };
  const bottom = mat(fin.aB);
  const top = mat(fin.aT);
  // Foundation beams: upward load between columns, continuous.
  const beams: BeamSpan[] = [];
  let seq = 0;
  for (const l of loads) {
    const sup = supportsOf(l.run, runs, cols);
    for (let k = 0; k + 1 < sup.length; k++) {
      const a = sup[k];
      const z = sup[k + 1];
      const span = z - a;
      if (span < 0.6) continue;
      const W = l.udl.reduce((tot, u) => tot + Math.max(0, Math.min(z, u.b) - Math.max(a, u.a)) * u.g, 0);
      if (W <= 0) continue;
      const single = sup.length === 2;
      const sag = (W * span) / (single ? 8 : 12);
      const hog = (W * span) / (single ? 24 : 10);
      const V = 0.6 * W;
      let best: { b: number; h: number; d: number } | null = null;
      outer: for (const h of [600, 700, 800, 900, 1000, 1100, 1200, 1300].filter((x) => x >= t * 1000 + 200))
        for (const b of [300, 400, 500, 600, 800, 1000]) {
          if (b > h) continue;
          const d = h - MAT.cover.footing - 12 - 25;
          if (asFor(Math.max(sag, hog), b, d, MAT.fcuFound).K <= 0.12 && linkDesign(V, b, d, 0.006 * b * d, MAT.fcuFound, b >= 500 ? 4 : 2).ok) {
            best = { b, h, d };
            break outer;
          }
        }
      const s2 = best ?? { b: 1000, h: 1300, d: 1210 };
      const bars = (M: number) => {
        const need = Math.max(asFor(M, s2.b, s2.d, MAT.fcuFound).As, 0.0013 * s2.b * s2.h);
        for (const dia of [16, 20, 25]) {
          const n = Math.max(2, Math.ceil(need / barArea(dia)));
          if (n <= 2 * Math.floor((s2.b - 120) / (dia + 40) + 1)) return `${n}T${dia}`;
        }
        return `${Math.ceil(need / barArea(25))}T25`;
      };
      // Inverted: sagging (mid-span) steel is at the top, support steel at the bottom.
      beams.push({ mark: `FB${++seq}`, run: l.run.id, h: l.run.h, a: ptOn(l.run, a), b: ptOn(l.run, z), span: r2(span), sag: r2(sag), hog: r2(hog), shear: r2(V), load: r2(W), type: '', width: s2.b / 1000, depth: s2.h / 1000, top: bars(sag), bottom: bars(hog), links: linkDesign(V, s2.b, s2.d, 0.006 * s2.b * s2.d, MAT.fcuFound, s2.b >= 500 ? 4 : 2).text, ok: !!best, note: best ? '' : 'Foundation beam beyond 1000 × 1300', asReq: 0 });
      if (!best) issues.push({ text: `Raft: a foundation beam over ${span.toFixed(1)} m is beyond 1000 × 1300; piles or more columns`, ref: 'BS 8110', severity: 'fail' });
    }
  }
  const names = new Map<string, string>();
  // One size along a line.
  const byRun = new Map<string, { b: number; h: number }>();
  for (const b of beams) byRun.set(b.run, { b: Math.max(byRun.get(b.run)?.b ?? 0, b.width), h: Math.max(byRun.get(b.run)?.h ?? 0, b.depth) });
  for (const b of beams) {
    b.width = byRun.get(b.run)!.b;
    b.depth = byRun.get(b.run)!.h;
    const k = `${b.width}|${b.depth}|${b.top}|${b.bottom}|${b.links}`;
    if (!names.has(k)) names.set(k, `FB${names.size + 1}`);
    b.type = names.get(k)!;
  }
  const bearing = (G + Q) / A + (t * MAT.gamma - 0.5 * 10);
  if (bearing > qa) issues.push({ text: `Raft pressure ${bearing.toFixed(0)} kN/m² exceeds ${qa} kN/m²: improve the ground, deepen, or pile`, ref: 'BS 8004', severity: 'fail' });
  void m;
  return { thickness: r2(t), area: r2(A), box: { x0: box.x0 - edge, x1: box.x1 + edge, y0: box.y0 - edge, y1: box.y1 + edge }, bearing: r2(bearing), up: r2(up), bottom, top, beams, ok: bearing <= qa };
}

/** Concrete, steel by bar size and formwork, by part and floor. */
function takeOff(m: BuildingProject, d: { beams: BeamSpan[][]; groundBeams: BeamSpan[]; slabs: SlabPanel[][]; columns: ColumnDesign[]; footings: Footing[]; raft: Raft | null }, depth: number): Quantity[] {
  const out: Quantity[] = [];
  const mk = (part: string, level: number): Quantity => ({ part, level, concrete: 0, steel: 0, formwork: 0, bars: {} });
  const add = (q: Quantity, mark: string, mm2: number, len: number) => {
    const kg = mm2 * len * 0.00785;
    q.bars[mark] = (q.bars[mark] ?? 0) + kg;
    q.steel += kg;
  };
  const group = (q: Quantity, t: string, len: number) => {
    for (const p of t.split('+')) {
      const k = /(\d+)([TR])(\d+)/.exec(p);
      if (k) add(q, `${k[2]}${k[3]}`, Number(k[1]) * barArea(Number(k[3])), len);
    }
  };
  const tie = (q: Quantity, t: string, perim: number, len: number) => {
    const k = /(\d*)([TR])(\d+)@(\d+)/.exec(t);
    if (k) add(q, `${k[2]}${k[3]}`, (Number(k[1]) || 1) * barArea(Number(k[3])), perim * (Math.ceil(len / (Number(k[4]) / 1000)) + 1));
  };
  const mesh = (q: Quantity, t: string, a: number) => {
    const k = /T(\d+)@(\d+)/.exec(t);
    if (k) add(q, `T${k[1]}`, (barArea(Number(k[1])) * 1000) / Number(k[2]), a);
  };
  const beam = (part: string, level: number, list: BeamSpan[], slab = 0) => {
    const q = mk(part, level);
    for (const b of list) {
      // Below the slab, so the slab's concrete is not counted twice.
      const dep = Math.max(0.05, b.depth - slab);
      q.concrete += b.width * dep * b.span;
      q.formwork += (2 * dep + b.width) * b.span;
      group(q, b.bottom, b.span + 0.6);
      group(q, b.top, b.span * 0.6 + 0.8);
      group(q, '2T12', b.span * 0.5);
      tie(q, b.links, 2 * (b.width + b.depth) - 0.28 + 0.15, b.span);
    }
    if (q.concrete) out.push(q);
  };
  if (d.raft) {
    const r = d.raft;
    const q = mk('Raft slab', -1);
    q.concrete = r.area * r.thickness;
    q.formwork = 2 * (r.box.x1 - r.box.x0 + r.box.y1 - r.box.y0) * r.thickness;
    mesh(q, r.bottom, r.area * 2.1);
    mesh(q, r.top, r.area * 2.1);
    out.push(q);
    beam('Foundation beams', -1, r.beams, r.thickness);
  } else {
    const q = mk('Footings', -1);
    for (const f of d.footings) {
      q.concrete += f.w * f.d * f.t;
      q.formwork += 2 * (f.w + f.d) * f.t;
      mesh(q, f.mesh, 2 * f.w * f.d * 1.15);
    }
    if (q.concrete) out.push(q);
    beam('Ground beams', -1, d.groundBeams);
  }
  const ground = m.levels[0];
  m.levels.forEach((lvl, i) => {
    const stump = mk('Column stumps', -1);
    const q = mk('Columns', i);
    for (const c of d.columns.filter((x) => x.level === i)) {
      const put = (to: Quantity, h: number, lap: number) => {
        to.concrete += c.width * c.depth * h;
        to.formwork += 2 * (c.width + c.depth) * h;
        group(to, c.bars, h + lap);
        tie(to, c.links, 2 * (c.width + c.depth) - 0.32 + 0.15, h);
      };
      put(q, lvl.floorToFloorHeight, 0.8);
      if (i === 0) put(stump, Math.max(0.2, ground.elevation + depth - 0.45), 0.9);
    }
    if (stump.concrete) out.push(stump);
    if (q.concrete) out.push(q);
    const sl = mk('Floor slab', i);
    let thick = 0;
    for (const p of d.slabs[i] ?? []) {
      const a = p.lx * p.ly;
      thick = Math.max(thick, p.h / 1000);
      sl.concrete += (a * p.h) / 1000;
      sl.formwork += a;
      mesh(sl, p.short, a * 1.08);
      mesh(sl, p.long, a * 1.08);
      // Top bars over the supports round the panel, with distribution steel.
      mesh(sl, p.top, 2 * (p.lx + p.ly) * p.topLen);
      mesh(sl, 'T10@300', 2 * (p.lx + p.ly) * p.topLen);
    }
    if (sl.concrete) out.push(sl);
    beam(i === m.levels.length - 1 ? 'Roof beams' : 'Floor beams', i, d.beams[i] ?? [], thick);
    for (const st of lvl.stairs) {
      const s2 = mk('Staircase', i);
      const slope = Math.hypot(st.length, lvl.floorToFloorHeight / (st.shape === 'u_shape' ? 2 : 1));
      const a = slope * st.width;
      s2.concrete += a * 0.15 + st.risers * 0.5 * 0.17 * 0.27 * (st.shape === 'u_shape' ? st.width / 2 : st.width);
      s2.formwork += a * 1.2;
      mesh(s2, 'T10@150', a * 2.2);
      out.push(s2);
    }
  });
  return out.map((q) => ({ ...q, concrete: r2(q.concrete), steel: Math.round(q.steel), formwork: r2(q.formwork), bars: Object.fromEntries(Object.entries(q.bars).map(([k, v]) => [k, Math.round(v)])) }));
}

/** Lay out the columns, design the frame, and write the sizes into the model. */
export function regenerateStructure(m: BuildingProject): BuildingProject {
  // Lay out, turn each blade into its wall, design, then settle sizes (heavier columns are longer blades).
  let laid: BuildingProject = { ...m, levels: turnBlades(m, layoutColumns(m)) };
  let d = structuralDesign(laid);
  for (let pass = 0; pass < 2; pass++) {
    laid = { ...laid, levels: turnBlades(laid, laid.levels.map((lvl, i) => ({ ...lvl, columns: lvl.columns.map((c) => { const k = d.columns.find((x) => x.level === i && x.label === c.label); return k ? { ...c, width: k.width, depth: k.depth } : c; }) }))) };
    d = structuralDesign(laid);
  }
  // One slab thickness drawn for the building, with the walls under it cut to suit.
  const slab = Math.max(0, ...d.slabs.flat().map((s) => s.h)) / 1000;
  const levels = laid.levels.map((lvl, i) => ({
    ...lvl,
    slabThickness: slab > 0 ? slab : lvl.slabThickness,
    walls: slab > 0 && Math.abs(slab - lvl.slabThickness) > 0.001 ? lvl.walls.map((w) => (Math.abs(w.height - (lvl.floorToFloorHeight - lvl.slabThickness)) < 0.03 ? { ...w, height: r2(lvl.floorToFloorHeight - slab) } : w)) : lvl.walls,
    columns: lvl.columns.map((c) => {
      const k = d.columns.find((x) => x.level === i && x.label === c.label);
      const f = i === 0 && !d.raft ? d.footings.find((x) => x.columns.includes(c.label)) : undefined;
      return { ...c, width: k?.width ?? c.width, depth: k?.depth ?? c.depth, rebarSpec: k ? `${k.bars} + ${k.links}` : c.rebarSpec, footingSize: f ? Math.max(f.columns.length === 1 ? f.w : 1, 0.6) : c.footingSize };
    }),
  }));
  return { ...laid, levels, grid: columnGrid(levels[0].columns, levels[0]) };
}

/**
 * Turn each column so its long side lies in its wall: 200 wide blades, kept behind the wall's
 * outside face at corners and clear of openings on every floor.
 */
function turnBlades(m: BuildingProject, levels: FloorLevel[]): FloorLevel[] {
  const base = levels[0].columns;
  const runs = groundRuns({ ...m, levels });
  let nx = 0;
  let ny = 0;
  const turn = new Map<string, { along: 'x' | 'y'; at: Point2D }>();
  for (const c of base) {
    const at0 = { ...c.position };
    const l = Math.max(...levels.flatMap((lv) => lv.columns.filter((k) => k.label === c.label).map((k) => Math.max(k.width, k.depth))));
    let best: { along: 'x' | 'y'; at: Point2D; score: number } | null = null;
    for (const along of ['x', 'y'] as const) {
      const h = along === 'x';
      const run = runs.find((r) => r.h === h && onRun(r, at0, 0.25));
      for (const shift of [0, 1, -1]) {
        // At a wall's end the blade starts at the outside face of the corner.
        const s = (shift * (l - 0.2)) / 2;
        const at2 = h ? { x: r2(at0.x + s), y: at0.y } : { x: at0.x, y: r2(at0.y + s) };
        let score = 0;
        if (!run) score -= 4;
        else {
          const t = h ? at2.x : at2.y;
          if (t - l / 2 < run.a - 0.12 || t + l / 2 > run.b + 0.12) score -= 3;
        }
        score -= Math.abs(shift) * 0.4;
        for (const lv of levels)
          for (const o of lv.openings) {
            const w = lv.walls.find((x) => x.id === o.wallId);
            if (!w) continue;
            const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1;
            const ux = (w.end.x - w.start.x) / L;
            const uy = (w.end.y - w.start.y) / L;
            const ss = (at2.x - w.start.x) * ux + (at2.y - w.start.y) * uy;
            const off = Math.abs((at2.x - w.start.x) * uy - (at2.y - w.start.y) * ux);
            const alongWall = Math.abs(ux) > 0.5 === h;
            const halfA = alongWall ? l / 2 : 0.1;
            const halfB = alongWall ? 0.1 : l / 2;
            if (off < w.thickness / 2 + halfB - 0.02 && Math.abs(ss - o.offset * L) < o.width / 2 + halfA - 0.01) score -= 2.5;
          }
        // Stiffness both ways: prefer the direction with fewer blades, a little.
        score += (along === 'x' ? ny - nx : nx - ny) * 0.04;
        if (!best || score > best.score + 1e-9) best = { along, at: at2, score };
      }
    }
    turn.set(c.label, { along: best!.along, at: best!.at });
    if (best!.along === 'x') nx++;
    else ny++;
  }
  return levels.map((lv) => ({
    ...lv,
    columns: lv.columns.map((c) => {
      const t = turn.get(c.label);
      if (!t) return c;
      const l = Math.max(c.width, c.depth);
      const b = Math.min(c.width, c.depth);
      return { ...c, position: { ...t.at }, width: t.along === 'x' ? l : b, depth: t.along === 'x' ? b : l };
    }),
  }));
}

/** Grid lines through the ground-floor columns. */
export function columnGrid(cols: StructuralColumn[], lvl?: FloorLevel) {
  // Grid lines run on the wall lines the columns stand in.
  const lines = lvl ? wallLines(lvl) : [];
  const snap = (v: number, x: boolean, o: number) => lines.filter((l) => l.h !== x && o > l.a - 0.3 && o < l.b + 0.3).map((l) => l.c).sort((a, b) => Math.abs(a - v) - Math.abs(b - v)).find((k) => Math.abs(k - v) < 0.3) ?? v;
  const axis = (vals: number[]) => {
    const out: number[] = [];
    for (const v of [...vals].sort((a, b) => a - b)) if (!out.length || v - out[out.length - 1] > 0.2) out.push(v);
    return out;
  };
  const xs = axis(cols.map((c) => snap(c.position.x, true, c.position.y)));
  const ys = axis(cols.map((c) => snap(c.position.y, false, c.position.x)));
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return { xAxes: xs.map((coord, i) => ({ label: L[i % L.length] + (i >= L.length ? '1' : ''), coord: r2(coord) })), yAxes: ys.map((coord, i) => ({ label: String(i + 1), coord: r2(coord) })) };
}
