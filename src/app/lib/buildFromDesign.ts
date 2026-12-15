/**
 * Turns the AI architect's layout (rooms as rectangles on each floor) into a full project:
 * walls on every room edge (thick outside, thin inside; open between living, dining and hall;
 * none round a verandah or balcony), a door into every room from the circulation, the front
 * door, windows on the outside walls, stairs, furniture, columns, grid, services and the roof.
 */
import { uid } from '../../engine/geometry';
import { autoPopulateMEPForLevel, boardSpot } from '../../engine/mepEngine';
import { DEFAULT_BOQ_RATES } from '../../model/presets';
import { DEFAULT_SOLAR_CONFIG, type BuildingProject, type FloorLevel, type GateKind, type MEPNode, type Opening, type PlotSide, type Room, type RoomCategory, type RoofType, type Wall } from '../../model/types';
import { siteLayout } from '../drawing/model3d/site';
import { withRailings } from '../../engine/railings';
import { designStair, finishProject, fixFurniture, fixSolar } from '../../engine/compliance';
import { attachedBaths } from '../../../shared/standards';
import { solveDoors } from '../../engine/doors';

export interface AiRoom {
  name: string;
  category: RoomCategory;
  x: number;
  y: number;
  w: number;
  d: number;
  /** A bathroom: the bedroom it belongs to (its only door is from there); '' for a common one. */
  attached_to?: string;
}
export interface AiDesign {
  /** Every bedroom has its own bathroom, entered only from it. */
  attached_baths?: 'all' | 'some' | 'none';
  reasoning: string;
  /** How the design answers the brief and the planning rules, in the architect's words. */
  planning?: { brief?: { requirement: string; response: string }[]; rules?: { rule: string; design: string; met: boolean }[]; engineer?: { topic: string; response: string; accepted: boolean }[] };
  name: string;
  summary: string;
  plot: { width: number; depth: number };
  offset: { x: number; y: number };
  floors: { name: string; rooms: AiRoom[] }[];
  roof: { type: RoofType; pitchDeg: number };
  assumptions?: string[];
  /** The plot's boundary wall and entrance. */
  site?: {
    boundary_wall?: boolean;
    wall_height?: number;
    gate?: { side?: PlotSide; centre?: number; width?: number; kind?: GateKind; canopy?: 'gable' | 'flat' | 'none'; pedestrian_width?: number };
    meter_at_gate?: boolean;
  };
  /** Services the brief asked for. */
  services?: { rainwater_tank_litres?: number; ac_rooms?: string[]; solar?: boolean; mdb_room?: string; inverter_room?: string };
  /** Finishes the brief asked for. */
  finishes?: { floor_tile?: { size_mm?: number; colour?: string; hex?: string }; wet_area_tile?: { size_mm?: number; colour?: string; hex?: string } };
}

const S = (v: number) => Math.round(v * 20) / 20; // 0.05 m
const OPEN = new Set<RoomCategory>(['living', 'dining', 'hallway']);
const OUTDOOR = new Set<RoomCategory>(['porch', 'balcony']);
const CIRC = new Set<RoomCategory>(['hallway', 'living', 'dining', 'porch']);
const EXT_T = 0.23;
const INT_T = 0.12;
const WALL_H = 3.05;
const PLINTH = 0.45;
const F2F = 3.2;

interface Seg {
  /** Fixed coordinate of the line (y for horizontal, x for vertical). */
  c: number;
  a: number;
  b: number;
  horizontal: boolean;
  rooms: number[];
}

/** Elementary pieces of every room edge, each knowing which rooms it bounds. */
function edgePieces(rooms: AiRoom[]): Seg[] {
  const lines = new Map<string, { c: number; horizontal: boolean; spans: { a: number; b: number; room: number }[] }>();
  const add = (horizontal: boolean, c: number, a: number, b: number, room: number) => {
    const key = `${horizontal ? 'h' : 'v'}${c.toFixed(2)}`;
    const l = lines.get(key) ?? { c, horizontal, spans: [] };
    l.spans.push({ a, b, room });
    lines.set(key, l);
  };
  rooms.forEach((r, i) => {
    add(true, r.y, r.x, r.x + r.w, i);
    add(true, r.y + r.d, r.x, r.x + r.w, i);
    add(false, r.x, r.y, r.y + r.d, i);
    add(false, r.x + r.w, r.y, r.y + r.d, i);
  });
  const out: Seg[] = [];
  for (const l of lines.values()) {
    const cuts = [...new Set(l.spans.flatMap((s) => [s.a, s.b]))].sort((p, q) => p - q);
    for (let i = 0; i < cuts.length - 1; i++) {
      const a = cuts[i];
      const b = cuts[i + 1];
      if (b - a < 0.02) continue;
      const m = (a + b) / 2;
      const owners = [...new Set(l.spans.filter((s) => s.a <= m && s.b >= m).map((s) => s.room))];
      if (owners.length) out.push({ c: l.c, a, b, horizontal: l.horizontal, rooms: owners });
    }
  }
  return out;
}

