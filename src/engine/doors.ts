/**
 * Door handing, worked out by rule rather than guessed: which room a leaf opens into, which jamb
 * it hangs on, and (for doors the engine places) where along the wall it sits.
 *
 * Rules, hard ones first:
 *  - a leaf never sweeps a stair, the landing at the top of a flight (AD K 1.20-1.21) or the
 *    400 mm kept clear at the foot of one (AD K 1.24, Diagram 1.8), a wall, or outside the room;
 *  - it opens into the room it serves, away from circulation; a front door opens inwards;
 *  - the entrance-storey WC opens outwards when the space outside allows it (AD M 1.17d), and so
 *    does a bathroom too small to stand clear of its own door;
 *  - two leaves do not clash, nor does a leaf hit furniture, sanitary ware or a column;
 *  - it hangs on the jamb nearest a return wall so it folds back against it, with a 300 mm nib
 *    beside the leading edge where there is room (AD M).
 * The same geometry is used to check doors the user has handed, which are never changed.
 */
import type { FloorLevel, Opening, Point2D, Room, Staircase, Wall } from '../model/types';
import { STD, clearWidth } from '../../shared/standards';

export interface DoorFinding {
  openingId: string;
  label: string;
  severity: 'fail' | 'review';
  text: string;
  ref: string;
}

interface Frame {
  w: Wall;
  dx: number;
  dy: number;
  nx: number;
  ny: number;
  len: number;
}
const frameOf = (w: Wall): Frame => {
  const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1e-9;
  const dx = (w.end.x - w.start.x) / len;
  const dy = (w.end.y - w.start.y) / len;
  return { w, dx, dy, nx: -dy, ny: dx, len };
};
const at = (f: Frame, s: number, o = 0): Point2D => ({ x: f.w.start.x + f.dx * s + f.nx * o, y: f.w.start.y + f.dy * s + f.ny * o });

function inside(poly: Point2D[], p: Point2D) {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i].y > p.y !== poly[j].y > p.y && p.x < ((poly[j].x - poly[i].x) * (p.y - poly[i].y)) / (poly[j].y - poly[i].y) + poly[i].x) r = !r;
  return r;
}
export const roomAtPoint = (lvl: FloorLevel, p: Point2D): Room | null => lvl.rooms.find((r) => inside(r.polygon, p)) ?? null;

const isOutdoor = (r: Room | null) => !r || r.category === 'porch' || r.category === 'balcony';
const isStairRoom = (r: Room | null) => !!r && /stair/i.test(r.name);
/** How private a space is: a door opens towards the higher number. */
function rank(r: Room | null): number {
  if (isOutdoor(r)) return 0;
  switch (r!.category) {
    case 'hallway':
      return 1;
    case 'garage':
      return 1.2;
    case 'living':
    case 'dining':
      return 1.5;
    case 'kitchen':
      return 2;
    case 'office':
    case 'bedroom':
      return 3;
    default:
      return 4; // bathroom, utility
  }
}

type Rect = { x0: number; y0: number; x1: number; y1: number };
const inRect = (r: Rect, p: Point2D, m = 0) => p.x > r.x0 - m && p.x < r.x1 + m && p.y > r.y0 - m && p.y < r.y1 + m;

/** The plan zones a leaf must stay out of round a stair. */
function stairZones(s: Staircase, at2: 'foot' | 'head'): Rect[] {
  const along = s.direction === 'N' || s.direction === 'S';
  const w = along ? s.width : s.length;
  const h = along ? s.length : s.width;
  const r: Rect = { x0: s.origin.x, y0: s.origin.y, x1: s.origin.x + w, y1: s.origin.y + h };
  const start = { N: 'S', S: 'N', E: 'W', W: 'E' }[s.direction] as 'N' | 'S' | 'E' | 'W';
  const end = s.shape === 'u_shape' ? start : s.direction;
  const strip = (side: 'N' | 'S' | 'E' | 'W', d: number): Rect =>
    side === 'N' ? { ...r, y0: r.y0 - d, y1: r.y0 } : side === 'S' ? { ...r, y0: r.y1, y1: r.y1 + d } : side === 'W' ? { ...r, x0: r.x0 - d, x1: r.x0 } : { ...r, x0: r.x1, x1: r.x1 + d };
  const flight = s.shape === 'u_shape' ? s.width / 2 : s.width;
  return at2 === 'foot' ? [r, strip(start, STD.door.stairClear / 1000)] : [r, strip(end, Math.min(1.1, flight))];
}

