/**
 * Splits a floor into named rooms inside the outside walls already drawn. The rooms are given as
 * rectangles; the partitions, doors, missing windows, furniture, structure and services follow by
 * rule. Outside walls and their doors and windows stay, sliding only to clear a new partition.
 */
import type { BuildingProject, FloorLevel, Opening, Point2D, Room, RoomCategory, Wall } from '../model/types';
import { getHVACConfig, getSolarConfig } from '../model/types';
import { buildLevel, type AiRoom } from '../app/lib/buildFromDesign';
import { finishProject, fixFurniture, handNewDoors } from './compliance';
import { roomAtPoint } from './doors';
import { uid } from './geometry';
import { autoPopulateMEPForLevel, boardSpot } from './mepEngine';

const CATEGORIES: RoomCategory[] = ['living', 'kitchen', 'dining', 'bedroom', 'bathroom', 'hallway', 'garage', 'office', 'utility', 'porch', 'balcony'];
const OUTDOOR = new Set<string>(['porch', 'balcony']);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const horiz = (w: Wall) => Math.abs(w.start.y - w.end.y) < 0.05;
const vert = (w: Wall) => Math.abs(w.start.x - w.end.x) < 0.05;
const len = (w: Wall) => Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
/** A wall as a line: fixed coordinate and extent. */
const line = (w: Wall) => {
  const h = horiz(w);
  return h ? { h, c: (w.start.y + w.end.y) / 2, a: Math.min(w.start.x, w.end.x), b: Math.max(w.start.x, w.end.x) } : { h, c: (w.start.x + w.end.x) / 2, a: Math.min(w.start.y, w.end.y), b: Math.max(w.start.y, w.end.y) };
};
const pointOn = (w: Wall, t: number): Point2D => ({ x: w.start.x + (w.end.x - w.start.x) * t, y: w.start.y + (w.end.y - w.start.y) * t });

/** Points sampled inside the outside walls (even-odd crossings). */
function insideOutline(ext: Wall[], x: number, y: number): boolean {
  let n = 0;
  for (const w of ext) {
    const { x: x1, y: y1 } = w.start;
    const { x: x2, y: y2 } = w.end;
    if (y1 > y !== y2 > y && x < x1 + ((y - y1) / (y2 - y1)) * (x2 - x1)) n++;
  }
  return n % 2 === 1;
}

export interface LayoutResult {
  next: BuildingProject;
  notes: string[];
}