interface Built {
  walls: Wall[];
  /** Which wall carries each elementary piece. */
  pieceWall: Map<Seg, Wall>;
  pieces: Seg[];
}

function buildWalls(rooms: AiRoom[], prefix: string): Built {
  const pieces = edgePieces(rooms);
  const kind = (s: Seg): 'none' | 'ext' | 'int' => {
    const cats = s.rooms.map((i) => rooms[i].category);
    if (s.rooms.length === 1) return OUTDOOR.has(cats[0]) ? 'none' : 'ext';
    const [a, b] = cats;
    if (OUTDOOR.has(a) && OUTDOOR.has(b)) return 'none';
    if (OUTDOOR.has(a) || OUTDOOR.has(b)) return 'ext'; // the facade behind a verandah
    if (OPEN.has(a) && OPEN.has(b)) return 'none'; // open plan
    return 'int';
  };
  // Merge consecutive pieces on a line with the same kind into one wall.
  const byLine = new Map<string, Seg[]>();
  for (const p of pieces) {
    const key = `${p.horizontal ? 'h' : 'v'}${p.c.toFixed(2)}`;
    byLine.set(key, [...(byLine.get(key) ?? []), p]);
  }
  const walls: Wall[] = [];
  const pieceWall = new Map<Seg, Wall>();
  let n = 0;
  for (const segs of byLine.values()) {
    segs.sort((p, q) => p.a - q.a);
    let run: Seg[] = [];
    const flush = () => {
      if (!run.length) return;
      const k = kind(run[0]);
      if (k !== 'none') {
        const s0 = run[0];
        const a = run[0].a;
        const b = run[run.length - 1].b;
        const ext = k === 'ext';
        const w: Wall = {
          id: `${prefix}w${++n}`,
          start: s0.horizontal ? { x: a, y: s0.c } : { x: s0.c, y: a },
          end: s0.horizontal ? { x: b, y: s0.c } : { x: s0.c, y: b },
          thickness: ext ? EXT_T : INT_T,
          height: WALL_H,
          isExterior: ext,
          isLoadBearing: ext,
          material: ext ? 'brick' : 'cmu',
        };
        walls.push(w);
        for (const p of run) pieceWall.set(p, w);
      }
      run = [];
    };
    for (const p of segs) {
      const prev = run[run.length - 1];
      if (prev && (Math.abs(prev.b - p.a) > 0.02 || kind(prev) !== kind(p))) flush();
      run.push(p);
    }
    flush();
  }
  return { walls, pieceWall, pieces };
}

const wallLen = (w: Wall) => Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
/** Fraction along the wall of a point on its line. */
const along = (w: Wall, p: { x: number; y: number }) => {
  const L = wallLen(w) || 1;
  return ((p.x - w.start.x) * (w.end.x - w.start.x) + (p.y - w.start.y) * (w.end.y - w.start.y)) / (L * L);
};

function shared(a: AiRoom, b: AiRoom): { horizontal: boolean; c: number; s0: number; s1: number } | null {
  const e = 0.02;
  if (Math.abs(a.x + a.w - b.x) < e || Math.abs(b.x + b.w - a.x) < e) {
    const s0 = Math.max(a.y, b.y);
    const s1 = Math.min(a.y + a.d, b.y + b.d);
    if (s1 - s0 > 0.05) return { horizontal: false, c: Math.abs(a.x + a.w - b.x) < e ? b.x : a.x, s0, s1 };
  }
  if (Math.abs(a.y + a.d - b.y) < e || Math.abs(b.y + b.d - a.y) < e) {
    const s0 = Math.max(a.x, b.x);
    const s1 = Math.min(a.x + a.w, b.x + b.w);
    if (s1 - s0 > 0.05) return { horizontal: true, c: Math.abs(a.y + a.d - b.y) < e ? b.y : a.y, s0, s1 };
  }
  return null;
}

