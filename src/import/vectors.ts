/**
 * A drawing sheet as plain vectors: every path with the layer it was drawn on, and every piece of
 * text with its position, size and angle. PDF pages (from ArchiCAD, AutoCAD, Revit…) and CAD
 * files both come down to this, and the plan reader works on it alone.
 *
 * Coordinates are the sheet's own units (PDF points, or CAD drawing units), y up as in the source.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';

export type XY = [number, number];

export interface VPath {
  layer: string;
  pts: XY[];
  /** Stroked, filled, or both. */
  kind: 's' | 'f' | 'fs';
  /** Line weight in sheet units. */
  lw: number;
}

export interface VText {
  s: string;
  x: number;
  y: number;
  /** Text height in sheet units. */
  h: number;
  /** Reading direction, degrees anticlockwise from +x. */
  rot: number;
  layer: string;
}

export interface VectorSheet {
  /** Page box [x0, y0, x1, y1]. */
  view: [number, number, number, number];
  paths: VPath[];
  texts: VText[];
  /** Layer names present on the sheet. */
  layers: string[];
  /** Millimetres per sheet unit when the source says (CAD drawing units); the plan reader prefers its dimension figures. */
  mmPerUnit?: number;
}

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ap = (m: M, x: number, y: number): XY => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Points along a cubic Bézier (so arcs such as door swings keep their shape). */
function bezier(p0: XY, p1: XY, p2: XY, p3: XY, n = 8): XY[] {
  const out: XY[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
  }
  return out;
}

/** Read one page of a PDF (1-based) as vectors. `OPS` is pdf.js's operator table. */
export async function pdfPageVectors(doc: PDFDocumentProxy, pageNo: number, OPS: Record<string, number>): Promise<VectorSheet> {
  const oc = await doc.getOptionalContentConfig();
  const groupName = (id: unknown): string | null => {
    try {
      return (oc as unknown as { getGroup(id: string): { name?: string } | null }).getGroup(String(id))?.name ?? null;
    } catch {
      return null;
    }
  };
  const page = await doc.getPage(pageNo);
  const ol = await page.getOperatorList();
  let ctm: M = [1, 0, 0, 1, 0, 0];
  let lw = 1;
  const stack: [M, number][] = [];
  const layers: (string | null)[] = [];
  const paths: VPath[] = [];
  const seen = new Set<string>();
  let pending: { layer: string; subs: XY[][]; lw: number } | null = null;
  const paint = new Map<number, VPath['kind']>([
    [OPS.stroke, 's'],
    [OPS.closeStroke, 's'],
    [OPS.fill, 'f'],
    [OPS.eoFill, 'f'],
    [OPS.fillStroke, 'fs'],
    [OPS.eoFillStroke, 'fs'],
    [OPS.closeFillStroke, 'fs'],
    [OPS.closeEOFillStroke, 'fs'],
  ]);
  for (let i = 0; i < ol.fnArray.length; i++) {
    const f = ol.fnArray[i];
    const a = ol.argsArray[i] as unknown[];
    if (f === OPS.save) stack.push([ctm, lw]);
    else if (f === OPS.restore) [ctm, lw] = stack.pop() ?? [ctm, lw];
    else if (f === OPS.transform) ctm = mul(ctm, a as M);
    else if (f === OPS.setLineWidth) lw = a[0] as number;
    else if (f === OPS.beginMarkedContentProps || f === OPS.beginMarkedContent) {
      const props = a[1] as { id?: string } | string | undefined;
      layers.push(a[0] === 'OC' && props ? groupName(typeof props === 'object' ? props.id : props) : null);
    } else if (f === OPS.endMarkedContent) layers.pop();
    else if (f === OPS.constructPath) {
      const ops = a[0] as number[];
      const c = a[1] as number[];
      let k = 0;
      const subs: XY[][] = [];
      let cur: XY[] | null = null;
      const last = (): XY => (cur && cur.length ? cur[cur.length - 1] : [0, 0]);
      for (const op of ops) {
        if (op === OPS.moveTo) {
          cur = [ap(ctm, c[k], c[k + 1])];
          subs.push(cur);
          k += 2;
        } else if (op === OPS.lineTo) {
          if (!cur) subs.push((cur = []));
          cur.push(ap(ctm, c[k], c[k + 1]));
          k += 2;
        } else if (op === OPS.curveTo) {
          if (!cur) subs.push((cur = []));
          cur.push(...bezier(last(), ap(ctm, c[k], c[k + 1]), ap(ctm, c[k + 2], c[k + 3]), ap(ctm, c[k + 4], c[k + 5])));
          k += 6;
        } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
          if (!cur) subs.push((cur = []));
          const p0 = last();
          const q1 = ap(ctm, c[k], c[k + 1]);
          const q2 = ap(ctm, c[k + 2], c[k + 3]);
          cur.push(...(op === OPS.curveTo2 ? bezier(p0, p0, q1, q2) : bezier(p0, q1, q2, q2)));
          k += 4;
        } else if (op === OPS.rectangle) {
          const [x, y, w, h] = c.slice(k, k + 4);
          k += 4;
          cur = [ap(ctm, x, y), ap(ctm, x + w, y), ap(ctm, x + w, y + h), ap(ctm, x, y + h), ap(ctm, x, y)];
          subs.push(cur);
        } else if (op === OPS.closePath) {
          if (cur && cur.length) cur.push(cur[0]);
        }
      }
      const layer = [...layers].reverse().find(Boolean) ?? '';
      pending = { layer, subs, lw: lw * Math.hypot(ctm[0], ctm[1]) };
    } else if (paint.has(f) && pending) {
      for (const s of pending.subs) if (s.length >= 2) paths.push({ layer: pending.layer, pts: s, kind: paint.get(f)!, lw: pending.lw });
      seen.add(pending.layer);
      pending = null;
    } else if (f === OPS.endPath) pending = null;
  }

  const tc = await page.getTextContent({ includeMarkedContent: true } as never);
  const texts: VText[] = [];
  const tl: (string | null)[] = [];
  for (const it of tc.items as { type?: string; tag?: string; id?: string; str?: string; transform?: number[] }[]) {
    if (it.type === 'beginMarkedContentProps' || it.type === 'beginMarkedContent') {
      tl.push(it.tag === 'OC' ? groupName(it.id) : null);
      continue;
    }
    if (it.type === 'endMarkedContent') {
      tl.pop();
      continue;
    }
    const s = it.str?.trim();
    if (!s || !it.transform) continue;
    const t = it.transform;
    texts.push({ s, x: t[4], y: t[5], h: Math.hypot(t[2], t[3]), rot: (Math.atan2(t[1], t[0]) * 180) / Math.PI, layer: [...tl].reverse().find(Boolean) ?? '' });
  }
  const v = page.view as number[];
  return { view: [v[0], v[1], v[2], v[3]], paths, texts, layers: [...seen] };
}
