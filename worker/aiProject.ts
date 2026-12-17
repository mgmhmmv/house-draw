/**
 * POST /api/ai/project — start a new project from a description.
 *
 * The architect model reads the brief (and whatever the New project form already knows), reasons
 * about it, and either asks for the few things it cannot design without, or returns a room
 * layout per floor that the app turns into walls, doors, windows, structure and services.
 * Layouts are checked here (rooms inside the plot, no overlaps, no gaps, reachable rooms) and
 * sent back once with the problems if they fail.
 */
import { attachedProblems, layoutProblems, wantsAttachedBaths } from '../shared/standards';
import { Env, HttpError, json, readJson } from './http';
import { keepAliveJson, readClaudeStream } from './claudeStream';

const MODELS = ['claude-sonnet-5-5', 'claude-sonnet-4-6', 'claude-haiku-5-5'];

const SYSTEM = `You are the design architect of a small Maldivian practice. A user wants a new house project. Think it through like an architect, then either ask for what is missing or design it.

MINIMUM INFORMATION needed before designing (from the brief, the known details, or the user's answers):
1. Plot size: width × depth in metres (or plot area with a shape you can assume, or "typical" — then use 12 × 18 m, a common Maldivian house plot).
2. Number of floors (storeys).
3. Number of bedrooms.
If ANY of these is missing or unclear, call ask_clarification. Ask only what you need (max 4 short questions), each with 2-4 sensible options. You may also ask about bathrooms, budget or must-haves in the same round if they would change the design, but never ask for things you can reasonably assume. Never ask the same thing twice: if the user answered vaguely or said "you decide", decide.

When you have the minimum, call design_house. Design rules:
- Plan coordinates in metres: x east, y south, origin at the north-west corner of the building. Every room is an axis-aligned rectangle {x, y, w, d}; w along x, d along y. Use 0.05 m precision (prefer 0.1).
- On each floor, rooms tile the footprint exactly: no overlaps, no gaps; together they form one solid outline (usually a rectangle or L). Upper floors sit within the ground floor outline.
- The building fits the plot with at least 1 m front (south) and rear setbacks and 0.6 m side setbacks where the plot allows (narrow plots: sides may be 0).
- Every room shares at least 1.0 m of wall with a circulation space (hallway, living, dining, or porch) or with the room it belongs to (en-suite bathroom to its bedroom), so it can have a door.
- ATTACHED BATHROOMS: set "attached_to" on EVERY bathroom: the exact name of its bedroom when it is attached (en-suite), or "" when it is a common bathroom. An attached bathroom is entered only from inside its bedroom and must share at least 1.0 m of wall with it; it needs no wall to a hall. When the user asks for attached bathrooms for every room, set attached_baths "all": every bedroom on every floor has its own bathroom beside it, never shared, never entered from a hall, living or dining room; add a separate small common WC on the ground floor for visitors when there is space. Otherwise set "some" or "none". The entrance is through a porch, hallway or living room on the south side.
- Minimum sizes: bedroom 3.0 × 3.0 (master 3.6 × 3.6), bathroom 1.6 × 2.2, kitchen 2.4 × 3.0, living 3.6 × 4.2, hallway width 1.2, stair 2.4 × 4.0 (U-shape). Bedroom 2 and up at least 8.1 m².
- You decide the layout only: rooms, adjacency, orientation. The app's British Standards engine then sets doors (position, hinge and swing), windows, stairs, structure, foundations, wind and rain design; do not describe those as your own decisions.
- Multi-storey: one room named "Stair" (category hallway) with the SAME rectangle on every floor it serves, plus circulation on each floor connecting to it.
- Maldivian practice: a front verandah (fenda / porch) is common; a prayer room, a separate laundry/wash area, a store, and bathrooms for every bedroom or close to them are valued; cross ventilation and shade matter; kitchens often open to a back yard.
- Name rooms plainly (Master Bedroom, Bedroom 2, Bath 1, Kitchen, Living, Dining, Hall, Porch, Stair, Laundry, Prayer, Store).
- Roof: hip or gable for houses, pitch 20-25°; flat only if asked (roof terrace). Use the form the user asks for.
- Units: work in metres. Convert feet (1 ft = 0.3048 m) and square feet (1 sq ft = 0.0929 m²): a 40 × 50 ft plot is 12.19 × 15.24 m. "2000 square" for a house plot means square feet. Room sizes: never smaller than the minimums above.
- Street / front: the street side is south (y increases to the south) unless the user says otherwise; the building's entrance and the plot gate face the street.
- A patio / sit-out is an outdoor room (category porch) beside the house, under the main roof only if it is inside the footprint.
SITE (fill "site"): if the user mentions a boundary / compound wall, gate, fence or plot edge, set boundary_wall true (height 1.8 m unless told). The gate is on the street side: give its centre (m from the plot's west corner for N/S sides), clear width (sliding or double-swing vehicle gate 3.0-3.6 m; just a pedestrian gate 1.0 m), a pedestrian door beside it (pedestrian_width 0.9, or 0 if not wanted), and canopy "gable" for a split / two-slope roof over the entrance ("flat" or "none" otherwise). meter_at_gate true when the electricity meter goes on the boundary wall or at the gate. Keep at least 1.5 m between the gate and the house for the entrance path.
SERVICES (fill "services"): rainwater runs direct to the garden; never add or mention a rainwater tank unless the user asks for one (then rainwater_tank_litres); ac_rooms = exact names of rooms that get a split AC (when the user says "all rooms except X", list every other habitable room; bedrooms always unless excluded); solar true/false; mdb_room and inverter_room = the exact name of an inside room with an outside wall and good ventilation (a store, laundry or utility; add a small "Store" or "Utility" room for them if needed).
FINISHES (fill "finishes"): floor_tile {size_mm, colour, hex} from the brief (2×2 ft = 600 mm; light grey ≈ #D9D9D6); wet_area_tile only if different. Choose good, durable finishes when the user leaves it to you, and say so in assumptions.
PLANNING RULES. Plan every house to these before you draw a room. They are the practice of an approved Maldivian 3-storey house set (Coral Berry, GA. Maamendhoo, Artefact 2025: plans, sections, ventilation schedule, BS 8110 structure) and the standards this app checks drawings against:
- Storeys: floor to floor 3.0 m; ground floor +150 mm above natural ground level; clear ceiling at least 2.3 m.
- Rooms (clear, Nationally described space standard): double bedroom ≥ 11.5 m² and 2.75 m wide (master 3.6 × 3.6 or more); single bedroom ≥ 7.5 m² and 2.15 m wide; bathroom ≥ 1.5 m wide for the WC access zone; hall 1.05 m clear (draw 1.2 m).
- Ventilation: every habitable room (bedroom, living, dining, kitchen, office, prayer) has at least one OUTSIDE wall, long enough for windows giving openable area of 10% of its floor (Maldives approval ventilation schedule). Bathrooms and toilets may be internal: they are mechanically ventilated with an extract fan. Plan for cross ventilation: openings on two sides of living spaces where possible.
- Stairs (AD K / BS 5395-1, as the reference set draws them, e.g. 16R × 0.188 / 15G × 0.225): rise 150-190 mm, going ≥ 225 mm, 2R+G 550-700, clear width ≥ 900 mm, headroom 2.0 m. A U-stair for 3.0 m needs about 2.4 × 3.6 m; a straight flight about 1.1 × 4.8 m. Same rectangle on every floor; arrive at a hall or landing, never inside a bedroom.
- Wet areas stack: upper-floor bathrooms sit over ground-floor bathrooms, kitchen or laundry, so drains drop straight and the 160 mm sunk wet-area slab lines up. Kitchen and laundry near the back yard and the septic / sewer side.
- Structure (BS 8110, C25): reinforced concrete frame. Walls of upper floors stand over walls below; keep room spans on the main grid at 3.0-4.5 m (5.0 m maximum) so beams stay 230 × 450 and slabs 140 mm. Line rooms up into clear grid lines both ways; avoid offsets under 0.6 m between floors.
- Site: front (street) setback ≥ 1.0 m for the gate and entrance path (1.5 m between gate and house), rear ≥ 1.0 m, sides 0.6 m where the plot allows. Keep a garbage storage area by the gate on the street side and space for a vehicle or motorbikes if asked. Boundary wall 1.8 m.
- Privacy and climate: bedrooms away from the street and the entrance; living and porch to the street; shade the west; prayer room facing the Qibla (north-west in the Maldives, about 300°) when one is asked for.

WORKING WITH THE ENGINEER: after you propose a design, the practice's structural engineer reviews it against the app's BS 8110 frame design and may send back items marked MUST or SHOULD. Treat the engineer as your colleague: resolve every MUST by changing the layout; take each SHOULD unless it breaks the client's brief, and then say why. Keep everything that was right, call design_house with the full revised design, mention the main structural changes in the planning note, and answer every item in planning.engineer. Do not ask the client questions in reply to an engineer's review.

Always reply by calling exactly one tool (ask_clarification or design_house), never with plain text.
Reasoning: in "reasoning" write a full planning note an architect would give the client, 180-350 words, in plain paragraphs: (1) what the brief asks for and what you assumed; (2) the site: plot, setbacks, entrance and orientation; (3) zoning floor by floor and why each room is where it is; (4) circulation and the stair; (5) ventilation and daylight; (6) wet-area stacking and the structural grid. Then fill "planning": every requirement of the brief with how the design meets it, and every PLANNING RULE above with the value this design achieves. Be truthful: if a rule is not met, say so and why.`;