const hinged = (o: Opening) => o.kind === 'door' && (o.style === 'single' || o.style === 'double') && !o.open;

/** Sample points of the area a door sweeps. */
function sweep(f: Frame, o: Opening, s: number, side: 1 | -1, hinge: 'start' | 'end'): Point2D[] {
  const t = f.w.thickness / 2;
  const out: Point2D[] = [];
  const leaf = (hs: number, dir: 1 | -1, r: number) => {
    for (const k of [0.35, 0.65, 0.97])
      for (let a = 10; a <= 90; a += 16) {
        const th = (a * Math.PI) / 180;
        out.push(at(f, hs + dir * Math.cos(th) * r * k, side * (t + Math.sin(th) * r * k)));
      }
  };
  if (o.style === 'double') {
    leaf(s - o.width / 2, 1, o.width / 2);
    leaf(s + o.width / 2, -1, o.width / 2);
  } else if (hinge === 'start') leaf(s - o.width / 2, 1, o.width);
  else leaf(s + o.width / 2, -1, o.width);
  return out;
}

interface Ctx {
  lvl: FloorLevel;
  frames: Map<string, Frame>;
  blocks: { rect: Rect; what: string }[];
  stairs: { rect: Rect; what: string; ref: string }[];
}
const OVERHEAD = /rail|curtain|rug|carpet|pendant|chandelier|wall_art|painting|mirror|ac_|fan|shelf|cabinet_wall/i;

function context(lvl: FloorLevel, below: FloorLevel | null): Ctx {
  const frames = new Map(lvl.walls.map((w) => [w.id, frameOf(w)]));
  const blocks: Ctx['blocks'] = [];
  for (const it of lvl.furniture) {
    if (OVERHEAD.test(it.type) || it.id.startsWith('rail-') || (it.elevation ?? 0) > 1.8) continue;
    const q = Math.abs(Math.round((it.rotation ?? 0) / 90)) % 2 === 1;
    const w = (q ? it.depth : it.width) / 2;
    const d = (q ? it.width : it.depth) / 2;
    if (w * d < 0.02) continue;
    blocks.push({ rect: { x0: it.position.x - w, x1: it.position.x + w, y0: it.position.y - d, y1: it.position.y + d }, what: it.type.replace(/_/g, ' ') });
  }
  const SAN: Record<string, [number, string]> = { plumb_wc: [0.28, 'the WC'], plumb_basin: [0.24, 'the basin'], plumb_sink: [0.28, 'the sink'] };
  for (const n of lvl.mepNodes) {
    const s = SAN[n.kind];
    if (s) blocks.push({ rect: { x0: n.position.x - s[0], x1: n.position.x + s[0], y0: n.position.y - s[0], y1: n.position.y + s[0] }, what: s[1] });
  }
  for (const c of lvl.columns) blocks.push({ rect: { x0: c.position.x - c.width / 2, x1: c.position.x + c.width / 2, y0: c.position.y - c.depth / 2, y1: c.position.y + c.depth / 2 }, what: `column ${c.label}` });
  const stairs: Ctx['stairs'] = [];
  for (const s of lvl.stairs) stairZones(s, 'foot').forEach((rect, i) => stairs.push({ rect, what: i ? 'the 400 mm kept clear at the foot of the stair' : 'the stair', ref: STD.door.ref.stair }));
  for (const s of below?.stairs ?? []) stairZones(s, 'head').forEach((rect, i) => stairs.push({ rect, what: i ? 'the landing at the head of the stair' : 'the stairwell', ref: STD.door.ref.top }));
  return { lvl, frames, blocks, stairs };
}

/** Is there a wall (other than the door's own) at this point? */
function wallAt(c: Ctx, own: string, p: Point2D): boolean {
  for (const f of c.frames.values()) {
    if (f.w.id === own) continue;
    const rx = p.x - f.w.start.x;
    const ry = p.y - f.w.start.y;
    const s = rx * f.dx + ry * f.dy;
    const o = Math.abs(rx * f.nx + ry * f.ny);
    const t = f.w.thickness / 2 - 0.015;
    if (s > -t && s < f.len + t && o < t) return true;
  }
  return false;
}

