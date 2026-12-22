/**
 * Laying solar panels on a pitched roof so every panel lies flat on one slope: at least 400 mm in
 * from ridges, hips, verges and eaves (MCS 012 / BS EN 1991-1-4 edge zones), in straight rows up
 * from the eave, a string at a time. Works from the same slopes the roof is drawn with.
 */
import { getSolarConfig, type BuildingProject, type Point2D } from '../model/types';
import { moduleOf, PV_MODULE } from '../model/pvModule';
import { roofParts, type RoofPart } from './roofParts';

export const SOLAR_EDGE = 0.4;

export interface Slope {
  side: 'north' | 'south' | 'east' | 'west';
  /** Plan outline, eave edge first (counter to nothing in particular, convex). */
  pts: Point2D[];
  /** Plan unit vectors: along the eave, and up the slope. */
  u: Point2D;
  up: Point2D;
  /** Middle of the eave. */
  o: Point2D;
  /** Eave half length, and plan depth to the ridge. */
  half: number;
  depth: number;
  /** Plan half-width at plan distance t from the eave. */
  halfAt: (t: number) => number;
  cos: number;
  tan: number;
  /** Height of the eave, for a roof section that sets its own (otherwise the top floor's). */
  eaveZ?: number;
}

/** A single sloping plane whose outline is a plain rectangle: panels go on it as on a mono-pitch. */
const rectPlane = (p: RoofPart) => p.section.type === 'plane' && p.pitched && Math.abs(p.area - (p.eave.x1 - p.eave.x0) * (p.eave.y1 - p.eave.y0)) < 0.01;

/** A mono-pitch roof section as one slope: its own outline (with overhang), pitch and eave height. */
function sectionSlope(part: RoofPart): Slope {
  const { x0, x1, y0, y1 } = part.eave;
  const a = (part.pitchDeg * Math.PI) / 180;
  const side = ({ S: 'south', N: 'north', E: 'east', W: 'west' } as const)[part.slopeTo ?? 'S'];
  const h = side === 'north' || side === 'south';
  const half = (h ? x1 - x0 : y1 - y0) / 2;
  const depth = h ? y1 - y0 : x1 - x0;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const u = h ? { x: 1, y: 0 } : { x: 0, y: 1 };
  const up = { north: { x: 0, y: 1 }, south: { x: 0, y: -1 }, west: { x: 1, y: 0 }, east: { x: -1, y: 0 } }[side];
  const o = { north: { x: cx, y: y0 }, south: { x: cx, y: y1 }, west: { x: x0, y: cy }, east: { x: x1, y: cy } }[side];
  const P = (q: number, t: number) => ({ x: o.x + u.x * q + up.x * t, y: o.y + u.y * q + up.y * t });
  return { side, u, up, o, half, depth, halfAt: () => half, cos: Math.cos(a), tan: Math.tan(a), eaveZ: part.eaveZ, pts: [P(-half, 0), P(half, 0), P(half, depth), P(-half, depth)] };
}

/**
 * The slopes of a simple pitched roof (hip, gable, mono-pitch), or of a sectioned roof's
 * mono-pitch sections and sloping planes; none for a flat roof.
 */
export function roofSlopes(m: BuildingProject): Slope[] {
  const top = m.levels[m.levels.length - 1];
  if (m.roof.sections?.length) return roofParts(m).filter((p) => p.section.type === 'shed' || rectPlane(p)).map(sectionSlope);
  if (!top || m.roof.type === 'flat') return [];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const w of top.walls) {
    const t = w.thickness / 2;
    x0 = Math.min(x0, w.start.x - t, w.end.x - t);
    x1 = Math.max(x1, w.start.x + t, w.end.x + t);
    y0 = Math.min(y0, w.start.y - t, w.end.y - t);
    y1 = Math.max(y1, w.start.y + t, w.end.y + t);
  }
  if (!Number.isFinite(x0)) return [];
  const oh = m.roof.overhang;
  x0 -= oh;
  y0 -= oh;
  x1 += oh;
  y1 += oh;
  const W = x1 - x0;
  const D = y1 - y0;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const a = (m.roof.pitchDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const tan = Math.tan(a);
  const mk = (side: Slope['side'], depth: number, taper: boolean): Slope => {
    const h = side === 'north' || side === 'south';
    const half = (h ? W : D) / 2;
    const u = h ? { x: 1, y: 0 } : { x: 0, y: 1 };
    const up = { north: { x: 0, y: 1 }, south: { x: 0, y: -1 }, west: { x: 1, y: 0 }, east: { x: -1, y: 0 } }[side];
    const o = { north: { x: cx, y: y0 }, south: { x: cx, y: y1 }, west: { x: x0, y: cy }, east: { x: x1, y: cy } }[side];
    const halfAt = (t: number) => Math.max(0, taper ? half - t : half);
    const P = (s: number, t: number) => ({ x: o.x + u.x * s + up.x * t, y: o.y + u.y * s + up.y * t });
    const top2 = halfAt(depth);
    return { side, u, up, o, half, depth, halfAt, cos, tan, pts: [P(-half, 0), P(half, 0), P(top2, depth), P(-top2, depth)] };
  };
  if (m.roof.type === 'shed') return [mk('south', D, false)];
  const alongX = W >= D;
  const d = Math.min(W, D) / 2;
  if (m.roof.type === 'gable') return alongX ? [mk('north', d, false), mk('south', d, false)] : [mk('west', d, false), mk('east', d, false)];
  return [mk('north', d, true), mk('south', d, true), mk('west', d, true), mk('east', d, true)];
}