const CATEGORIES = ['living', 'kitchen', 'dining', 'bedroom', 'bathroom', 'hallway', 'garage', 'office', 'utility', 'porch', 'balcony'];

const TOOLS = [
  {
    name: 'ask_clarification',
    description: 'Ask the user for the minimum information still missing before the house can be designed.',
    input_schema: {
      type: 'object',
      properties: {
        reasoning: { type: 'string', description: 'What you understood so far and why you need these answers (under 80 words).' },
        known: { type: 'array', items: { type: 'string' }, description: 'Facts you already have, as short phrases.' },
        questions: {
          type: 'array',
          maxItems: 4,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              question: { type: 'string' },
              options: { type: 'array', items: { type: 'string' }, maxItems: 4 },
            },
            required: ['id', 'question', 'options'],
          },
        },
      },
      required: ['reasoning', 'questions'],
    },
  },
  {
    name: 'design_house',
    description: 'Return the house design: plot, floors with their rooms as rectangles, and roof.',
    input_schema: {
      type: 'object',
      properties: {
        reasoning: { type: 'string', description: 'The planning note, 180-350 words: brief and assumptions, site, zoning per floor, circulation and stair, ventilation, wet stacking and structure.' },
        planning: {
          type: 'object',
          description: 'How the design answers the brief and the planning rules.',
          properties: {
            brief: { type: 'array', items: { type: 'object', properties: { requirement: { type: 'string' }, response: { type: 'string' } }, required: ['requirement', 'response'] }, description: 'Every requirement in the brief and answers, and how the design meets it.' },
            rules: { type: 'array', items: { type: 'object', properties: { rule: { type: 'string' }, design: { type: 'string' }, met: { type: 'boolean' } }, required: ['rule', 'design', 'met'] }, description: 'Each planning rule with the value this design achieves.' },
            engineer: { type: 'array', items: { type: 'object', properties: { topic: { type: 'string' }, response: { type: 'string' }, accepted: { type: 'boolean' } }, required: ['topic', 'response', 'accepted'] }, description: "Only after a structural engineer's review: your answer to each of the engineer's items, what you changed, or why not." },
          },
          required: ['brief', 'rules'],
        },
        name: { type: 'string', description: 'Short project name, e.g. "3-bed family house, Hulhumalé".' },
        summary: { type: 'string', description: 'One or two sentences describing the design.' },
        plot: { type: 'object', properties: { width: { type: 'number' }, depth: { type: 'number' } }, required: ['width', 'depth'] },
        offset: { type: 'object', description: 'Position of the building origin inside the plot (setbacks): x from the west boundary, y from the north boundary.', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
        floors: {
          type: 'array',
          minItems: 1,
          maxItems: 4,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              rooms: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    category: { type: 'string', enum: CATEGORIES },
                    x: { type: 'number' },
                    y: { type: 'number' },
                    w: { type: 'number' },
                    d: { type: 'number' },
                    attached_to: { type: 'string', description: 'Bathrooms only: exact name of the bedroom it is attached to, or "" for a common bathroom.' },
                  },
                  required: ['name', 'category', 'x', 'y', 'w', 'd'],
                },
              },
            },
            required: ['name', 'rooms'],
          },
        },
        roof: { type: 'object', properties: { type: { type: 'string', enum: ['hip', 'gable', 'shed', 'flat'] }, pitchDeg: { type: 'number' } }, required: ['type', 'pitchDeg'] },
        attached_baths: { type: 'string', enum: ['all', 'some', 'none'], description: '"all" when the user wants a bathroom attached to every bedroom.' },
        assumptions: { type: 'array', items: { type: 'string' } },
        site: {
          type: 'object',
          properties: {
            boundary_wall: { type: 'boolean' },
            wall_height: { type: 'number' },
            gate: {
              type: 'object',
              properties: {
                side: { type: 'string', enum: ['N', 'S', 'E', 'W'] },
                centre: { type: 'number', description: 'Metres along the side from its west (N/S) or north (E/W) corner.' },
                width: { type: 'number' },
                kind: { type: 'string', enum: ['sliding', 'swing_double', 'timber', 'pedestrian'] },
                canopy: { type: 'string', enum: ['gable', 'flat', 'none'] },
                pedestrian_width: { type: 'number' },
              },
            },
            meter_at_gate: { type: 'boolean' },
          },
        },
        services: {
          type: 'object',
          properties: {
            ac_rooms: { type: 'array', items: { type: 'string' } },
            solar: { type: 'boolean' },
            rainwater_tank_litres: { type: 'number', description: 'Only when the user asks for a rainwater tank. Otherwise leave out: rainwater runs to the garden.' },
            mdb_room: { type: 'string' },
            inverter_room: { type: 'string' },
          },
        },
        finishes: {
          type: 'object',
          properties: {
            floor_tile: { type: 'object', properties: { size_mm: { type: 'number' }, colour: { type: 'string' }, hex: { type: 'string' } } },
            wet_area_tile: { type: 'object', properties: { size_mm: { type: 'number' }, colour: { type: 'string' }, hex: { type: 'string' } } },
          },
        },
      },
      required: ['reasoning', 'planning', 'name', 'summary', 'plot', 'offset', 'floors', 'roof', 'attached_baths'],
    },
  },
];