/** Distance along the wall from a point (on the given side) to the first return wall. */
function returnWall(c: Ctx, f: Frame, s: number, dir: 1 | -1, side: 1 | -1): number {
  for (let d = 0.02; d <= 1.2; d += 0.03) if (wallAt(c, f.w.id, at(f, s + dir * d, side * (f.w.thickness / 2 + 0.2)))) return d;
  return Infinity;
}
/** Clear depth of the space in front of a door on one side. */
function depthAhead(c: Ctx, f: Frame, s: number, side: 1 | -1): number {
  const t = f.w.thickness / 2;
  const room = roomAtPoint(c.lvl, at(f, s, side * (t + 0.15)));
  for (let d = 0.1; d <= 6; d += 0.1) {
    const p = at(f, s, side * (t + d));
    if (wallAt(c, f.w.id, p) || (room && !roomAtPoint(c.lvl, p))) return d;
  }
  return 6;
}

interface Eval {
  cost: number;
  hard: { text: string; ref: string }[];
  soft: { text: string; ref: string }[];
}

function evaluate(c: Ctx, o: Opening, f: Frame, s: number, side: 1 | -1, hinge: 'start' | 'end', others: Map<string, { pts: Point2D[]; label: string }>, wanted: 1 | -1, outwardsFor: string | null): Eval {
  const pts = sweep(f, o, s, side, hinge);
  const t = f.w.thickness / 2;
  const hard: Eval['hard'] = [];
  const soft: Eval['soft'] = [];
  let cost = 0;
  const hitStair = c.stairs.find((z) => pts.some((p) => inRect(z.rect, p, -0.02)));
  if (hitStair) {
    hard.push({ text: `swings across ${hitStair.what}`, ref: hitStair.ref });
    cost += 100;
  }
  // A doorway must not open on to the side of a flight.
  if (c.stairs.some((z) => z.what.startsWith('the stair') && [-0.35, 0, 0.35].some((k) => [1, -1].some((sd) => inRect(z.rect, at(f, s + k * o.width, sd * (t + 0.3))))))) {
    hard.push({ text: 'opens on to the side of the stair', ref: STD.door.ref.stair });
    cost += 60;
  }
  const wallHits = pts.filter((p) => wallAt(c, f.w.id, p)).length;
  if (wallHits) {
    hard.push({ text: 'cannot open fully: the leaf meets a wall', ref: STD.door.ref.swing });
    cost += 30 + wallHits * 4;
  }
  if (side !== wanted) {
    const r = roomAtPoint(c.lvl, at(f, s, wanted * (t + 0.15)));
    soft.push(outwardsFor ? { text: outwardsFor, ref: STD.door.ref.wc } : { text: `should open into ${r ? r.name : 'the building'}, not away from it`, ref: STD.door.ref.swing });
    cost += 12;
  }
  for (const b of c.blocks)
    if (pts.some((p) => inRect(b.rect, p))) {
      soft.push({ text: `hits ${b.what}`, ref: STD.door.ref.swing });
      cost += 6;
      break;
    }
  for (const [id, q] of others)
    if (id !== o.id && pts.some((p) => q.pts.some((k) => Math.hypot(k.x - p.x, k.y - p.y) < 0.14))) {
      soft.push({ text: `clashes with door ${q.label}`, ref: STD.door.ref.swing });
      cost += 7;
      break;
    }
  // Nor stand open across another doorway.
  for (const x of c.lvl.openings) {
    const g = x.id !== o.id && x.kind === 'door' ? c.frames.get(x.wallId) : undefined;
    if (!g) continue;
    const front = [-0.3, 0, 0.3].flatMap((k) => [1, -1].map((sd) => at(g, x.offset * g.len + k * x.width, sd * (g.w.thickness / 2 + 0.2))));
    if (pts.some((p) => front.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.2))) {
      soft.push({ text: `stands across door ${x.label ?? ''} when open`.replace('  ', ' '), ref: STD.door.ref.swing });
      cost += 5;
      break;
    }
  }
  // The gap between this side and the far wall must leave room to pass.
  if (depthAhead(c, f, s, side) < (o.style === 'double' ? o.width / 2 : o.width) + 0.05) cost += 8;
  if (o.style !== 'double') {
    const h = hinge === 'start' ? -1 : 1;
    const gapH = returnWall(c, f, s + h * (o.width / 2), h as 1 | -1, side);
    cost += gapH <= 0.4 ? 0 : gapH === Infinity ? 1.2 : 0.8; // folds back against a return wall
    const gapL = returnWall(c, f, s - h * (o.width / 2), -h as 1 | -1, side);
    if (gapL < STD.door.nib / 1000 - 0.02) cost += 1.5;
    // Do not cover a window on the return wall with the open leaf.
    const tip = at(f, s + h * (o.width / 2 + Math.min(gapH, 0.4)), side * (t + o.width * 0.6));
    if (c.lvl.openings.some((w) => w.kind === 'window' && c.frames.has(w.wallId) && (() => { const g = c.frames.get(w.wallId)!; const q = at(g, w.offset * g.len); return Math.hypot(q.x - tip.x, q.y - tip.y) < w.width / 2; })())) cost += 0.5;
  }
  return { cost, hard, soft };
}

