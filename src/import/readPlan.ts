/**
 * Read a floor plan sheet by measurement. From the sheet's vectors this finds the structural grid
 * and its dimension figures (which fix the scale exactly), then the walls, columns, doors, windows,
 * stairs and room names, all in metres on the plan (x along grid A→, y down along grid 1→, the
 * origin at the first grid line each way). Nothing is guessed from a picture: what is not drawn as
 * geometry on the sheet is not made up here.
 */
import type { VectorSheet, XY } from './vectors';

export interface MeasuredWall {
  a: { x: number; y: number };
  b: { x: number; y: number };
  thickness: number;
  /** Height written on the sheet for this wall ("2M WALL", "1.2M PARAPET WALL"), metres. */
  height?: number;
}
export interface MeasuredOpening {
  kind: 'door' | 'window' | 'open';
  /** Wall index in `walls`. */
  wall: number;
  /** Centre along the wall, metres from its start. */
  at: number;
  width: number;
  label?: string;
  /** Doors: the jamb the leaf hangs on, and which face of the wall it opens to (+1 = left of start→end). */
  hinge?: 'start' | 'end';
  side?: 1 | -1;
  double?: boolean;
  sliding?: boolean;
}
export interface MeasuredStair {
  x: number;
  y: number;
  w: number;
  d: number;
  risers?: number;
  riser?: number;
  going?: number;
  note?: string;
}
export interface MeasuredRoom {
  name: string;
  polygon: { x: number; y: number }[];
  area: number;
  /** Named on the sheet, or inferred (a toilet from its fittings, a stair from its flight). */
  named: boolean;
  fittings?: ('wc' | 'basin' | 'shower' | 'bed' | 'sink')[];
}
export interface MeasuredPlan {
  /** Millimetres per sheet unit. */
  mmPerUnit: number;
  grid: { x: { label: string; at: number }[]; y: { label: string; at: number }[] };
  walls: MeasuredWall[];
  columns: { x: number; y: number; w: number; d: number }[];
  openings: MeasuredOpening[];
  stairs: MeasuredStair[];
  rooms: MeasuredRoom[];
  /** Labels found on the plan (room names), with where they sit. */
  labels: { text: string; x: number; y: number }[];
  /** Overall dimension figures read (mm), and the checks of the measured plan against them. */
  checks: { what: string; drawn: number; measured: number; ok: boolean }[];
  /** How the sheet maps onto the plan: plan = (R·sheet − origin) · scale. For the reference underlay. */
  sheetToPlan: { rot: number; origin: XY; scale: number };
  /** Map a point on the sheet (its own units) to the plan, as measured here. */
  toPlan: (p: XY) => { x: number; y: number };
  notes: string[];
}

const ROLE = {
  wall: /wall|bearing|brick|block|partition|masonry|a-wall/i,
  grid: /grid|axis|axes/i,
  door: /door/i,
  window: /window|glaz|win\b/i,
  marker: /marker|tag/i,
  stair: /stair/i,
  furniture: /furn|sani|fixture|plumb|equip/i,
  dim: /dim/i,
};
const isRole = (layer: string, r: keyof typeof ROLE) => ROLE[r].test(layer) && !(r !== 'marker' && ROLE.marker.test(layer));

interface Seg {
  a: XY;
  b: XY;
  layer: string;
  lw: number;
  path: number;
}

const median = (v: number[]) => {
  const s = [...v].sort((p, q) => p - q);
  return s.length ? s[s.length >> 1] : NaN;
};

/** Cluster sorted values that lie within `tol` of each other; returns the mean and count of each. */
function cluster(vals: number[], tol: number) {
  const s = [...vals].sort((p, q) => p - q);
  const out: { v: number; n: number }[] = [];
  let sum = 0;
  for (const v of s) {
    const last = out[out.length - 1];
    if (last && v - last.v <= tol) {
      sum += v;
      last.n++;
      last.v = sum / last.n;
    } else {
      out.push({ v, n: 1 });
      sum = v;
    }
  }
  return out;
}