function wallOn(built: Built, horizontal: boolean, c: number, at: number): Wall | undefined {
  const piece = built.pieces.find((p) => p.horizontal === horizontal && Math.abs(p.c - c) < 0.02 && p.a <= at + 1e-6 && p.b >= at - 1e-6 && built.pieceWall.has(p));
  return piece ? built.pieceWall.get(piece) : undefined;
}

function door(w: Wall, center: { x: number; y: number }, width: number, label: string, swing: 1 | -1 = 1): Opening {
  return { id: uid('op'), wallId: w.id, kind: 'door', style: 'single', offset: along(w, center), width, height: 2.15, sillHeight: 0, swingDirection: swing, label };
}
function windowOn(w: Wall, center: { x: number; y: number }, width: number, small: boolean, label: string, sill = 0.9): Opening {
  return { id: uid('op'), wallId: w.id, kind: 'window', style: 'casement', offset: along(w, center), width, height: small ? 0.6 : 2.25 - sill, sillHeight: small ? 1.6 : sill, swingDirection: 1, label };
}

export function buildLevel(rooms0: AiRoom[], index: number, name: string, below: FloorLevel | null, step = 0.05, allAttached = false): FloorLevel {
  const G = (v: number) => Number((Math.round(v / step) * step).toFixed(3));
  const rooms = rooms0.filter((r) => r.w > 0.3 && r.d > 0.3).map((r) => ({ ...r, x: G(r.x), y: G(r.y), w: G(r.w), d: G(r.d) }));
  const built = buildWalls(rooms, `l${index}`);
  const openings: Opening[] = [];
  const doored = new Set<number>();
  // Attached baths are entered from their bedroom and nowhere else.
  const attached = attachedBaths(rooms, allAttached);

  // Doors: grow outwards from the entrance through shared walls, circulation first.
  const entry = rooms.findIndex((r) => r.category === 'porch') >= 0 ? rooms.findIndex((r) => r.category === 'porch') : rooms.findIndex((r) => r.category === 'hallway') >= 0 ? rooms.findIndex((r) => r.category === 'hallway') : Math.max(0, rooms.findIndex((r) => r.category === 'living'));
  const reached = new Set<number>([entry]);
  // Open-plan neighbours (no wall between them) are reached together.
  const openLink = (i: number, j: number) => {
    const sh = shared(rooms[i], rooms[j]);
    if (!sh) return false;
    const mid = (sh.s0 + sh.s1) / 2;
    return !wallOn(built, sh.horizontal, sh.c, mid);
  };
  // A verandah or balcony only ever gets the front door into the house, never doors to rooms.
  const priority = (from: AiRoom, to: AiRoom) =>
    OUTDOOR.has(from.category) ? (index === 0 && OPEN.has(to.category) ? -1 : to.category === 'utility' ? 2.4 : 9) : from.category === 'bathroom' ? 8 : from.category === 'bedroom' && to.category === 'bedroom' ? 7 : /stair/i.test(from.name) ? 2.5 : CIRC.has(from.category) ? 0 : to.category === 'bathroom' && from.category === 'bedroom' ? 1 : 2;
  let frontDone = false;
  for (let guard = 0; guard < rooms.length * 2; guard++) {
    let best: { i: number; j: number; sh: NonNullable<ReturnType<typeof shared>>; p: number } | null = null;
    for (const i of reached)
      rooms.forEach((r, j) => {
        if (reached.has(j)) return;
        if (openLink(i, j)) {
          reached.add(j);
          return;
        }
        const sh = shared(rooms[i], r);
        if (!sh || sh.s1 - sh.s0 < 0.8) return;
        // Only its bedroom leads to an attached bath, and it leads nowhere else.
        if (attached.has(i) || (attached.has(j) && attached.get(j) !== i)) return;
        const base = attached.has(j) ? 1 : priority(rooms[i], r);
        if (base >= 9 || (base < 0 && frontDone)) return;
        const p = base - Math.min(0.5, (sh.s1 - sh.s0) / 10);
        if (!best || p < best.p) best = { i, j, sh, p };
      });
    if (!best) break;
    const { i: from, j, sh } = best as { i: number; j: number; sh: NonNullable<ReturnType<typeof shared>>; p: number };
    const len = sh.s1 - sh.s0;
    const front = OUTDOOR.has(rooms[from].category) && index === 0 && OPEN.has(rooms[j].category);
    // 900 openings (826 leaf, 775 clear, AD M Table 1.1); bathrooms off a bedroom 800.
    const wet = rooms[j].category === 'bathroom' || rooms[j].category === 'utility';
    const width = front ? Math.min(1.0, len - 0.2) : Math.min(wet && (index > 0 || rooms[from].category === 'bedroom') ? 0.8 : 0.9, len - 0.2);
    // Front door centred on the verandah; others near one end of the wall (room for furniture).
    const at = front || len <= 2.4 ? (sh.s0 + sh.s1) / 2 : sh.s0 + 0.15 + width / 2;
    const w = wallOn(built, sh.horizontal, sh.c, at);
    if (w && width >= 0.6) {
      openings.push(door(w, sh.horizontal ? { x: at, y: sh.c } : { x: sh.c, y: at }, width, front ? 'D0' : width < 0.85 ? 'D2' : 'D1'));
      doored.add(j);
      if (front) frontDone = true;
    }
    reached.add(j);
  }

  // Front door: on the ground floor, the south face of the entrance room (or behind the verandah).
  if (index === 0 && rooms.length && !frontDone) {
    const e = rooms[entry];
    let placed = false;
    if (e.category === 'porch') {
      // From the verandah into the house through the shared facade wall.
      const inner = rooms.map((r, j) => ({ j, sh: shared(e, r) })).filter((x) => x.sh && !OUTDOOR.has(rooms[x.j].category)).sort((p, q) => q.sh!.s1 - q.sh!.s0 - (p.sh!.s1 - p.sh!.s0))[0];
      if (inner?.sh) {
        const m = (inner.sh.s0 + inner.sh.s1) / 2;
        const w = wallOn(built, inner.sh.horizontal, inner.sh.c, m);
        if (w) {
          openings.push(door(w, inner.sh.horizontal ? { x: m, y: inner.sh.c } : { x: inner.sh.c, y: m }, 1.0, 'D0'));
          placed = true;
        }
      }
    }
    if (!placed) {
      const maxY = Math.max(...rooms.map((r) => r.y + r.d));
      const south = rooms.filter((r) => Math.abs(r.y + r.d - maxY) < 0.05 && !OUTDOOR.has(r.category));
      const host = south.find((r) => CIRC.has(r.category)) ?? south[0] ?? e;
      const m = host.x + host.w / 2;
      const w = wallOn(built, true, host.y + host.d, m);
      if (w) openings.push(door(w, { x: m, y: host.y + host.d }, 1.0, 'D0'));
    }
  }

  // Windows: on each enclosed room's outside walls, the best one or two.
  for (const r of rooms) {
    if (OUTDOOR.has(r.category) || r.category === 'garage') continue;
    const edges = [
      { horizontal: true, c: r.y, s0: r.x, s1: r.x + r.w },
      { horizontal: true, c: r.y + r.d, s0: r.x, s1: r.x + r.w },
      { horizontal: false, c: r.x, s0: r.y, s1: r.y + r.d },
      { horizontal: false, c: r.x + r.w, s0: r.y, s1: r.y + r.d },
    ];
    const runs = edges
      .map((e) => {
        // Exterior stretch of this edge (longest contiguous).
        const ps = built.pieces.filter((p) => p.horizontal === e.horizontal && Math.abs(p.c - e.c) < 0.02 && p.a >= e.s0 - 1e-6 && p.b <= e.s1 + 1e-6 && built.pieceWall.get(p)?.isExterior && (p.rooms.length === 1 || p.rooms.some((q) => OUTDOOR.has(rooms[q].category))));
        if (!ps.length) return null;
        ps.sort((p, q) => q.b - q.a - (p.b - p.a));
        return { ...e, a: ps[0].a, b: ps[0].b, wall: built.pieceWall.get(ps[0])! };
      })
      .filter((x): x is NonNullable<typeof x> => !!x && x.b - x.a >= 1.0)
      .sort((p, q) => q.b - q.a - (p.b - p.a));
    const small = r.category === 'bathroom' || r.category === 'utility';
    const count = small || r.category === 'hallway' ? 1 : Math.min(2, runs.length);
    for (const run of runs.slice(0, count)) {
      const len = run.b - run.a;
      // Glass for at least a tenth of the floor (BS 8206-2), shared by the room's windows.
      const want = S((r.w * r.d * 0.105) / (count * (r.category === 'kitchen' ? 1.2 : 1.35)) + 0.03);
      const width = small ? 0.6 : r.category === 'hallway' ? Math.min(0.9, len - 0.6) : Math.max(0.9, Math.min(Math.max(1.5, Math.min(2.4, want)), len - 0.8));
      // Middle of the wall, or as near it as a door in the same wall allows.
      const free = (c: number) => !openings.some((o) => o.wallId === run.wall.id && Math.abs(o.offset * wallLen(run.wall) - along(run.wall, run.horizontal ? { x: c, y: run.c } : { x: run.c, y: c }) * wallLen(run.wall)) < (o.width + width) / 2 + 0.2);
      const mid0 = (run.a + run.b) / 2;
      const m = [mid0, ...Array.from({ length: 30 }, (_, k) => mid0 + (k % 2 ? -1 : 1) * Math.ceil((k + 1) / 2) * 0.1)].find((c) => c - width / 2 >= run.a + 0.3 && c + width / 2 <= run.b - 0.3 && free(c)) ?? mid0;
      // Not on top of a door in the same wall.
      const clash = openings.some((o) => o.wallId === run.wall.id && Math.abs(o.offset * wallLen(run.wall) - along(run.wall, run.horizontal ? { x: m, y: run.c } : { x: run.c, y: m }) * wallLen(run.wall)) < (o.width + width) / 2 + 0.2);
      if (clash) continue;
      openings.push(windowOn(run.wall, run.horizontal ? { x: m, y: run.c } : { x: run.c, y: m }, width, small, small ? 'W2' : r.category === 'kitchen' ? 'W4' : width >= 1.4 ? 'W1' : 'W3', r.category === 'kitchen' ? 1.05 : 0.9));
    }
  }

  const roomObjs: Room[] = rooms.map((r) => ({
    id: uid('rm'),
    name: r.name,
    category: r.category,
    polygon: [
      { x: r.x, y: r.y },
      { x: r.x + r.w, y: r.y },
      { x: r.x + r.w, y: r.y + r.d },
      { x: r.x, y: r.y + r.d },
    ],
    finish: r.category === 'bathroom' ? 'ceramic_antiskid' : 'porcelain',
    ceilingHeight: 3.0,
  }));

  for (const [b, k] of attached) roomObjs[b].attachedTo = roomObjs[k].id;

  let lvl: FloorLevel = {
    id: `lvl_${index}`,
    index,
    name,
    elevation: below ? below.elevation + F2F : PLINTH,
    floorToFloorHeight: F2F,
    slabThickness: 0.15,
    walls: built.walls,
    openings,
    rooms: roomObjs,
    columns: [],
    stairs: [],
    furniture: [],
    mepNodes: [],
    mepCircuits: [],
  };
  // Which way every door opens, its hanging jamb and its place along the wall: by rule.
  lvl = solveDoors(lvl, below, { reposition: true });
  return lvl;
}