/** Which side a door should open to, and why if it is outwards. */
function wantedSide(c: Ctx, o: Opening, f: Frame, accessibleWc: string | null): { side: 1 | -1; outwardsFor: string | null } {
  const s = o.offset * f.len;
  const t = f.w.thickness / 2;
  const a = roomAtPoint(c.lvl, at(f, s, t + 0.15));
  const b = roomAtPoint(c.lvl, at(f, s, -(t + 0.15)));
  const ra = rank(a);
  const rb = rank(b);
  let side: 1 | -1 = ra > rb || (ra === rb && area(a) >= area(b)) ? 1 : -1;
  const into = side > 0 ? a : b;
  const from = side > 0 ? b : a;
  if (into?.category === 'bathroom') {
    if (o.id === accessibleWc) return { side: -side as 1 | -1, outwardsFor: 'the entrance-storey WC door should open outwards' };
    // Too small to stand clear of the door: open outwards.
    if (depthAhead(c, f, s, side) < o.width + 0.55 && depthAhead(c, f, s, -side as 1 | -1) > o.width + 0.3) return { side: -side as 1 | -1, outwardsFor: `${into.name} is too small for its door to open inwards` };
  }
  // Double doors onto a terrace or balcony open outwards.
  if (o.style === 'double' && from && isOutdoor(from) && c.lvl.index > 0) side = -side as 1 | -1;
  return { side, outwardsFor: null };
}
const area = (r: Room | null) => {
  if (!r) return 0;
  let s = 0;
  r.polygon.forEach((p, i) => {
    const q = r.polygon[(i + 1) % r.polygon.length];
    s += p.x * q.y - q.x * p.y;
  });
  return Math.abs(s) / 2;
};

/** The one entrance-storey WC off circulation whose door can open outwards clear of the hall's width. */
function accessibleWc(c: Ctx): string | null {
  if (c.lvl.index !== 0) return null;
  let best: { id: string; score: number } | null = null;
  for (const o of c.lvl.openings) {
    const f = c.frames.get(o.wallId);
    if (!f || !hinged(o) || o.style === 'double') continue;
    const s = o.offset * f.len;
    const t = f.w.thickness / 2;
    for (const side of [1, -1] as const) {
      const wc = roomAtPoint(c.lvl, at(f, s, side * (t + 0.15)));
      const out = roomAtPoint(c.lvl, at(f, s, -side * (t + 0.15)));
      if (wc?.category !== 'bathroom' || rank(out) === 0 || rank(out) > 2) continue;
      const depth = depthAhead(c, f, s, -side as 1 | -1);
      const free = (['start', 'end'] as const).some((h) => {
        const pts = sweep(f, o, s, -side as 1 | -1, h);
        return !c.stairs.some((z) => pts.some((p) => inRect(z.rect, p, -0.02))) && !pts.some((p) => wallAt(c, f.w.id, p));
      });
      if (!free || depth < o.width + 0.1) continue;
      const score = (out?.category === 'hallway' ? 2 : 1) + Math.min(1, depth / 6);
      if (!best || score > best.score) best = { id: o.id, score };
    }
  }
  return best?.id ?? null;
}

/** Stretch of the wall that separates the same two rooms as at `s`. */
function sharedStretch(c: Ctx, f: Frame, s: number): [number, number] {
  const t = f.w.thickness / 2;
  const key = (q: number) => `${roomAtPoint(c.lvl, at(f, q, t + 0.15))?.id}|${roomAtPoint(c.lvl, at(f, q, -(t + 0.15)))?.id}`;
  const k = key(s);
  let a = s;
  let b = s;
  while (a - 0.05 > 0 && key(a - 0.05) === k) a -= 0.05;
  while (b + 0.05 < f.len && key(b + 0.05) === k) b += 0.05;
  return [a, b];
}

