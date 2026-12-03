/**
 * Furniture, kitchens and sanitary fittings, placed by rule: backs against a solid stretch of wall,
 * clear of every door's swing and approach, of windows lower than the item, of stairs and columns,
 * with the space in front that people need (AD M Diagram 1.3 for sanitary fittings; BS 6465-2).
 */
import type { FloorLevel, FurnitureItem, Point2D, Room } from '../model/types';
import { uid } from './geometry';
import { doorKeepClear, roomAtPoint, stairKeepClear } from './doors';

type Side = 'N' | 'S' | 'E' | 'W';
interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const ROT: Record<Side, number> = { N: 0, E: 90, S: 180, W: 270 };
const OPP: Record<Side, Side> = { N: 'S', S: 'N', E: 'W', W: 'E' };
const hit = (a: Rect, b: Rect, m = 0) => a.x0 < b.x1 - m && a.x1 > b.x0 + m && a.y0 < b.y1 - m && a.y1 > b.y0 + m;
const grow = (r: Rect, m: number): Rect => ({ x0: r.x0 - m, y0: r.y0 - m, x1: r.x1 + m, y1: r.y1 + m });

interface WallSide {
  side: Side;
  /** Inner face coordinate (y for N/S, x for E/W). */
  face: number;
  a: number;
  b: number;
  /** Solid wall stretches along the side, and openings in it. */
  solid: [number, number][];
  doors: [number, number][];
  windows: { a: number; b: number; sill: number }[];
  ext: boolean;
}

function sidesOf(lvl: FloorLevel, r: Room): { box: Rect; sides: WallSide[] } {
  const xs = r.polygon.map((p) => p.x);
  const ys = r.polygon.map((p) => p.y);
  const b: Rect = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  const mk = (side: Side): WallSide => {
    const h = side === 'N' || side === 'S';
    const c = side === 'N' ? b.y0 : side === 'S' ? b.y1 : side === 'W' ? b.x0 : b.x1;
    const a = h ? b.x0 : b.y0;
    const z = h ? b.x1 : b.y1;
    const solid: [number, number][] = [];
    const doors: [number, number][] = [];
    const windows: WallSide['windows'] = [];
    let half = 0;
    let ext = false;
    for (const w of lvl.walls) {
      const wh = Math.abs(w.start.y - w.end.y) < 0.02;
      const wv = Math.abs(w.start.x - w.end.x) < 0.02;
      if (h ? !wh : !wv) continue;
      if (Math.abs((h ? w.start.y : w.start.x) - c) > 0.15) continue;
      const s = h ? w.start.x : w.start.y;
      const e = h ? w.end.x : w.end.y;
      const lo = Math.max(a, Math.min(s, e));
      const hi = Math.min(z, Math.max(s, e));
      if (hi - lo < 0.05) continue;
      solid.push([lo, hi]);
      half = Math.max(half, w.thickness / 2);
      ext ||= w.isExterior;
      for (const o of lvl.openings) {
        if (o.wallId !== w.id) continue;
        const m = s + (e - s) * o.offset;
        if (m + o.width / 2 < a || m - o.width / 2 > z) continue;
        if (o.kind === 'door' || o.open) doors.push([m - o.width / 2, m + o.width / 2]);
        else windows.push({ a: m - o.width / 2, b: m + o.width / 2, sill: o.sillHeight });
      }
    }
    solid.sort((p, q) => p[0] - q[0]);
    const merged: [number, number][] = [];
    for (const s of solid) {
      const last = merged[merged.length - 1];
      if (last && s[0] <= last[1] + 0.05) last[1] = Math.max(last[1], s[1]);
      else merged.push([...s]);
    }
    const inward = side === 'N' || side === 'W' ? 1 : -1;
    return { side, face: c + inward * (half + 0.01), a, b: z, solid: merged, doors, windows, ext };
  };
  const sides = (['N', 'S', 'W', 'E'] as Side[]).map(mk);
  // Corners: a side's usable length stops at the faces of the walls it meets.
  const f = (s: Side) => sides.find((q) => q.side === s)!.face;
  for (const s of sides) {
    if (s.side === 'N' || s.side === 'S') (s.a = f('W')), (s.b = f('E'));
    else (s.a = f('N')), (s.b = f('S'));
  }
  return { box: { x0: f('W'), x1: f('E'), y0: f('N'), y1: f('S') }, sides };
}