export interface FittedPanel {
  x: number;
  y: number;
  /** Size in plan (the length up the slope is foreshortened). */
  width: number;
  depth: number;
  slope: Slope;
  /** Plan distance up the slope from the eave. */
  t: number;
}

interface Row {
  t: number;
  cap: number;
}

/** Rows of panels on one slope, in one orientation. */
function rowsOn(s: Slope, mw: number, mh: number, gap: number): Row[] {
  const rows: Row[] = [];
  const hp = mh * s.cos; // plan size up the slope
  const edge = SOLAR_EDGE;
  for (let t = edge * s.cos; t + hp <= s.depth - edge * s.cos + 1e-6; t += hp + gap * s.cos) {
    // Hip lines run at 45° on plan: 400 mm square to the hip is 400·√2 along the eave.
    const free = 2 * (s.halfAt(t + hp) - (s.halfAt(0) === s.halfAt(0.5) ? edge : edge * Math.SQRT2));
    rows.push({ t, cap: Math.max(0, Math.floor((free + gap) / (mw + gap))) });
  }
  return rows.filter((r) => r.cap > 0);
}

/** Put `count` panels on a slope in as few rows as possible; null when they do not fit. */
function layOn(s: Slope, count: number, w: number, l: number, gap: number, every: number, gapW: number, perRow?: number): FittedPanel[] | null {
  const tries: { n: number[]; rows: Row[]; mw: number; mh: number; score: number }[] = [];
  for (const [mw, mh] of [[w, l], [l, w]]) {
    const rows = rowsOn(s, mw, mh, gap);
    for (let k = 1; k <= rows.length; k++) {
      const use = rows.slice(0, k);
      // Even rows as far as each row's width allows; a string per row when asked.
      const n: number[] = [];
      let left = count;
      for (let i = 0; i < k; i++) {
        const want = Math.min(use[i].cap, perRow ?? Math.ceil(left / (k - i)), left);
        n.push(want);
        left -= want;
      }
      // Top up lower (wider) rows with what is left.
      for (let i = 0; i < k && left > 0; i++) {
        const add = Math.min(use[i].cap - n[i], left);
        n[i] += add;
        left -= add;
      }
      if (left > 0 || n.some((x) => x === 0)) continue;
      const uneven = Math.max(...n) - Math.min(...n);
      tries.push({ n, rows: use, mw, mh, score: k * 1 + uneven * 0.6 + (mw > mh ? 0.5 : 0) + (perRow && n.some((x) => x !== perRow) ? 2 : 0) });
      break;
    }
  }
  if (!tries.length) return null;
  const best = tries.sort((a, b) => a.score - b.score)[0];
  const out: FittedPanel[] = [];
  const hp = best.mh * s.cos;
  const horizontal = s.u.x === 1;
  best.rows.forEach((r, i) => {
    const n = best.n[i];
    const gaps = every ? Math.floor((n - 1) / every) : 0;
    let total = n * best.mw + (n - 1) * gap + gaps * gapW;
    const room = 2 * s.halfAt(r.t + hp);
    const gw = total > room - 2 * SOLAR_EDGE ? 0 : gapW;
    if (!gw) total = n * best.mw + (n - 1) * gap;
    for (let k = 0; k < n; k++) {
      const a = -total / 2 + best.mw / 2 + k * (best.mw + gap) + (every ? Math.floor(k / every) * gw : 0);
      const t = r.t + hp / 2;
      out.push({ x: s.o.x + s.u.x * a + s.up.x * t, y: s.o.y + s.u.y * a + s.up.y * t, width: horizontal ? best.mw : hp, depth: horizontal ? hp : best.mw, slope: s, t });
    }
  });
  return out;
}

