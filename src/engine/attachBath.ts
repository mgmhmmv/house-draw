/**
 * A bathroom attached to a bedroom: its only door is in the wall between them. Moves the door there
 * on a built plan and closes up any other.
 */
import type { BuildingProject, FloorLevel, Opening, Point2D, Room, Wall } from '../model/types';
import { solveDoors } from './doors';
import { uid } from './geometry';

const len = (w: Wall) => Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
const inside = (poly: Point2D[], p: Point2D) => {
  let v = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i].y > p.y !== poly[j].y > p.y && p.x < ((poly[j].x - poly[i].x) * (p.y - poly[i].y)) / (poly[j].y - poly[i].y) + poly[i].x) v = !v;
  return v;
};
const probe = (w: Wall, s: number, side: 1 | -1): Point2D => {
  const L = len(w) || 1;
  const dx = (w.end.x - w.start.x) / L;
  const dy = (w.end.y - w.start.y) / L;
  const t = w.thickness / 2 + 0.15;
  return { x: w.start.x + dx * s - dy * t * side, y: w.start.y + dy * s + dx * t * side };
};
/** Stretches of a wall with one room on each side. */
function stretches(w: Wall, a: Room, b: Room): [number, number][] {
  const out: [number, number][] = [];
  const L = len(w);
  let from: number | null = null;
  for (let s = 0.025; s <= L + 0.001; s += 0.05) {
    const p = probe(w, s, 1);
    const q = probe(w, s, -1);
    const on = s <= L && ((inside(a.polygon, p) && inside(b.polygon, q)) || (inside(b.polygon, p) && inside(a.polygon, q)));
    if (on && from === null) from = s - 0.025;
    if (!on && from !== null) {
      out.push([from, s - 0.025]);
      from = null;
    }
  }
  if (from !== null) out.push([from, L]);
  return out;
}

/** Doors of a bathroom and the room on the other side of each. */
export function bathDoors(lvl: FloorLevel, bath: Room): { door: Opening; other: Room | null }[] {
  return lvl.openings.flatMap((o) => {
    if (o.kind !== 'door') return [];
    const w = lvl.walls.find((x) => x.id === o.wallId);
    if (!w) return [];
    const p = probe(w, o.offset * len(w), 1);
    const q = probe(w, o.offset * len(w), -1);
    const far = inside(bath.polygon, p) ? q : inside(bath.polygon, q) ? p : null;
    return far ? [{ door: o, other: lvl.rooms.find((r) => inside(r.polygon, far)) ?? null }] : [];
  });
}

/** Throws with a plain reason when the two do not share enough wall. */
export function attachBath(m: BuildingProject, bathId: string, bedId: string): BuildingProject {
  const i = m.levels.findIndex((l) => l.rooms.some((r) => r.id === bathId));
  const lvl = m.levels[i];
  const bath = lvl?.rooms.find((r) => r.id === bathId);
  const bed = lvl?.rooms.find((r) => r.id === bedId);
  if (!lvl || !bath || !bed) throw new Error('the bathroom and bedroom must be on the same floor');
  if (bath.category !== 'bathroom') throw new Error(`${bath.name} is not a bathroom`);
  const wall = lvl.walls
    .flatMap((w) => stretches(w, bath, bed).map(([a, b]) => ({ w, a, b })))
    .sort((p, q) => q.b - q.a - (p.b - p.a))[0];
  if (!wall || wall.b - wall.a < 0.85) throw new Error(`${bath.name} shares too little wall with ${bed.name} for a door`);
  const doors = bathDoors(lvl, bath);
  const keep = doors.find((d) => d.other?.id === bed.id)?.door;
  const gone = new Set(doors.filter((d) => d.door !== keep).map((d) => d.door.id));
  const old = doors.find((d) => gone.has(d.door.id))?.door;
  let openings = lvl.openings.filter((o) => !gone.has(o.id));
  const only = new Set<string>();
  if (!keep) {
    const width = Math.min(0.8, Math.floor((wall.b - wall.a - 0.15) * 20) / 20);
    // The same door, now in the bedroom wall, in the gap clear of what is already in that wall.
    const L = len(wall.w);
    const free = (s: number) => !openings.some((o) => o.wallId === wall.w.id && Math.abs(o.offset * L - s) < (o.width + width) / 2 + 0.1);
    const tries = [wall.a + 0.12 + width / 2, wall.b - 0.12 - width / 2, (wall.a + wall.b) / 2];
    for (let s = wall.a + width / 2 + 0.08; s < wall.b - width / 2; s += 0.1) tries.push(s);
    const s = tries.find(free) ?? (wall.a + wall.b) / 2;
    const d: Opening = { ...(old ?? { kind: 'door', style: 'single', height: 2.15, sillHeight: 0, swingDirection: 1, label: 'D2' }), id: uid('op'), wallId: wall.w.id, offset: s / L, width, swingLocked: undefined } as Opening;
    openings = [...openings, d];
    only.add(d.id);
  }
  let next: FloorLevel = { ...lvl, openings, rooms: lvl.rooms.map((r) => (r.id === bath.id ? { ...r, attachedTo: bed.id } : r)) };
  if (only.size) next = solveDoors(next, i ? m.levels[i - 1] : null, { only, reposition: true });
  return { ...m, levels: m.levels.map((l, k) => (k === i ? next : l)) };
}

/** Attached baths whose doors are not (only) from their bedroom. */
export function badAttached(m: BuildingProject): { bath: Room; bed: Room; level: number; doors: string[] }[] {
  return m.levels.flatMap((l, level) =>
    l.rooms.flatMap((bath) => {
      const bed = bath.attachedTo ? l.rooms.find((r) => r.id === bath.attachedTo) : null;
      if (!bed) return [];
      const d = bathDoors(l, bath);
      return d.length === 1 && d[0].other?.id === bed.id ? [] : [{ bath, bed, level, doors: d.map((x) => x.other?.name ?? 'outside') }];
    })
  );
}

/** Put every attached bath's door where it belongs; those that cannot be are left. */
export function fixAttached(m: BuildingProject): BuildingProject {
  let next = m;
  for (const b of badAttached(m)) {
    try {
      next = attachBath(next, b.bath.id, b.bed.id);
    } catch {
      /* no shared wall: the check still reports it */
    }
  }
  return next;
}