interface RoomIn {
  name: string;
  category: string;
  x: number;
  y: number;
  w: number;
  d: number;
}
export interface DesignIn {
  attached_baths?: string;
  plot: { width: number; depth: number };
  offset: { x: number; y: number };
  floors: { name: string; rooms: RoomIn[] }[];
}

/** Problems an architect would spot at a glance; empty when the layout can be built. */
export function checkDesign(d: DesignIn): string[] {
  const out: string[] = [];
  if (!Array.isArray(d?.floors) || !d.floors.length) return ['No floors: give floors as a list of { name, rooms }.'];
  const eps = 0.02;
  d.floors.forEach((f, fi) => {
    const rooms = (f.rooms ?? []).filter((r) => r.w > 0 && r.d > 0);
    if (!rooms.length) out.push(`Floor ${fi + 1} has no rooms.`);
    // Overlaps.
    for (let i = 0; i < rooms.length; i++)
      for (let j = i + 1; j < rooms.length; j++) {
        const a = rooms[i];
        const b = rooms[j];
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y);
        if (ox > eps && oy > eps) out.push(`${f.name}: "${a.name}" and "${b.name}" overlap by ${ox.toFixed(2)} × ${oy.toFixed(2)} m.`);
      }
    // Inside the plot.
    for (const r of rooms) {
      const px = d.offset.x + r.x;
      const py = d.offset.y + r.y;
      if (px < -eps || py < -eps || px + r.w > d.plot.width + eps || py + r.d > d.plot.depth + eps) out.push(`${f.name}: "${r.name}" is outside the plot.`);
    }
    // Gaps: area of the bounding box not covered, sampled on a 0.1 m grid inside the outline.
    const minX = Math.min(...rooms.map((r) => r.x));
    const minY = Math.min(...rooms.map((r) => r.y));
    const maxX = Math.max(...rooms.map((r) => r.x + r.w));
    const maxY = Math.max(...rooms.map((r) => r.y + r.d));
    const inRoom = (x: number, y: number) => rooms.some((r) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.d);
    let holes = 0;
    for (let x = minX + 0.05; x < maxX; x += 0.1)
      for (let y = minY + 0.05; y < maxY; y += 0.1) {
        if (inRoom(x, y)) continue;
        // A hole is uncovered but enclosed on both axes (not just an L-shaped outline's notch).
        const left = rooms.some((r) => r.y < y && r.y + r.d > y && r.x + r.w <= x + 1e-6);
        const right = rooms.some((r) => r.y < y && r.y + r.d > y && r.x >= x - 1e-6);
        const up = rooms.some((r) => r.x < x && r.x + r.w > x && r.y + r.d <= y + 1e-6);
        const down = rooms.some((r) => r.x < x && r.x + r.w > x && r.y >= y - 1e-6);
        if (left && right && up && down) holes++;
      }
    if (holes * 0.01 > 0.3) out.push(`${f.name}: about ${(holes * 0.01).toFixed(1)} m² inside the outline is not part of any room; rooms must tile the floor with no gaps.`);
    // Reachability: rooms touching along ≥ 0.9 m form a graph from the circulation rooms.
    const touch = (a: RoomIn, b: RoomIn) => {
      const vx = Math.abs(a.x + a.w - b.x) < eps || Math.abs(b.x + b.w - a.x) < eps;
      const hy = Math.abs(a.y + a.d - b.y) < eps || Math.abs(b.y + b.d - a.y) < eps;
      if (vx) return Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) >= 0.9;
      if (hy) return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) >= 0.9;
      return false;
    };
    const circ = (r: RoomIn) => ['hallway', 'living', 'dining', 'porch'].includes(r.category);
    const seen = new Set<number>();
    const queue = rooms.map((r, i) => (circ(r) ? i : -1)).filter((i) => i >= 0);
    queue.forEach((i) => seen.add(i));
    while (queue.length) {
      const i = queue.shift()!;
      rooms.forEach((r, j) => {
        if (!seen.has(j) && touch(rooms[i], r)) {
          seen.add(j);
          queue.push(j);
        }
      });
    }
    rooms.forEach((r, i) => !seen.has(i) && out.push(`${f.name}: "${r.name}" cannot be reached (no 0.9 m shared wall with a hall, living, dining or a room connected to them).`));
  });
  if (d.attached_baths === 'all') out.unshift(...attachedProblems(d.floors));
  // The same room, hall and stair limits the built design is checked against.
  out.push(...layoutProblems(d.floors));
  return out.slice(0, 14);
}