export interface SolveOptions {
  /** Only these doors are handed; the rest are taken as they are. */
  only?: Set<string>;
  /** Doors may also move along the wall between the same two rooms. */
  reposition?: boolean;
}

/** Hand every hinged door on a level. Returns the level with the doors set (a copy). */
export function solveDoors(lvl: FloorLevel, below: FloorLevel | null, o: SolveOptions = {}): FloorLevel {
  const out: FloorLevel = { ...lvl, openings: lvl.openings.map((x) => ({ ...x })) };
  const c = context(out, below);
  const wc = accessibleWc(c);
  const placed = new Map<string, { pts: Point2D[]; label: string }>();
  const doors = out.openings.filter((d) => hinged(d) && c.frames.has(d.wallId));
  const free = doors.filter((d) => !d.swingLocked && (!o.only || o.only.has(d.id)));
  const set = new Set(free.map((d) => d.id));
  for (const d of doors) if (!set.has(d.id)) placed.set(d.id, { pts: sweep(c.frames.get(d.wallId)!, d, d.offset * c.frames.get(d.wallId)!.len, d.swingDirection, d.hinge ?? 'start'), label: d.label ?? 'door' });
  // Entrance first, then from the most public door inwards.
  const pub = (d: Opening) => {
    const f = c.frames.get(d.wallId)!;
    const t = f.w.thickness / 2;
    const s = d.offset * f.len;
    return Math.min(rank(roomAtPoint(out, at(f, s, t + 0.15))), rank(roomAtPoint(out, at(f, s, -(t + 0.15)))));
  };
  free.sort((p, q) => pub(p) - pub(q) || p.id.localeCompare(q.id));
  for (let pass = 0; pass < 2; pass++)
    for (const d of free) {
      const f = c.frames.get(d.wallId)!;
      const s0 = d.offset * f.len;
      const stops = [s0];
      const onColumn = (q: number) =>
        out.columns.some((k) => {
          const rx = k.position.x - f.w.start.x;
          const ry = k.position.y - f.w.start.y;
          const along = Math.abs(f.dx) > 0.5 ? k.width : k.depth;
          const across = Math.abs(f.dx) > 0.5 ? k.depth : k.width;
          return Math.abs(rx * f.nx + ry * f.ny) < (across + f.w.thickness) / 2 && Math.abs(rx * f.dx + ry * f.dy - q) < (along + d.width) / 2;
        });
      // A column placed in the doorway moves the door even where doors are otherwise left alone.
      if ((o.reposition || onColumn(s0)) && d.style === 'single' && pub(d) > 0) {
        const [a, b] = sharedStretch(c, f, s0);
        const lo = a + 0.12 + d.width / 2;
        const hi = b - 0.12 - d.width / 2;
        if (hi > lo) {
          stops.push(lo, hi, (lo + hi) / 2);
          for (let q = lo + 0.3; q < hi; q += 0.3) stops.push(q);
        }
      }
      let best: { cost: number; s: number; side: 1 | -1; hinge: 'start' | 'end' } | null = null;
      for (const s of stops) {
        // Clear of other openings in this wall and of columns.
        const clash =
          out.openings.some((x) => x.id !== d.id && x.wallId === d.wallId && Math.abs(x.offset * f.len - s) < (x.width + d.width) / 2 + 0.08) ||
          onColumn(s);
        const trial = { ...d, offset: s / f.len };
        const w = wantedSide(c, trial, f, wc);
        for (const side of [1, -1] as const)
          for (const hinge of d.style === 'double' ? (['start'] as const) : (['start', 'end'] as const)) {
            const e = evaluate(c, trial, f, s, side, hinge, placed, w.side, w.outwardsFor);
            // A slight preference for staying put, and for a door in the corner over mid-wall.
            // Ties go by position on plan, not by which way the wall was drawn.
            const hp = at(f, s + (hinge === 'start' ? -1 : 1) * (d.width / 2));
            const cost = e.cost + (clash ? 25 : 0) + (Math.abs(s - s0) > 0.01 ? 0.3 : 0) + 1e-3 * (hp.x + hp.y);
            if (!best || cost < best.cost - 1e-6) best = { cost, s, side, hinge };
          }
      }
      if (!best) continue;
      d.offset = best.s / f.len;
      d.swingDirection = best.side;
      d.hinge = best.hinge;
      placed.set(d.id, { pts: sweep(f, d, best.s, best.side, best.hinge), label: d.label ?? 'door' });
    }
  return out;
}