/** Throws with a plain reason when the rooms cannot be built as given. */
export function layoutRooms(m: BuildingProject, levelIndex: number, input: unknown): LayoutResult {
  const src = m.levels[levelIndex];
  if (!src) throw new Error('that floor does not exist');
  if (src.stairs.length || (levelIndex > 0 && m.levels[levelIndex - 1].stairs.length)) throw new Error('a floor with stairs cannot be laid out again this way');
  const ext = src.walls.filter((w) => w.isExterior);
  if (ext.length < 4) throw new Error('the outside walls must be drawn first');
  if (ext.some((w) => !horiz(w) && !vert(w))) throw new Error('rooms can only be laid out inside square-cornered outside walls');
  if (!Array.isArray(input) || !input.length || input.length > 30) throw new Error('no rooms were given');

  const xs = [...new Set(ext.filter(vert).map((w) => r3(line(w).c)))];
  const ys = [...new Set(ext.filter(horiz).map((w) => r3(line(w).c)))];
  // Edges near an outside wall run on its centre line; the rest to 50 mm.
  const snap = (v: number, to: number[]) => to.map((c) => ({ c, d: Math.abs(c - v) })).sort((a, b) => a.d - b.d).find((k) => k.d < 0.2)?.c ?? Math.round(v * 20) / 20;
  const rooms: AiRoom[] = input.map((q: Record<string, unknown>) => {
    const [x, y, w, d] = [q.x, q.y, q.w, q.d].map(Number);
    if (![x, y, w, d].every(Number.isFinite) || w < 0.8 || d < 0.8) throw new Error(`the room "${String(q.name ?? '')}" has no usable size`);
    const x0 = snap(x, xs);
    const y0 = snap(y, ys);
    const x1 = snap(x + w, xs);
    const y1 = snap(y + d, ys);
    return { name: String(q.name ?? 'Room').slice(0, 60), category: CATEGORIES.includes(q.category as RoomCategory) ? (q.category as RoomCategory) : 'living', x: x0, y: y0, w: r3(x1 - x0), d: r3(y1 - y0), ...(typeof q.attached_to === 'string' ? { attached_to: q.attached_to } : {}) };
  });
  for (let i = 0; i < rooms.length; i++)
    for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i];
      const b = rooms[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y);
      if (ox > 0.03 && oy > 0.03) throw new Error(`"${a.name}" and "${b.name}" overlap`);
    }
  // The rooms must fill the outline and stay in it.
  const bx0 = Math.min(...xs);
  const bx1 = Math.max(...xs);
  const by0 = Math.min(...ys);
  const by1 = Math.max(...ys);
  let gap = 0;
  let out = 0;
  for (let x = bx0 - 0.45; x < bx1 + 0.5; x += 0.1)
    for (let y = by0 - 0.45; y < by1 + 0.5; y += 0.1) {
      const px = x + 0.0137;
      const py = y + 0.0137;
      const inRoom = rooms.some((r) => px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.d);
      const inside = insideOutline(ext, px, py);
      if (inside && !inRoom) gap++;
      if (!inside && inRoom) out++;
    }
  if (out * 0.01 > 0.3) throw new Error('some rooms are outside the outside walls');
  if (gap * 0.01 > 0.3) throw new Error(`about ${(gap * 0.01).toFixed(1)} m² inside the walls is not part of any room`);

  // The layout as a fresh floor, from which the partitions, doors and spare windows are taken.
  const fresh = buildLevel(rooms, levelIndex, src.name, levelIndex ? m.levels[levelIndex - 1] : null, 0.001);
  const onExt = (w: Wall) => {
    const l = line(w);
    return ext.find((e) => {
      const k = line(e);
      return k.h === l.h && Math.abs(k.c - l.c) < 0.06 && l.a > k.a - 0.06 && l.b < k.b + 0.06;
    });
  };
  const notes: string[] = [];
  const ids = new Map<string, string>();
  const parts = fresh.walls.filter((w) => !onExt(w)).map((w) => {
    const id = uid('w');
    ids.set(w.id, id);
    return { ...w, id, height: ext[0].height, material: w.isExterior ? ext[0].material : w.material };
  });
  const oldInner = src.walls.filter((w) => !w.isExterior);
  const gone = new Set(oldInner.map((w) => w.id));
  if (oldInner.length) notes.push(`Replaced ${oldInner.length} inside wall${oldInner.length > 1 ? 's' : ''}`);

  // Existing outside openings: slide clear of where a partition meets the wall.
  const openings: Opening[] = [];
  for (const o of src.openings) {
    if (gone.has(o.wallId)) continue;
    const w = ext.find((e) => e.id === o.wallId);
    if (!w) continue;
    const L = len(w);
    const l = line(w);
    const s = o.offset * L;
    const cuts = parts
      .flatMap((p) => [p.start, p.end])
      .filter((p) => (l.h ? Math.abs(p.y - l.c) < 0.08 && p.x > l.a - 0.02 && p.x < l.b + 0.02 : Math.abs(p.x - l.c) < 0.08 && p.y > l.a - 0.02 && p.y < l.b + 0.02))
      .map((p) => Math.hypot(p.x - w.start.x, p.y - w.start.y))
      .sort((a, b) => a - b);
    const marks = [0, ...cuts, L];
    const bay = marks.slice(1).map((b, i) => [marks[i] + 0.2, b - 0.2] as [number, number]).filter(([a, b]) => b - a >= 0.6).map(([a, b]) => ({ a, b, d: s < a ? a - s : s > b ? s - b : 0 })).sort((p, q) => p.d - q.d)[0];
    if (!bay) {
      notes.push(`Removed ${o.label ?? o.kind}: no room for it beside the new walls`);
      continue;
    }
    const width = Math.min(o.width, Math.floor((bay.b - bay.a) * 20) / 20);
    const s2 = Math.min(bay.b - width / 2, Math.max(bay.a + width / 2, s));
    if (Math.abs(s2 - s) > 0.02) notes.push(`Moved ${o.label ?? o.kind} ${Math.round(Math.abs(s2 - s) * 1000)} mm clear of a new wall`);
    if (o.width - width > 0.02) notes.push(`Narrowed ${o.label ?? o.kind} to ${Math.round(width * 1000)} mm`);
    openings.push({ ...o, width, offset: s2 / L });
  }
  const roomSide = (lvl: FloorLevel, w: Wall, o: Opening): Room[] => {
    const p = pointOn(w, o.offset);
    const h = horiz(w);
    return [1, -1].map((k) => roomAtPoint(lvl, h ? { x: p.x, y: p.y + k * 0.35 } : { x: p.x + k * 0.35, y: p.y })).filter((r): r is Room => !!r);
  };
  const trial: FloorLevel = { ...fresh, openings };
  const lit = new Set(openings.filter((o) => o.kind === 'window').flatMap((o) => roomSide(trial, ext.find((e) => e.id === o.wallId)!, o).map((r) => r.id)));
  const entrance = openings.some((o) => o.kind === 'door');
  const fits = (w: Wall, s: number, width: number) => s - width / 2 > 0.15 && s + width / 2 < len(w) - 0.15 && !openings.some((o) => o.wallId === w.id && Math.abs(o.offset * len(w) - s) < (o.width + width) / 2 + 0.1);
  let nDoor = 0;
  let nWin = 0;
  for (const o of fresh.openings) {
    const own = ids.get(o.wallId);
    if (own) {
      openings.push({ ...o, id: uid('op'), wallId: own });
      nDoor += o.kind === 'door' ? 1 : 0;
      continue;
    }
    const w0 = fresh.walls.find((w) => w.id === o.wallId)!;
    const w = onExt(w0);
    if (!w) continue;
    const need = o.kind === 'door' ? !entrance : roomSide(trial, w0, o).some((r) => !lit.has(r.id));
    if (!need) continue;
    const p = pointOn(w0, o.offset);
    const s = Math.hypot(p.x - w.start.x, p.y - w.start.y);
    if (!fits(w, s, o.width)) continue;
    openings.push({ ...o, id: uid('op'), wallId: w.id, offset: s / len(w) });
    if (o.kind === 'door') nDoor++;
    else nWin++;
  }
  // Marks stay unique: new ones go on from the highest used.
  const used = new Set(src.openings.filter((o) => !gone.has(o.wallId)).map((o) => o.id));
  const top = (k: 'D' | 'W') => Math.max(0, ...openings.filter((o) => used.has(o.id)).map((o) => Number(new RegExp(`^${k}(\\d+)$`).exec(o.label ?? '')?.[1] ?? 0)));
  const bySize = new Map<string, string>();
  const next = { D: top('D'), W: top('W') };
  for (const o of openings) {
    if (used.has(o.id)) continue;
    const k = o.kind === 'door' ? 'D' : 'W';
    const key = `${k}|${o.width.toFixed(2)}|${o.height}|${o.sillHeight}`;
    if (!bySize.has(key)) bySize.set(key, `${k}${++next[k]}`);
    o.label = bySize.get(key)!;
  }

  // Keep a room's finish where a room of the same name is laid out again.
  const roomsOut = fresh.rooms.map((r) => {
    const was = src.rooms.find((q) => q.name === r.name);
    return was ? { ...was, name: r.name, category: r.category, polygon: r.polygon, attachedTo: undefined } : r;
  });
  // Attached baths point at the rooms as kept.
  fresh.rooms.forEach((r, i) => {
    const k = r.attachedTo ? fresh.rooms.findIndex((q) => q.id === r.attachedTo) : -1;
    if (k >= 0) roomsOut[i] = { ...roomsOut[i], attachedTo: roomsOut[k].id };
  });
  const lvl: FloorLevel = { ...src, walls: [...ext, ...parts], openings, rooms: roomsOut };
  let model: BuildingProject = { ...m, levels: m.levels.map((l, i) => (i === levelIndex ? lvl : l)) };
  model = handNewDoors(m, model);
  const keepLocked = new Set(src.openings.map((o) => o.id));
  // Columns, then doors off them. Doors that were there are only moved if a column lands in them.
  model = finishProject(model, false);
  model = fixFurniture(model);
  model = { ...model, levels: model.levels.map((l, i) => (i === levelIndex ? services(model, l) : l)) };
  void keepLocked;
  const tail = [`${parts.length} wall${parts.length === 1 ? '' : 's'}`, `${nDoor} door${nDoor === 1 ? '' : 's'}`, ...(nWin ? [`${nWin} window${nWin === 1 ? '' : 's'}`] : [])].join(', ');
  return { next: model, notes: [`Laid out ${rooms.filter((r) => !OUTDOOR.has(r.category)).map((r) => r.name).join(', ')} (${tail})`, ...notes] };
}

