/**
 * POST /api/ai/engineer — the structural engineer reviews the architect's proposed layout.
 *
 * The engineer reads the BS 8110 design the app's engine worked out for the layout (sent by the
 * app as plain facts) and the layout's own rule checks, and answers with concrete requests to the
 * architect. It argues from those numbers only and never sizes members itself: the engine does.
 */
import { Env, HttpError, json, readJson } from './http';
import { normalizeDesign, ruleChecks, type DesignForChecks } from './aiProject';

const MODELS = ['claude-sonnet-5-5', 'claude-sonnet-4-6', 'claude-haiku-5-5'];

/** Added when the layout was redrawn from the client's existing drawing. */
const EXISTING = `

THIS IS AN EXISTING DESIGN, redrawn from the client's own drawings: the plan, its size and its place on the plot are fixed. Do not ask to move, shrink or rearrange rooms or walls, or to change setbacks. Solve what you find with structure: strap or combined footings for edge columns on the boundary, deeper or wider beams, extra columns inside walls, transfer beams, a raft. Ask for a change to the plan only when no structural answer exists, and say so plainly. Approve when the frame can be made to work.`;

const SYSTEM = `You are the structural engineer of a small Maldivian practice, reviewing the architect's proposed house layout before it is drawn. You and the architect work as a team: the architect owns the plan and the client's brief; you own structural soundness, buildability and cost of the frame.

The app's structural engine has already designed the frame for this layout to BS 8110-1:1997 (C25 concrete, fy 460, residential loads 1.5 kPa, as in the practice's approved sets): beams, slabs, columns and footings. Its results are given to you as ENGINE FACTS. They are the only numbers you may rely on. Never size a member, invent a load or quote a figure that is not in the facts or the layout. Your job is to say what in the LAYOUT should change so the frame works well, and why, using those numbers.

What to look for, in order:
1. Anything the engine marks FAIL (beams, slabs, columns, footings, stairs): these must be resolved by changing the layout (split a room, add a wall line or a column on a grid line, shorten a span, move a room).
2. Long spans and deep beams: spans over 4.5 m, beams 600 deep or more (they drop low below door heads and cost steel). Ask for a column or wall line, or accept them when the brief needs the open space and the engine shows the beam works.
3. Load path: upper-floor walls and rooms standing on walls below; overhangs; offsets between floors under 0.6 m that make transfer beams.
4. Wet areas: upper bathrooms not over wet rooms below (sunk 160 mm slab, drain offsets).
5. Stairs: same opening on every floor, landing supported, rise and going in the facts.
6. Footings on the boundary (eccentric) and plot edges.

Each item: severity "must" (the frame fails or cannot be built as drawn) or "should" (works, but costly or poor practice). Ask for a specific, buildable change in plain words with grid sizes in metres. Respect the client's brief: when the open plan or a room size is part of the brief, prefer a structural answer (deeper beam that the facts show works, column in a wall) over taking the room away, and say so.
Reply by calling structural_review once. verdict "approve" when there are no "must" items left; otherwise "revise". At most 6 items, most important first. If the architect has answered an earlier review, acknowledge what was resolved and do not repeat settled points unless the facts show the problem is still there.`;

const TOOL = {
  name: 'structural_review',
  description: "The engineer's review of the proposed layout.",
  input_schema: {
    type: 'object',
    properties: {
      verdict: { type: 'string', enum: ['approve', 'revise'] },
      summary: { type: 'string', description: 'Two to four sentences to the architect: overall view of the frame and what matters most.' },
      items: {
        type: 'array',
        maxItems: 6,
        items: {
          type: 'object',
          properties: {
            topic: { type: 'string', description: 'Short label, e.g. "Lounge span", "Master bath drain".' },
            severity: { type: 'string', enum: ['must', 'should'] },
            finding: { type: 'string', description: 'What the engine facts show, with their numbers.' },
            request: { type: 'string', description: 'The specific layout change asked of the architect.' },
          },
          required: ['topic', 'severity', 'finding', 'request'],
        },
      },
    },
    required: ['verdict', 'summary', 'items'],
  },
};

export async function handleAiEngineer(env: Env, req: Request): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  if (!env.ANTHROPIC_API_KEY) return json({ ok: false, error: 'NO_CLAUDE_KEY' }, { status: 503 });
  const body = await readJson<{ design?: DesignForChecks & { name?: string; summary?: string }; facts?: string; history?: string; brief?: string; round?: number; existing?: boolean }>(req, 512 * 1024);
  normalizeDesign(body.design as unknown as Record<string, unknown>);
  if (!Array.isArray(body.design?.floors) || !body.design.floors.length) throw new HttpError(400, 'no_design');
  const layout = body.design.floors
    .map((f) => `${f.name}:\n${(f.rooms ?? []).map((r) => `  ${r.name} (${r.category}) x ${r.x} y ${r.y} w ${r.w} d ${r.d}`).join('\n')}`)
    .join('\n');
  const checks = ruleChecks(body.design)
    .map((c) => `${c.ok === false ? 'NOT MET' : c.ok ? 'met' : 'info'}: ${c.rule} — ${c.value}`)
    .join('\n');
  const content = [
    `CLIENT BRIEF:\n${String(body.brief ?? '').slice(0, 3000)}`,
    `ARCHITECT'S LAYOUT "${body.design.name ?? ''}" (metres; x east, y south; plot ${body.design.plot?.width} × ${body.design.plot?.depth}, building at ${body.design.offset?.x}, ${body.design.offset?.y}):\n${layout}`.slice(0, 8000),
    `PLANNING RULE CHECKS (measured on the layout):\n${checks}`,
    `ENGINE FACTS (BS 8110 design of this layout):\n${String(body.facts ?? '').slice(0, 6000)}`,
    body.history ? `EARLIER ROUNDS:\n${String(body.history).slice(0, 6000)}` : '',
    `This is review round ${Math.max(1, Number(body.round) || 1)}.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  let lastStatus = 502;
  let lastError = 'Claude request failed';
  for (const model of MODELS) {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 6000, output_config: { effort: 'low' }, system: body.existing ? SYSTEM + EXISTING : SYSTEM, tools: [TOOL], tool_choice: { type: 'auto' }, messages: [{ role: 'user', content }] }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { stop_reason?: string; content?: { type: string; input?: Record<string, unknown> }[] };
      const call = (data.content ?? []).find((c) => c.type === 'tool_use');
      if (!call?.input) return json({ ok: false, error: 'The engineer did not reply.' }, { status: 502 });
      return json({ ok: true, review: call.input, modelUsed: model });
    }
    lastStatus = resp.status;
    lastError = await resp.text();
    if (resp.status !== 404 && !lastError.includes('not_found_error')) break;
  }
  return json({ ok: false, error: lastError.length < 200 ? lastError : 'The engineer could not answer. Try again.' }, { status: lastStatus >= 500 ? 502 : lastStatus });
}