interface Placed {
  item: FurnitureItem;
  rect: Rect;
  zone: Rect;
  side: Side;
  at: number;
}

interface PlaceOpts {
  type: string;
  w: number;
  d: number;
  /** Height, to clear window sills. */
  h: number;
  front: number;
  /** Extra room wanted each side (soft). */
  sides?: number;
  prefer?: (s: WallSide) => number;
  /** 'corner' hugs an end of the wall, 'centre' the middle of its solid stretch. */
  align?: 'corner' | 'centre' | 'window';
}

class RoomPlan {
  placed: Placed[] = [];
  constructor(
    readonly lvl: FloorLevel,
    readonly room: Room,
    readonly box: Rect,
    readonly walls: WallSide[],
    readonly keep: { pts: Point2D[]; rects: Rect[] }
  ) {}

  private blocked(rect: Rect, zone: Rect | null) {
    if (rect.x0 < this.box.x0 - 0.02 || rect.x1 > this.box.x1 + 0.02 || rect.y0 < this.box.y0 - 0.02 || rect.y1 > this.box.y1 + 0.02) return true;
    if (this.keep.pts.some((p) => p.x > rect.x0 - 0.03 && p.x < rect.x1 + 0.03 && p.y > rect.y0 - 0.03 && p.y < rect.y1 + 0.03)) return true;
    if (this.keep.rects.some((r) => hit(rect, r, 0.01))) return true;
    if (this.placed.some((q) => hit(rect, q.rect, 0.01) || hit(rect, q.zone, 0.02) || (zone && hit(zone, q.rect, 0.02)))) return true;
    if (zone && (zone.x0 < this.box.x0 - 0.03 || zone.x1 > this.box.x1 + 0.03 || zone.y0 < this.box.y0 - 0.03 || zone.y1 > this.box.y1 + 0.03)) return true;
    return false;
  }

  put(o: PlaceOpts): Placed | null {
    let best: { p: Placed; score: number } | null = null;
    for (const s of this.walls) {
      const h = s.side === 'N' || s.side === 'S';
      const inw = s.side === 'N' || s.side === 'W' ? 1 : -1;
      const dir = (c: number): { rect: Rect; zone: Rect } => {
        const a = c - o.w / 2;
        const b = c + o.w / 2;
        const f0 = s.face;
        const f1 = s.face + inw * o.d;
        const f2 = s.face + inw * (o.d + o.front);
        const mk = (p: number, q: number): Rect => (h ? { x0: a, x1: b, y0: Math.min(p, q), y1: Math.max(p, q) } : { x0: Math.min(p, q), x1: Math.max(p, q), y0: a, y1: b });
        return { rect: mk(f0, f1), zone: mk(f1, f2) };
      };
      const lo = s.a + o.w / 2;
      const hi = s.b - o.w / 2;
      if (hi < lo - 1e-6) continue;
      const cands = new Set<number>([lo, hi, (lo + hi) / 2]);
      for (let c = lo; c <= hi; c += 0.1) cands.add(c);
      for (const w of s.windows) cands.add(Math.min(hi, Math.max(lo, (w.a + w.b) / 2)));
      for (const c of cands) {
        const a = c - o.w / 2;
        const b = c + o.w / 2;
        if (!s.solid.some((q) => q[0] <= a + 0.14 && q[1] >= b - 0.14)) continue;
        if (s.doors.some((q) => q[0] < b + 0.06 && q[1] > a - 0.06)) continue;
        if (s.windows.some((q) => q.sill < o.h - 0.04 && q.a < b && q.b > a)) continue;
        const { rect, zone } = dir(c);
        if (this.blocked(rect, zone)) continue;
        let score = o.prefer?.(s) ?? 0;
        if (o.align === 'centre') {
          score -= Math.abs(c - (s.a + s.b) / 2) * 0.6;
          // Space either side (both sides of a bed).
          if (o.sides) for (const g of [a - s.a, s.b - b]) if (g < o.sides) score -= 1.5;
        } else if (o.align === 'window' && s.windows.length) score += 3 - Math.min(...s.windows.map((w) => Math.abs(c - (w.a + w.b) / 2)));
        else score -= Math.min(c - lo, hi - c) * 0.8;
        if (!best || score > best.score + 1e-9) {
          const pos = { x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2 };
          best = { score, p: { side: s.side, at: c, rect, zone, item: { id: uid('f'), type: o.type, position: { x: r3(pos.x), y: r3(pos.y) }, rotation: ROT[s.side], width: o.w, depth: o.d } } };
        }
      }
    }
    if (best) this.placed.push(best.p);
    return best?.p ?? null;
  }