export interface RuleCheck {
  rule: string;
  value: string;
  ok: boolean | null;
}

/**
 * The planning rules measured on the design itself, so the note the client reads does not rest
 * on the model's word: setbacks, coverage, room sizes, outside walls for ventilation, stair,
 * wet-area stacking, spans and upper floors over the ground floor.
 */
export function ruleChecks(d: DesignIn): RuleCheck[] {
  const out: RuleCheck[] = [];
  if (!Array.isArray(d?.floors) || !d.floors.length || !d.plot) return out;
  // The model sometimes sends numbers as strings: read them as numbers, and skip the site rules if they are not.
  d = { ...d, plot: { width: Number(d.plot.width), depth: Number(d.plot.depth) }, offset: { x: Number(d.offset?.x ?? 0), y: Number(d.offset?.y ?? 0) } };
  if (![d.plot.width, d.plot.depth, d.offset.x, d.offset.y].every(Number.isFinite)) out.push({ rule: 'Plot and setbacks', value: 'The plot size or the building position is missing', ok: false });
  const f2 = (n: number) => n.toFixed(2);
  const floors = d.floors.map((f) => ({ ...f, rooms: (f.rooms ?? []).filter((r) => r.w > 0 && r.d > 0) }));
  const box = (rooms: RoomIn[]) => ({ x0: Math.min(...rooms.map((r) => r.x)), y0: Math.min(...rooms.map((r) => r.y)), x1: Math.max(...rooms.map((r) => r.x + r.w)), y1: Math.max(...rooms.map((r) => r.y + r.d)) });
  const g = floors[0].rooms.length && Number.isFinite(d.plot.width + d.plot.depth + d.offset.x + d.offset.y) ? box(floors[0].rooms) : null;
  if (g) {
    const west = d.offset.x + g.x0;
    const north = d.offset.y + g.y0;
    const east = d.plot.width - d.offset.x - g.x1;
    const south = d.plot.depth - d.offset.y - g.y1;
    out.push({ rule: 'Front (street) setback ≥ 1.0 m', value: `${f2(south)} m`, ok: south >= 0.98 });
    out.push({ rule: 'Rear setback ≥ 1.0 m', value: `${f2(north)} m`, ok: north >= 0.98 });
    out.push({ rule: 'Side setbacks 0.6 m where the plot allows', value: `W ${f2(west)} m · E ${f2(east)} m`, ok: west >= 0.58 && east >= 0.58 ? true : d.plot.width < 10 ? null : false });
    const foot = floors[0].rooms.filter((r) => !['porch', 'balcony'].includes(r.category)).reduce((a, r) => a + r.w * r.d, 0);
    out.push({ rule: 'Plot coverage (ground floor, enclosed)', value: `${foot.toFixed(1)} m² of ${(d.plot.width * d.plot.depth).toFixed(1)} m² = ${((foot / (d.plot.width * d.plot.depth)) * 100).toFixed(0)}%`, ok: null });
  }
  const e = 0.03;
  const shared = (a: RoomIn, b: RoomIn) =>
    Math.abs(a.x + a.w - b.x) < e || Math.abs(b.x + b.w - a.x) < e ? Math.max(0, Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y)) : Math.abs(a.y + a.d - b.y) < e || Math.abs(b.y + b.d - a.y) < e ? Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) : 0;
  const small: string[] = [];
  const noOutside: string[] = [];
  const wide: string[] = [];
  let habitable = 0;
  for (const f of floors) {
    for (const r of f.rooms) {
      const clear = Math.min(r.w, r.d) - 0.17;
      const area = (r.w - 0.17) * (r.d - 0.17);
      if (r.category === 'bedroom') {
        const master = /master/i.test(r.name);
        if (master ? area < 11.5 || clear < 2.75 : area < 7.5 || clear < 2.15) small.push(`${r.name} ${area.toFixed(1)} m²`);
      }
      if (['bedroom', 'living', 'dining', 'kitchen', 'office'].includes(r.category) || /prayer/i.test(r.name)) {
        habitable++;
        // Perimeter less the walls shared with other rooms on this floor = outside wall.
        const outside = 2 * (r.w + r.d) - f.rooms.filter((o) => o !== r).reduce((a, o) => a + shared(r, o), 0);
        if (outside < 1.2) noOutside.push(`${r.name} (${f.name})`);
      }
      if (!['porch', 'balcony'].includes(r.category) && Math.min(r.w, r.d) > 5.05) wide.push(`${r.name} ${f2(Math.min(r.w, r.d))} m`);
    }
  }
  out.push({ rule: 'Bedrooms: double ≥ 11.5 m² / single ≥ 7.5 m² clear', value: small.length ? `Small: ${small.join(', ')}` : 'All bedrooms meet it', ok: !small.length });
  out.push({ rule: 'Habitable rooms on an outside wall (10% openable ventilation)', value: noOutside.length ? `No outside wall: ${noOutside.join(', ')}` : `${habitable} of ${habitable} rooms`, ok: !noOutside.length });
  out.push({ rule: 'Spans on the structural grid ≤ 5.0 m', value: wide.length ? `Wide: ${wide.join(', ')} (needs a beam or column line)` : 'All rooms within 5.0 m', ok: !wide.length });
  if (floors.length > 1) {
    const stairs = floors.map((f) => f.rooms.find((r) => /stair/i.test(r.name)));
    const s0 = stairs[0];
    const same = s0 && stairs.every((s) => s && Math.abs(s.x - s0.x) < e && Math.abs(s.y - s0.y) < e && Math.abs(s.w - s0.w) < e && Math.abs(s.d - s0.d) < e);
    if (s0) {
      const short = Math.min(s0.w, s0.d);
      const long = Math.max(s0.w, s0.d);
      const fits = short >= 2.0 ? long >= 3.0 : short >= 1.1 && long >= 4.6;
      out.push({ rule: 'Stair: rise ≤ 190, going ≥ 225, width ≥ 900, same on every floor', value: `${f2(s0.w)} × ${f2(s0.d)} m ${short >= 2.0 ? 'U-stair' : 'straight'}${same ? ', stacked' : ', NOT the same on every floor'}`, ok: fits && !!same });
    } else out.push({ rule: 'Stair on every floor', value: 'No stair', ok: false });
    // Upper floors over the ground floor; wet areas over wet areas.
    const overlap = (a: RoomIn, b: RoomIn) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y));
    const wet = (r: RoomIn) => ['bathroom', 'kitchen', 'utility'].includes(r.category) || /laundry|wash|wc|toilet/i.test(r.name);
    let stacked = 0;
    const loose: string[] = [];
    const outside: string[] = [];
    floors.slice(1).forEach((f, i) => {
      const below = floors[i].rooms;
      for (const r of f.rooms) {
        const over = below.reduce((a, b) => a + overlap(r, b), 0);
        if (over < r.w * r.d - 0.05 && !['balcony'].includes(r.category)) outside.push(`${r.name} (${f.name})`);
        if (r.category !== 'bathroom') continue;
        const onWet = below.filter(wet).reduce((a, b) => a + overlap(r, b), 0);
        if (onWet >= 0.5 * r.w * r.d) stacked++;
        else loose.push(`${r.name} (${f.name})`);
      }
    });
    out.push({ rule: 'Upper-floor bathrooms over wet areas below', value: loose.length ? `${stacked} stacked; not over a wet area: ${loose.join(', ')}` : `${stacked} of ${stacked} stacked`, ok: loose.length ? false : stacked ? true : null });
    out.push({ rule: 'Upper floors within the floor below (walls stand on walls)', value: outside.length ? `Overhang: ${outside.join(', ')}` : 'Yes', ok: !outside.length });
  }
  return out;
}