/** Check every door on a level against the same rules, plus clear widths. */
export function checkDoors(lvl: FloorLevel, below: FloorLevel | null): DoorFinding[] {
  const c = context(lvl, below);
  const wc = accessibleWc(c);
  const out: DoorFinding[] = [];
  const all = new Map<string, { pts: Point2D[]; label: string }>();
  for (const d of lvl.openings) {
    const f = c.frames.get(d.wallId);
    if (f && hinged(d)) all.set(d.id, { pts: sweep(f, d, d.offset * f.len, d.swingDirection, d.hinge ?? 'start'), label: d.label ?? 'door' });
  }
  for (const d of lvl.openings) {
    const f = c.frames.get(d.wallId);
    if (!f || d.kind !== 'door' || d.open) continue;
    const s = d.offset * f.len;
    const t = f.w.thickness / 2;
    const a = roomAtPoint(lvl, at(f, s, t + 0.15));
    const b = roomAtPoint(lvl, at(f, s, -(t + 0.15)));
    const into = rank(a) >= rank(b) ? a : b;
    const label = `${d.label ?? 'Door'}${into ? ` to ${into.name}` : ''}`;
    const push = (severity: DoorFinding['severity'], text: string, ref: string) => out.push({ openingId: d.id, label, severity, text, ref });
    if (d.style !== 'garage') {
      const clear = clearWidth(d.width, d.style);
      const habitable = into && ['living', 'dining', 'kitchen', 'bedroom', 'office'].includes(into.category);
      if (habitable && clear < STD.door.clearHabitable - 1) push('fail', `clear opening ${Math.round(clear)} mm; ${STD.door.clearHabitable} mm needed`, STD.door.ref.width);
      else if (d.id === wc && clear < STD.door.clearMin - 1) push('fail', `entrance-storey WC: clear opening ${Math.round(clear)} mm; ${STD.door.clearMin} mm needed`, STD.door.ref.width);
    }
    if (!hinged(d)) continue;
    const w = wantedSide(c, d, f, wc);
    const e = evaluate(c, d, f, s, d.swingDirection, d.hinge ?? 'start', all, w.side, w.outwardsFor);
    e.hard.forEach((h) => push('fail', h.text, h.ref));
    e.soft.forEach((h) => push('review', h.text, h.ref));
    if (isStairRoom(into) && e.hard.length) continue;
  }
  return out;
}

/** Hand the doors on every level. */
export function solveAllDoors<T extends { levels: FloorLevel[] }>(m: T, o: SolveOptions = {}): T {
  const levels: FloorLevel[] = [];
  m.levels.forEach((l, i) => levels.push(solveDoors(l, i ? m.levels[i - 1] : null, o)));
  return { ...m, levels };
}

/** Points no furniture may stand on: every door's sweep, and the approach on both sides of it. */
export function doorKeepClear(lvl: FloorLevel): Point2D[] {
  const out: Point2D[] = [];
  for (const o of lvl.openings) {
    const w = lvl.walls.find((x) => x.id === o.wallId);
    if (!w || (o.kind !== 'door' && !o.open)) continue;
    const f = frameOf(w);
    const s = o.offset * f.len;
    if (hinged(o)) out.push(...sweep(f, o, s, o.swingDirection, o.hinge ?? 'start'));
    for (const k of [-0.45, -0.2, 0, 0.2, 0.45]) for (const sd of [1, -1]) for (const d of [0.1, 0.35, 0.6, 0.8]) out.push(at(f, s + k * o.width, sd * (w.thickness / 2 + d)));
  }
  return out;
}

/** The stair, its foot and its head: kept clear of furniture. */
export function stairKeepClear(lvl: FloorLevel, below: FloorLevel | null) {
  return [...lvl.stairs.flatMap((s) => stairZones(s, 'foot').map((r, i) => (i ? widen(s, r) : r))), ...(below?.stairs ?? []).flatMap((s) => stairZones(s, 'head'))];
}
/** Furniture keeps a full landing at the foot, not only the 400 mm doors may not cross. */
function widen(s: Staircase, r: Rect): Rect {
  const d = (s.shape === 'u_shape' ? s.width / 2 : s.width) - STD.door.stairClear / 1000;
  if (d <= 0) return r;
  return s.direction === 'N' ? { ...r, y1: r.y1 + d } : s.direction === 'S' ? { ...r, y0: r.y0 - d } : s.direction === 'E' ? { ...r, x0: r.x0 - d } : { ...r, x1: r.x1 + d };
}