  /** A free-standing item, as near the middle as the room allows. */
  free(type: string, w: number, d: number, margin: number, rot: number, near?: Point2D): Placed | null {
    const W = rot % 180 ? d : w;
    const D = rot % 180 ? w : d;
    const c0 = near ?? { x: (this.box.x0 + this.box.x1) / 2, y: (this.box.y0 + this.box.y1) / 2 };
    let best: { r: Rect; score: number } | null = null;
    for (let x = this.box.x0 + W / 2; x <= this.box.x1 - W / 2 + 1e-6; x += 0.1)
      for (let y = this.box.y0 + D / 2; y <= this.box.y1 - D / 2 + 1e-6; y += 0.1) {
        const r: Rect = { x0: x - W / 2, x1: x + W / 2, y0: y - D / 2, y1: y + D / 2 };
        if (this.blocked(r, null)) continue;
        const g = grow(r, margin);
        let score = -Math.hypot(x - c0.x, y - c0.y);
        if (this.keep.pts.some((p) => p.x > g.x0 && p.x < g.x1 && p.y > g.y0 && p.y < g.y1)) score -= 1.5;
        if (this.keep.rects.some((k) => hit(g, k))) score -= 1.5;
        if (g.x0 < this.box.x0 - 0.05 || g.x1 > this.box.x1 + 0.05 || g.y0 < this.box.y0 - 0.05 || g.y1 > this.box.y1 + 0.05) score -= 0.6;
        if (!best || score > best.score) best = { r, score };
      }
    if (!best) return null;
    const p: Placed = { rect: best.r, zone: best.r, side: 'N', at: 0, item: { id: uid('f'), type, position: { x: r3((best.r.x0 + best.r.x1) / 2), y: r3((best.r.y0 + best.r.y1) / 2) }, rotation: rot, width: w, depth: d } };
    this.placed.push(p);
    return p;
  }
}
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Furniture for one room. */
function furnishRoom(lvl: FloorLevel, below: FloorLevel | null, r: Room): FurnitureItem[] {
  const { box, sides } = sidesOf(lvl, r);
  const keep = { pts: doorKeepClear(lvl), rects: [...stairKeepClear(lvl, below), ...lvl.columns.map((c) => ({ x0: c.position.x - c.width / 2, x1: c.position.x + c.width / 2, y0: c.position.y - c.depth / 2, y1: c.position.y + c.depth / 2 }))] };
  const p = new RoomPlan(lvl, r, box, sides, keep);
  const W = box.x1 - box.x0;
  const D = box.y1 - box.y0;
  const area = W * D;
  const noDoor = (s: WallSide) => (s.doors.length ? -1.5 : 0);
  switch (r.category) {
    case 'bedroom': {
      const sizes: [string, number, number][] = area >= 9.5 ? [['bed_double', 1.6, 2.1], ['bed_single', 1.0, 2.05]] : [['bed_single', 1.0, 2.05], ['bed_single', 0.9, 2.0]];
      let bed: Placed | null = null;
      for (const [t, w, d] of sizes) if (!bed) bed = p.put({ type: t, w, d, h: 1.05, front: 0.6, sides: 0.6, align: 'centre', prefer: (s) => noDoor(s) - (s.windows.length ? 0.6 : 0) });
      // A tight room: a single bed along a wall, or with its low headboard under the window.
      for (const [w, d] of [[1.0, 2.0], [0.9, 1.9]]) if (!bed) bed = p.put({ type: 'bed_single', w, d, h: 0.85, front: 0.3, align: 'corner', prefer: noDoor });
      for (const s2 of bed ? [] : sides) {
        // Lying along the wall.
        const h = s2.side === 'N' || s2.side === 'S';
        const inw = s2.side === 'N' || s2.side === 'W' ? 1 : -1;
        for (const c of [s2.a + 1.0, s2.b - 1.0]) {
          const m = s2.face + inw * 0.45;
          const rect: Rect = h ? { x0: c - 1, x1: c + 1, y0: m - 0.45, y1: m + 0.45 } : { x0: m - 0.45, x1: m + 0.45, y0: c - 1, y1: c + 1 };
          if (bed || rect.x0 < box.x0 - 0.02 || rect.x1 > box.x1 + 0.02 || rect.y0 < box.y0 - 0.02 || rect.y1 > box.y1 + 0.02) continue;
          if (keep.pts.some((q) => q.x > rect.x0 && q.x < rect.x1 && q.y > rect.y0 && q.y < rect.y1) || keep.rects.some((q) => hit(rect, q, 0.01))) continue;
          const rot = h ? (c < (s2.a + s2.b) / 2 ? 270 : 90) : c < (s2.a + s2.b) / 2 ? 0 : 180;
          bed = { rect, zone: rect, side: s2.side, at: c, item: { id: uid('f'), type: 'bed_single', position: { x: r3((rect.x0 + rect.x1) / 2), y: r3((rect.y0 + rect.y1) / 2) }, rotation: rot, width: 0.9, depth: 2.0 } };
          p.placed.push(bed);
        }
      }
      if (bed && bed.item.type === 'bed_double') {
        // Bedside tables where there is wall for them.
        const h = bed.side === 'N' || bed.side === 'S';
        const s = sides.find((q) => q.side === bed!.side)!;
        for (const k of [-1, 1]) {
          const c = bed.at + k * (0.8 + 0.24);
          if (c - 0.22 < s.a || c + 0.22 > s.b || s.doors.some((q) => q[0] < c + 0.25 && q[1] > c - 0.25) || s.windows.some((q) => q.sill < 0.5 && q.a < c + 0.22 && q.b > c - 0.22)) continue;
          const inw = bed.side === 'N' || bed.side === 'W' ? 1 : -1;
          const m = s.face + inw * 0.2;
          const rect: Rect = h ? { x0: c - 0.22, x1: c + 0.22, y0: m - 0.2, y1: m + 0.2 } : { x0: m - 0.2, x1: m + 0.2, y0: c - 0.22, y1: c + 0.22 };
          if (keep.pts.some((q) => q.x > rect.x0 && q.x < rect.x1 && q.y > rect.y0 && q.y < rect.y1) || keep.rects.some((q) => hit(rect, q))) continue;
          p.placed.push({ rect, zone: rect, side: bed.side, at: c, item: { id: uid('f'), type: 'nightstand', position: { x: r3((rect.x0 + rect.x1) / 2), y: r3((rect.y0 + rect.y1) / 2) }, rotation: ROT[bed.side], width: 0.44, depth: 0.4 } });
        }
      }
      for (const w of [1.8, 1.5, 1.2, 0.9]) if (p.put({ type: 'wardrobe', w, d: 0.6, h: 2.1, front: 0.65, align: 'corner', prefer: (s) => (bed && s.side === OPP[bed.side] ? 0.5 : 0) - (s.ext ? 0.2 : 0) })) break;
      break;
    }
    case 'living': {
      let sofa: Placed | null = null;
      for (const w of [2.2, 1.8, 1.5]) if (!sofa) sofa = p.put({ type: 'sofa', w, d: 0.9, h: 0.85, front: 1.1, align: 'centre', prefer: (s) => noDoor(s) + (s.solid.length ? 0.5 : 0) });
      if (sofa) {
        const inw = sofa.side === 'N' ? { x: 0, y: 1 } : sofa.side === 'S' ? { x: 0, y: -1 } : sofa.side === 'W' ? { x: 1, y: 0 } : { x: -1, y: 0 };
        const c = { x: sofa.item.position.x + inw.x * 1.15, y: sofa.item.position.y + inw.y * 1.15 };
        const rot = ROT[sofa.side] % 180;
        const w = rot ? 0.6 : 1.1;
        const d = rot ? 1.1 : 0.6;
        const rect: Rect = { x0: c.x - w / 2, x1: c.x + w / 2, y0: c.y - d / 2, y1: c.y + d / 2 };
        const free = !keep.pts.some((q) => q.x > rect.x0 - 0.2 && q.x < rect.x1 + 0.2 && q.y > rect.y0 - 0.2 && q.y < rect.y1 + 0.2) && !keep.rects.some((q) => hit(rect, q));
        if (free && rect.x0 > box.x0 + 0.5 && rect.x1 < box.x1 - 0.5 && rect.y0 > box.y0 + 0.5 && rect.y1 < box.y1 - 0.5) p.placed.push({ rect, zone: rect, side: sofa.side, at: 0, item: { id: uid('f'), type: 'coffee_table', position: { x: r3(c.x), y: r3(c.y) }, rotation: rot, width: 1.1, depth: 0.6 } });
        p.put({ type: 'tv_unit', w: 1.6, d: 0.4, h: 0.5, front: 0.8, align: 'centre', prefer: (s) => (s.side === OPP[sofa!.side] ? 4 : 0) + noDoor(s) });
      }
      break;
    }
    case 'dining': {
      const long = W >= D ? 0 : 90;
      const sizes: [string, number, number][] = [['dining_table', 2.2, 1.2], ['dining_4', 1.6, 1.3], ['dining_round', 1.4, 1.4]];
      for (const [t, w, d] of sizes) {
        if (Math.max(W, D) < w + 1.2 || Math.min(W, D) < d + 1.0) continue;
        if (p.free(t, w, d, 0.6, long)) break;
      }
      break;
    }
    case 'kitchen': {
      for (const w of [3.0, 2.6, 2.2, 1.8]) if (p.put({ type: 'kitchen_counter', w, d: 0.62, h: 0.92, front: 0.9, align: 'window', prefer: (s) => noDoor(s) + (s.ext ? 1 : 0) })) break;
      const run = p.placed[0];
      p.put({ type: 'fridge', w: 0.7, d: 0.7, h: 1.85, front: 0.7, align: 'corner', prefer: (s) => (run && s.side !== run.side && s.side !== OPP[run.side] ? 0.4 : 0) - (s.ext ? 0.2 : 0) });
      for (const w of [1.8, 1.2]) if (p.put({ type: 'kitchen_base', w, d: 0.6, h: 0.92, front: 0.9, align: 'corner', prefer: (s) => (run && s.side !== run.side ? 0.4 : 0) })) break;
      break;
    }
    case 'bathroom': {
      // The shower furthest from the door; WC and basin on the wall that drains outside.
      const dpts = sides.flatMap((s) => s.doors.map((q) => ({ s: s.side, c: (q[0] + q[1]) / 2 })));
      const far = (s: WallSide) => (dpts.some((q) => q.s === s.side) ? -2 : dpts.some((q) => q.s === OPP[s.side]) ? 1 : 0);
      if (Math.min(W, D) >= 1.3) for (const w of [0.9, 0.8]) if (p.put({ type: 'shower', w, d: w, h: 2.1, front: 0.5, align: 'corner', prefer: (s) => far(s) })) break;
      p.put({ type: 'wc', w: 0.4, d: 0.7, h: 0.8, front: 0.6, align: 'corner', prefer: (s) => far(s) * 0.4 + (s.ext ? 1 : 0) });
      p.put({ type: 'basin_wall', w: 0.5, d: 0.4, h: 0.88, front: 0.6, align: 'corner', prefer: (s) => (s.ext ? 0.2 : 0) });
      break;
    }
    case 'office':
      p.put({ type: 'desk', w: 1.4, d: 0.7, h: 0.75, front: 0.8, align: 'window', prefer: noDoor });
      p.put({ type: 'bookshelf', w: 0.9, d: 0.32, h: 1.9, front: 0.6, align: 'corner' });
      break;
    case 'utility':
      if (/laundry|wash|utility/i.test(r.name)) p.put({ type: 'washing_machine', w: 0.6, d: 0.6, h: 0.85, front: 0.8, align: 'corner' });
      break;
    default:
  }
  return p.placed.map((q) => q.item);
}

const INDOOR = new Set(['bed_double', 'bed_single', 'nightstand', 'wardrobe', 'sofa', 'coffee_table', 'tv_unit', 'dining_table', 'dining_4', 'dining_round', 'kitchen_counter', 'fridge', 'kitchen_base', 'shower', 'wc', 'basin_wall', 'desk', 'bookshelf', 'washing_machine']);

/** Furnish every room on a level. Railings and anything outdoors stay. */
export function furnishLevel(lvl: FloorLevel, below: FloorLevel | null): FloorLevel {
  const kept = lvl.furniture.filter((f) => f.id.startsWith('rail-') || !INDOOR.has(f.type) || !roomAtPoint(lvl, f.position));
  return { ...lvl, furniture: [...kept, ...lvl.rooms.flatMap((r) => furnishRoom(lvl, below, r))] };
}

/** Where a room's fitting stands, so the pipes go to it. */
export function fittingIn(lvl: FloorLevel, room: Room, types: string[]): Point2D | null {
  const f = lvl.furniture.find((x) => types.includes(x.type) && roomAtPoint(lvl, x.position)?.id === room.id);
  return f ? { x: f.position.x, y: f.position.y } : null;
}