export type DesignForChecks = DesignIn;

/**
 * The model now and then returns a nested part of the design (floors, plot, roof…) as a JSON
 * string instead of an object. Read those back into objects before anything checks or builds it.
 */
export function normalizeDesign(input: Record<string, unknown> | undefined): void {
  if (!input) return;
  for (const k of ['floors', 'plot', 'offset', 'roof', 'site', 'services', 'finishes', 'planning', 'assumptions']) {
    const v = input[k];
    if (typeof v === 'string') {
      try {
        input[k] = JSON.parse(v);
      } catch {
        /* left as is; the checks report it */
      }
    }
  }
  const floors = input.floors as { rooms?: unknown }[] | undefined;
  if (Array.isArray(floors)) for (const f of floors) if (typeof f?.rooms === 'string') try { f.rooms = JSON.parse(f.rooms as string); } catch { /* reported by the checks */ }
}

type Msg = { role: 'user' | 'assistant'; content: string | unknown[] };

/** A drawing the user uploaded: the PDF itself, or plan images cut from a CAD file with their text. */
interface DrawingIn {
  pdf?: string;
  images?: { label: string; data: string }[];
  notes?: string;
}

const FROM_DRAWING = `

FROM AN EXISTING DRAWING: the user attached a drawing (PDF pages, or plan images cut from their CAD file with the text found in each). Your job is to REDRAW that building as this project, not to design a new one.
- Read the floor plans closely: overall dimensions, the grid and dimension strings, every room with its name and size, wall positions, doors, windows, the stair, and each floor. Read the site plan for the plot size, setbacks and the street side.
- Reproduce the layout as faithfully as design_house allows: same rooms, same sizes and positions (to 0.1 m), same floors, same roof type. Round to the drawing's own dimensions. Where a room is not a rectangle, use the rectangle that best fits it and say so in assumptions.
- For CAD images the notes give each image's extent in metres and the text found in it with positions (metres from the image's left and bottom edges); dimension values (DIM) are in the drawing's units. Trust dimensions over measuring the picture.
- Do not "improve" the plan. The rule checks are reported, not enforced: an existing design may differ from the reference set. Mention real problems you notice in the planning note.
- Only call ask_clarification if a floor plan cannot be read at all. The user's own text, if any, says what to change from the drawing.`

