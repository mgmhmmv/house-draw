/**
 * An existing drawing (PDF, DWG or DXF) turned into what the AI architect reads: the PDF itself,
 * or the floor plans cut out of the CAD file as images with the text found in each. The drawing
 * is read first for what it is and for the project and client details in its title block.
 */
import { ATOLL_NAMES } from './maldivesLocations';
import type { MeasuredFloor } from '../../import/buildMeasured';
import type { CadVectors } from '../../import/cadMeasure';
import type { VectorSheet } from '../../import/vectors';

export interface DrawingRead {
  summary: string;
  project_name?: string;
  client?: string;
  phone?: string;
  street?: string;
  atoll?: string;
  island?: string;
  plot?: string;
  floors: { name: string; region?: number; page?: number; level_m?: number; floor_to_floor_m?: number }[];
  site_plan?: { region?: number; page?: number };
  /** The door and window schedule as written on the drawing. */
  openings?: ScheduleEntry[];
  roof?: 'flat' | 'hip' | 'gable' | 'shed' | '';
}
export interface ScheduleEntry {
  tag: string;
  kind: 'door' | 'window';
  width_mm?: number;
  height_mm?: number;
  sill_mm?: number;
  type?: string;
}

/** What goes to the architect with every request. */
export interface DrawingPayload {
  pdf?: string;
  images?: { label: string; data: string }[];
  notes?: string;
}

export interface Drawing {
  name: string;
  kind: 'pdf' | 'cad';
  read: DrawingRead;
  payload: DrawingPayload;
  /** Images to show the user what was found (CAD plans as cut out). */
  previews: { label: string; src: string }[];
  /** The plans read by measurement, to build the project exactly as drawn. */
  measured?: MeasuredFloor[];
  /** A CAD file's vectors, to draw each measured floor's region as its reference sheet. */
  cadVectors?: CadVectors;
  /** The site plan's vectors, read for north, the plot and the roads. */
  siteSheet?: VectorSheet;
}

interface CadText {
  t: string;
  x: number;
  y: number;
  h: number;
}
interface CadRegion {
  id: number;
  bbox: [number, number, number, number];
  n: number;
  texts: CadText[];
}

export const PDF_MAX = 20 * 1024 * 1024;
const CAD_MAX = 60 * 1024 * 1024;
/** Claude reads images up to about this many pixels on the long side without shrinking them. */
const IMG_PX = 1568;

const errorOf = async (r: Response, fallback: string) => {
  const j = await r.json().catch(() => null);
  if (j?.error === 'NO_CLAUDE_KEY') return 'AI is not set up on this server.';
  return (typeof j?.message === 'string' && j.message !== 'Something went wrong.' && j.message) || (typeof j?.error === 'string' && j.error.length < 200 && !/_/.test(j.error) && j.error) || fallback;
};

