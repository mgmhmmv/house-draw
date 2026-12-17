/**
 * CAD entities (as LibreDWG converts them) turned into plain vectors for the browser's plan reader.
 */
export type P = { x: number; y: number };
export interface Ent {
  type: string;
  layer?: string;
  isInPaperSpace?: boolean;
  name?: string;
  xScale?: number;
  yScale?: number;
  rotation?: number;
  startAngle?: number;
  endAngle?: number;
  flag?: number;
  boundaryPaths?: { boundaryPathTypeFlag: number; vertices?: P[]; edges?: { type: number; start?: P; end?: P; center?: P; radius?: number; startAngle?: number; endAngle?: number; isCCW?: boolean }[] }[];
  corner1?: P;
  corner2?: P;
  corner3?: P;
  corner4?: P;
  rotationAngle?: number;
  majorAxisEndPoint?: P;
  axisRatio?: number;
  controlPoints?: P[];
  fitPoints?: P[];
  textRotation?: number;
  startPoint?: P;
  endPoint?: P;
  vertices?: P[];
  center?: P;
  radius?: number;
  insertionPoint?: P;
  position?: P;
  text?: string;
  textHeight?: number;
  height?: number;
  definitionPoint?: P;
  textPoint?: P;
  measurement?: number;
}
export interface CadText {
  t: string;
  x: number;
  y: number;
  h: number;
}
export interface CadRegion {
  id: number;
  bbox: [number, number, number, number];
  n: number;
  texts: CadText[];
}