async function callClaude(env: Env, messages: Msg[], system = SYSTEM) {
  let lastStatus = 502;
  let lastError = 'Claude request failed';
  for (const model of MODELS) {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      // Medium effort: enough thought for a sound layout without spending the output on it.
      body: JSON.stringify({ model, max_tokens: 32000, stream: true, output_config: { effort: 'medium' }, system, tools: TOOLS, tool_choice: { type: 'auto' }, messages }),
    });
    if (resp.ok) {
      const data = await readClaudeStream(resp);
      // A reply cut off at the token limit carries a partial design: never build from it.
      if (data.stop_reason === 'max_tokens') return { ok: false as const, status: 502, error: 'The design ran too long. Try a simpler brief or fewer floors.' };
      if (data.stop_reason === 'refusal') return { ok: false as const, status: 502, error: 'The architect declined this request.' };
      const call = (data.content ?? []).find((c) => c.type === 'tool_use');
      return { ok: true as const, call, model };
    }
    lastStatus = resp.status;
    lastError = await resp.text();
    if (resp.status !== 404 && !lastError.includes('not_found_error')) break;
  }
  return { ok: false as const, status: lastStatus, error: lastError };
}

export async function handleAiProject(env: Env, req: Request): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  if (!env.ANTHROPIC_API_KEY) return json({ ok: false, error: 'NO_CLAUDE_KEY' }, { status: 503 });
  const body = await readJson<{ known?: Record<string, string>; turns?: { role: 'user' | 'assistant'; text: string }[]; drawing?: DrawingIn }>(req, 30 * 1024 * 1024);
  // A design can take minutes: answer at once and keep the browser's connection alive meanwhile.
  return keepAliveJson(() => designFrom(env, body));
}

