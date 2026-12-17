/**
 * Reads the floor plans of an uploaded PDF by measurement, in the browser: each plan sheet's
 * vectors go through the plan reader, and the sheets that come out as real plans (a grid that
 * fixes the scale, walls) become the floors of the project. Loaded only when a PDF is uploaded.
 */
import type { MeasuredFloor } from './buildMeasured';

export interface PdfPlanPage {
  name: string;
  page: number;
  /** Floor level and floor-to-floor height (m) as written on the drawing. */
  level?: number;
  f2f?: number;
}

export async function measurePdf(data: ArrayBuffer, pages: PdfPlanPage[], phase: (s: string) => void): Promise<MeasuredFloor[]> {
  const [pdfjs, worker, { pdfPageVectors }, { readPlan }] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'), import('./vectors'), import('./readPlan')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), verbosity: 0 }).promise;
  try {
    // The plans the reading named; every page when it named none.
    const list = pages.length ? pages.filter((p) => p.page >= 1 && p.page <= doc.numPages) : Array.from({ length: doc.numPages }, (_, i): PdfPlanPage => ({ name: '', page: i + 1 }));
    const out: MeasuredFloor[] = [];
    for (const p of list) {
      phase(`Measuring ${p.name || `page ${p.page}`}…`);
      const sheet = await pdfPageVectors(doc as never, p.page, pdfjs.OPS as never);
      const plan = readPlan(sheet);
      // A plan: the grid and its figures fixed the scale, and there are walls to build.
      if (plan.walls.length < 4 || !plan.grid.x.length || !plan.grid.y.length) continue;
      const nm = p.name.replace(/\s*plan$/i, '').trim();
      const ok = (v?: number, lo = -2, hi = 60) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
      out.push({ name: nm ? nm[0].toUpperCase() + nm.slice(1) : `Level ${out.length}`, plan, page: p.page, elevation: ok(p.level), floorToFloor: ok(p.f2f, 2.2, 8) });
    }
    return out;
  } finally {
    void doc.destroy();
  }
}

/** One page's vectors (the site plan), for the site reader. */
export async function pdfSheet(data: ArrayBuffer, page: number): Promise<import('./vectors').VectorSheet | null> {
  const [pdfjs, worker, { pdfPageVectors }] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'), import('./vectors')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), verbosity: 0 }).promise;
  try {
    return page >= 1 && page <= doc.numPages ? await pdfPageVectors(doc as never, page, pdfjs.OPS as never) : null;
  } finally {
    void doc.destroy();
  }
}

/**
 * Each floor's sheet as an upright image, placed in plan metres by the same mapping the plan was
 * read with, to lie under the model as its reference.
 */
export async function renderSheets(data: ArrayBuffer, floors: MeasuredFloor[]): Promise<{ page: number; blob: Blob; x: number; y: number; w: number; h: number }[]> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), verbosity: 0 }).promise;
  const out: { page: number; blob: Blob; x: number; y: number; w: number; h: number }[] = [];
  try {
    for (const f of floors) {
      if (!f.page) continue;
      const page = await doc.getPage(f.page);
      const [vx0, vy0, vx1, vy1] = page.view;
      const { rot, origin, scale } = f.plan.sheetToPlan;
      const ang = (-rot * Math.PI) / 180;
      const c = Math.round(Math.cos(ang) * 1e9) / 1e9;
      const s = Math.round(Math.sin(ang) * 1e9) / 1e9;
      const up = (x: number, y: number) => [x * c - y * s, -(x * s + y * c)];
      const corners = [up(vx0, vy0), up(vx1, vy0), up(vx0, vy1), up(vx1, vy1)];
      const U0 = Math.min(...corners.map((q) => q[0]));
      const V0 = Math.min(...corners.map((q) => q[1]));
      const Wu = Math.max(...corners.map((q) => q[0])) - U0;
      const Hu = Math.max(...corners.map((q) => q[1])) - V0;
      // About 4000 px on the long side: sharp enough to read the figures when zoomed in.
      const k = 4000 / Math.max(Wu, Hu);
      const vp = page.getViewport({ scale: k, rotation: 0 });
      const a = document.createElement('canvas');
      a.width = Math.ceil(vp.width);
      a.height = Math.ceil(vp.height);
      const ga = a.getContext('2d')!;
      ga.fillStyle = '#fff';
      ga.fillRect(0, 0, a.width, a.height);
      await page.render({ canvasContext: ga, viewport: vp }).promise;
      const b = document.createElement('canvas');
      b.width = Math.ceil(Wu * k);
      b.height = Math.ceil(Hu * k);
      const gb = b.getContext('2d')!;
      gb.setTransform(c, -s, s, c, (c * vx0 - s * vy1 - U0) * k, (-s * vx0 - c * vy1 - V0) * k);
      gb.drawImage(a, 0, 0);
      const blob = await new Promise<Blob | null>((ok) => b.toBlob(ok, 'image/webp', 0.82));
      if (!blob) continue;
      const r3 = (v: number) => Math.round(v * 1000) / 1000;
      out.push({ page: f.page, blob, x: r3((U0 - origin[0]) * scale), y: r3((V0 - origin[1]) * scale), w: r3(Wu * scale), h: r3(Hu * scale) });
      page.cleanup();
    }
  } finally {
    void doc.destroy();
  }
  return out;
}