export function readPlan(sheet: VectorSheet): MeasuredPlan {
  const notes: string[] = [];

  // 1. Upright: the commonest text direction reads left to right; y points down the sheet.
  const rc = new Map<number, number>();
  for (const t of sheet.texts) {
    const r = Math.round(t.rot / 90) * 90;
    rc.set(r, (rc.get(r) ?? 0) + 1);
  }
  const rot = [...rc.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 0;
  const ang = (-rot * Math.PI) / 180;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const up = ([x, y]: XY): XY => [x * c - y * s, -(x * s + y * c)];
  const segs: Seg[] = [];
  const paths = sheet.paths.map((p, i) => ({ ...p, up: p.pts.map(up), i }));
  for (const p of paths) for (let i = 1; i < p.up.length; i++) segs.push({ a: p.up[i - 1], b: p.up[i], layer: p.layer, lw: p.lw, path: p.i });
  const texts = sheet.texts.map((t) => {
    const [X, Y] = up([t.x, t.y]);
    return { ...t, X, Y, R: ((Math.round((t.rot - rot) / 90) * 90 + 540) % 360) - 180 };
  });

  // 2. Grid: long straight lines on the grid layers, with their bubble labels.
  const len = (q: { a: XY; b: XY }) => Math.hypot(q.b[0] - q.a[0], q.b[1] - q.a[1]);
  const gridSegs = segs.filter((q) => isRole(q.layer, 'grid'));
  const span = Math.max(sheet.view[2] - sheet.view[0], sheet.view[3] - sheet.view[1]);
  const longV = gridSegs.filter((q) => Math.abs(q.a[0] - q.b[0]) < span * 0.0005 && len(q) > span * 0.003);
  const longH = gridSegs.filter((q) => Math.abs(q.a[1] - q.b[1]) < span * 0.0005 && len(q) > span * 0.003);
  // Bubble labels, by the centre of their text.
  const labelTexts = texts.filter((t) => /^[A-Z]{1,2}$|^\d{1,2}[A-Z]?$/.test(t.s)).map((t) => ({ ...t, X: t.X + (t.s.length * t.h * 0.3), Y: t.Y - t.h * 0.35 }));
  const gridLines = (segsIn: Seg[], key: 0 | 1) => {
    // A dashed axis comes in pieces; a CAD axis is often one solid line across the plan.
    const cl = cluster(
      segsIn.map((q) => q.a[key]),
      span * 0.0012
    ).filter((k) => k.n >= 2 || segsIn.some((q) => Math.abs(q.a[key] - k.v) < span * 0.0012 && len(q) > span * 0.1));
    // A line's label is the bubble text at one of its ends, centred on it.
    return cl
      .map((k) => {
        const mine = segsIn.filter((q) => Math.abs(q.a[key] - k.v) < span * 0.0012);
        const o = (key === 0 ? 1 : 0) as 0 | 1;
        const lo = Math.min(...mine.flatMap((q) => [q.a[o], q.b[o]]));
        const hi = Math.max(...mine.flatMap((q) => [q.a[o], q.b[o]]));
        const cand = labelTexts
          .map((t) => {
            const along = key === 0 ? t.Y : t.X;
            const across = (key === 0 ? t.X : t.Y) - k.v;
            const off = Math.min(Math.abs(along - lo), Math.abs(along - hi));
            return { t, d: Math.abs(across) + off * 0.2, across, off };
          })
          .filter((o) => Math.abs(o.across) < span * 0.009 && o.off < span * 0.03)
          .sort((p, q) => p.d - q.d);
        return { v: k.v, label: cand[0]?.t.s ?? '', extent: hi - lo };
      })
      .filter((g) => g.extent > span * 0.05);
  };
  let gx = gridLines(longV, 0);
  let gy = gridLines(longH, 1);
  // Lines with the same label are the same axis drawn in pieces.
  const dedupe = (g: typeof gx) => g.filter((l, i) => !l.label || g.findIndex((m) => m.label === l.label) === i);
  // One family of labels runs each way (letters one way, numbers the other): a stray figure
  // beside a line (a stair step number) is not its label.
  const letters = (g: typeof gx) => g.filter((l) => /^[A-Z]{1,2}$/.test(l.label)).length;
  const xLetters = letters(gx) >= letters(gy);
  const fam = (want: boolean) => (l: { label: string }) => (want ? /^[A-Z]{1,2}$/ : /^\d{1,2}[A-Z]?$/).test(l.label);
  // A line whose nearest text is of the wrong family: look again for its own label.
  const relabel = (g: typeof gx, key: 0 | 1, want: boolean) =>
    g.map((l) => {
      if (fam(want)(l)) return l;
      const t = labelTexts
        .filter((t) => fam(want)({ label: t.s }) && Math.abs((key === 0 ? t.X : t.Y) - l.v) < span * 0.009)
        .sort((p, q) => Math.abs((key === 0 ? p.X : p.Y) - l.v) - Math.abs((key === 0 ? q.X : q.Y) - l.v))[0];
      return { ...l, label: t?.s ?? '' };
    });
  gx = dedupe(relabel(gx, 0, xLetters).filter(fam(xLetters)));
  gy = dedupe(relabel(gy, 1, !xLetters).filter(fam(!xLetters)));
  // An axis drawn only as its bubble (no line through the plan): a label of the family in the
  // same row as the others. Its place is the short line at the bubble when there is one; the
  // written figures settle it exactly below.
  const bubbles = (g: typeof gx, key: 0 | 1, want: boolean) => {
    if (g.length < 2) return g;
    const mine = g.map((l) => labelTexts.filter((t) => t.s === l.label).sort((p, q) => Math.abs((key === 0 ? p.X : p.Y) - l.v) - Math.abs((key === 0 ? q.X : q.Y) - l.v))[0]).filter(Boolean);
    if (mine.length < 2) return g;
    const row = median(mine.map((t) => (key === 0 ? t.Y : t.X)));
    const h = median(mine.map((t) => t.h));
    const extra = labelTexts.filter((t) => fam(want)({ label: t.s }) && !g.some((l) => l.label === t.s) && Math.abs((key === 0 ? t.Y : t.X) - row) < h * 2);
    const out = g.slice();
    for (const t of extra) {
      let v = key === 0 ? t.X : t.Y;
      const stub = segs
        .filter((q) => Math.abs(q.a[key] - q.b[key]) < 0.05 && Math.abs(q.a[key] - v) < h * 0.8 && len(q) > h * 2)
        .sort((p, q) => Math.abs(p.a[key] - v) - Math.abs(q.a[key] - v))[0];
      if (stub) v = stub.a[key];
      if (out.some((l) => l.label === t.s)) continue;
      out.push({ v, label: t.s, extent: 0 });
    }
    return out.sort((p, q) => p.v - q.v);
  };
  gx = bubbles(gx, 0, xLetters);
  gy = bubbles(gy, 1, !xLetters);

  // 3. Scale from the dimension figures between neighbouring grid lines.
  const figures = texts.filter((t) => /^\d{3,6}$/.test(t.s.replace(/[,\s]/g, '')) && !ROLE.marker.test(t.layer)).map((t) => ({ ...t, val: Number(t.s.replace(/[,\s]/g, '')) }));
  const ratios: number[] = [];
  const chain = (g: typeof gx, key: 'X' | 'Y') => {
    const out: (number | null)[] = [];
    for (let i = 1; i < g.length; i++) {
      const lo = g[i - 1].v;
      const hi = g[i].v;
      const mid = (lo + hi) / 2;
      const gap = hi - lo;
      // A figure written along the chain, centred between the two lines.
      const f = figures
        .filter((t) => (key === 'X' ? t.R === 0 : Math.abs(t.R) === 90) && Math.abs((key === 'X' ? t.X : t.Y) - mid) < gap * 0.35)
        .map((t) => ({ t, r: t.val / gap }))
        .filter((o) => o.r > 0);
      out.push(f.length ? f.map((o) => o.t.val).sort((p, q) => Math.abs(p / gap - median(ratiosOr(f.map((o) => o.r)))) - Math.abs(q / gap - median(ratiosOr(f.map((o) => o.r)))))[0] : null);
      for (const o of f) ratios.push(o.r);
    }
    return out;
  };
  const ratiosOr = (v: number[]) => (v.length ? v : [0]);
  chain(gx, 'X');
  chain(gy, 'Y');
  // The scale most figures agree on (a figure for another line on the same chain disagrees).
  let mmPerUnit = NaN;
  {
    const cands = cluster(ratios, 0.01 * median(ratios)).sort((p, q) => q.n - p.n);
    mmPerUnit = cands[0]?.v ?? NaN;
  }
  if ((!Number.isFinite(mmPerUnit) || mmPerUnit <= 0) && sheet.mmPerUnit) mmPerUnit = sheet.mmPerUnit;
  if (!Number.isFinite(mmPerUnit) || mmPerUnit <= 0) {
    const sc = texts.map((t) => /1\s*:\s*(\d{2,4})/.exec(t.s)).find(Boolean);
    mmPerUnit = sc ? (25.4 / 72) * Number(sc[1]) : 25.4 / 72 * 100;
    notes.push(`No grid with dimension figures was found; the scale is taken from the sheet's "1:${sc?.[1] ?? 100}", so sizes may be off if the sheet was printed to fit.`);
  }

  // Exact grid positions: from the written figures where they match the measured gap within 2 %
  // (5 % for an axis drawn only as its bubble, whose place on the sheet is rough).
  const exact = (g: typeof gx, key: 'X' | 'Y') => {
    const out = [{ label: g[0]?.label ?? '', at: 0, v: g[0]?.v ?? 0 }];
    let at = 0;
    for (let i = 1; i < g.length; i++) {
      const gap = (g[i].v - g[i - 1].v) * mmPerUnit;
      const mid = (g[i].v + g[i - 1].v) / 2;
      const f = figures
        .filter((t) => (key === 'X' ? t.R === 0 : Math.abs(t.R) === 90) && Math.abs((key === 'X' ? t.X : t.Y) - mid) < (g[i].v - g[i - 1].v) * 0.4 && Math.abs(t.val - gap) / gap < (g[i].extent && g[i - 1].extent ? 0.02 : 0.05))
        .sort((p, q) => Math.abs(p.val - gap) - Math.abs(q.val - gap))[0];
      at += f ? f.val : Math.round(gap / 5) * 5;
      out.push({ label: g[i].label, at, v: g[i].v });
    }
    return out;
  };
  const ex = exact(gx, 'X');
  const ey = exact(gy, 'Y');
  if (gx.length < 2 || gy.length < 2) notes.push('The structural grid could not be read on this sheet; positions are measured from the drawing to its scale.');

  // Sheet units → plan metres, piecewise through the grid lines so the plan lands on the written figures.
  const piece = (ax: { at: number; v: number }[], v: number) => {
    if (ax.length < 2) return ((v - (ax[0]?.v ?? 0)) * mmPerUnit) / 1000;
    let i = 1;
    while (i < ax.length - 1 && v > ax[i].v) i++;
    const p = ax[i - 1];
    const q = ax[i];
    return (p.at + ((v - p.v) / (q.v - p.v)) * (q.at - p.at)) / 1000;
  };
  const P = ([X, Y]: XY) => ({ x: piece(ex, X), y: piece(ey, Y) });
  const mm = (u: number) => (u * mmPerUnit) / 1000;

  // 4. Walls and columns from the wall layers: the filled outlines. CAD programs often fill a
  // wall as two triangles; those are joined back into its outline first. Each outline is measured
  // in its own direction, so walls set at an angle keep it.
  type Poly = { pts: XY[]; layer: string };
  const polys: Poly[] = [];
  const tris: Poly[] = [];
  const same = (p: XY, q: XY) => Math.abs(p[0] - q[0]) < 0.02 && Math.abs(p[1] - q[1]) < 0.02;
  for (const p of paths) {
    if (!isRole(p.layer, 'wall') || p.kind === 's') continue;
    const ring = p.up.slice();
    if (ring.length > 2 && same(ring[0], ring[ring.length - 1])) ring.pop();
    if (ring.length === 3) tris.push({ pts: ring, layer: p.layer });
    else if (ring.length >= 4) polys.push({ pts: ring, layer: p.layer });
  }
  const usedTri = new Set<number>();
  for (let i = 0; i < tris.length; i++) {
    if (usedTri.has(i)) continue;
    const A = tris[i].pts;
    let joined = false;
    for (let j = i + 1; j < tris.length && !joined; j++) {
      if (usedTri.has(j)) continue;
      const B = tris[j].pts;
      const shared = A.filter((p) => B.some((q) => same(p, q)));
      if (shared.length !== 2) continue;
      const a1 = A.find((p) => !shared.some((q) => same(p, q)))!;
      const b1 = B.find((p) => !shared.some((q) => same(p, q)))!;
      // Two halves of one rectangle share its diagonal, and the diagonals cross at their middles.
      // (Within a few millimetres: a wall drawn a hair tapered is still one wall.)
      const mid = Math.hypot((a1[0] + b1[0]) / 2 - (shared[0][0] + shared[1][0]) / 2, (a1[1] + b1[1]) / 2 - (shared[0][1] + shared[1][1]) / 2);
      if (mid * mmPerUnit > 6) continue;
      polys.push({ pts: [a1, shared[0], b1, shared[1]], layer: tris[i].layer });
      usedTri.add(i);
      usedTri.add(j);
      joined = true;
    }
    if (!joined) polys.push({ pts: A, layer: tris[i].layer });
  }
  // A piece: a rectangle of wall in direction `dir` (radians): along it from lo to hi, its centre
  // line at c across, t thick, all in sheet units.
  type Piece = { dir: number; c: number; t: number; lo: number; hi: number; joint?: boolean };
  const toF = (th: number) => ([x, y]: XY): XY => [x * Math.cos(th) + y * Math.sin(th), -x * Math.sin(th) + y * Math.cos(th)];
  const fromF = (th: number) => ([u, v]: XY): XY => [u * Math.cos(th) - v * Math.sin(th), u * Math.sin(th) + v * Math.cos(th)];
  const pieces: Piece[] = [];
  const blocks: { at: XY; w: number; d: number; dir: number }[] = [];
  for (const pg of polys) {
    let best = 0;
    let th = 0;
    for (let i = 0; i < pg.pts.length; i++) {
      const p = pg.pts[i];
      const q = pg.pts[(i + 1) % pg.pts.length];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l > best) {
        best = l;
        th = Math.atan2(q[1] - p[1], q[0] - p[0]);
      }
    }
    // Into (-45°, 45°]: the outline's own square axes.
    th = th - Math.round(th / (Math.PI / 2)) * (Math.PI / 2);
    // A tenth of a degree off square is rounding, not a wall set at an angle (half a degree is drawn, and kept).
    if (Math.abs(th) < 0.002) th = 0;
    const local = pg.pts.map(toF(th));
    const xs = local.map((q) => q[0]);
    const ys = local.map((q) => q[1]);
    const box = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    const onBox = local.every((q) => (Math.abs(q[0] - box.x0) < 0.06 || Math.abs(q[0] - box.x1) < 0.06) && (Math.abs(q[1] - box.y0) < 0.06 || Math.abs(q[1] - box.y1) < 0.06));
    let rects = onBox ? [box] : rectilinearPieces(local);
    // Nearly a rectangle (a corner a hair off): take its box.
    if (!rects.length) {
      let area = 0;
      for (let i = 0; i < local.length; i++) {
        const p = local[i];
        const q = local[(i + 1) % local.length];
        area += p[0] * q[1] - q[0] * p[1];
      }
      if (Math.abs(area) / 2 >= (box.x1 - box.x0) * (box.y1 - box.y0) * 0.9) rects = [box];
    }
    for (const r of rects) {
      const w = r.x1 - r.x0;
      const h = r.y1 - r.y0;
      if (mm(Math.min(w, h)) < 0.03) continue;
      const centre = fromF(th)([(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2]);
      // Square-ish solid blocks are columns (or wall stubs; decided against the grid below).
      if (mm(Math.min(w, h)) >= 0.18 && mm(Math.max(w, h)) <= 0.65 && Math.max(w, h) / Math.min(w, h) <= 2.2) {
        blocks.push({ at: centre, w: mm(w), d: mm(h), dir: th });
      }
      if (mm(Math.min(w, h)) > 0.5) continue;
      // A scrap under 300 mm (where walls meet) belongs to both directions, and is no wall by itself.
      const joint = mm(Math.max(w, h)) <= 0.3;
      if (w >= h || joint) pieces.push({ dir: th, c: (r.y0 + r.y1) / 2, t: h, lo: r.x0, hi: r.x1, joint });
      if (w < h || joint) {
        // Along the other axis: express it in the frame turned a right angle.
        const th2 = th + Math.PI / 2;
        const a2 = toF(th2)(fromF(th)([r.x0, r.y0]));
        const b2 = toF(th2)(fromF(th)([r.x1, r.y1]));
        pieces.push({ dir: th2, c: (a2[1] + b2[1]) / 2, t: w, lo: Math.min(a2[0], b2[0]), hi: Math.max(a2[0], b2[0]), joint });
      }
    }
  }
  const near = (v: number, list: number[], tol: number) => list.some((w) => Math.abs(w - v) < tol);
  const gxs = gx.map((g) => g.v);
  const gys = gy.map((g) => g.v);
  const columns: MeasuredPlan['columns'] = [];
  const colTol = 0.35 * (1000 / mmPerUnit);
  const colBlocks = blocks.filter((k) => near(k.at[0], gxs, colTol) && near(k.at[1], gys, colTol));
  for (const k of colBlocks) {
    const at = P(k.at);
    if (!columns.some((c) => Math.hypot(c.x - at.x, c.y - at.y) < 0.05)) columns.push({ x: at.x, y: at.y, w: Math.round(k.w * 100) / 100, d: Math.round(k.d * 100) / 100 });
  }
  // Column blocks are not wall pieces.
  const isCol = (p: Piece) => colBlocks.some((k) => {
    const c = toF(p.dir)(k.at);
    return Math.abs(c[1] - p.c) < 0.02 && Math.abs(c[0] - (p.lo + p.hi) / 2) < 0.02 && Math.abs(mm(p.hi - p.lo) - Math.max(k.w, k.d)) < 0.02;
  });
  const wallPieces = pieces.filter((p) => !isCol(p));

  // Openings drawn on the door and window layers.
  const doorSegs = segs.filter((q) => isRole(q.layer, 'door'));
  const winSegs = segs.filter((q) => isRole(q.layer, 'window'));

  // Wall runs: pieces in one direction on one line, joined across columns and openings.
  const tolC = 0.03 * (1000 / mmPerUnit);
  const walls: MeasuredWall[] = [];
  const openings: MeasuredOpening[] = [];
  const dirs = cluster(
    wallPieces.map((p) => p.dir),
    0.004
  );
  for (const dc of dirs) {
    const th = dc.v;
    const F = toF(th);
    const B = fromF(th);
    // Each piece belongs to the one direction nearest it.
    const mine = wallPieces.filter((p) => dirs.reduce((b, d) => (Math.abs(p.dir - d.v) < Math.abs(p.dir - b.v) ? d : b)) === dc).map((p) => (Math.abs(p.dir - th) < 1e-9 ? p : (() => {
      // Re-express in the cluster's exact direction.
      const a = F(fromF(p.dir)([p.lo, p.c]));
      const b = F(fromF(p.dir)([p.hi, p.c]));
      return { dir: th, c: (a[1] + b[1]) / 2, t: p.t, lo: Math.min(a[0], b[0]), hi: Math.max(a[0], b[0]), joint: p.joint };
    })()));
    const colsHere = colBlocks.map((k) => ({ k, f: F(k.at) }));
    const dSeg = doorSegs.map((q) => [F(q.a), F(q.b)] as [XY, XY]);
    const wSeg = winSegs.map((q) => [F(q.a), F(q.b)] as [XY, XY]);
    const inBox = (q: [XY, XY], x0: number, y0: number, x1: number, y1: number) => q.some(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
    for (const line of cluster(
      mine.map((p) => p.c),
      tolC
    )) {
      const on = mine.filter((p) => Math.abs(p.c - line.v) <= tolC).sort((p, q) => p.lo - q.lo);
      if (!on.length) continue;
      const t = median((on.some((p) => !p.joint) ? on.filter((p) => !p.joint) : on).map((p) => p.t));
      const colAt = (lo: number, hi: number) => colsHere.some(({ k, f }) => Math.abs(f[1] - line.v) < (Math.max(k.w, k.d) * 1000) / mmPerUnit / 2 + tolC && f[0] + ((Math.max(k.w, k.d) * 1000) / mmPerUnit) / 2 >= lo - tolC && f[0] - ((Math.max(k.w, k.d) * 1000) / mmPerUnit) / 2 <= hi + tolC);
      let run: { lo: number; hi: number; real: boolean; gaps: { lo: number; hi: number; kind: MeasuredOpening['kind'] }[] } | null = null;
      const flush = () => {
        if (!run) return;
        if (!run.real) {
          run = null;
          return;
        }
        const L = mm(run.hi - run.lo);
        if (L >= 0.25) {
          const a = P(B([run.lo, line.v]));
          const b = P(B([run.hi, line.v]));
          const idx = walls.push({ a, b, thickness: (Math.round((mm(t) * 1000) / 5) * 5) / 1000 }) - 1;
          for (const g of run.gaps) {
            const ga = P(B([g.lo, line.v]));
            const gb = P(B([g.hi, line.v]));
            const at = Math.hypot((ga.x + gb.x) / 2 - a.x, (ga.y + gb.y) / 2 - a.y);
            openings.push({ kind: g.kind, wall: idx, at, width: Math.round(Math.hypot(gb.x - ga.x, gb.y - ga.y) * 100) / 100 });
          }
        }
        run = null;
      };
      for (const p of on) {
        if (!run) {
          run = { lo: p.lo, hi: p.hi, real: !p.joint, gaps: [] };
          continue;
        }
        const wasReal = run.real;
        run.real = run.real || !p.joint;
        const gap = p.lo - run.hi;
        if (gap <= tolC) {
          run.hi = Math.max(run.hi, p.hi);
          continue;
        }
        // What fills the gap: a column, a door, a window, or nothing (an open passage).
        const half = Math.max(t, (0.2 * 1000) / mmPerUnit);
        const [x0, y0, x1, y1] = [run.hi + 0.01, line.v - half, p.lo - 0.01, line.v + half];
        const gapM = mm(gap);
        // A door or window fills the gap: its lines lie in the wall's own band and cover most of it.
        const band = t * 0.6 + (0.03 * 1000) / mmPerUnit;
        const covers = (list: [XY, XY][]) => {
          let lo = Infinity;
          let hi = -Infinity;
          for (const q of list) {
            if (!q.every(([, y]) => Math.abs(y - line.v) <= band)) continue;
            const a = Math.max(Math.min(q[0][0], q[1][0]), x0 - 0.01);
            const b = Math.min(Math.max(q[0][0], q[1][0]), x1 + 0.01);
            if (b <= a) continue;
            lo = Math.min(lo, a);
            hi = Math.max(hi, b);
          }
          return hi - lo >= (x1 - x0) * 0.6;
        };
        void inBox;
        void y0;
        void y1;
        // Something of the door inside the gap and within the wall's band.
        const touches = (list: [XY, XY][]) => list.some((q) => q.some(([x, y]) => x > x0 && x < x1 && Math.abs(y - line.v) <= band));
        const hasDoor = touches(dSeg) && gapM <= 2.8;
        const hasWin = !hasDoor && (covers(wSeg) || touches(wSeg));
        const col = colAt(run.hi, p.lo);
        if (col && !hasDoor && !hasWin && gapM < 0.7) {
          run.hi = Math.max(run.hi, p.hi);
          continue;
        }
        if ((hasDoor || hasWin) && gapM <= 4.5) {
          run.gaps.push({ lo: run.hi, hi: p.lo, kind: hasDoor ? 'door' : 'window' });
          run.hi = Math.max(run.hi, p.hi);
          continue;
        }
        if (gapM < 0.45) {
          // Too narrow to walk through: a joint in the drawing, not an opening.
          run.hi = Math.max(run.hi, p.hi);
          continue;
        }
        if (gapM <= 1.6 && !col) {
          // A short break with nothing drawn in it: an open doorway.
          run.gaps.push({ lo: run.hi, hi: p.lo, kind: 'open' });
          run.hi = Math.max(run.hi, p.hi);
          continue;
        }
        run.real = wasReal;
        flush();
        run = { lo: p.lo, hi: p.hi, real: !p.joint, gaps: [] };
      }
      flush();
    }
  }

  // Doorways at a wall's end: a wall that stops short of another, with a door drawn in the gap (or
  // a short clear gap), runs on to it; the gap becomes the door or the open doorway.
  {
    const ends: { w: number; end: 'a' | 'b' }[] = [];
    walls.forEach((_, i) => ends.push({ w: i, end: 'a' }, { w: i, end: 'b' }));
    const dP = doorSegs.map((q) => [P(q.a), P(q.b)]);
    for (const e of ends) {
      const w = walls[e.w];
      const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
      const u = e.end === 'b' ? { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L } : { x: (w.a.x - w.b.x) / L, y: (w.a.y - w.b.y) / L };
      const p0 = e.end === 'b' ? w.b : w.a;
      // The nearest other wall straight ahead (its centre line), within 2.6 m.
      let hit: { s: number; wall: number } | null = null;
      walls.forEach((o, j) => {
        if (j === e.w) return;
        const ox = o.b.x - o.a.x;
        const oy = o.b.y - o.a.y;
        const den = u.x * oy - u.y * ox;
        if (Math.abs(den) < 1e-9) return;
        const s1 = ((o.a.x - p0.x) * oy - (o.a.y - p0.y) * ox) / den;
        const s2 = ((o.a.x - p0.x) * u.y - (o.a.y - p0.y) * u.x) / den;
        if (s1 < 0.02 || s1 > 2.6 || s2 < -0.02 || s2 > 1.02) return;
        if (!hit || s1 < hit.s) hit = { s: s1, wall: j };
      });
      if (!hit) continue;
      const h = hit as { s: number; wall: number };
      const o = walls[h.wall];
      const clear = h.s - o.thickness / 2;
      // Already touching: carry the line to the other wall's centre (closes the joint).
      if (clear <= 0.06) {
        if (e.end === 'b') w.b = { x: p0.x + u.x * h.s, y: p0.y + u.y * h.s };
        else w.a = { x: p0.x + u.x * h.s, y: p0.y + u.y * h.s };
        continue;
      }
      const n = { x: -u.y, y: u.x };
      const inGap = (q: { x: number; y: number }) => {
        const along = (q.x - p0.x) * u.x + (q.y - p0.y) * u.y;
        const across = (q.x - p0.x) * n.x + (q.y - p0.y) * n.y;
        return along > 0.02 && along < clear - 0.02 && Math.abs(across) < Math.max(w.thickness, 0.25);
      };
      const door = dP.some(([a, b]) => inGap(a) || inGap(b));
      if (!door && clear > 1.3) continue;
      const startS = e.end === 'b' ? L : 0;
      const tip = { x: p0.x + u.x * h.s, y: p0.y + u.y * h.s };
      if (e.end === 'b') w.b = tip;
      else {
        w.a = tip;
        // Openings measured from the old start move along with it.
        for (const op of openings) if (op.wall === e.w) op.at += h.s;
      }
      const at = e.end === 'b' ? startS + w.thickness * 0 + (h.s - o.thickness / 2) / 2 : (h.s - o.thickness / 2) / 2 + o.thickness / 2;
      openings.push({ kind: door ? 'door' : 'open', wall: e.w, at: e.end === 'b' ? L + clear / 2 : at, width: Math.round(clear * 100) / 100 });
    }
  }

  // Door details: the leaf (a straight line about the door's width, square to the wall from one
  // jamb) gives the hinge and the side it opens to; two leaves make a double door; no leaf and
  // lines along the wall make a sliding door.
  for (const op of openings) {
    if (op.kind !== 'door') continue;
    const w = walls[op.wall];
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    const u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
    const n = { x: -u.y, y: u.x };
    const j0 = { x: w.a.x + u.x * (op.at - op.width / 2), y: w.a.y + u.y * (op.at - op.width / 2) };
    const j1 = { x: w.a.x + u.x * (op.at + op.width / 2), y: w.a.y + u.y * (op.at + op.width / 2) };
    const leaves: { hinge: 'start' | 'end'; side: 1 | -1 }[] = [];
    for (const q of doorSegs) {
      const a = P(q.a);
      const b = P(q.b);
      const ql = Math.hypot(b.x - a.x, b.y - a.y);
      const along = Math.abs((b.x - a.x) * u.x + (b.y - a.y) * u.y) / (ql || 1);
      if (ql < op.width * 0.35 || ql > op.width * 1.15 || along > 0.25) continue;
      for (const [hp, far] of [
        [a, b],
        [b, a],
      ]) {
        const d0 = Math.hypot(hp.x - j0.x, hp.y - j0.y);
        const d1 = Math.hypot(hp.x - j1.x, hp.y - j1.y);
        const near = Math.min(d0, d1);
        if (near > w.thickness + 0.08) continue;
        const side = ((far.x - hp.x) * n.x + (far.y - hp.y) * n.y > 0 ? 1 : -1) as 1 | -1;
        const hinge = d0 < d1 ? 'start' : 'end';
        if (!leaves.some((l) => l.hinge === hinge)) leaves.push({ hinge, side });
      }
    }
    if (leaves.length >= 2) {
      op.double = true;
      op.side = leaves[0].side;
    } else if (leaves.length === 1) {
      op.hinge = leaves[0].hinge;
      op.side = leaves[0].side;
    } else op.sliding = true;
  }

  // Tags: the nearest D/W mark to each opening.
  const tags = texts.filter((t) => /^[DW]\s?-?\d{1,3}[A-Z]?$/i.test(t.s));
  for (const op of openings) {
    if (op.kind === 'open') continue;
    const w = walls[op.wall];
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    const c0 = { x: w.a.x + ((w.b.x - w.a.x) / L) * op.at, y: w.a.y + ((w.b.y - w.a.y) / L) * op.at };
    const want = op.kind === 'door' ? 'D' : 'W';
    const best = tags
      .filter((t) => t.s[0].toUpperCase() === want)
      .map((t) => {
        const p = P([t.X, t.Y]);
        return { t, d: Math.hypot(p.x - c0.x, p.y - c0.y) };
      })
      .sort((p, q) => p.d - q.d)[0];
    if (best && best.d < Math.max(1.6, op.width * 1.2)) op.label = best.t.s.replace(/[\s-]/g, '').toUpperCase();
  }

  // 5. Stairs: by their treads. A flight is a run of parallel lines of one length (the stair's
  // width), evenly spaced at the going; flights side by side are one stair (a U or a dog-leg).
  // Railings share the stair layers, so lines are only taken when they form such a run.
  type Flight = { o: 'H' | 'V'; lo: number; hi: number; a: number; b: number; n: number };
  const flights: Flight[] = [];
  {
    // Square-ish lines on the stair layers, with dashed lines joined back into one.
    const raw = segs
      .filter((q) => isRole(q.layer, 'stair') && len(q) > 0)
      .map((q) => {
        const h = Math.abs(q.a[1] - q.b[1]) < len(q) * 0.035;
        const v = Math.abs(q.a[0] - q.b[0]) < len(q) * 0.035;
        if (!h && !v) return null;
        return h ? { o: 'H' as const, c: (q.a[1] + q.b[1]) / 2, lo: Math.min(q.a[0], q.b[0]), hi: Math.max(q.a[0], q.b[0]) } : { o: 'V' as const, c: (q.a[0] + q.b[0]) / 2, lo: Math.min(q.a[1], q.b[1]), hi: Math.max(q.a[1], q.b[1]) };
      })
      .filter((t): t is NonNullable<typeof t> => !!t);
    const jt = (0.03 * 1000) / mmPerUnit;
    const dash = (0.2 * 1000) / mmPerUnit;
    const tr: typeof raw = [];
    for (const o of ['H', 'V'] as const) {
      const mine = raw.filter((t) => t.o === o).sort((p, q) => p.c - q.c);
      for (const line of cluster(
        mine.map((t) => t.c),
        jt
      )) {
        const on = mine.filter((t) => Math.abs(t.c - line.v) <= jt).sort((p, q) => p.lo - q.lo);
        let cur: (typeof raw)[number] | null = null;
        for (const t of on) {
          if (cur && t.lo - cur.hi <= dash) cur.hi = Math.max(cur.hi, t.hi);
          else {
            if (cur) tr.push(cur);
            cur = { o, c: line.v, lo: t.lo, hi: t.hi };
          }
        }
        if (cur) tr.push(cur);
      }
    }
    // Both the lines as drawn and the joined ones (a joined tread may run on into a rail).
    tr.push(...raw);
    for (let i = tr.length - 1; i >= 0; i--) {
      const L = mm(tr[i].hi - tr[i].lo);
      if (L < 0.6 || L > 1.8) tr.splice(i, 1);
    }
    const tol = (0.04 * 1000) / mmPerUnit;
    for (const o of ['H', 'V'] as const) {
      const mine = tr.filter((t) => t.o === o);
      // Same ends: one family of treads.
      const fams: { lo: number; hi: number; cs: number[] }[] = [];
      for (const t of mine) {
        const f = fams.find((g) => Math.abs(g.lo - t.lo) < tol * 2 && Math.abs(g.hi - t.hi) < tol * 2);
        if (f) f.cs.push(t.c);
        else fams.push({ lo: t.lo, hi: t.hi, cs: [t.c] });
      }
      for (const { lo, hi, cs: cs0 } of fams) {
        // One line per tread (a tread drawn twice, or as a zig-zag, counts once).
        const cs = cluster(cs0, tol).map((k) => k.v);
        // Runs of even spacing between 150 and 350 mm.
        let start = 0;
        for (let i = 1; i <= cs.length; i++) {
          const gap = i < cs.length ? mm(cs[i] - cs[i - 1]) : 0;
          const first = i - start >= 2 ? mm(cs[start + 1] - cs[start]) : gap;
          const even = i < cs.length && gap >= 0.15 && gap <= 0.35 && Math.abs(gap - first) < 0.05;
          if (!even) {
            if (i - start >= 4) flights.push({ o, lo, hi, a: cs[start], b: cs[i - 1], n: i - start });
            start = i;
          }
        }
      }
    }
  }
  // Flights close side by side or end to end are one stair.
  const boxes: { x0: number; y0: number; x1: number; y1: number; n: number }[] = flights.map((f) =>
    f.o === 'H' ? { x0: f.lo, x1: f.hi, y0: f.a, y1: f.b, n: f.n } : { x0: f.a, x1: f.b, y0: f.lo, y1: f.hi, n: f.n }
  );
  // And the stair as a whole (flights, landing, stringers) from the stair layers that carry no
  // railing infill: short lines grouped where they touch, kept when a flight or a stair note is in it.
  {
    const structural = segs.filter((q) => isRole(q.layer, 'stair') && !/interior|infill|baluster/i.test(q.layer) && mm(len(q)) <= 3.5);
    const g: { x0: number; y0: number; x1: number; y1: number; n: number }[] = [];
    const pad = (0.15 * 1000) / mmPerUnit;
    for (const q of structural) {
      const b = { x0: Math.min(q.a[0], q.b[0]), y0: Math.min(q.a[1], q.b[1]), x1: Math.max(q.a[0], q.b[0]), y1: Math.max(q.a[1], q.b[1]), n: 1 };
      const hit = g.find((k) => b.x0 <= k.x1 + pad && b.x1 >= k.x0 - pad && b.y0 <= k.y1 + pad && b.y1 >= k.y0 - pad);
      if (hit) Object.assign(hit, { x0: Math.min(hit.x0, b.x0), y0: Math.min(hit.y0, b.y0), x1: Math.max(hit.x1, b.x1), y1: Math.max(hit.y1, b.y1), n: hit.n + 1 });
      else g.push(b);
    }
    for (let changed = true; changed; ) {
      changed = false;
      for (let i = 0; i < g.length && !changed; i++)
        for (let j = i + 1; j < g.length && !changed; j++) {
          const p = g[i];
          const q = g[j];
          if (p.x0 <= q.x1 && p.x1 >= q.x0 && p.y0 <= q.y1 && p.y1 >= q.y0) {
            g[i] = { x0: Math.min(p.x0, q.x0), y0: Math.min(p.y0, q.y0), x1: Math.max(p.x1, q.x1), y1: Math.max(p.y1, q.y1), n: p.n + q.n };
            g.splice(j, 1);
            changed = true;
          }
        }
    }
    const noteAt = (k: (typeof g)[number]) => texts.some((t) => /\d+\s*R\s*x/i.test(t.s) && t.X >= k.x0 - 5 && t.X <= k.x1 + 5 && t.Y >= k.y0 - 5 && t.Y <= k.y1 + 5);
    for (const k of g) {
      const W = mm(k.x1 - k.x0);
      const D = mm(k.y1 - k.y0);
      if (k.n < 8 || Math.max(W, D) > 7 || Math.min(W, D) < 0.6) continue;
      const hasFlight = boxes.some((f) => f.x0 >= k.x0 - pad && f.x1 <= k.x1 + pad && f.y0 >= k.y0 - pad && f.y1 <= k.y1 + pad);
      if (hasFlight || noteAt(k)) boxes.push(k);
    }
  }
  {
    const pad = (0.35 * 1000) / mmPerUnit;
    // In line with each other (one flight on past a landing or a winder): up to 1.2 m apart.
    const inLine = (p: (typeof boxes)[number], q: (typeof boxes)[number]) => {
      const lp = (1.2 * 1000) / mmPerUnit;
      const sameRows = Math.abs(p.y0 - q.y0) < pad && Math.abs(p.y1 - q.y1) < pad && p.x0 <= q.x1 + lp && p.x1 >= q.x0 - lp;
      const sameCols = Math.abs(p.x0 - q.x0) < pad && Math.abs(p.x1 - q.x1) < pad && p.y0 <= q.y1 + lp && p.y1 >= q.y0 - lp;
      return sameRows || sameCols;
    };
    for (let changed = true; changed; ) {
      changed = false;
      for (let i = 0; i < boxes.length && !changed; i++)
        for (let j = i + 1; j < boxes.length && !changed; j++) {
          const p = boxes[i];
          const q = boxes[j];
          if ((p.x0 <= q.x1 + pad && p.x1 >= q.x0 - pad && p.y0 <= q.y1 + pad && p.y1 >= q.y0 - pad) || inLine(p, q)) {
            boxes[i] = { x0: Math.min(p.x0, q.x0), y0: Math.min(p.y0, q.y0), x1: Math.max(p.x1, q.x1), y1: Math.max(p.y1, q.y1), n: p.n + q.n };
            boxes.splice(j, 1);
            changed = true;
          }
        }
    }
  }
  const stairNotes = texts.filter((t) => /(\d+)\s*R\s*x\s*([\d.]+)/i.test(t.s));
  const stairs: MeasuredStair[] = boxes
    .map((b) => {
      const p0 = P([b.x0, b.y0]);
      const p1 = P([b.x1, b.y1]);
      const st: MeasuredStair = { x: p0.x, y: p0.y, w: p1.x - p0.x, d: p1.y - p0.y };
      const note = stairNotes.find((t) => t.X >= b.x0 - 5 && t.X <= b.x1 + 5 && t.Y >= b.y0 - 5 && t.Y <= b.y1 + 5);
      if (note) {
        const m = /(\d+)\s*R\s*x\s*([\d.]+)/i.exec(note.s)!;
        st.risers = Number(m[1]);
        st.riser = Number(m[2]);
        const g = texts.find((t) => /(\d+)\s*G\s*x\s*([\d.]+)/i.test(t.s) && Math.hypot(t.X - note.X, t.Y - note.Y) < 20);
        if (g) st.going = Number(/(\d+)\s*G\s*x\s*([\d.]+)/i.exec(g.s)![2]);
        st.note = note.s;
      }
      return st;
    })
    .filter((s, i) => s.w > 0.6 && s.d > 0.6 && Math.max(s.w, s.d) < 8 && boxes[i].n >= 5);

  // 6. Room names: words on the plan inside the walls' extent, not tags, figures or grid labels.
  const ext = walls.length
    ? { x0: Math.min(...walls.flatMap((w) => [w.a.x, w.b.x])), y0: Math.min(...walls.flatMap((w) => [w.a.y, w.b.y])), x1: Math.max(...walls.flatMap((w) => [w.a.x, w.b.x])), y1: Math.max(...walls.flatMap((w) => [w.a.y, w.b.y])) }
    : { x0: 0, y0: 0, x1: 0, y1: 0 };
  const words: { text: string; x: number; y: number; h: number }[] = [];
  for (const t of texts) {
    if (t.R !== 0 || ROLE.dim.test(t.layer) || ROLE.marker.test(t.layer)) continue;
    if (!/[a-z]{2,}/i.test(t.s) || /^\d|^[DW]\d|^\[|x\s*0\.\d|^(up|down|dn)$/i.test(t.s)) continue;
    const p = P([t.X, t.Y]);
    if (p.x < ext.x0 - 0.1 || p.x > ext.x1 + 0.1 || p.y < ext.y0 - 0.1 || p.y > ext.y1 + 0.1) continue;
    // Texts set in the sheet's text height sit at their baseline; their centre is half a line up.
    const wdt = mm(t.s.length * t.h * 0.5);
    words.push({ text: t.s, x: p.x + wdt / 2, y: p.y - mm(t.h) * 0.35, h: t.h });
  }
  // Words that belong together (a name set on two lines: "Control" / "Room").
  const labels: MeasuredPlan['labels'] = [];
  const used = new Set<number>();
  words.forEach((w, i) => {
    if (used.has(i)) return;
    used.add(i);
    let text = w.text;
    let { x, y } = w;
    const under = words.findIndex((v, j) => !used.has(j) && Math.abs(v.x - w.x) < 0.8 && v.y > w.y && v.y - w.y < mm(w.h) * 1.8);
    if (under >= 0) {
      used.add(under);
      text = `${w.text} ${words[under].text}`;
      y = (y + words[under].y) / 2;
    }
    labels.push({ text, x, y });
  });

  // Checks against the overall figures.
  const checks: MeasuredPlan['checks'] = [];
  const overall = (g: typeof ex, key: 'X' | 'Y') => {
    if (g.length < 2) return;
    const meas = g[g.length - 1].at - g[0].at;
    const f = figures.filter((t) => (key === 'X' ? t.R === 0 : Math.abs(t.R) === 90)).sort((p, q) => Math.abs(p.val - meas) - Math.abs(q.val - meas))[0];
    if (f) checks.push({ what: `Grid ${g[0].label}–${g[g.length - 1].label}`, drawn: f.val, measured: meas, ok: Math.abs(f.val - meas) <= 5 });
  };
  overall(ex, 'X');
  overall(ey, 'Y');

  const plan: MeasuredPlan = {
    mmPerUnit,
    grid: { x: ex.map((g) => ({ label: g.label, at: g.at / 1000 })), y: ey.map((g) => ({ label: g.label, at: g.at / 1000 })) },
    walls,
    columns,
    openings,
    stairs,
    rooms: [],
    labels,
    checks,
    sheetToPlan: { rot, origin: [ex[0]?.v ?? 0, ey[0]?.v ?? 0], scale: mmPerUnit / 1000 },
    toPlan: (q: XY) => P(up(q)),
    notes,
  };
  plan.rooms = findRooms(plan, paths.filter((p) => isRole(p.layer, 'furniture')).map((p) => p.up.map((q) => P(q))));

  // Verandahs, balconies and terraces: named outside the walls, bounded by the wall on one side
  // and the slab edge or railing on the others. Each is the box between the nearest long lines
  // round its name.
  {
    const OUT = /veran|varend|balcon|terrace|deck|sit\s*-?\s*out/i;
    const inRoom = (q: { x: number; y: number }) => plan.rooms.some((r) => pointIn(q, r.polygon));
    const lines = segs
      .filter((q) => !isRole(q.layer, 'dim') && !isRole(q.layer, 'grid') && !isRole(q.layer, 'furniture') && !ROLE.marker.test(q.layer) && !/hatch|text|annot|fill|pattern/i.test(q.layer))
      .map((q) => ({ a: P(q.a), b: P(q.b) }))
      .filter((q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) >= 0.5);
    const hor = lines.filter((q) => Math.abs(q.b.y - q.a.y) < Math.abs(q.b.x - q.a.x) * 0.035).map((q) => ({ c: (q.a.y + q.b.y) / 2, lo: Math.min(q.a.x, q.b.x), hi: Math.max(q.a.x, q.b.x) }));
    const ver = lines.filter((q) => Math.abs(q.b.x - q.a.x) < Math.abs(q.b.y - q.a.y) * 0.035).map((q) => ({ c: (q.a.x + q.b.x) / 2, lo: Math.min(q.a.y, q.b.y), hi: Math.max(q.a.y, q.b.y) }));
    const near = (list: typeof hor, at: number, along: number, dir: 1 | -1) =>
      list.filter((l) => (l.c - at) * dir > 0.05 && l.lo <= along && l.hi >= along).sort((p, q) => Math.abs(p.c - at) - Math.abs(q.c - at))[0]?.c;
    const done = new Set<string>();
    for (const t of texts) {
      if (t.R !== 0 || !OUT.test(t.s) || ROLE.dim.test(t.layer)) continue;
      const q0 = P([t.X, t.Y]);
      const q = { x: q0.x + mm(t.s.length * t.h * 0.25), y: q0.y - mm(t.h) * 0.35 };
      if (q.x < ext.x0 - 3 || q.x > ext.x1 + 3 || q.y < ext.y0 - 3 || q.y > ext.y1 + 3 || inRoom(q)) continue;
      const top = near(hor, q.y, q.x, -1);
      const bot = near(hor, q.y, q.x, 1);
      if (top == null || bot == null) continue;
      const midY = (top + bot) / 2;
      const left = near(ver, q.x, midY, -1);
      const right = near(ver, q.x, midY, 1);
      if (left == null || right == null) continue;
      // The side against the building runs to the wall's centre line, as rooms do.
      const snapW = (v: number, horiz: boolean) => {
        const w = walls.find((w) => (horiz ? Math.abs(w.a.y - w.b.y) < 0.05 && Math.abs((w.a.y + w.b.y) / 2 - v) <= w.thickness / 2 + 0.03 : Math.abs(w.a.x - w.b.x) < 0.05 && Math.abs((w.a.x + w.b.x) / 2 - v) <= w.thickness / 2 + 0.03));
        return w ? (horiz ? (w.a.y + w.b.y) / 2 : (w.a.x + w.b.x) / 2) : v;
      };
      const box = { x0: snapW(left, false), x1: snapW(right, false), y0: snapW(top, true), y1: snapW(bot, true) };
      const w = box.x1 - box.x0;
      const d = box.y1 - box.y0;
      const key = [box.x0, box.y0, box.x1, box.y1].map((v) => v.toFixed(2)).join();
      if (Math.min(w, d) < 0.8 || w * d < 1.5 || w * d > 150 || done.has(key)) continue;
      done.add(key);
      const r3 = (v: number) => Math.round(v * 1000) / 1000;
      plan.rooms.push({
        name: t.s.replace(/varenda/i, 'Verandah'),
        polygon: [
          { x: r3(box.x0), y: r3(box.y0) },
          { x: r3(box.x1), y: r3(box.y0) },
          { x: r3(box.x1), y: r3(box.y1) },
          { x: r3(box.x0), y: r3(box.y1) },
        ],
        area: Math.round(w * d * 100) / 100,
        named: true,
      });
    }

    // A door out of the building onto a slab edge drawn just outside its wall (a ledge with a
    // rail, as on an end elevation): the strip between the wall and that edge, along the edge.
    for (const op of plan.openings) {
      if (op.kind !== 'door') continue;
      const wl = walls[op.wall];
      if (!wl) continue;
      const horiz = Math.abs(wl.a.y - wl.b.y) < 0.05;
      const vert = Math.abs(wl.a.x - wl.b.x) < 0.05;
      if (!horiz && !vert) continue;
      const L = Math.hypot(wl.b.x - wl.a.x, wl.b.y - wl.a.y) || 1;
      const m = { x: wl.a.x + ((wl.b.x - wl.a.x) / L) * op.at, y: wl.a.y + ((wl.b.y - wl.a.y) / L) * op.at };
      for (const dir of [1, -1] as const) {
        const probe = horiz ? { x: m.x, y: m.y + dir * (wl.thickness / 2 + 0.08) } : { x: m.x + dir * (wl.thickness / 2 + 0.08), y: m.y };
        const other = horiz ? { x: m.x, y: m.y - dir * (wl.thickness / 2 + 0.3) } : { x: m.x - dir * (wl.thickness / 2 + 0.3), y: m.y };
        if (inRoom(probe) || !inRoom(other)) continue;
        const c = horiz ? m.y : m.x;
        const along = horiz ? m.x : m.y;
        const list = horiz ? hor : ver;
        const edge = list
          .filter((l) => (l.c - c) * dir > wl.thickness / 2 + 0.1 && (l.c - c) * dir < wl.thickness / 2 + 0.7 && l.lo <= along - op.width / 2 + 0.05 && l.hi >= along + op.width / 2 - 0.05 && l.hi - l.lo >= op.width + 0.5)
          .sort((p, q) => Math.abs(p.c - c) - Math.abs(q.c - c))[0];
        if (!edge) continue;
        // Along the edge, as far as the building's own wall runs.
        const lo = Math.max(edge.lo, horiz ? ext.x0 : ext.y0);
        const hi = Math.min(edge.hi, horiz ? ext.x1 : ext.y1);
        if (hi - lo < op.width) continue;
        const r3 = (v: number) => Math.round(v * 1000) / 1000;
        const [y0, y1] = [c, edge.c].sort((p, q) => p - q);
        const box = horiz ? { x0: lo, x1: hi, y0, y1 } : { x0: y0, x1: y1, y0: lo, y1: hi };
        const key = [box.x0, box.y0, box.x1, box.y1].map((v) => v.toFixed(2)).join();
        if (done.has(key) || plan.rooms.some((r) => r.polygon.some((q) => q.x > box.x0 + 0.02 && q.x < box.x1 - 0.02 && q.y > box.y0 + 0.02 && q.y < box.y1 - 0.02))) continue;
        done.add(key);
        plan.rooms.push({
          name: 'Balcony ledge',
          polygon: [
            { x: r3(box.x0), y: r3(box.y0) },
            { x: r3(box.x1), y: r3(box.y0) },
            { x: r3(box.x1), y: r3(box.y1) },
            { x: r3(box.x0), y: r3(box.y1) },
          ],
          area: Math.round((box.x1 - box.x0) * (box.y1 - box.y0) * 100) / 100,
          named: false,
        });
        notes.push(`Door ${op.label ?? ''} opens onto the slab edge drawn ${Math.round((Math.abs(edge.c - c) - wl.thickness / 2) * 1000)} mm outside its wall; that strip is taken as a balcony ledge with a rail.`.replace('Door  ', 'A door '));
      }
    }
  }

  // Heights written against walls ("2M WALL", "1.2M PARAPET WALL", "1000MM HIGH WALL"): the wall
  // nearest the note takes it.
  {
    const H = /^(\d+(?:\.\d+)?)\s*(mm|m)\s*(?:high\s*)?(?:parapet\s*|boundary\s*)?wall\b/i;
    const dist = (q: { x: number; y: number }, w: MeasuredWall) => {
      const dx = w.b.x - w.a.x;
      const dy = w.b.y - w.a.y;
      const L2 = dx * dx + dy * dy || 1;
      const k = Math.max(0, Math.min(1, ((q.x - w.a.x) * dx + (q.y - w.a.y) * dy) / L2));
      return Math.hypot(q.x - (w.a.x + dx * k), q.y - (w.a.y + dy * k));
    };
    for (const t of texts) {
      const m = H.exec(t.s.trim());
      if (!m) continue;
      const v = Number(m[1]) / (m[2].toLowerCase() === 'mm' ? 1000 : 1);
      if (!(v >= 0.3 && v <= 6)) continue;
      const q0 = P([t.X, t.Y]);
      const q = { x: q0.x + mm(t.s.length * t.h * 0.25), y: q0.y - mm(t.h) * 0.35 };
      const w = walls.map((w) => ({ w, d: dist(q, w) })).sort((a, b) => a.d - b.d)[0];
      if (w && w.d <= 2.5) w.w.height = v;
    }
  }
  return plan;
}

function pointIn(p: { x: number; y: number }, poly: { x: number; y: number }[]) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i].y > p.y !== poly[j].y > p.y && p.x < ((poly[j].x - poly[i].x) * (p.y - poly[i].y)) / (poly[j].y - poly[i].y) + poly[i].x) ins = !ins;
  return ins;
}