async function designFrom(env: Env, body: { known?: Record<string, string>; turns?: { role: 'user' | 'assistant'; text: string }[]; drawing?: DrawingIn }): Promise<Response> {
  const turns = (Array.isArray(body.turns) ? body.turns : [])
    .filter((t) => (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string' && t.text.trim())
    .slice(-12)
    .map((t) => ({ role: t.role, content: t.text.slice(0, t.role === 'assistant' ? 16000 : 4000) }));
  if (!turns.length || turns[0].role !== 'user') throw new HttpError(400, 'empty_brief');
  const known = Object.entries(body.known ?? {})
    .filter(([, v]) => typeof v === 'string' && v.trim())
    .map(([k, v]) => `${k}: ${String(v).slice(0, 200)}`)
    .join('\n');
  const messages: Msg[] = [];
  for (const [i, t] of turns.entries()) {
    const content = i === 0 && known ? `KNOWN FROM THE NEW PROJECT FORM:\n${known}\n\nBRIEF:\n${t.content}` : t.content;
    const last = messages[messages.length - 1];
    if (last && last.role === t.role) last.content += `\n\n${content}`;
    else messages.push({ role: t.role, content });
  }
  // An uploaded drawing goes in front of the first message, marked for caching: every revision
  // round sends it again.
  const drawing = body.drawing?.pdf || body.drawing?.images?.length ? body.drawing : undefined;
  if (drawing) {
    const blocks: Record<string, unknown>[] = [];
    if (drawing.pdf) blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: drawing.pdf } });
    for (const [i, im] of (drawing.images ?? []).slice(0, 6).entries()) {
      blocks.push({ type: 'text', text: `Image ${i + 1}: ${String(im.label).slice(0, 120)}` });
      blocks.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: im.data } });
    }
    blocks[blocks.length - 1].cache_control = { type: 'ephemeral' };
    if (drawing.notes) blocks.push({ type: 'text', text: `DRAWING NOTES:\n${String(drawing.notes).slice(0, 60000)}` });
    blocks.push({ type: 'text', text: String(messages[0].content) });
    messages[0] = { role: 'user', content: blocks };
  }
  const system = drawing ? SYSTEM + FROM_DRAWING : SYSTEM;

  // What the user asked for holds whatever the model says about it.
  const everyBath = wantsAttachedBaths(turns.filter((t) => t.role === 'user').map((t) => t.content).join('. ') + `. ${known}`);
  let res = await callClaude(env, messages, system);
  if (!res.ok) return json({ ok: false, error: res.error }, { status: res.status >= 500 ? 502 : res.status });
  // Two rounds of self-correction if the layout does not hold together.
  for (let attempt = 0; attempt < 3 && res.ok && res.call?.name === 'design_house'; attempt++) {
    normalizeDesign(res.call.input);
    if (everyBath && res.call.input) res.call.input.attached_baths = 'all';
    const problems = checkDesign(res.call.input as unknown as DesignIn);
    // Rooms without an outside wall cannot be ventilated, and a stair that does not stack cannot be built: send those back too.
    // (Not for a redrawn drawing: it keeps the design as drawn.)
    if (!drawing) for (const c of ruleChecks(res.call.input as unknown as DesignIn)) if (c.ok === false && /outside wall|Stair/.test(c.rule)) problems.push(`${c.rule}: ${c.value}.`);
    if (!problems.length) break;
    if (attempt === 2) {
      return json({ ok: true, kind: 'design', design: res.call.input, warnings: problems, checks: ruleChecks(res.call.input as unknown as DesignIn), modelUsed: res.model });
    }
    const retry: Msg[] = [
      ...messages,
      { role: 'assistant', content: `Proposed design:\n${JSON.stringify(res.call.input).slice(0, 12000)}` },
      { role: 'user', content: `The layout has these problems; fix them and call design_house again with the full corrected design. Write the planning note and planning lists for the final design as if new, without mentioning revisions or earlier versions:\n- ${problems.join('\n- ')}` },
    ];
    res = await callClaude(env, retry, system);
    if (!res.ok) return json({ ok: false, error: res.error }, { status: res.status >= 500 ? 502 : res.status });
  }
  if (!res.ok) return json({ ok: false, error: 'failed' }, { status: 502 });
  const call = res.call;
  if (call?.name === 'design_house') normalizeDesign(call.input);
  if (call?.name === 'ask_clarification') return json({ ok: true, kind: 'questions', ...call.input, modelUsed: res.model });
  if (call?.name === 'design_house') return json({ ok: true, kind: 'design', design: call.input, warnings: [], checks: ruleChecks(call.input as unknown as DesignIn), modelUsed: res.model });
  return json({ ok: false, error: 'The architect did not reply with a design or questions.' }, { status: 502 });
}