function base64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function read(body: Record<string, unknown>): Promise<DrawingRead> {
  const r = await fetch('/api/drawing/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, atolls: ATOLL_NAMES }) });
  const j = await r.json().catch(() => ({ ok: false }));
  if (!j.ok) throw new Error(j.error === 'NO_CLAUDE_KEY' ? 'AI is not set up on this server.' : typeof j.error === 'string' && j.error.length < 200 && !/_/.test(j.error) ? j.error : 'The drawing could not be read.');
  const d = j.read as DrawingRead;
  d.floors = Array.isArray(d.floors) ? d.floors : [];
  return d;
}

/** One part of the CAD drawing as a PNG (light lines on black, as in CAD), drawn from its vectors. */
async function renderRegion(v: CadVectors, bbox: CadRegion['bbox']): Promise<{ data: string; w: number; h: number; box: CadRegion['bbox'] }> {
  const pad = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]) * 0.02;
  const box: CadRegion['bbox'] = [bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad];
  const bw = box[2] - box[0], bh = box[3] - box[1];
  const k = IMG_PX / Math.max(bw, bh);
  const w = Math.max(1, Math.round(bw * k)), h = Math.max(1, Math.round(bh * k));
  const { cadSheet } = await import('../../import/cadMeasure');
  const sheet = cadSheet(v, bbox);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  // Drawing y runs up; the image's runs down.
  const px = (x: number, y: number): [number, number] => [(x - box[0]) * k, (box[3] - y) * k];
  g.lineWidth = 1;
  g.lineJoin = 'round';
  for (const p of sheet.paths) {
    g.beginPath();
    p.pts.forEach(([x, y], i) => (i ? g.lineTo(...px(x, y)) : g.moveTo(...px(x, y))));
    if (p.kind === 'f') {
      g.fillStyle = '#666';
      g.fill();
    } else {
      g.strokeStyle = '#ddd';
      g.stroke();
    }
  }
  g.fillStyle = '#fff';
  g.textBaseline = 'alphabetic';
  // Dimension figures carry no height: give them the sheet's usual text height.
  const hs = sheet.texts.map((t) => t.h).filter((x) => x > 0).sort((a, b) => a - b);
  const usual = hs[Math.floor(hs.length / 2)] ?? 0;
  for (const t of sheet.texts) {
    const size = (t.h || usual) * k;
    if (size < 4) continue;
    const [x, y] = px(t.x, t.y);
    g.save();
    g.translate(x, y);
    g.rotate((-t.rot * Math.PI) / 180);
    g.font = `${size}px sans-serif`;
    g.fillText(t.s, 0, 0);
    g.restore();
  }
  return { data: c.toDataURL('image/png').split(',')[1], w, h, box };
}

const fmt = (v: number) => (Math.round(v * 100) / 100).toString();