/** How many panels a slope takes at most. */
function capacity(s: Slope, w: number, l: number, gap: number) {
  return Math.max(...[[w, l], [l, w]].map(([mw, mh]) => rowsOn(s, mw, mh, gap).reduce((a, r) => a + r.cap, 0)), 0);
}

/**
 * The whole array: on the chosen slope if it fits, else on the slope that takes it, else shared
 * evenly (whole strings together) over opposite or neighbouring slopes. Panels that do not fit
 * anywhere are left off.
 */
export function fitSolar(m: BuildingProject, limit?: number): FittedPanel[] {
  const cfg = getSolarConfig(m);
  const slopes = roofSlopes(m);
  if (!slopes.length) return [];
  const mod = moduleOf(cfg);
  const gap = PV_MODULE.clampGap;
  const every = cfg.serviceGapEvery && cfg.serviceGapEvery > 0 ? Math.round(cfg.serviceGapEvery) : 0;
  const gapW = every ? Math.max(0.3, cfg.serviceGapWidth ?? 0.6) : 0;
  const strings = (cfg.strings ?? 0) > 0 && (cfg.panelsPerString ?? 0) > 0 ? cfg.strings! : 0;
  const per = strings ? cfg.panelsPerString! : 0;
  const count = limit ?? (strings ? strings * per : Math.max(1, cfg.panelCount || 1));
  const lay = (s: Slope, n: number) => layOn(s, n, mod.width, mod.length, gap, every, gapW, per || undefined) ?? layOn(s, n, mod.width, mod.length, gap, 0, 0);
  const caps = new Map(slopes.map((s) => [s, capacity(s, mod.width, mod.length, gap)]));
  const prefer = cfg.roofFace ?? 'south';
  const opposite = { north: 'south', south: 'north', east: 'west', west: 'east' } as const;
  const rank = (s: Slope) => (s.side === prefer ? 0 : s.side === opposite[prefer as keyof typeof opposite] ? 1 : 2);
  const order = [...slopes].sort((a, b) => rank(a) - rank(b) || caps.get(b)! - caps.get(a)!);
  // One slope: the chosen one, else the largest that takes it all.
  for (const s of [order[0], ...[...slopes].sort((a, b) => caps.get(b)! - caps.get(a)!)]) {
    const p = caps.get(s)! >= count ? lay(s, count) : null;
    if (p) return p;
  }
  // Several slopes: even shares, whole strings when they are set.
  for (let k = 2; k <= order.length; k++) {
    const use = order.slice(0, k);
    const shares: number[] = [];
    let left = count;
    use.forEach((s, i) => {
      let want = Math.ceil(left / (k - i));
      if (per) want = Math.min(left, Math.ceil(want / per) * per);
      shares.push(Math.min(want, caps.get(s)!));
      left -= shares[i];
    });
    if (left > 0 || shares.some((n) => n <= 0)) continue;
    const parts = use.map((s, i) => lay(s, shares[i]));
    if (parts.every(Boolean)) return parts.flatMap((p) => p!);
  }
  // Not room for them all: fill what there is.
  const total = slopes.reduce((a, s) => a + caps.get(s)!, 0);
  return total < count && total > 0 && limit === undefined ? order.flatMap((s) => (caps.get(s)! > 0 ? lay(s, caps.get(s)!) ?? [] : [])) : [];
}

/** Is a panel's whole plan rectangle on one slope, clear of its edges by `edge`? */
export function onOneSlope(m: BuildingProject, p: { x: number; y: number; width: number; depth: number }, edge = 0): boolean {
  return roofSlopes(m).some((s) => {
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const dx = p.x + (sx * p.width) / 2 - s.o.x;
      const dy = p.y + (sy * p.depth) / 2 - s.o.y;
      const t = dx * s.up.x + dy * s.up.y;
      const a = Math.abs(dx * s.u.x + dy * s.u.y);
      if (t < edge - 0.03 || t > s.depth - edge + 0.03 || a > s.halfAt(t) - edge + 0.03) return false;
    }
    return true;
  });
}
