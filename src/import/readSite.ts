/**
 * The site plan read by measurement: true north from the north arrow, the plot from the boundary
 * lines round the building's footprint, and the roads and neighbours from what is written beside
 * them. The site sheet is put into plan metres by the ground floor's own reading (same drawing,
 * same orientation) and lined up on the footprint, so the plot sits round the building as drawn.
 */
import type { PlotSide, SiteConfig } from '../model/types';
import type { VectorSheet, XY } from './vectors';

export interface MeasuredSite {
  /** Clockwise angle from plan up to true north (degrees), from the drawing's north arrow. */
  northDeg?: number;
  plot?: { x: number; y: number; w: number; d: number };
  roundedCorner?: SiteConfig['roundedCorner'];
  roads: NonNullable<SiteConfig['roads']>;
  neighbours: NonNullable<SiteConfig['neighbours']>;
  notes: string[];
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const FT = 0.3048;

/** The north arrow on a sheet: the direction (sheet axes, y up) its tip points, or null. */
export function northOnSheet(sheet: VectorSheet): XY | null {
  const marks = sheet.texts.filter((t) => /^(N|NORTH)$/i.test(t.s.trim()));
  let best: { d: XY; score: number } | null = null;
  for (const t of marks) {
    // The letter's middle, from its insertion point.
    const a = (t.rot * Math.PI) / 180;
    const w = t.h * 0.7 * t.s.trim().length;
    const tx = t.x + (Math.cos(a) * w) / 2 - (Math.sin(a) * t.h) / 2;
    const ty = t.y + (Math.sin(a) * w) / 2 + (Math.cos(a) * t.h) / 2;
    for (const p of sheet.paths) {
      // A circle: closed, many points, about as wide as high, with the letter just outside or inside it.
      if (p.pts.length < 12) continue;
      const xs = p.pts.map((q) => q[0]);
      const ys = p.pts.map((q) => q[1]);
      const bw = Math.max(...xs) - Math.min(...xs);
      const bh = Math.max(...ys) - Math.min(...ys);
      if (!bw || Math.abs(bw - bh) > 0.15 * bw) continue;
      const first = p.pts[0];
      const last = p.pts[p.pts.length - 1];
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 0.05 * bw) continue;
      const r = bw / 2;
      const cx = Math.min(...xs) + r;
      const cy = Math.min(...ys) + r;
      const dt = Math.hypot(tx - cx, ty - cy);
      if (dt > 4 * r || r < t.h * 0.5 || r > t.h * 12) continue;
      // The arrow's tip: the point inside the circle farthest from its centre, on the letter's side.
      let tip: XY | null = null;
      let far = 0;
      for (const q of sheet.paths) {
        if (q === p) continue;
        if (!q.pts.every(([x, y]) => Math.hypot(x - cx, y - cy) <= r * 1.25)) continue;
        for (const [x, y] of q.pts) {
          const d = Math.hypot(x - cx, y - cy);
          const cos = dt ? ((x - cx) * (tx - cx) + (y - cy) * (ty - cy)) / (d * dt || 1) : 1;
          if (d > far && cos > 0.6) (far = d), (tip = [x - cx, y - cy]);
        }
      }
      const dir: XY = tip && far > r * 0.5 ? tip : [tx - cx, ty - cy];
      const n = Math.hypot(dir[0], dir[1]);
      if (!n) continue;
      const score = dt / r;
      if (!best || score < best.score) best = { d: [dir[0] / n, dir[1] / n], score };
    }
  }
  return best?.d ?? null;
}

/** A clockwise angle from plan up for a sheet direction, given the plan reader's mapping. */
export function sheetDirToNorthDeg(dir: XY, toPlan: (p: XY) => { x: number; y: number }): number {
  const o = toPlan([0, 0]);
  const k = 1000;
  const q = toPlan([dir[0] * k, dir[1] * k]);
  // Plan y runs south, so plan up is (0, −1); clockwise on the plan is towards +x.
  const deg = (Math.atan2(q.x - o.x, -(q.y - o.y)) * 180) / Math.PI;
  return Math.round(((deg + 540) % 360) - 180);
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s-])\S/g, (m) => m.toUpperCase());

/**
 * The site plan sheet, read against the building: `toPlan` is the ground floor's sheet-to-plan
 * mapping (its scale and turn are used, not its position), `building` the building's extent in
 * plan metres (every floor, balconies included).
 */
