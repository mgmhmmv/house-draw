/**
 * Existing drawings brought into a new project.
 *
 * POST /api/drawing/cad   body: the DWG or DXF file, header x-file-name
 *   Reads the file with LibreDWG (GPL: it runs here on the server and is never sent to browsers),
 *   and returns its units, the separate drawings in model space (sheets, plans) with the text found
 *   in each, and the drawing as plain vectors, so the browser can draw, crop and measure them.
 *   The vectors are streamed as they are read: a large drawing (furniture and planting blocks run to
 *   hundreds of thousands of paths) would not fit in the Worker's memory as one JSON string.
 *
 * POST /api/drawing/read  { pdf?: base64, regions?: string, units?: string, atolls: string[] }
 *   Claude reads the drawing: what it is, which sheets are the floor plans and site plan, and the
 *   project and client details from the title block.
 */
import { Dwg_File_Type, LibreDwg, createModule } from '@mlightcad/libredwg-web';
import wasm from '../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm';
import { Env, HttpError, json, readJson } from './http';
import { keepAliveJson, readClaudeStream } from './claudeStream';
import { cleanText, regions, vectorRows, type Ent } from './cadVectors';

export { cleanText };
export type { CadRegion, CadText } from './cadVectors';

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

const UNIT_M: Record<number, [string, number]> = { 1: ['in', 0.0254], 2: ['ft', 0.3048], 4: ['mm', 0.001], 5: ['cm', 0.01], 6: ['m', 1] };

async function handleCad(req: Request): Promise<Response> {
  try {
    return await openCad(req);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    // Say what LibreDWG ran into, so a failing file can be told apart from a server fault.
    console.error('cad open', e);
    const why = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    throw new HttpError(422, 'unreadable', `The CAD file could not be opened (${why.slice(0, 160)}).`);
  }
}

async function openCad(req: Request): Promise<Response> {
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
  const blocks = new Map<string, Ent[]>();
  for (const b of ((db.tables as { BLOCK_RECORD?: { entries?: { name: string; entities?: Ent[] }[] } }).BLOCK_RECORD?.entries ?? []))
    if (b.name && !b.name.startsWith('*Model') && !b.name.startsWith('*Paper') && b.entities?.length) blocks.set(b.name, b.entities);
  const units = UNIT_M[Number((db.header as { INSUNITS?: number }).INSUNITS)] ?? null;
  const head = JSON.stringify({ ok: true, name, units: units?.[0] ?? 'unknown', unitToM: units?.[1] ?? null, regions: regions(ents) });
  const layers: string[] = [];
  const texts: unknown[] = [];
  let rows: Iterator<import('./cadVectors').VectorRow> | null = vectorRows(ents, blocks, layers);
  let first = true;
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>(
    {
      start(c) {
        c.enqueue(enc.encode(`${head.slice(0, -1)},"vectors":{"paths":[`));
      },
      pull(c) {
        // About 256 KB at a time, read only as fast as the browser takes it.
        let out = '';
        while (rows && out.length < 256_000) {
          const r = rows.next();
          if (r.done) {
            rows = null;
            out += `],"texts":${JSON.stringify(texts)},"layers":${JSON.stringify(layers)}}}`;
            break;
          }
          const [k, row] = r.value;
          if (k === 't') texts.push(row);
          else {
            out += (first ? '' : ',') + JSON.stringify(row);
            first = false;
          }
        }
        if (out) c.enqueue(enc.encode(out));
        if (!rows) c.close();
      },
    },
    { highWaterMark: 1 },
  );
  return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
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
            level_m: { type: 'number', description: 'Finished floor level of this storey in metres above the natural ground (NGL / FGL / ±0.00), as written on the sections or elevations (e.g. +0.45, +3.65), or added up from their dimension chain when the levels are only dimensioned (e.g. ground floor 150 above NGL then 3000 per storey: 0.15, 3.15, 6.15). Leave out if neither is given.' },
            floor_to_floor_m: { type: 'number', description: 'Floor-to-floor height from this storey to the next in metres, as written or as the difference of the written levels. Leave out if not written.' },
          },
          required: ['name'],
        },
      },
      site_plan: {
        type: 'object',
        description: 'The site plan, if there is one: the sheet showing the plot boundary round the building with the roads named and the north arrow. Where there are several (a site plan and a site development or location plan), the one with the plot boundary and the roads.',
        properties: { region: { type: 'number' }, page: { type: 'number' } },
      },
      plot: { type: 'string', description: 'Plot size and shape if stated (e.g. "50 × 60 ft"), else empty.' },
      openings: {
        type: 'array',
        description: 'The door and window schedule, one entry per type tag (D1, D12, W06…), copied from the schedule table or the elevation of each type. Sizes exactly as written, in millimetres. Leave the array empty if the set has no schedule.',
        items: {
          type: 'object',
          properties: {
            tag: { type: 'string', description: 'The tag as written, e.g. D12 or W06.' },
            kind: { type: 'string', enum: ['door', 'window'] },
            width_mm: { type: 'number' },
            height_mm: { type: 'number' },
            sill_mm: { type: 'number', description: 'Windows: sill height above the floor, if written.' },
            type: { type: 'string', description: 'As described: e.g. "single swing timber", "double", "sliding", "louvred", "fixed glass", "aluminium casement".' },
          },
          required: ['tag', 'kind'],
        },
      },
      roof: { type: 'string', enum: ['flat', 'hip', 'gable', 'shed', ''], description: 'The roof form drawn, or empty.' },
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
          max_tokens: 8000,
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
