/**
 * Existing drawings brought into a new project.
 *
 * POST /api/drawing/cad   body: the DWG or DXF file, header x-file-name
 *   Reads the file with LibreDWG (GPL: it runs here on the server and is never sent to browsers),
 *   and returns the drawing as SVG, its units, and the separate drawings in model space (sheets,
 *   plans) with the text found in each, so the browser can show and crop them.
 *
 * POST /api/drawing/read  { pdf?: base64, regions?: string, units?: string, atolls: string[] }
 *   Claude reads the drawing: what it is, which sheets are the floor plans and site plan, and the
 *   project and client details from the title block.
 */
import { Dwg_File_Type, LibreDwg, createModule } from '@mlightcad/libredwg-web';
import wasm from '../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm';
import { Env, HttpError, json, readJson } from './http';
import { keepAliveJson, readClaudeStream } from './claudeStream';

const CAD_MAX = 60 * 1024 * 1024;
export const PDF_MAX = 20 * 1024 * 1024;

let lib: Promise<LibreDwg> | null = null;
function libredwg(): Promise<LibreDwg> {
  if (!lib) {
    lib = (async () => {
      // The Emscripten glue takes nodejs_compat's `process` for Node and tries to load files from
      // disk; marking it as a renderer makes it use the module handed to it instead.
      const proc = (globalThis as { process?: { type?: string } }).process;
      const was = proc?.type;
      if (proc) proc.type = 'renderer';
      try {
        const mod = await createModule({
          instantiateWasm(imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
            const inst = new WebAssembly.Instance(wasm as WebAssembly.Module, imports);
            done(inst, wasm as WebAssembly.Module);
            return inst.exports;
          },
        } as never);
        return LibreDwg.createByWasmInstance(mod);
      } finally {
        if (proc) proc.type = was;
      }
    })();
    lib.catch(() => (lib = null));
  }
  return lib;
}

type P = { x: number; y: number };
interface Ent {
  type: string;
  isInPaperSpace?: boolean;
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

const UNIT_M: Record<number, [string, number]> = { 1: ['in', 0.0254], 2: ['ft', 0.3048], 4: ['mm', 0.001], 5: ['cm', 0.01], 6: ['m', 1] };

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

function regions(ents: Ent[]): CadRegion[] {
  const pts = ents.map(points);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ps of pts) for (const p of ps) if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  if (!Number.isFinite(x0)) return [];

  // Sheets drawn in model space sit in frames, often edge to edge: each innermost frame is one
  // region. What lies outside every frame is grouped by the gaps between drawings.
  const extArea = (x1 - x0) * (y1 - y0);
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

async function handleCad(req: Request): Promise<Response> {
  const name = decodeURIComponent(req.headers.get('x-file-name') ?? 'drawing.dwg');
  const isDxf = /\.dxf$/i.test(name);
  if (!isDxf && !/\.dwg$/i.test(name)) throw new HttpError(400, 'unsupported', 'Upload a DWG or DXF file.');
  const buf = await req.arrayBuffer();
  if (buf.byteLength > CAD_MAX) throw new HttpError(413, 'payload_too_large', 'The file is larger than 60 MB.');
  const L = await libredwg();
  const ptr = L.dwg_read_data(isDxf ? new TextDecoder().decode(buf) : buf, isDxf ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
  if (ptr == null) throw new HttpError(422, 'unreadable', 'This file could not be read. Save it as DWG 2018 or DXF and try again.');
  let db;
  try {
    db = L.convert(ptr);
  } finally {
    L.dwg_free(ptr);
  }
  const ents = (db.entities as unknown as Ent[]).filter((e) => !e.isInPaperSpace);
  const units = UNIT_M[Number((db.header as { INSUNITS?: number }).INSUNITS)] ?? null;
  // Text with a bare & would make the SVG invalid XML.
  const svg = L.dwg_to_svg(db).replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
  return json({ ok: true, name, units: units?.[0] ?? 'unknown', unitToM: units?.[1] ?? null, regions: regions(ents), svg });
}

// ---- Reading the drawing with Claude --------------------------------------------------------

const MODELS = ['claude-sonnet-5-5', 'claude-sonnet-4-6', 'claude-haiku-5-5'];

const READ_TOOL = {
  name: 'drawing_summary',
  description: 'What this drawing is, where its plans are, and the project and client details it names.',
  input_schema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'One or two plain sentences: what the drawing shows (building type, floors, plot), as an architect would describe it to a colleague.' },
      project_name: { type: 'string', description: 'The project or house name in the title block, or empty.' },
      client: { type: 'string', description: 'The client or owner: the name written next to or under a CLIENT / OWNER / FOR label in the title block. Never the name under ARCHITECT, ENGINEER, DESIGNED BY, DRAWN BY or CHECKED BY. Empty if no client is labelled.' },
      phone: { type: 'string', description: "The client's contact number if the drawing gives one, else empty. Never the architect's or engineer's number." },
      street: { type: 'string', description: 'House name and road of the site, if given.' },
      atoll: { type: 'string', description: 'The atoll, exactly as one of the ATOLL NAMES given, or empty. Read abbreviations: GA = Gaafu Alif, GDh = Gaafu Dhaalu, HA = Haa Alif, HDh = Haa Dhaalu, Sh = Shaviyani, N = Noonu, R = Raa, B = Baa, Lh = Lhaviyani, K = Kaafu, AA = Alif Alif, ADh = Alif Dhaalu, V = Vaavu, M = Meemu, F = Faafu, Dh = Dhaalu, Th = Thaa, L = Laamu, Gn = Gnaviyani, S = Seenu (Addu).' },
      island: { type: 'string', description: 'The island, spelled as on the drawing, or empty.' },
      floors: {
        type: 'array',
        description: 'The floor plans, lowest first: one per storey, plus the roof plan if there is one. Leave out sections, elevations, details, schedules and structural or MEP plans.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'e.g. Ground floor plan' },
            region: { type: 'number', description: 'CAD only: the region id the plan is in.' },
            page: { type: 'number', description: 'PDF only: the page number the plan is on.' },
          },
          required: ['name'],
        },
      },
      site_plan: {
        type: 'object',
        description: 'The site plan, if there is one.',
        properties: { region: { type: 'number' }, page: { type: 'number' } },
      },
      plot: { type: 'string', description: 'Plot size and shape if stated (e.g. "50 × 60 ft"), else empty.' },
    },
    required: ['summary', 'floors'],
  },
};