/**
 * Rooms: the spaces the walls close off (doorways count as closed), found by flooding a fine grid
 * from each name; spaces with no name are named from their fittings or left as unnamed spaces.
 */
function findRooms(plan: MeasuredPlan, furniture: { x: number; y: number }[][]): MeasuredRoom[] {
  const { walls } = plan;
  if (!walls.length) return [];
  const cell = 0.025;
  const x0 = Math.min(...walls.flatMap((w) => [w.a.x, w.b.x])) - 0.2;
  const y0 = Math.min(...walls.flatMap((w) => [w.a.y, w.b.y])) - 0.2;
  const x1 = Math.max(...walls.flatMap((w) => [w.a.x, w.b.x])) + 0.2;
  const y1 = Math.max(...walls.flatMap((w) => [w.a.y, w.b.y])) + 0.2;
  const W = Math.ceil((x1 - x0) / cell);
  const H = Math.ceil((y1 - y0) / cell);
  const grid = new Int32Array(W * H); // 0 free, -1 wall, >0 room id
  const ix = (x: number) => Math.round((x - x0) / cell);
  const iy = (y: number) => Math.round((y - y0) / cell);
  // Walls as their centre lines, carried on past their ends far enough to close T and L joints.
  for (const w of walls) {
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    const ux = (w.b.x - w.a.x) / L;
    const uy = (w.b.y - w.a.y) / L;
    const ext = w.thickness / 2 + 0.03;
    const steps = Math.ceil((L + 2 * ext) / (cell / 2));
    for (let i = 0; i <= steps; i++) {
      const s = -ext + (i * (L + 2 * ext)) / steps;
      const x = ix(w.a.x + ux * s);
      const y = iy(w.a.y + uy * s);
      if (x >= 0 && y >= 0 && x < W && y < H) grid[y * W + x] = -1;
    }
  }
  // Columns are solid too: a wall that stops at a column still closes the room.
  const colCells: number[] = [];
  for (const c of plan.columns)
    for (let y = iy(c.y - c.d / 2); y <= iy(c.y + c.d / 2); y++)
      for (let x = ix(c.x - c.w / 2); x <= ix(c.x + c.w / 2); x++)
        if (x >= 0 && y >= 0 && x < W && y < H && grid[y * W + x] === 0) {
          grid[y * W + x] = -1;
          colCells.push(y * W + x);
        }
  const rooms: MeasuredRoom[] = [];
  const fill = (sx: number, sy: number, id: number) => {
    const q = [sy * W + sx];
    grid[q[0]] = id;
    let n = 0;
    let open = false;
    while (q.length) {
      const k = q.pop()!;
      n++;
      const x = k % W;
      const y = (k / W) | 0;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) open = true;
      for (const nk of [k - 1, k + 1, k - W, k + W]) {
        if (nk < 0 || nk >= W * H) continue;
        if (Math.abs((nk % W) - x) > 1) continue;
        if (grid[nk] === 0) {
          grid[nk] = id;
          q.push(nk);
        }
      }
    }
    return { n, open };
  };
  const outline = (id: number) => {
    // Every cell side between the region and the rest, directed with the region on its left;
    // chained end to start they make the region's boundary loops. The longest is the outside.
    const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && grid[y * W + x] === id;
    const next = new Map<string, [number, number][]>();
    const add = (ax: number, ay: number, bx: number, by: number) => {
      const k = `${ax},${ay}`;
      const l = next.get(k);
      if (l) l.push([bx, by]);
      else next.set(k, [[bx, by]]);
    };
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (!inside(x, y)) continue;
        if (!inside(x, y - 1)) add(x + 1, y, x, y); // top side, leftwards
        if (!inside(x, y + 1)) add(x, y + 1, x + 1, y + 1); // bottom, rightwards
        if (!inside(x - 1, y)) add(x, y, x, y + 1); // left, downwards
        if (!inside(x + 1, y)) add(x + 1, y + 1, x + 1, y); // right, upwards
      }
    const loops: [number, number][][] = [];
    for (const [k, list] of next) {
      while (list.length) {
        const [sx, sy] = k.split(',').map(Number);
        const loop: [number, number][] = [[sx, sy]];
        let cur = list.pop()!;
        for (let guard = 0; guard < 1e6; guard++) {
          if (cur[0] === sx && cur[1] === sy) break;
          loop.push(cur);
          const l = next.get(`${cur[0]},${cur[1]}`);
          if (!l || !l.length) break;
          cur = l.pop()!;
        }
        loops.push(loop);
      }
    }
    const outer = loops.sort((p, q) => q.length - p.length)[0] ?? [];
    const corners: { x: number; y: number }[] = [];
    for (let i = 0; i < outer.length; i++) {
      const p = outer[(i + outer.length - 1) % outer.length];
      const q = outer[i];
      const r = outer[(i + 1) % outer.length];
      if ((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) !== 0) corners.push({ x: x0 + q[0] * cell, y: y0 + q[1] * cell });
    }
    return corners;
  };
  // Snap a traced outline to the wall centre lines it runs along.
  const xsLines = walls.filter((w) => Math.abs(w.a.x - w.b.x) < 1e-6).map((w) => w.a.x);
  const ysLines = walls.filter((w) => Math.abs(w.a.y - w.b.y) < 1e-6).map((w) => w.a.y);
  const snap = (v: number, lines: number[]) => {
    let best = v;
    let d = cell * 2.5;
    for (const l of lines)
      if (Math.abs(l - v) < d) {
        d = Math.abs(l - v);
        best = l;
      }
    return Math.round(best * 1000) / 1000;
  };
  const area = (p: { x: number; y: number }[]) => Math.abs(p.reduce((a, q, i) => a + q.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * q.y, 0)) / 2;
  let id = 1;
  const named = new Map<number, string>();
  for (const l of plan.labels) {
    const x = ix(l.x);
    const y = iy(l.y);
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    let k = y * W + x;
    // A name written over a wall line moves off it.
    if (grid[k] === -1) {
      const off = [1, -1, W, -W, 2, -2, 2 * W, -2 * W].map((o) => k + o).find((o) => o >= 0 && o < W * H && grid[o] !== -1);
      if (off === undefined) continue;
      k = off;
    }
    if (grid[k] > 0) {
      // Two names in one space: keep each once.
      const had = (named.get(grid[k]) ?? '').split(' / ');
      if (!had.includes(l.text)) named.set(grid[k], [...had, l.text].join(' / '));
      continue;
    }
    const f = fill(k % W, (k / W) | 0, id);
    if (f.open) {
      // Outside the walls (a walkway, the plot): not a room.
      named.set(id, `__outside__${l.text}`);
    } else named.set(id, l.text);
    id++;
  }
  // Closed spaces nobody named: toilets and stores the sheet leaves unlabelled.
  for (let k = 0; k < W * H; k++) {
    if (grid[k] !== 0) continue;
    const f = fill(k % W, (k / W) | 0, id);
    named.set(id, f.open || f.n * cell * cell < 0.6 ? '__skip__' : '');
    id++;
  }
  // Then the column cells go to the room beside them, so a room's outline runs along the wall
  // line past a column instead of stepping round it.
  for (let pass = 0; pass < 20; pass++) {
    let changed = false;
    for (const k of colCells) {
      if (grid[k] !== -1) continue;
      const x = k % W;
      for (const nk of [k - 1, k + 1, k - W, k + W]) {
        if (nk < 0 || nk >= W * H || Math.abs((nk % W) - x) > 1) continue;
        if (grid[nk] > 0) {
          grid[k] = -2 - grid[nk]; // claimed this pass
          changed = true;
          break;
        }
      }
    }
    for (const k of colCells) if (grid[k] <= -2) grid[k] = -2 - grid[k];
    if (!changed) break;
  }
  // An unnamed space open to a named one (an entry lobby, a passage with no door) is part of it.
  for (const op of plan.openings) {
    if (op.kind !== 'open') continue;
    const w = walls[op.wall];
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    const u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
    const m = { x: w.a.x + u.x * op.at, y: w.a.y + u.y * op.at };
    const d = w.thickness / 2 + 0.1;
    const at = (sgn: number) => {
      const x = ix(m.x - u.y * d * sgn);
      const y = iy(m.y + u.x * d * sgn);
      return x >= 0 && y >= 0 && x < W && y < H ? grid[y * W + x] : 0;
    };
    const a = at(1);
    const b = at(-1);
    if (a <= 0 || b <= 0 || a === b) continue;
    const na = named.get(a) ?? '';
    const nb = named.get(b) ?? '';
    const [keep, drop] = na && !na.startsWith('__') && nb === '' ? [a, b] : nb && !nb.startsWith('__') && na === '' ? [b, a] : [0, 0];
    if (!keep) continue;
    // A shaft or void open to a room is not a room to join (a toilet vented into a light well).
    if (/\b(void|shaft|duct|light ?well|open to sky)\b/i.test(named.get(keep) ?? '')) continue;
    for (let k = 0; k < W * H; k++) if (grid[k] === drop) grid[k] = keep;
    named.delete(drop);
  }
  for (const [rid, name] of named) {
    if (name.startsWith('__')) continue;
    let poly = outline(rid).map((p) => ({ x: snap(p.x, xsLines), y: snap(p.y, ysLines) }));
    poly = poly.filter((p, i) => {
      const q = poly[(i + 1) % poly.length];
      return Math.hypot(q.x - p.x, q.y - p.y) > 1e-6;
    });
    if (poly.length < 3) continue;
    const a = area(poly);
    if (a < 0.6) continue;
    // Fittings in the space say what an unnamed one is.
    const inside = (pt: { x: number; y: number }) => {
      let ins = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i].y > pt.y !== poly[j].y > pt.y && pt.x < ((poly[j].x - poly[i].x) * (pt.y - poly[i].y)) / (poly[j].y - poly[i].y) + poly[i].x) ins = !ins;
      return ins;
    };
    const fit = furniture.filter((f) => f.length && inside(f[0]));
    const fittings: MeasuredRoom['fittings'] = [];
    // A WC pan or basin: a small closed curve (many points, under 0.7 m across).
    const small = fit.filter((f) => {
      const xs = f.map((p) => p.x);
      const ys = f.map((p) => p.y);
      const w = Math.max(...xs) - Math.min(...xs);
      const h = Math.max(...ys) - Math.min(...ys);
      return f.length >= 12 && Math.max(w, h) < 0.75 && Math.min(w, h) > 0.25;
    });
    if (small.length) fittings.push('wc');
    const stair = plan.stairs.find((s) => inside({ x: s.x + s.w / 2, y: s.y + s.d / 2 }));
    const label = name || (stair ? 'Stair' : fittings.length && a < 8 ? 'Toilet' : '');
    rooms.push({ name: label || 'Space', polygon: poly, area: Math.round(a * 100) / 100, named: !!name, fittings });
  }
  return rooms;
}