/** MTEXT formatting codes out, paragraph breaks to spaces. */
export function cleanText(s: string): string {
  return s
    .replace(/\\P/g, ' ')
    .replace(/\\[ACcFfHhQTWp][^;\\]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\S([^;]*)[#^/]([^;]*);/g, '$1/$2')
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .replace(/%%[uUoOkK]/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Every line, outline, fill and text in model space as plain vectors, with its layer: what the
 * browser's plan reader measures the floor plans from (as it does a PDF's). Blocks are expanded,
 * arcs sampled, hatches given as filled outlines, dimensions given as their figures.
 *   paths: [layer, kind (0 stroke, 1 fill), x0, y0, x1, y1, …]
 *   texts: [layer, text, x, y, height, rotation°]
 */
export interface Vectors {
  layers: string[];
  paths: (number | string)[][];
  texts: [number, string, number, number, number, number][];
}
export type VectorRow = ['p', (number | string)[]] | ['t', Vectors['texts'][number]];

/** Everything vectorsOf returns, collected in memory. Large drawings should stream vectorRows instead. */
export function vectorsOf(ents: Ent[], blocks: Map<string, Ent[]>, maxPts = 2_500_000): Vectors {
  const out: Vectors = { layers: [], paths: [], texts: [] };
  for (const [k, row] of vectorRows(ents, blocks, out.layers, maxPts)) {
    if (k === 'p') out.paths.push(row);
    else out.texts.push(row);
  }
  return out;
}

/**
 * The drawing's paths and texts one at a time, so a large drawing never has to sit in memory whole.
 * `layers` fills as layer names are met; rows refer to them by index.
 */
export function* vectorRows(ents: Ent[], blocks: Map<string, Ent[]>, layers: string[], maxPts = 2_500_000): Generator<VectorRow> {
  const li = new Map<string, number>();
  const L = (name: string) => {
    let i = li.get(name);
    if (i === undefined) {
      i = layers.push(name) - 1;
      li.set(name, i);
    }
    return i;
  };
  const pending: VectorRow[] = [];
  let budget = maxPts;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  type T = (p: P) => P;
  const arc = (c: P, r: number, a0: number, a1: number): P[] => {
    let sweep = a1 - a0;
    while (sweep <= 0) sweep += Math.PI * 2;
    const n = Math.max(2, Math.ceil((sweep / (Math.PI * 2)) * 32));
    return Array.from({ length: n + 1 }, (_, i) => ({ x: c.x + r * Math.cos(a0 + (sweep * i) / n), y: c.y + r * Math.sin(a0 + (sweep * i) / n) }));
  };
  const push = (layer: string, kind: 0 | 1, pts: P[], t: T) => {
    if (pts.length < 2 || budget <= 0) return;
    budget -= pts.length;
    const row: number[] = [L(layer), kind];
    for (const p of pts) {
      const q = t(p);
      if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) return;
      row.push(r1(q.x), r1(q.y));
    }
    pending.push(['p', row]);
  };
  function* walk(list: Ent[], t: T, rot: number, scale: number, parentLayer: string | null, depth: number): Generator<VectorRow> {
    for (const e of list) {
      if (e.isInPaperSpace) continue;
      const layer = !e.layer || (e.layer === '0' && parentLayer) ? parentLayer ?? '0' : e.layer;
      switch (e.type) {
        case 'LINE':
          if (e.startPoint && e.endPoint) push(layer, 0, [e.startPoint, e.endPoint], t);
          break;
        case 'LWPOLYLINE':
        case 'POLYLINE2D': {
          const v = (e.vertices ?? []).filter((p) => p && Number.isFinite(p.x));
          const closed = ((e.flag ?? 0) & 1) !== 0 || ((e.flag ?? 0) & 512) !== 0;
          push(layer, 0, closed && v.length > 2 ? [...v, v[0]] : v, t);
          break;
        }
        case 'ARC':
          if (e.center && e.radius) push(layer, 0, arc(e.center, e.radius, e.startAngle ?? 0, e.endAngle ?? Math.PI * 2), t);
          break;
        case 'CIRCLE':
          if (e.center && e.radius) push(layer, 0, arc(e.center, e.radius, 0, Math.PI * 2), t);
          break;
        case 'ELLIPSE': {
          // WC pans, basins and such are drawn as ellipses.
          const m = e.majorAxisEndPoint;
          if (!e.center || !m) break;
          const r = e.axisRatio ?? 1;
          const ctr = e.center;
          const a0 = e.startAngle ?? 0;
          let sweep = (e.endAngle ?? Math.PI * 2) - a0;
          while (sweep <= 0) sweep += Math.PI * 2;
          const n = Math.max(8, Math.ceil((sweep / (Math.PI * 2)) * 32));
          push(layer, 0, Array.from({ length: n + 1 }, (_, i) => {
            const u = a0 + (sweep * i) / n;
            return { x: ctr.x + m.x * Math.cos(u) - m.y * r * Math.sin(u), y: ctr.y + m.y * Math.cos(u) + m.x * r * Math.sin(u) };
          }), t);
          break;
        }
        case 'SPLINE': {
          // Through its fit points when it has them, else its control polygon (close enough to measure by).
          const pts = (e.fitPoints?.length ? e.fitPoints : e.controlPoints ?? []).filter((p) => p && Number.isFinite(p.x));
          push(layer, 0, pts, t);
          break;
        }
        case 'SOLID':
          if (e.corner1 && e.corner2 && e.corner3) push(layer, 1, [e.corner1, e.corner2, e.corner4 ?? e.corner3, e.corner3, e.corner1], t);
          break;
        case 'HATCH':
          for (const b of e.boundaryPaths ?? []) {
            let pts: P[] = [];
            if (b.vertices?.length) pts = b.vertices;
            else
              for (const g of b.edges ?? []) {
                if (g.type === 1 && g.start && g.end) pts.push(...(pts.length ? [g.end] : [g.start, g.end]));
                else if (g.type === 2 && g.center && g.radius) {
                  const a = arc(g.center, g.radius, ((g.startAngle ?? 0) * Math.PI) / 180, ((g.endAngle ?? 360) * Math.PI) / 180);
                  pts.push(...(g.isCCW === false ? a.reverse() : a));
                }
              }
            if (pts.length > 2) push(layer, 1, [...pts, pts[0]], t);
          }
          break;
        case 'TEXT':
        case 'MTEXT': {
          const at = e.startPoint ?? e.insertionPoint ?? e.position;
          const tx = e.text ? cleanText(e.text) : '';
          if (!at || !tx) break;
          const q = t(at);
          const deg = ((e.rotation ?? 0) * (e.type === 'MTEXT' && Math.abs(e.rotation ?? 0) <= Math.PI * 2 + 1e-6 ? 180 / Math.PI : 1)) + rot;
          pending.push(['t', [L(layer), tx.slice(0, 160), r1(q.x), r1(q.y), r1((e.textHeight ?? e.height ?? 0) * scale), Math.round(deg * 100) / 100]]);
          break;
        }
        case 'DIMENSION': {
          if (!e.textPoint || !e.measurement) break;
          const q = t(e.textPoint);
          const deg = ((e.rotationAngle ?? 0) * 180) / Math.PI + rot;
          pending.push(['t', [L(layer), String(Math.round(e.measurement * scale)), r1(q.x), r1(q.y), 0, Math.round(deg * 100) / 100]]);
          break;
        }
        case 'INSERT': {
          const b = e.name ? blocks.get(e.name) : undefined;
          if (!b || depth > 3 || !e.insertionPoint) break;
          const sx = e.xScale ?? 1;
          const sy = e.yScale ?? 1;
          const a = e.rotation ?? 0;
          const c = Math.cos(a);
          const s = Math.sin(a);
          const ip = e.insertionPoint;
          const inner: T = (p) => t({ x: ip.x + (p.x * sx) * c - (p.y * sy) * s, y: ip.y + (p.x * sx) * s + (p.y * sy) * c });
          yield* walk(b, inner, rot + (a * 180) / Math.PI, scale * Math.abs(sx), layer, depth + 1);
          break;
        }
      }
      if (pending.length) {
        yield* pending;
        pending.length = 0;
      }
    }
  }
  yield* walk(ents, (p) => p, 0, 1, null, 0);
}


function points(e: Ent): P[] {
  switch (e.type) {
    case 'LINE':
      return e.startPoint && e.endPoint ? [e.startPoint, e.endPoint] : [];
    case 'LWPOLYLINE':
    case 'POLYLINE2D':
    case 'POLYLINE3D':
      return (e.vertices ?? []).filter((v) => v && Number.isFinite(v.x));
    case 'CIRCLE':
    case 'ARC':
      return e.center && e.radius ? [{ x: e.center.x - e.radius, y: e.center.y - e.radius }, { x: e.center.x + e.radius, y: e.center.y + e.radius }] : [];
    case 'TEXT':
    case 'MTEXT':
      return e.startPoint ? [e.startPoint] : e.insertionPoint ? [e.insertionPoint] : e.position ? [e.position] : [];
    case 'INSERT':
      return e.insertionPoint ? [e.insertionPoint] : [];
    case 'DIMENSION':
      return [e.definitionPoint, e.textPoint].filter((p): p is P => !!p);
    default:
      return [];
  }
}

/**
 * The separate drawings in model space: entities are marked on a coarse grid, the marks grown a
 * little, and each connected patch is one drawing (a framed sheet, or a plan on its own).
 */
/** Axis-aligned closed rectangles drawn as polylines: candidate sheet frames. */
function rectOf(e: Ent): [number, number, number, number] | null {
  if ((e.type !== 'LWPOLYLINE' && e.type !== 'POLYLINE2D') || !e.vertices || e.vertices.length < 4 || e.vertices.length > 5) return null;
  const xs = e.vertices.map((v) => v.x), ys = e.vertices.map((v) => v.y);
  const b: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const w = b[2] - b[0], h = b[3] - b[1];
  if (!(w > 0 && h > 0)) return null;
  const tol = Math.max(w, h) * 0.002;
  const onEdge = e.vertices.every((v) => (Math.abs(v.x - b[0]) < tol || Math.abs(v.x - b[2]) < tol) && (Math.abs(v.y - b[1]) < tol || Math.abs(v.y - b[3]) < tol));
  return onEdge ? b : null;
}

export function regions(ents: Ent[]): CadRegion[] {
  const pts = ents.map(points);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ps of pts) for (const p of ps) if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  if (!Number.isFinite(x0)) return [];

  // Sheets drawn in model space sit in frames, often edge to edge: each innermost frame is one
  // region. What lies outside every frame is grouped by the gaps between drawings.
  // Measured without the odd stray far off (an origin marker, a lost block), which would make every
  // real frame look too small to be one.
  const xs: number[] = [], ys: number[] = [];
  for (const ps of pts) if (ps[0] && Number.isFinite(ps[0].x) && Number.isFinite(ps[0].y)) xs.push(ps[0].x), ys.push(ps[0].y);
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const q = (a: number[], f: number) => a[Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * f)))];
  const extArea = Math.max(1e-9, (q(xs, 0.995) - q(xs, 0.005)) * (q(ys, 0.995) - q(ys, 0.005)));
  const inside = (a: number[], b: number[]) => a[0] >= b[0] - 1e-6 && a[1] >= b[1] - 1e-6 && a[2] <= b[2] + 1e-6 && a[3] <= b[3] + 1e-6;
  let frames: [number, number, number, number][] = [];
  for (const e of ents) {
    const r = rectOf(e);
    if (!r || (r[2] - r[0]) * (r[3] - r[1]) < extArea * 0.0005) continue;
    const tol = Math.max(r[2] - r[0], r[3] - r[1]) * 0.01;
    if (!frames.some((f) => f.every((v, i) => Math.abs(v - r[i]) < tol))) frames.push(r);
  }
  frames = frames.filter((f) => !frames.some((g) => g !== f && inside(g, f) && (g[2] - g[0]) * (g[3] - g[1]) < (f[2] - f[0]) * (f[3] - f[1]) * 0.95));
  const frameOf = (p: P) => {
    let best = -1, area = Infinity;
    frames.forEach((f, i) => {
      const a = (f[2] - f[0]) * (f[3] - f[1]);
      if (p.x >= f[0] && p.x <= f[2] && p.y >= f[1] && p.y <= f[3] && a < area) (best = i), (area = a);
    });
    return best;
  };
  const inFrame = pts.map((ps) => (ps.length ? frameOf(ps[0]) : -1));
  const framed: CadRegion[] = frames.map((f) => ({ id: 0, bbox: f, n: 0, texts: [] }));

  const N = 700;
  const cell = Math.max(x1 - x0, y1 - y0) / N || 1;
  const W = Math.floor((x1 - x0) / cell) + 1, H = Math.floor((y1 - y0) / cell) + 1;
  const grid = new Uint8Array(W * H);
  const ci = (p: P) => [Math.min(W - 1, Math.max(0, Math.floor((p.x - x0) / cell))), Math.min(H - 1, Math.max(0, Math.floor((p.y - y0) / cell)))];
  const mark = (a: P, b: P) => {
    const [ax, ay] = ci(a), [bx, by] = ci(b);
    const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1);
    for (let s = 0; s <= steps; s++) grid[Math.round(ay + ((by - ay) * s) / steps) * W + Math.round(ax + ((bx - ax) * s) / steps)] = 1;
  };
  pts.forEach((ps, i) => {
    if (!ps.length || inFrame[i] >= 0) return;
    if (ents[i].type === 'CIRCLE' || ents[i].type === 'ARC') {
      const [a, b] = ps;
      mark(a, { x: b.x, y: a.y }); mark({ x: b.x, y: a.y }, b); mark(b, { x: a.x, y: b.y }); mark({ x: a.x, y: b.y }, a);
    } else if (ps.length === 1) mark(ps[0], ps[0]);
    else for (let k = 1; k < ps.length; k++) mark(ps[k - 1], ps[k]);
  });
  // Grow marks by two cells so a drawing's parts join, then label connected patches.
  const R = 2;
  const grown = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (grid[y * W + x])
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const X = x + dx, Y = y + dy;
      if (X >= 0 && Y >= 0 && X < W && Y < H) grown[Y * W + X] = 1;
    }
  const label = new Int32Array(W * H).fill(-1);
  const boxes: [number, number, number, number][] = [];
  const stack: number[] = [];
  for (let s = 0; s < W * H; s++) {
    if (!grown[s] || label[s] >= 0) continue;
    const id = boxes.length;
    const b: [number, number, number, number] = [W, H, -1, -1];
    label[s] = id;
    stack.push(s);
    while (stack.length) {
      const c = stack.pop()!;
      const x = c % W, y = (c / W) | 0;
      b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
      for (const n of [c - 1, c + 1, c - W, c + W]) {
        if (n < 0 || n >= W * H || label[n] >= 0 || !grown[n]) continue;
        if ((n === c - 1 && x === 0) || (n === c + 1 && x === W - 1)) continue;
        label[n] = id;
        stack.push(n);
      }
    }
    boxes.push(b);
  }
  const out: CadRegion[] = boxes.map((b, id) => ({ id, bbox: [x0 + b[0] * cell, y0 + b[1] * cell, x0 + (b[2] + 1) * cell, y0 + (b[3] + 1) * cell], n: 0, texts: [] }));
  pts.forEach((ps, i) => {
    if (!ps.length) return;
    const [gx, gy] = ci(ps[0]);
    const r = inFrame[i] >= 0 ? framed[inFrame[i]] : out[label[gy * W + gx]];
    if (!r) return;
    r.n++;
    const e = ents[i];
    if ((e.type === 'TEXT' || e.type === 'MTEXT') && e.text) {
      const t = cleanText(e.text);
      if (t) r.texts.push({ t: t.slice(0, 160), x: ps[0].x, y: ps[0].y, h: e.textHeight ?? e.height ?? 0 });
    } else if (e.type === 'DIMENSION' && e.measurement && e.textPoint) {
      r.texts.push({ t: `DIM ${Math.round(e.measurement * 1000) / 1000}`, x: e.textPoint.x, y: e.textPoint.y, h: 0 });
    }
  });
  const total = ents.length;
  // A frame is kept however little it holds (a cover sheet is mostly its title block).
  return [...framed.filter((r) => r.n >= 5), ...out.filter((r) => r.n >= Math.max(15, total * 0.002))]
    .map((r) => ({ ...r, texts: r.texts.sort((a, b) => b.h - a.h).slice(0, 600) }))
    .sort((a, b) => b.bbox[3] - a.bbox[3] || a.bbox[0] - b.bbox[0])
    .map((r, i) => ({ ...r, id: i + 1 }));
}