async function handleRead(env: Env, req: Request): Promise<Response> {
  if (!env.ANTHROPIC_API_KEY) return json({ ok: false, error: 'NO_CLAUDE_KEY' }, { status: 503 });
  const body = await readJson<{ pdf?: string; regions?: string; units?: string; name?: string; atolls?: string[] }>(req, PDF_MAX * 1.4 + 2_000_000);
  if (!body.pdf && !body.regions) throw new HttpError(400, 'no_drawing');
  return keepAliveJson(async () => {
    const intro = `ATOLL NAMES: ${(body.atolls ?? []).join(', ')}\nFILE: ${body.name ?? ''}\n\n`;
    const content: unknown[] = body.pdf
      ? [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: body.pdf } }, { type: 'text', text: `${intro}This is an architectural drawing set. Read it and call drawing_summary.` }]
      : [{ type: 'text', text: `${intro}This CAD file was split into the separate drawings in its model space (REGIONS, with the text in each, tallest text first; units ${body.units}). Title blocks name the drawing and the client. Read it and call drawing_summary, giving region ids.\n\n${body.regions}` }];
    for (const model of MODELS) {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          max_tokens: 4000,
          stream: true,
          system: 'You read architectural drawings for a Maldivian practice. Always answer by calling drawing_summary. Report only what the drawing shows; leave a field empty rather than guess.',
          tools: [READ_TOOL],
          tool_choice: { type: 'auto' },
          messages: [{ role: 'user', content }],
        }),
      });
      if (resp.ok) {
        const data = await readClaudeStream(resp);
        const call = data.content.find((c) => c.type === 'tool_use');
        if (!call?.input) return json({ ok: false, error: 'The drawing could not be read.' }, { status: 502 });
        return json({ ok: true, read: call.input });
      }
      const err = await resp.text();
      console.error('drawing read', model, resp.status, err.slice(0, 400));
      if (resp.status !== 404 && !err.includes('not_found_error')) return json({ ok: false, error: resp.status === 413 ? 'The drawing is too large to read.' : 'The drawing could not be read.' }, { status: 502 });
    }
    return json({ ok: false, error: 'The drawing could not be read.' }, { status: 502 });
  });
}

export async function handleDrawing(env: Env, req: Request, path: string): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  if (path === '/api/drawing/cad') return handleCad(req);
  if (path === '/api/drawing/read') return handleRead(env, req);
  throw new HttpError(404, 'not_found');
}
