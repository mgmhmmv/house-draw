/**
 * POST /api/ai/review { brief, checks, library } → { ok, summary, notes[] }
 *
 * A second look at a finished design. The standards engine has already checked it; the model
 * reads the plan and those findings, says what they mean and what rules cannot see (circulation,
 * privacy, ventilation paths, buildability), and may suggest precise edits. Edits are applied and
 * checked again by the engine in the app, which refuses any that make a standard fail.
 */
import { Env, HttpError, json, readJson } from './http';

const MODELS = ['claude-sonnet-5-5', 'claude-sonnet-4-6', 'claude-haiku-5-5'];

const SYSTEM = `You check house designs for a Maldivian practice. A standards engine (British Standards, Approved Documents) has already checked the design; its findings and the project brief are data for you to reason from.
Call "review" once.
- Judge what rules cannot: circulation and privacy, cross-ventilation and shade, kitchen/bath adjacency, furniture fit, wet areas stacking, structure sense (long spans, columns in the way), buildability on an island, anything that looks wrong.
- Explain the important engine findings in plain words and how to resolve them.
- Do not recompute or contradict the engine's numbers. Never choose door swings or hinges, stair dimensions, column, beam or footing sizes, loads or pipe sizes: the engine does. If you think an engine result looks wrong, say so in a note without edits.
- 2 to 7 notes, most important first. Short, specific, with element or room names.
- When a note can be fixed by precise edits, include them, using element ids from the brief (levels[].elements). Ops: move {id, dx, dy | x, y; openings: x or dx = metres along their wall}, resize {id, width, depth, height}, set {id, props} (openings: style, width, height, sillHeight, offset; rooms: name, category, ceilingHeight), add_opening {asset, wall_id, at, width, height, sill} (asset ids from LIBRARY), add_item {asset, x, y, rotation, level}, delete {id}, set_roof {props: pitchDeg, overhang, material}. No edits for changes that need walls moved: describe them.
- If the design is sound, say so and give few notes. Do not invent problems.`;

const TOOL = {
  name: 'review',
  description: 'The design review.',
  input_schema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'Two sentences: is the design sound, and the main thing to do.' },
      notes: {
        type: 'array',
        maxItems: 7,
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            why: { type: 'string', description: 'One to three sentences.' },
            severity: { type: 'string', enum: ['important', 'advice'] },
            edits: { type: 'array', items: { type: 'object', properties: { op: { type: 'string', enum: ['move', 'resize', 'set', 'add_opening', 'add_item', 'delete', 'set_roof'] }, id: { type: 'string' }, asset: { type: 'string' }, wall_id: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, dx: { type: 'number' }, dy: { type: 'number' }, at: { type: 'number' }, rotation: { type: 'number' }, width: { type: 'number' }, depth: { type: 'number' }, height: { type: 'number' }, sill: { type: 'number' }, level: { type: 'number' }, props: { type: 'object' } }, required: ['op'] } },
          },
          required: ['title', 'why', 'severity'],
        },
      },
    },
    required: ['summary', 'notes'],
  },
};

/** Ops a review may suggest; handing and locks are removed from any property change. */
const OPS = new Set(['move', 'resize', 'set', 'add_opening', 'add_item', 'delete', 'set_roof']);

export async function handleAiReview(env: Env, req: Request): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  if (!env.ANTHROPIC_API_KEY) return json({ ok: false, error: 'NO_CLAUDE_KEY' }, { status: 503 });
  const body = await readJson<{ brief?: unknown; checks?: unknown; library?: unknown }>(req, 768 * 1024);
  if (!body.brief) throw new HttpError(400, 'empty_brief');
  const library = Array.isArray(body.library) ? body.library.filter((x) => typeof x === 'string').slice(0, 300).join('\n') : '';
  const content = `PROJECT BRIEF (JSON):\n${JSON.stringify(body.brief)}\n\nSTANDARDS ENGINE FINDINGS (JSON):\n${JSON.stringify(body.checks ?? []).slice(0, 40000)}${library ? `\n\nLIBRARY (asset ids):\n${library}` : ''}\n\nReview this design.`;
  let status = 502;
  let error = 'Claude request failed';
  for (const model of MODELS) {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 8000, output_config: { effort: 'medium' }, system: SYSTEM, tools: [TOOL], tool_choice: { type: 'auto' }, messages: [{ role: 'user', content }] }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { stop_reason?: string; content?: { type: string; input?: { summary?: string; notes?: { title?: string; why?: string; severity?: string; edits?: { op?: string; props?: Record<string, unknown> }[] }[] } }[] };
      const call = (data.content ?? []).find((c) => c.type === 'tool_use');
      if (!call?.input || data.stop_reason === 'max_tokens') return json({ ok: false, error: 'The review did not come back complete. Try again.' }, { status: 502 });
      const notes = (call.input.notes ?? []).slice(0, 7).map((n) => ({
        title: String(n.title ?? '').slice(0, 160),
        why: String(n.why ?? '').slice(0, 900),
        severity: n.severity === 'important' ? 'important' : 'advice',
        edits: (Array.isArray(n.edits) ? n.edits : []).filter((e) => e && OPS.has(e.op ?? '')).slice(0, 20).map((e) => {
          if (!e.props) return e;
          const { swingDirection: _a, hinge: _b, swingLocked: _c, ...props } = e.props;
          return { ...e, props };
        }),
      }));
      return json({ ok: true, summary: String(call.input.summary ?? ''), notes, modelUsed: model });
    }
    status = resp.status;
    error = await resp.text();
    if (resp.status !== 404 && !error.includes('not_found_error')) break;
  }
  return json({ ok: false, error }, { status: status >= 500 ? 502 : status });
}