export async function readDrawing(file: File, phase: (s: string) => void): Promise<Drawing> {
  const name = file.name;
  if (/\.pdf$/i.test(name) || file.type === 'application/pdf') {
    if (file.size > PDF_MAX) throw new Error('The PDF is larger than 20 MB. Upload only the architectural sheets.');
    phase('Reading the drawing…');
    const pdf = base64(await file.arrayBuffer());
    const r = await read({ pdf, name });
    // Then each plan sheet measured from its own lines, so the model is the drawing, not a likeness.
    let measured: MeasuredFloor[] | undefined;
    try {
      const { measurePdf } = await import('../../import/pdfMeasure');
      const plans = r.floors.filter((f) => f.page && !/roof/i.test(f.name)).map((f) => ({ name: f.name, page: f.page!, level: f.level_m, f2f: f.floor_to_floor_m }));
      measured = await measurePdf(await file.arrayBuffer(), plans, phase);
    } catch (e) {
      console.warn('measured reading failed', e);
    }
    let siteSheet: VectorSheet | undefined;
    if (measured?.length && r.site_plan?.page) {
      phase('Reading the site plan…');
      const { pdfSheet } = await import('../../import/pdfMeasure');
      siteSheet = (await pdfSheet(await file.arrayBuffer(), Number(r.site_plan.page)).catch(() => null)) ?? undefined;
    }
    return { name, kind: 'pdf', read: r, measured, siteSheet, payload: { pdf, notes: r.floors.length ? `Floor plans: ${r.floors.map((f) => `${f.name}${f.page ? ` (page ${f.page})` : ''}`).join('; ')}.` : '' }, previews: [] };
  }
  if (!/\.(dwg|dxf)$/i.test(name)) throw new Error('Upload a PDF, DWG or DXF file.');
  if (file.size > CAD_MAX) throw new Error('The CAD file is larger than 60 MB.');
  phase('Opening the CAD file…');
  const r = await fetch('/api/drawing/cad', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, body: file });
  if (!r.ok) throw new Error(await errorOf(r, 'The CAD file could not be opened.'));
  const cad = (await r.json()) as { units: string; unitToM: number | null; regions: CadRegion[]; vectors: CadVectors };
  if (!cad.regions.length) throw new Error('No drawing was found in this file.');
  // Assume millimetres when the file does not say: Maldivian drawings are drawn in mm.
  const toM = cad.unitToM ?? 0.001;
  const units = cad.unitToM ? cad.units : 'unknown (probably mm)';

  phase('Finding the plans and client details…');
  let budget = 60000;
  const list = cad.regions
    .map((g) => {
      const size = `${fmt((g.bbox[2] - g.bbox[0]) * toM)} × ${fmt((g.bbox[3] - g.bbox[1]) * toM)} m`;
      // The tallest text, in reading order with positions, so a label ("CLIENT") pairs with the value under or beside it.
      const texts = g.texts
        .filter((t) => !t.t.startsWith('DIM '))
        .slice(0, 80)
        .sort((a, b) => b.y - a.y || a.x - b.x)
        .map((t) => `${JSON.stringify(t.t)}@${fmt((t.x - g.bbox[0]) * toM)},${fmt((t.y - g.bbox[1]) * toM)}`)
        .join(' ');
      return `REGION ${g.id}: ${size}, ${g.n} items. Text ("text"@x,y in m from the region's bottom-left): ${texts || '(none)'}`;
    })
    .filter((line) => (budget -= line.length) > 0)
    .join('\n');
  const rd = await read({ regions: list, units, name });

  // Cut out each floor plan (and the site plan) as an image, with the text found in it.
  const byId = new Map(cad.regions.map((g) => [g.id, g]));
  const wanted: { label: string; g: CadRegion }[] = [];
  for (const f of rd.floors) {
    const g = f.region != null ? byId.get(Number(f.region)) : undefined;
    if (g && !wanted.some((w) => w.g === g)) wanted.push({ label: f.name, g });
  }
  const site = rd.site_plan?.region != null ? byId.get(Number(rd.site_plan.region)) : undefined;
  if (site && !wanted.some((w) => w.g === site)) wanted.push({ label: 'Site plan', g: site });
  if (!wanted.length && cad.regions.length === 1) wanted.push({ label: 'Plan', g: cad.regions[0] });
  if (!wanted.length) throw new Error('No floor plan was found in this file. Upload the plans as a PDF instead.');

  const images: DrawingPayload['images'] = [];
  const previews: Drawing['previews'] = [];
  const notes: string[] = [`Drawing units: ${units}. 1 unit = ${toM} m.`];
  for (const [i, w] of wanted.slice(0, 6).entries()) {
    phase(`Cutting out ${w.label.toLowerCase()}…`);
    const im = await renderRegion(cad.vectors, w.g.bbox);
    images.push({ label: w.label, data: im.data });
    previews.push({ label: w.label, src: `data:image/png;base64,${im.data}` });
    const [bx0, by0, bx1, by1] = im.box;
    const texts = w.g.texts
      .slice(0, 400)
      .map((t) => `${JSON.stringify(t.t)} at (${fmt((t.x - bx0) * toM)}, ${fmt((t.y - by0) * toM)})`)
      .join('; ');
    notes.push(`Image ${i + 1} (${w.label}): ${im.w} × ${im.h} px covering ${fmt((bx1 - bx0) * toM)} × ${fmt((by1 - by0) * toM)} m, so 1 m = ${fmt(im.w / ((bx1 - bx0) * toM))} px. Text in it, at metres from its left and bottom edges: ${texts || '(none)'}`);
  }
  // Then each plan region measured from its own lines, as a PDF sheet is.
  let measured: MeasuredFloor[] | undefined;
  if (cad.vectors) {
    try {
      const { measureCad } = await import('../../import/cadMeasure');
      const plans = rd.floors
        .filter((f) => f.region != null && byId.has(Number(f.region)) && !/roof/i.test(f.name))
        .map((f) => ({ name: f.name, bbox: byId.get(Number(f.region))!.bbox, level: f.level_m, f2f: f.floor_to_floor_m }));
      measured = measureCad(cad.vectors, plans, cad.unitToM, phase);
    } catch (e) {
      console.warn('measured reading failed', e);
    }
  }
  let siteSheet: VectorSheet | undefined;
  if (cad.vectors && measured?.length && site) {
    const { cadSheet } = await import('../../import/cadMeasure');
    siteSheet = cadSheet(cad.vectors, site.bbox, cad.unitToM ? cad.unitToM * 1000 : undefined);
  }
  return { name, kind: 'cad', read: rd, measured, siteSheet, cadVectors: measured?.length ? cad.vectors : undefined, payload: { images, notes: notes.join('\n\n') }, previews };
}