/**
 * Cut a square-cornered outline into rectangles: slice it at every corner's x, then join slices
 * that share the same rows. (A wall L or T drawn as one fill becomes its straight pieces.)
 */
function rectilinearPieces(pts: XY[]): { x0: number; y0: number; x1: number; y1: number }[] {
  const ring = pts.slice();
  if (ring.length > 1 && Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < 1e-6) ring.pop();
  if (ring.length < 4) return [];
  // Only outlines made of horizontal and vertical edges.
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (Math.abs(a[0] - b[0]) > 0.05 && Math.abs(a[1] - b[1]) > 0.05) return [];
  }
  const xs = [...new Set(ring.map((p) => Math.round(p[0] * 100) / 100))].sort((p, q) => p - q);
  const inside = (x: number, y: number) => {
    let ins = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (ring[i][1] > y !== ring[j][1] > y && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) ins = !ins;
    return ins;
  };
  const ys = [...new Set(ring.map((p) => Math.round(p[1] * 100) / 100))].sort((p, q) => p - q);
  const out: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let i = 1; i < xs.length; i++) {
    const xm = (xs[i - 1] + xs[i]) / 2;
    let start: number | null = null;
    for (let j = 1; j < ys.length; j++) {
      const inn = inside(xm, (ys[j - 1] + ys[j]) / 2);
      if (inn && start === null) start = ys[j - 1];
      if ((!inn || j === ys.length - 1) && start !== null) {
        const end = inn ? ys[j] : ys[j - 1];
        // Join with the slice to the left when it covers the same rows.
        const prev = out.find((r) => Math.abs(r.x1 - xs[i - 1]) < 1e-6 && Math.abs(r.y0 - start!) < 1e-6 && Math.abs(r.y1 - end) < 1e-6);
        if (prev) prev.x1 = xs[i];
        else out.push({ x0: xs[i - 1], y0: start, x1: xs[i], y1: end });
        start = null;
      }
    }
  }
  return out;
}