/** Walls along the sides of a flight that would otherwise be open to the next room. */
function encloseStair(lvl: FloorLevel, s: FloorLevel['stairs'][number], room: AiRoom, prefix: string) {
  const along = s.direction === 'N' || s.direction === 'S';
  const a = along ? s.origin.y : s.origin.x;
  const b = a + s.length;
  const lines = along ? [S(room.x), S(room.x + room.w)] : [S(room.y), S(room.y + room.d)];
  // From the room's far end when the flight starts there, so no slot is left behind it.
  const r0 = along ? S(room.y) : S(room.x);
  const r1 = along ? S(room.y + room.d) : S(room.x + room.w);
  const from = a - r0 < 0.15 ? r0 : a;
  const to = r1 - b < 0.15 ? r1 : b;
  lines.forEach((c, i) => {
    const mid = (from + to) / 2;
    const has = lvl.walls.some((w) => {
      const h = Math.abs(w.start.y - w.end.y) < 0.02;
      if (along ? h : !h) return false;
      const wc = along ? w.start.x : w.start.y;
      const lo = along ? Math.min(w.start.y, w.end.y) : Math.min(w.start.x, w.end.x);
      const hi = along ? Math.max(w.start.y, w.end.y) : Math.max(w.start.x, w.end.x);
      return Math.abs(wc - c) < 0.1 && lo < mid && hi > mid;
    });
    if (has) return;
    lvl.walls.push({ id: `${prefix}w${i}`, start: along ? { x: c, y: from } : { x: from, y: c }, end: along ? { x: c, y: to } : { x: to, y: c }, thickness: INT_T, height: WALL_H, isExterior: false, isLoadBearing: false, material: 'cmu' });
  });
}

