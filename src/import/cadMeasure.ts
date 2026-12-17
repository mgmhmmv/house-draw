/**
 * CAD drawings (DWG/DXF) measured as drawn, the same way PDF sheets are: the server turns the file
 * into plain vectors with their layers; each floor plan's region becomes a sheet for the plan
 * reader, and is drawn as a clean image to lie under the model as its reference.
 */
import type { MeasuredFloor } from './buildMeasured';
import { readPlan } from './readPlan';
import type { VPath, VText, VectorSheet, XY } from './vectors';

/** As the server sends them: paths [layer, kind (0 stroke, 1 fill), x0, y0, …], texts [layer, text, x, y, h, rot°]. */
export interface CadVectors {
  layers: string[];
  paths: (number | string)[][];
  texts: [number, string, number, number, number, number][];
}

export interface CadPlanRegion {
  name: string;
  bbox: [number, number, number, number];
  level?: number;
  f2f?: number;
}

/** The vectors inside one region, as a sheet. */
export function cadSheet(v: CadVectors, bbox: CadPlanRegion['bbox'], mmPerUnit?: number): VectorSheet {
  const pad = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]) * 0.01;
  const [x0, y0, x1, y1] = [bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad];
  const inside = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const paths: VPath[] = [];
  for (const row of v.paths) {
    const pts: XY[] = [];
    let any = false;
    for (let i = 2; i + 1 < row.length; i += 2) {
      const x = row[i] as number, y = row[i + 1] as number;
      pts.push([x, y]);
      if (!any && inside(x, y)) any = true;
    }
    if (any) paths.push({ layer: v.layers[row[0] as number] ?? '0', pts, kind: row[1] === 1 ? 'f' : 's', lw: 0 });
  }
  const texts: VText[] = v.texts.filter((t) => inside(t[2], t[3])).map((t) => ({ layer: v.layers[t[0]] ?? '0', s: t[1], x: t[2], y: t[3], h: t[4], rot: t[5] }));
  return { view: [x0, y0, x1, y1], paths, texts, layers: [...new Set(paths.map((p) => p.layer))], mmPerUnit };
}

/** Each named plan region read and kept when it is a plan (a grid fixed its scale, and it has walls). */
export function measureCad(v: CadVectors, regions: CadPlanRegion[], unitToM: number | null, phase: (s: string) => void): MeasuredFloor[] {
  const out: MeasuredFloor[] = [];
  const ok = (x?: number, lo = -2, hi = 60) => (typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? x : undefined);
  for (const r of regions) {
    phase(`Measuring ${r.name || 'the plan'}…`);
    const plan = readPlan(cadSheet(v, r.bbox, unitToM ? unitToM * 1000 : undefined));
    if (plan.walls.length < 4 || !plan.grid.x.length || !plan.grid.y.length) continue;
    const nm = r.name.replace(/\s*plan$/i, '').trim();
    out.push({ name: nm ? nm[0].toUpperCase() + nm.slice(1) : `Level ${out.length}`, plan, region: r.bbox, elevation: ok(r.level), floorToFloor: ok(r.f2f, 2.2, 8) });
  }
  return out;
}

/**
 * A floor's region drawn black on white, upright as the plan was read, and where it lies in plan
 * metres.
 */
export async function renderCadSheet(v: CadVectors, f: MeasuredFloor): Promise<{ blob: Blob; x: number; y: number; w: number; h: number } | null> {
  if (!f.region) return null;
  const sheet = cadSheet(v, f.region);
  const { rot, origin, scale } = f.plan.sheetToPlan;
  const ang = (-rot * Math.PI) / 180;
  const c = Math.cos(ang), s = Math.sin(ang);
  const up = ([x, y]: XY): XY => [x * c - y * s, -(x * s + y * c)];
  const corners = [up([sheet.view[0], sheet.view[1]]), up([sheet.view[2], sheet.view[1]]), up([sheet.view[0], sheet.view[3]]), up([sheet.view[2], sheet.view[3]])];
  const U0 = Math.min(...corners.map((p) => p[0])), U1 = Math.max(...corners.map((p) => p[0]));
  const V0 = Math.min(...corners.map((p) => p[1])), V1 = Math.max(...corners.map((p) => p[1]));
  const k = 4000 / Math.max(U1 - U0, V1 - V0);
  const W = Math.max(1, Math.round((U1 - U0) * k)), H = Math.max(1, Math.round((V1 - V0) * k));
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.lineWidth = 1.2;
  g.lineJoin = 'round';
  const px = (p: XY): XY => { const q = up(p); return [(q[0] - U0) * k, (q[1] - V0) * k]; };
  for (const p of sheet.paths) {
    g.beginPath();
    p.pts.forEach((pt, i) => { const [x, y] = px(pt); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    if (p.kind === 'f') {
      g.fillStyle = '#9a9a9a';
      g.fill();
    } else {
      g.strokeStyle = '#222';
      g.stroke();
    }
  }
  g.fillStyle = '#222';
  g.textBaseline = 'alphabetic';
  for (const t of sheet.texts) {
    const size = t.h * k;
    if (size < 3) continue;
    const [x, y] = px([t.x, t.y]);
    g.save();
    g.translate(x, y);
    g.rotate((-(t.rot - rot) * Math.PI) / 180);
    g.font = `${size}px sans-serif`;
    g.fillText(t.s, 0, 0);
    g.restore();
  }
  const blob = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/webp', 0.85));
  if (!blob) return null;
  return { blob, x: (U0 - origin[0]) * scale, y: (V0 - origin[1]) * scale, w: (U1 - U0) * scale, h: (V1 - V0) * scale };
}