export function readSite(sheet: VectorSheet, toPlan: (p: XY) => { x: number; y: number }, building: Box): MeasuredSite {
  const notes: string[] = [];
  const out: MeasuredSite = { roads: [], neighbours: [], notes };
  const north = northOnSheet(sheet);
  if (north) out.northDeg = sheetDirToNorthDeg(north, toPlan);

  // The sheet in plan axes (turn and scale of the floor plans), still to be placed.
  const o = toPlan([0, 0]);
  const lin = (p: XY) => {
    const q = toPlan(p);
    return { x: q.x - o.x, y: q.y - o.y };
  };
  const W = building.x1 - building.x0;
  const D = building.y1 - building.y0;
  const boxOf = (pts: { x: number; y: number }[]): Box => ({ x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)) });

  // The footprint: the closed outline nearest the building's size.
  let foot: { box: Box; path: VectorSheet['paths'][number] } | null = null;
  let footErr = Infinity;
  for (const p of sheet.paths) {
    if (p.pts.length < 4) continue;
    const a = p.pts[0];
    const b = p.pts[p.pts.length - 1];
    const q = p.pts.map(lin);
    const bx = boxOf(q);
    const w = bx.x1 - bx.x0;
    const d = bx.y1 - bx.y0;
    if (Math.hypot(lin(a).x - lin(b).x, lin(a).y - lin(b).y) > 0.05 * Math.max(w, d)) continue;
    const err = Math.abs(w - W) + Math.abs(d - D);
    if (Math.abs(w - W) < Math.max(1, 0.12 * W) && Math.abs(d - D) < Math.max(1, 0.12 * D) && err < footErr) (footErr = err), (foot = { box: bx, path: p });
  }
  if (!foot) {
    notes.push('Site plan: the building footprint was not found on it, so the plot was not read.');
    return out;
  }
  const dx = (building.x0 + building.x1) / 2 - (foot.box.x0 + foot.box.x1) / 2;
  const dy = (building.y0 + building.y1) / 2 - (foot.box.y0 + foot.box.y1) / 2;
  const at = (p: XY) => {
    const q = lin(p);
    return { x: q.x + dx, y: q.y + dy };
  };
  const B: Box = { x0: foot.box.x0 + dx, y0: foot.box.y0 + dy, x1: foot.box.x1 + dx, y1: foot.box.y1 + dy };

  // Short strokes, to tell a dimension line (a tick or extension line across each end) from a
  // boundary (which may have its length written beside it too, but runs on into the next side).
  const shorts: { a: { x: number; y: number }; b: { x: number; y: number } }[] = [];
  for (const p of sheet.paths)
    for (let i = 0; i + 1 < p.pts.length; i++) {
      const a = at(p.pts[i]);
      const b = at(p.pts[i + 1]);
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1.5) shorts.push({ a, b });
    }
  const crossedAt = (e: { x: number; y: number }, u: { x: number; y: number }) =>
    shorts.some(({ a, b }) => {
      const sa = (a.x - e.x) * -u.y + (a.y - e.y) * u.x;
      const sb = (b.x - e.x) * -u.y + (b.y - e.y) * u.x;
      const ta = (a.x - e.x) * u.x + (a.y - e.y) * u.y;
      const tb = (b.x - e.x) * u.x + (b.y - e.y) * u.y;
      return sa * sb < 0 && Math.min(Math.abs(sa), Math.abs(sb)) > 0.02 && Math.abs(ta + (tb - ta) * (sa / (sa - sb))) < 0.25;
    });
  const isDim = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    return crossedAt(a, u) && crossedAt(b, u);
  };
  const sameBox = (p: VectorSheet['paths'][number]) => {
    const bx = boxOf(p.pts.map(lin));
    return Math.abs(bx.x0 - foot!.box.x0) < 0.05 && Math.abs(bx.y0 - foot!.box.y0) < 0.05 && Math.abs(bx.x1 - foot!.box.x1) < 0.05 && Math.abs(bx.y1 - foot!.box.y1) < 0.05;
  };

  // Long straight lines along the plan axes round the footprint, nearest on each side.
  type Seg = { a: { x: number; y: number }; b: { x: number; y: number } };
  const segs: Seg[] = [];
  for (const p of sheet.paths) {
    if (p === foot.path || p.kind === 'f' || sameBox(p)) continue;
    for (let i = 0; i + 1 < p.pts.length; i++) {
      const a = at(p.pts[i]);
      const b = at(p.pts[i + 1]);
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 0.5 * Math.min(W, D)) continue;
      const along = Math.abs(b.x - a.x) > Math.abs(b.y - a.y);
      if ((along ? Math.abs(b.y - a.y) : Math.abs(b.x - a.x)) > 0.06 * L) continue;
      if (isDim(a, b)) continue;
      segs.push({ a, b });
    }
  }
  const tol = 0.05;
  const span = (lo: number, hi: number, s0: number, s1: number) => Math.max(0, Math.min(hi, Math.max(s0, s1)) - Math.max(lo, Math.min(s0, s1)));
  const nearest = (side: PlotSide): number | null => {
    let best: number | null = null;
    for (const { a, b } of segs) {
      const horiz = Math.abs(b.x - a.x) > Math.abs(b.y - a.y);
      if ((side === 'N' || side === 'S') !== horiz) continue;
      // It must run along the whole side of the building (a boundary, not a dimension or a detail).
      const cover = horiz ? span(B.x0, B.x1, a.x, b.x) / (B.x1 - B.x0) : span(B.y0, B.y1, a.y, b.y) / (B.y1 - B.y0);
      if (cover < 0.75) continue;
      const v = horiz ? (a.y + b.y) / 2 : (a.x + b.x) / 2;
      const gap = side === 'N' ? B.y0 - v : side === 'S' ? v - B.y1 : side === 'W' ? B.x0 - v : v - B.x1;
      if (gap < -tol || gap > 60) continue;
      if (best == null || gap < (side === 'N' ? B.y0 - best : side === 'S' ? best - B.y1 : side === 'W' ? B.x0 - best : best - B.x1)) best = v;
    }
    return best;
  };
  const n = nearest('N');
  const s = nearest('S');
  const w = nearest('W');
  const e = nearest('E');
  // Never inside the building: a boundary on its face is the face.
  const P = { x0: Math.min(w ?? B.x0, building.x0), y0: Math.min(n ?? B.y0, building.y0), x1: Math.max(e ?? B.x1, building.x1), y1: Math.max(s ?? B.y1, building.y1) };
  const r2 = (v: number) => Math.round(v * 100) / 100;
  out.plot = { x: Math.floor(P.x0 * 100) / 100, y: Math.floor(P.y0 * 100) / 100, w: Math.ceil((P.x1 - Math.floor(P.x0 * 100) / 100) * 100) / 100, d: Math.ceil((P.y1 - Math.floor(P.y0 * 100) / 100) * 100) / 100 };
  const flush = (['N', 'S', 'W', 'E'] as PlotSide[]).filter((_, i) => [n, s, w, e][i] == null);
  if (flush.length) notes.push(`Site plan: no boundary drawn clear of the building on the ${flush.join(', ')} side; the plot is taken to the building's face there.`);

  // A rounded plot corner: a curve joining two boundary lines near a corner.
  for (const p of sheet.paths) {
    if (p.pts.length < 5 || p === foot.path) continue;
    const q = p.pts.map(at);
    const a = q[0];
    const b = q[q.length - 1];
    const R = (Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / 2;
    if (R < 0.5 || R > 12 || Math.abs(Math.abs(b.x - a.x) - Math.abs(b.y - a.y)) > 0.2 * R) continue;
    const corners: [NonNullable<SiteConfig['roundedCorner']>['corner'], number, number][] = [
      ['NW', P.x0, P.y0],
      ['NE', P.x1, P.y0],
      ['SE', P.x1, P.y1],
      ['SW', P.x0, P.y1],
    ];
    for (const [c, cx, cy] of corners) {
      const near = (pt: { x: number; y: number }) => (Math.abs(pt.x - cx) < 0.4 && Math.abs(pt.y - cy) <= R * 1.2) || (Math.abs(pt.y - cy) < 0.4 && Math.abs(pt.x - cx) <= R * 1.2);
      if (near(a) && near(b)) out.roundedCorner = { corner: c, radius: r2(R) };
    }
  }

  // What lies round the plot, from the words on the sheet: the side it is written beyond.
  const sideOf = (p: { x: number; y: number }): PlotSide | null => {
    const out2: [PlotSide, number][] = [
      ['N', P.y0 - p.y],
      ['S', p.y - P.y1],
      ['W', P.x0 - p.x],
      ['E', p.x - P.x1],
    ];
    const [sd, g] = out2.sort((x, y) => y[1] - x[1])[0];
    return g > 0 ? sd : null;
  };
  const width = (txt: string) => {
    const f = /(\d+(?:\.\d+)?)\s*(?:FT|FEET|')/i.exec(txt);
    if (f) return Math.round(Number(f[1]) * FT * 100) / 100;
    const m = /(\d+(?:\.\d+)?)\s*M\b/i.exec(txt);
    return m ? Number(m[1]) : undefined;
  };
  const ROAD = /\b(MAGU|HINGUN|GOALHI|GOLHI|GOLAHI|ROAD|STREET|LANE|AVENUE)\b/i;
  const words = sheet.texts.map((t) => ({ s: t.s.replace(/\s+/g, ' ').trim(), p: at([t.x, t.y]) }));
  for (const t of words) {
    if (!ROAD.test(t.s) || /ROAD LINE|BOUNDARY|FOOTPRINT/i.test(t.s)) continue;
    const sd = sideOf(t.p);
    if (!sd || out.roads.some((r) => r.side === sd)) continue;
    const wd = width(t.s);
    const name = titleCase(t.s.replace(/[-–—]?\s*\d+(?:\.\d+)?\s*(?:FT|FEET|'|M)\b.*$/i, '').replace(/[-–—\s]+$/, ''));
    out.roads.push({ side: sd, width: wd ?? 6, name, assumed: wd == null, basis: 'drawn' });
  }
  // Roads named beyond the next plot (a road past a neighbour) are not on the plot's side.
  for (const t of words) {
    if (ROAD.test(t.s) || /ROAD LINE|BOUNDARY|FOOTPRINT|SCALE|PLAN/i.test(t.s)) continue;
    const open = /OPEN LAND|EMPTY|VACANT/i.test(t.s);
    const house = /EXISTING/i.test(t.s);
    if (!open && !house) continue;
    const ft = /HEIGHT[^0-9]*(\d+(?:\.\d+)?)\s*(?:FT|')/i.exec(t.s);
    const storeyTxt = words.find((u) => /(\d+)\s*STOREY/i.test(u.s) && Math.hypot(u.p.x - t.p.x, u.p.y - t.p.y) < 3);
    const storeys = open ? 0 : Number(/(\d+)\s*STOREY/i.exec(storeyTxt?.s ?? '')?.[1] ?? (ft ? Math.max(1, Math.round((Number(ft[1]) * FT) / 3)) : 1));
    const height = open ? 0 : ft ? Math.round(Number(ft[1]) * FT * 10) / 10 : storeys * 3;
    const sd = sideOf(t.p);
    if (!sd) {
      // Inside the plot: another building on the same land.
      notes.push(`Site plan: ${open ? 'open land' : `an existing ${storeys}-storey building (${height} m)`} stands within the plot ${t.p.y < B.y0 ? 'north' : t.p.y > B.y1 ? 'south' : t.p.x < B.x0 ? 'west' : 'east'} of the new building ("${t.s}").`);
      continue;
    }
    if (out.neighbours.some((x) => x.side === sd) || out.roads.some((r) => r.side === sd)) continue;
    out.neighbours.push({ side: sd, storeys, height, assumed: !ft && !storeyTxt && !open });
  }
  // Other names written just beyond a side (a neighbouring house, or a road whose kind is not written).
  for (const t of words) {
    if (!/^[A-Z][A-Z .'-]{3,}$/.test(t.s) || ROAD.test(t.s) || /LINE|PLAN|SCALE|VILLA|HOUSE|LAND/.test(t.s)) continue;
    const sd = sideOf(t.p);
    if (!sd || out.roads.some((r) => r.side === sd) || out.neighbours.some((x) => x.side === sd)) continue;
    const gap = sd === 'N' ? P.y0 - t.p.y : sd === 'S' ? t.p.y - P.y1 : sd === 'W' ? P.x0 - t.p.x : t.p.x - P.x1;
    const inSpan = sd === 'N' || sd === 'S' ? t.p.x > P.x0 && t.p.x < P.x1 : t.p.y > P.y0 && t.p.y < P.y1;
    if (gap < 4 && inSpan) notes.push(`Site plan: "${t.s}" is written beyond the ${sd} side; not taken as a road or a neighbour, as the sheet does not say which.`);
  }
  if (out.northDeg != null) notes.push(`Site plan: true north ${Math.abs(out.northDeg)}° ${out.northDeg >= 0 ? 'clockwise' : 'anticlockwise'} of plan up, from the north arrow.`);
  notes.push(`Site plan: plot ${out.plot.w} × ${out.plot.d} m${out.roundedCorner ? `, ${out.roundedCorner.corner} corner rounded R${out.roundedCorner.radius} m` : ''}; ${out.roads.length ? out.roads.map((r) => `${r.name || 'road'} on the ${r.side} side (${r.assumed ? 'width not written' : `${r.width} m`})`).join(', ') : 'no road named on it'}.`);
  return out;
}