export function buildFromDesign(d: AiDesign, meta: { title: string; client: string; clientPhone?: string; location: string }): BuildingProject {
  const levels: FloorLevel[] = [];
  d.floors.forEach((f, i) => {
    const name = f.name || (i === 0 ? 'Ground Floor' : `Level ${i}`);
    levels.push(buildLevel(f.rooms, i, i === 0 ? `${name} (FGL +${PLINTH.toFixed(2)}m)` : name, levels[i - 1] ?? null, 0.05, d.attached_baths === 'all'));
  });
  // Railings round every balcony and roof terrace above the ground floor.
  levels.forEach((l, i) => (levels[i] = withRailings(l)));
  // Stairs: a room named "Stair" on a floor and the floor above.
  for (let i = 0; i < levels.length - 1; i++) {
    const st = d.floors[i].rooms.find((r) => /stair/i.test(r.name));
    if (!st) continue;
    const circ = d.floors[i].rooms.filter((r) => CIRC.has(r.category) && r !== st);
    const above = d.floors[i + 1].rooms.filter((r) => CIRC.has(r.category) && !/stair/i.test(r.name));
    const stair = designStair({ x: S(st.x), y: S(st.y), w: S(st.w), d: S(st.d) }, F2F, circ, above.length ? above : circ);
    levels[i].stairs.push({ id: uid('st'), ...stair });
    // The flight's open sides are walled on both floors (stair below, stairwell above); the foot and
    // the arrival stay open to the hall.
    for (const k of [i, i + 1]) encloseStair(levels[k], levels[i].stairs[levels[i].stairs.length - 1], d.floors[i].rooms.filter((r) => r === st)[0], `l${k}s${i}`);
  }
  const today = new Date().toISOString().slice(0, 10);

  // Finishes: floor tiles everywhere as specified; anti-slip in wet rooms and outside.
  const tile = d.finishes?.floor_tile;
  const wet = d.finishes?.wet_area_tile ?? tile;
  const spec = (t?: { size_mm?: number; colour?: string }, wetRoom = false) =>
    t ? `${t.size_mm ? `${t.size_mm}×${t.size_mm} ` : ''}${t.colour ?? ''} ${wetRoom && !/slip/i.test(t.colour ?? '') ? 'anti-slip ' : ''}porcelain tiles`.replace(/\s+/g, ' ').trim() : undefined;
  for (const lvl of levels)
    for (const r of lvl.rooms) {
      const wetRoom = r.category === 'bathroom' || r.category === 'utility' || r.category === 'porch' || r.category === 'balcony';
      const t = wetRoom ? wet : tile;
      if (!t) continue;
      r.finish = wetRoom ? 'ceramic_antiskid' : 'porcelain';
      r.floorSpec = spec(t, wetRoom);
      if (t.hex && /^#[0-9a-f]{6}$/i.test(t.hex)) r.floorColor = t.hex;
    }

  let project: BuildingProject = {
    id: uid('proj'),
    meta: {
      title: meta.title,
      projectCode: '',
      client: meta.client,
      clientPhone: meta.clientPhone,
      architect: '',
      location: meta.location,
      revision: 'P1',
      date: today,
      scale: '1:100 @ A3',
      plotWidth: d.plot.width,
      plotDepth: d.plot.depth,
      currency: '$',
    },
    grid: { xAxes: [], yAxes: [] },
    levels,
    roof: { type: d.roof.type, pitchDeg: d.roof.type === 'flat' ? 2 : Math.min(35, Math.max(12, d.roof.pitchDeg || 22)), overhang: d.roof.type === 'flat' ? 0.3 : 0.9, material: d.roof.type === 'flat' ? 'concrete_slab' : 'marine_metal', parapetHeight: d.roof.type === 'flat' ? 1.0 : 0.5 },
    sections: [],
    rates: { ...DEFAULT_BOQ_RATES },
  };

  // Site: the plot round the building (the design's origin is the building's north-west corner).
  const st = d.site;
  if (st || d.plot) {
    const g = st?.gate;
    project.site = {
      plot: { x: -(d.offset?.x ?? 0), y: -(d.offset?.y ?? 0), w: d.plot.width, d: d.plot.depth },
      boundary: !!st?.boundary_wall,
      boundaryHeight: Math.min(3, Math.max(0.9, st?.wall_height ?? 1.8)),
      boundaryThickness: 0.15,
      gates:
        st?.boundary_wall || g
          ? [
              {
                id: uid('gate'),
                side: g?.side ?? 'S',
                at: g?.centre ?? d.plot.width / 2,
                width: Math.min(6, Math.max(0.9, g?.width ?? 3.0)),
                kind: g?.kind ?? 'sliding',
                canopy: g?.canopy ?? 'none',
                pedestrianWidth: Math.max(0, Math.min(1.5, g?.pedestrian_width ?? 0.9)),
              },
            ]
          : [],
      meterAtGate: !!st?.meter_at_gate,
    };
  }

  // Rainwater runs to the garden; a tank only when the brief asks for one.
  const rwl = Number(d.services?.rainwater_tank_litres);
  project.roof.waterCollectionMode = rwl >= 200 ? 'harvesting_tank' : 'garden_redirect';
  if (rwl >= 200) project.roof.harvestingTankLiters = Math.min(20000, Math.max(500, rwl));

  // Services: solar, which rooms get AC, and where the boards go.
  const sv = d.services ?? {};
  project.solar = { ...DEFAULT_SOLAR_CONFIG, enabled: sv.solar ?? true };
  project = fixSolar(project);
  const acNames = sv.ac_rooms?.map((n) => n.trim().toLowerCase()).filter(Boolean);
  const acRoom = acNames ? (r: Room) => acNames.some((n) => r.name.toLowerCase() === n || r.name.toLowerCase().includes(n) || n.includes(r.name.toLowerCase())) : undefined;
  // Structure, doors against stairs, then furniture and fittings; the services run to those.
  project = fixFurniture(finishProject(project));
  const sl = project.site ? siteLayout(project) : null;
  project.levels = project.levels.map((lvl, i) => {
    const pre: MEPNode[] = [];
    const inRoom = (name?: string) => (name ? lvl.rooms.find((r) => r.name.toLowerCase() === name.toLowerCase()) ?? lvl.rooms.find((r) => r.name.toLowerCase().includes(name.toLowerCase())) : undefined);
    // Boards go on a clear stretch of wall, off the door's wall if there is another.
    const taken: { x: number; y: number }[] = [];
    const spot = (r: Room) => {
      const at = boardSpot(r, lvl, taken);
      taken.push(at.position);
      return at;
    };
    if (i === 0) {
      const mdbRoom = inRoom(sv.mdb_room);
      if (mdbRoom) pre.push({ id: uid('mep'), kind: 'mdb', system: 'electrical', ...spot(mdbRoom), label: 'MDB', roomId: mdbRoom.id });
      const invRoom = inRoom(sv.inverter_room) ?? mdbRoom;
      if (invRoom && project.solar?.enabled) {
        pre.push({ id: uid('mep'), kind: 'solar_inv', system: 'electrical', ...spot(invRoom), label: 'INV', roomId: invRoom.id });
        pre.push({ id: uid('mep'), kind: 'solar_bess', system: 'electrical', ...spot(invRoom), label: 'BAT', roomId: invRoom.id });
      }
      if (sl?.meter) pre.push({ id: uid('mep'), kind: 'utility_meter', system: 'electrical', position: { x: Number(sl.meter.at.x.toFixed(2)), y: Number(sl.meter.at.y.toFixed(2)) }, label: 'M' });
    }
    return autoPopulateMEPForLevel({ ...lvl, mepNodes: pre, mepCircuits: [] }, i === 0 && !!project.solar?.enabled, true, false, acRoom);
  });
  return project;
}