/** Points and circuits again after doors moved: boards and the rooms with AC stay as they are. */
export function refreshServices(m: BuildingProject, i: number): BuildingProject {
  const lvl = m.levels[i];
  if (!lvl.mepNodes.length) return m;
  const cooled = new Set(lvl.mepNodes.filter((n) => n.kind === 'ac_split' && n.label !== 'EF').map((n) => roomAtPoint(lvl, n.position)?.id));
  const hv = getHVACConfig(m);
  const next = autoPopulateMEPForLevel(lvl, i === 0 && getSolarConfig(m).enabled, hv.enabled && cooled.size > 0, hv.ceilingFansEnabled, (r) => cooled.has(r.id));
  return { ...m, levels: m.levels.map((l, k) => (k === i ? next : l)) };
}

/** Boards out of bedrooms and wet rooms, the meter off windows, and every room's points and circuits. */
function services(m: BuildingProject, lvl: FloorLevel): FloorLevel {
  const ext = lvl.walls.filter((w) => w.isExterior);
  const offOpening = (p: Point2D): Point2D => {
    for (const w of ext) {
      const l = line(w);
      const along = l.h ? p.x : p.y;
      if (Math.abs((l.h ? p.y : p.x) - l.c) > 0.4 || along < l.a || along > l.b) continue;
      const L = len(w);
      const at = (t: number) => Math.abs(t - (l.h ? w.start.x : w.start.y));
      const bad = (t: number) => t < l.a + 0.35 || t > l.b - 0.35 || lvl.openings.some((o) => o.wallId === w.id && Math.abs(o.offset * L - at(t)) < o.width / 2 + 0.3);
      if (!bad(along)) return p;
      for (let d = 0.1; d < l.b - l.a; d += 0.1) for (const t of [along - d, along + d]) if (!bad(t)) return l.h ? { x: r3(t), y: p.y } : { x: p.x, y: r3(t) };
    }
    return p;
  };
  const taken: Point2D[] = [];
  const pick = ['hallway', 'utility', 'living', 'dining', 'kitchen'].map((c) => lvl.rooms.find((r) => r.category === c)).find(Boolean);
  const nodes = lvl.mepNodes.map((n) => {
    if (n.kind === 'mdb') {
      const r = roomAtPoint(lvl, n.position);
      if (pick && (!r || ['bedroom', 'bathroom'].includes(r.category))) {
        const s = boardSpot(pick, lvl, taken);
        taken.push(s.position);
        return { ...n, ...s, roomId: pick.id };
      }
    }
    if (n.kind === 'utility_meter') return { ...n, position: offOpening(n.position) };
    if (n.kind === 'solar_inv') {
      // Where the inverter itself stands, if one is placed.
      const item = lvl.furniture.find((f) => /inverter/i.test(f.type));
      return { ...n, position: item ? { ...item.position } : offOpening(n.position) };
    }
    if (n.kind === 'solar_bess') return { ...n, position: offOpening(n.position) };
    return n;
  });
  const hv = getHVACConfig(m);
  return autoPopulateMEPForLevel({ ...lvl, mepNodes: nodes }, lvl.index === 0 && getSolarConfig(m).enabled, hv.enabled, hv.ceilingFansEnabled);
}
