/**
 * The standards engine: what it sets itself (door handing, stair geometry, structure, roof
 * drainage) and the checks it runs on the whole design, each with its clause. Claude reasons about
 * the layout and reviews these findings; it does not set any of these values.
 */
import { badAttached, fixAttached } from './attachBath';
import { getRoofDrainageConfig, getSolarConfig, type BuildingProject, type FloorLevel, type Opening, type Staircase } from '../model/types';
import { STD } from '../../shared/standards';
import { checkDoors, doorKeepClear, roomAtPoint, solveAllDoors } from './doors';
import { furnishLevel } from './furnish';
import { computeSolarArrayLayout, polygonArea, segmentIntersection } from './geometry';
import { onOneSlope } from './solarFit';
import { stairGeometry } from './stairs';
import { rainwaterDesign } from './rainwater';
import { siteClimate } from './climate';
import { untiedColumns, regenerateStructure, structuralDesign } from './structure';

export type CheckStatus = 'pass' | 'review' | 'fail';
export interface Check {
  group: 'Doors' | 'Stairs' | 'Rooms' | 'Light & air' | 'Safety' | 'Wind & rain' | 'Structure';
  item: string;
  requirement: string;
  actual: string;
  status: CheckStatus;
  ref: string;
  /** The element it is about, if one. */
  id?: string;
  level?: number;
  /** The engine can put this right by itself. */
  fix?: 'doors' | 'structure' | 'rain' | 'furniture' | 'solar';
}

/* ── Stairs ────────────────────────────────────────────────────────── */

/**
 * A stair to AD K / BS 5395 in a room: equal risers within 150–190, the longest going up to 300
 * that fits, a half landing for a U, and the foot of the flight facing the circulation it serves.
 */
export function designStair(room: { x: number; y: number; w: number; d: number }, rise: number, circ: { x: number; y: number; w: number; d: number }[], circAbove: { x: number; y: number; w: number; d: number }[] = circ): Omit<Staircase, 'id'> {
  const alongY = room.d >= room.w;
  const across = (alongY ? room.w : room.d) - 0.2;
  const run = (alongY ? room.d : room.w) - 0.2;
  const u = across >= 1.8;
  const flight = u ? across / 2 : across;
  type R = { x: number; y: number; w: number; d: number };
  const touchesIn = (list: R[], side: 'N' | 'S' | 'E' | 'W') =>
    list.reduce((s, c) => {
      const ox = Math.min(room.x + room.w, c.x + c.w) - Math.max(room.x, c.x);
      const oy = Math.min(room.y + room.d, c.y + c.d) - Math.max(room.y, c.y);
      if (side === 'N' && Math.abs(c.y + c.d - room.y) < 0.03) return s + Math.max(0, ox);
      if (side === 'S' && Math.abs(c.y - room.y - room.d) < 0.03) return s + Math.max(0, ox);
      if (side === 'W' && Math.abs(c.x + c.w - room.x) < 0.03) return s + Math.max(0, oy);
      if (side === 'E' && Math.abs(c.x - room.x - room.w) < 0.03) return s + Math.max(0, oy);
      return s;
    }, 0);
  const touches = (side: 'N' | 'S' | 'E' | 'W') => Math.min(touchesIn(circ, side), touchesIn(circAbove, side));
  const [endA, endB] = alongY ? (['S', 'N'] as const) : (['W', 'E'] as const);
  // How well a hall can reach the landing at an end: across the end, or over the side beside it.
  const reach = (list: R[], end: 'N' | 'S' | 'E' | 'W') => {
    const L = Math.max(0.9, flight) + 0.1;
    const z = end === 'N' ? { a: room.y, b: room.y + L } : end === 'S' ? { a: room.y + room.d - L, b: room.y + room.d } : end === 'W' ? { a: room.x, b: room.x + L } : { a: room.x + room.w - L, b: room.x + room.w };
    let side = 0;
    for (const c of list) {
      const beside = alongY ? Math.abs(c.x - room.x - room.w) < 0.03 || Math.abs(c.x + c.w - room.x) < 0.03 : Math.abs(c.y - room.y - room.d) < 0.03 || Math.abs(c.y + c.d - room.y) < 0.03;
      if (beside) side += Math.max(0, Math.min(z.b, alongY ? c.y + c.d : c.x + c.w) - Math.max(z.a, alongY ? c.y : c.x));
    }
    return touchesIn(list, end) + side;
  };
  // A U arrives where it starts; a straight flight arrives at the other end.
  const score = (end: 'N' | 'S' | 'E' | 'W', other: 'N' | 'S' | 'E' | 'W') => Math.min(reach(circ, end), reach(circAbove, u ? end : other));
  const footA = score(endA, endB) >= score(endB, endA) - 1e-6;
  // A landing the width of the flight at the foot (AD K 1.20): the hall gives it when it meets the
  // foot of the stair; otherwise it is kept inside the stair's own space. A straight flight needs
  // one at its head as well.
  const footLanding = touches(footA ? endA : endB) >= flight * 0.9 ? 0 : flight;
  const headLanding = u || touches(footA ? endB : endA) >= flight * 0.9 ? 0 : flight;
  const space = run - footLanding - headLanding;
  let best: { risers: number; length: number; score: number } | null = null;
  for (let risers = Math.ceil(rise / 0.22); risers <= Math.floor(rise / 0.15); risers++) {
    if (u && risers % 2) continue;
    const n1 = u ? risers / 2 : risers;
    for (let g = 0.3; g >= 0.2199; g -= 0.005) {
      const landing = u ? Math.max(1.0, flight) : 0;
      const length = n1 * g + landing;
      const R = rise / risers;
      const two = 2 * R + g;
      if ((Math.atan2(R, g) * 180) / Math.PI > STD.stair.pitchMax || two < 0.55 || two > 0.7) continue;
      const short = Math.max(0, length - space);
      const score = short * 20 + Math.abs(R - 0.175) * 12 + Math.abs(g - 0.27) * 4;
      if (!best || score < best.score) best = { risers, length, score };
    }
  }
  const risers = best?.risers ?? Math.ceil(rise / 0.18);
  const length = Math.min(run, best?.length ?? run);
  const x0 = room.x + 0.1;
  const y0 = room.y + 0.1;
  const head = Math.min(headLanding, Math.max(0, run - length - footLanding));
  if (alongY) return { origin: { x: x0, y: footA ? y0 + head : room.y + room.d - 0.1 - length - head }, width: across, length, direction: footA ? 'N' : 'S', shape: u ? 'u_shape' : 'straight', risers };
  return { origin: { x: footA ? room.x + room.w - 0.1 - length - head : x0 + head, y: y0 }, width: across, length, direction: footA ? 'E' : 'W', shape: u ? 'u_shape' : 'straight', risers };
}

export function stairNumbers(s: Staircase, rise: number) {
  const riser = rise / Math.max(1, s.risers);
  const g = stairGeometry(s);
  const going = g.going;
  const flight = g.flight;
  return { riser: riser * 1000, going: going * 1000, pitch: (Math.atan2(riser, going) * 180) / Math.PI, twoRG: 2 * riser * 1000 + going * 1000, flight: flight * 1000 };
}

/* ── What the engine sets ──────────────────────────────────────────── */

export const fixDoors = (m: BuildingProject): BuildingProject => solveAllDoors(fixAttached(m));

/** Furniture and fittings laid out again, clear of doors, windows and stairs. */
export const fixFurniture = (m: BuildingProject): BuildingProject => ({ ...m, levels: m.levels.map((l, i) => (l.decorative ? l : furnishLevel(l, i ? m.levels[i - 1] : null))) });

/** Panels back on the slopes by rule; the count comes down to what the roof holds. */
export function fixSolar(m: BuildingProject): BuildingProject {
  const cfg = getSolarConfig(m);
  if (!cfg.enabled || m.roof.type === 'flat' || m.roof.sections?.length) return m;
  const clear: BuildingProject = { ...m, solar: { ...cfg, offsetX: 0, offsetY: 0, rotationDeg: 0, panelOffsets: {}, columns: 0 } };
  const n = computeSolarArrayLayout(clear).panels.length;
  const want = cfg.strings && cfg.panelsPerString ? cfg.strings * cfg.panelsPerString : cfg.panelCount;
  return n < want ? { ...clear, solar: { ...clear.solar!, panelCount: n, strings: undefined, panelsPerString: undefined } } : clear;
}

/** Enough rainwater pipes for the design storm. */
export function fixRain(m: BuildingProject): BuildingProject {
  const need = rainwaterDesign(m).outlets;
  const cfg = getRoofDrainageConfig(m.roof);
  let next = cfg.downpipeCount >= need ? m : { ...m, roof: { ...m.roof, downpipeCount: Math.min(8, need) } };
  if (need > 8 && next.roof.gutterProfile !== 'box_concealed') {
    next = { ...m, roof: { ...m.roof, gutterProfile: 'box_concealed' } };
    return { ...next, roof: { ...next.roof, downpipeCount: Math.min(8, Math.max(cfg.downpipeCount, rainwaterDesign(next).outlets)) } };
  }
  return next;
}

/** A new or rebuilt project: structure first (columns move doors), then doors, then drainage. */
export function finishProject(m: BuildingProject, reposition = true): BuildingProject {
  if (!m.levels.some((l) => l.walls.length >= 3)) return m;
  return fixRain(solveAllDoors(regenerateStructure(m), { reposition }));
}

/**
 * After an edit: hand the doors that are new or whose surroundings changed, and leave the rest as
 * they are. Doors the user has handed are never touched.
 */
export function handNewDoors(prev: BuildingProject | null, next: BuildingProject): BuildingProject {
  const before = new Map<string, Opening>(prev?.levels.flatMap((l) => l.openings.map((o) => [o.id, o] as [string, Opening])) ?? []);
  const only = new Set<string>();
  for (const l of next.levels)
    for (const o of l.openings) {
      const b = before.get(o.id);
      if (o.kind === 'door' && (!b || b.wallId !== o.wallId || b.style !== o.style)) only.add(o.id);
    }
  return only.size ? solveAllDoors(next, { only }) : next;
}

/* ── Checks ────────────────────────────────────────────────────────── */

const mm = (n: number) => `${Math.round(n)} mm`;

export function checkProject(m: BuildingProject): Check[] {
  const out: Check[] = [];
  const add = (c: Check) => out.push(c);

  m.levels.forEach((lvl, i) => {
    if (lvl.decorative) return;
    const below = i ? m.levels[i - 1] : null;
    /* Doors */
    const doors = lvl.openings.filter((o) => o.kind === 'door' && !o.open);
    const found = checkDoors(lvl, below);
    for (const f of found) add({ group: 'Doors', item: f.label, requirement: f.ref.includes('Table 1.1') ? 'Clear opening width' : 'Leaf opens safely, into the room it serves', actual: f.text, status: f.severity, ref: f.ref, id: f.openingId, level: i, fix: f.ref === STD.door.ref.width ? undefined : 'doors' });
    const bad = new Set(found.map((f) => f.openingId)).size;
    if (doors.length) add({ group: 'Doors', item: `${lvl.name}: door handing`, requirement: 'Opens into the room served, clear of stairs, walls, fittings and other doors', actual: `${doors.length - bad} of ${doors.length} doors comply`, status: bad ? (found.some((f) => f.severity === 'fail') ? 'fail' : 'review') : 'pass', ref: 'AD K 1.20-1.24; AD M 1.15-1.17', level: i });

    /* Furniture clear of doors; sanitary fittings there */
    const clear = doorKeepClear(lvl);
    for (const f of lvl.furniture) {
      if (f.id.startsWith('rail-') || /rug|carpet|curtain|rail|fence|gate|wall_|pendant|mirror/i.test(f.type) || (f.elevation ?? 0) > 1.8 || !roomAtPoint(lvl, f.position)) continue;
      const q = Math.abs(Math.round((f.rotation ?? 0) / 90)) % 2 === 1;
      const w = (q ? f.depth : f.width) / 2 - 0.02;
      const h = (q ? f.width : f.depth) / 2 - 0.02;
      if (clear.some((p) => Math.abs(p.x - f.position.x) < w && Math.abs(p.y - f.position.y) < h)) add({ group: 'Doors', item: `${f.type.replace(/_/g, ' ')} (${roomAtPoint(lvl, f.position)!.name})`, requirement: 'Furniture clear of doors and their approach', actual: 'Stands in a doorway or a door swing', status: 'review', ref: 'AD M 1.15b', id: f.id, level: i, fix: 'furniture' });
    }
    for (const r of lvl.rooms) {
      if (r.category !== 'bathroom') continue;
      const has = (t: string[], k: string[]) => lvl.furniture.some((f) => t.includes(f.type) && roomAtPoint(lvl, f.position)?.id === r.id) || (k.length > 0 && lvl.mepNodes.some((n) => k.includes(n.kind) && n.roomId === r.id));
      if (!has(['wc'], []) ) add({ group: 'Rooms', item: r.name, requirement: 'WC drawn with its access zone (750 mm)', actual: 'No WC on the plan', status: 'review', ref: 'AD M 1.17; BS 6465-2', id: r.id, level: i, fix: 'furniture' });
    }

    /* Stairs */
    lvl.stairs.forEach((s, k) => {
      const n = stairNumbers(s, lvl.floorToFloorHeight);
      const S = STD.stair;
      const name = `${lvl.name} stair${lvl.stairs.length > 1 ? ` ${k + 1}` : ''}`;
      const okRise = n.riser >= S.riseMin - 0.5 && n.riser <= S.riseMax + 0.5;
      const okGoing = n.going >= S.goingMin - 0.5 && n.going <= S.goingMax + 40;
      add({ group: 'Stairs', item: name, requirement: `Rise ${S.riseMin}–${S.riseMax}, going ≥ ${S.goingMin} mm`, actual: `${s.risers} risers of ${Math.round(n.riser)}, going ${Math.round(n.going)} mm`, status: okRise && okGoing ? 'pass' : 'fail', ref: S.ref, id: s.id, level: i });
      add({ group: 'Stairs', item: name, requirement: `Pitch ≤ ${S.pitchMax}°, 2R + G ${S.twoRGmin}–${S.twoRGmax} mm`, actual: `${n.pitch.toFixed(0)}°, 2R + G = ${Math.round(n.twoRG)}`, status: n.pitch <= S.pitchMax + 0.3 && n.twoRG >= S.twoRGmin && n.twoRG <= S.twoRGmax ? 'pass' : 'fail', ref: S.ref, id: s.id, level: i });
      const up = m.levels[i + 1];
      if (up) {
        // Where the flight arrives there must be a hall to step into, with no wall across it.
        const g = stairGeometry(s);
        const t0 = g.u ? 0 : g.T;
        const out = g.u ? -1 : 1;
        const step = Math.min(0.55, g.flight / 2);
        const c = g.toPlan(g.u ? g.U * 0.75 : g.U / 2, t0 + out * step);
        const room = roomAtPoint(up, c);
        const spots = [c, g.toPlan(-0.45, t0 + out * step), g.toPlan(g.U + 0.45, t0 + out * step), g.toPlan(g.U / 2, t0 + out * (step + 1.0))];
        const free = (p: { x: number; y: number }) => !up.walls.some((w) => segmentIntersection(c, p, w.start, w.end));
        const reach = !!room && spots.some((p, k) => { const r = roomAtPoint(up, p); return !!r && ((['hallway', 'living', 'dining'].includes(r.category) && !/stair/i.test(r.name)) || (['porch', 'balcony'].includes(r.category) && /walkway|landing|gallery/i.test(r.name))) && (k === 0 || free(p)); });
        const door = !!room && up.openings.some((o) => { const w = up.walls.find((x) => x.id === o.wallId); if (!w || o.kind !== 'door') return false; const q = { x: w.start.x + (w.end.x - w.start.x) * o.offset, y: w.start.y + (w.end.y - w.start.y) * o.offset }; return Math.hypot(q.x - c.x, q.y - c.y) < g.U; });
        add({ group: 'Stairs', item: name, requirement: 'Arrives at a landing open to the hall above', actual: reach || door ? 'Reaches the hall' : 'The head of the stair is closed in', status: reach || door ? 'pass' : 'fail', ref: 'AD K 1.20', id: s.id, level: i });
      }
      add({ group: 'Stairs', item: name, requirement: 'Flight width ≥ 900 mm (recommended)', actual: mm(n.flight), status: n.flight >= S.widthMin - 5 ? 'pass' : 'review', ref: 'BS 5395-1; AD K 1.16', id: s.id, level: i });
    });

    /* Access: no habitable room is reached only through a bathroom. */
    const ways = new Map<string, (string | null)[]>();
    for (const o of doors) {
      const w = lvl.walls.find((x) => x.id === o.wallId);
      if (!w) continue;
      const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1;
      const c = { x: w.start.x + (w.end.x - w.start.x) * o.offset, y: w.start.y + (w.end.y - w.start.y) * o.offset };
      const n = { x: (-(w.end.y - w.start.y) / L) * (w.thickness / 2 + 0.15), y: ((w.end.x - w.start.x) / L) * (w.thickness / 2 + 0.15) };
      const a = roomAtPoint(lvl, { x: c.x + n.x, y: c.y + n.y });
      const b = roomAtPoint(lvl, { x: c.x - n.x, y: c.y - n.y });
      if (a) ways.set(a.id, [...(ways.get(a.id) ?? []), b?.category ?? null]);
      if (b) ways.set(b.id, [...(ways.get(b.id) ?? []), a?.category ?? null]);
    }
    for (const r of lvl.rooms) {
      if (!['bedroom', 'office', 'kitchen'].includes(r.category)) continue;
      const via = ways.get(r.id) ?? [];
      if (!via.length) add({ group: 'Rooms', item: r.name, requirement: 'Has a door', actual: 'No door', status: 'fail', ref: 'AD M 1.15; AD B', id: r.id, level: i });
      else if (via.every((v) => v === 'bathroom' || v === 'bedroom') && r.category !== 'office') add({ group: 'Rooms', item: r.name, requirement: 'Entered from circulation', actual: `Only reached through a ${via[0]}`, status: 'fail', ref: 'AD B vol 1, 2.1; AD M', id: r.id, level: i });
    }

    /* Rooms, light and air */
    for (const r of lvl.rooms) {
      const area = polygonArea(r.polygon);
      const xs = r.polygon.map((p) => p.x);
      const ys = r.polygon.map((p) => p.y);
      const w = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) - 0.17;
      if (r.category === 'bedroom') {
        const dbl = area >= STD.room.doubleArea;
        add({ group: 'Rooms', item: r.name, requirement: `Bedroom ≥ ${STD.room.singleArea} m², ≥ ${STD.room.singleWidth} m wide`, actual: `${area.toFixed(1)} m², ${w.toFixed(2)} m${dbl ? ' (double)' : ''}`, status: area >= STD.room.singleArea && w >= STD.room.singleWidth - 0.01 ? 'pass' : 'fail', ref: STD.room.ref, id: r.id, level: i });
      }
      if (r.category === 'hallway' && !/stair/i.test(r.name)) add({ group: 'Rooms', item: r.name, requirement: `Hall ≥ ${STD.hall.at775} mm for 775 mm doors (900 min)`, actual: mm(w * 1000), status: w * 1000 >= STD.hall.at775 - 5 ? 'pass' : w * 1000 >= STD.hall.min ? 'review' : 'fail', ref: STD.hall.ref, id: r.id, level: i });
      const indoor = !['porch', 'balcony', 'garage'].includes(r.category);
      if (indoor && r.ceilingHeight < STD.room.ceiling) add({ group: 'Rooms', item: r.name, requirement: `Ceiling ≥ ${STD.room.ceiling} m`, actual: `${r.ceilingHeight.toFixed(2)} m`, status: 'fail', ref: STD.room.ref, id: r.id, level: i });
      if (['bedroom', 'living', 'dining', 'kitchen', 'office'].includes(r.category)) {
        const open = roomOpenings(lvl, r.id, m);
        const glaze = open.win.reduce((s, o) => s + o.width * o.height, 0) + open.ext.filter((o) => o.glazed || o.style === 'sliding').reduce((s, o) => s + o.width * o.height, 0);
        const vent = open.win.filter((o) => o.style !== 'picture').reduce((s, o) => s + o.width * o.height * (o.style === 'sliding' ? 0.5 : 1), 0) + open.ext.reduce((s, o) => s + o.width * o.height, 0);
        // Open-plan rooms share their windows.
        const shared = ['living', 'dining'].includes(r.category);
        add({ group: 'Light & air', item: r.name, requirement: `Openable area ≥ 10% of floor (${(area * STD.vent.openRatio).toFixed(2)} m²)`, actual: `${vent.toFixed(2)} m²`, status: vent >= area * STD.vent.openRatio - 0.02 ? 'pass' : shared || r.category === 'kitchen' ? 'review' : 'fail', ref: STD.vent.ref, id: r.id, level: i });
        if (r.category !== 'kitchen') add({ group: 'Light & air', item: r.name, requirement: `Glazing ≥ 10% of floor (${(area * 0.1).toFixed(2)} m²)`, actual: `${glaze.toFixed(2)} m²`, status: glaze >= area * 0.1 - 0.02 ? 'pass' : 'review', ref: STD.daylight.ref, id: r.id, level: i });
        if (i > 0 && r.category === 'bedroom') {
          const ok = open.win.some((o) => o.style !== 'picture' && o.width * o.height * (o.style === 'sliding' ? 0.5 : 1) >= STD.escape.area && o.width * (o.style === 'sliding' ? 500 : 1000) >= STD.escape.min && o.sillHeight * 1000 <= STD.escape.sillMax) || open.ext.length > 0;
          add({ group: 'Safety', item: r.name, requirement: 'Escape window ≥ 0.33 m², 450 mm clear, sill ≤ 1100 mm', actual: ok ? 'Provided' : 'None', status: ok ? 'pass' : 'fail', ref: STD.escape.ref, id: r.id, level: i });
        }
      }
      if (r.category === 'bathroom') {
        const open = roomOpenings(lvl, r.id, m);
        const fan = lvl.mepNodes.some((n) => n.label === 'EF' && n.roomId === r.id);
        add({ group: 'Light & air', item: r.name, requirement: 'Window, or 15 l/s mechanical extract', actual: open.win.length ? 'Window' : fan ? 'Extract fan' : 'Extract fan needed', status: open.win.length || fan ? 'pass' : 'review', ref: STD.vent.ref, id: r.id, level: i });
      }
    }
    /* Safety */
    if (i > 0)
      for (const o of lvl.openings)
        if (o.kind === 'window' && o.sillHeight * 1000 < STD.guard.window - 1) add({ group: 'Safety', item: `${o.label ?? 'Window'} (${lvl.name})`, requirement: 'Guarding to 800 mm below openable windows', actual: `Sill ${mm(o.sillHeight * 1000)}`, status: 'review', ref: STD.guard.ref, id: o.id, level: i });
    const low = lvl.openings.filter((o) => (o.kind === 'window' && o.sillHeight < 0.8 && !o.open) || (o.kind === 'door' && (o.glazed || o.style === 'sliding')));
    if (low.length) add({ group: 'Safety', item: `${lvl.name}: glazing`, requirement: 'Safety glazing below 800 mm, and to 1500 mm in and beside doors', actual: `${low.length} opening${low.length > 1 ? 's' : ''}: specify BS EN 12600 class 1C1/1B1`, status: 'review', ref: 'AD K 5.1, Diagram 5.1; BS 6262-4', level: i });
    const bal = lvl.rooms.filter((r) => r.category === 'balcony' || (r.category === 'porch' && i > 0));
    if (bal.length) {
      const rails = lvl.furniture.filter((f) => /rail|fence_glass/i.test(f.type));
      add({ group: 'Safety', item: `${lvl.name}: balconies`, requirement: 'Guarding 1100 mm, no gap a 100 mm sphere passes', actual: rails.length ? `${rails.length} railing runs, ${mm(Math.min(...rails.map((f) => f.height ?? 1.1)) * 1000)}` : 'No railings drawn', status: rails.length && rails.every((f) => (f.height ?? 1.1) >= 1.099) ? 'pass' : 'fail', ref: STD.guard.ref, level: i });
    }
    const sd = lvl.mepNodes.filter((n) => /^(SD|smoke)/i.test(n.label ?? '')).length;
    if (!sd) add({ group: 'Safety', item: `${lvl.name}: smoke alarm`, requirement: 'Interlinked alarm in the circulation of every storey', actual: 'Not shown', status: 'review', ref: 'BS 5839-6 Grade D LD3', level: i });
  });
  const g = m.levels[0];
  if (g) add({ group: 'Safety', item: 'Ground floor level', requirement: 'DPC and floor ≥ 150 mm above ground', actual: mm(g.elevation * 1000), status: g.elevation * 1000 >= STD.dpc.min ? 'pass' : 'fail', ref: STD.dpc.ref, level: 0 });

  /* Wind and rain */
  const clim = siteClimate(m);
  add({ group: 'Wind & rain', item: 'Site', requirement: 'Wind zone and rainfall for the location', actual: `${clim.place}: zone ${clim.zone}, Vb ${clim.vb} m/s`, status: clim.known ? 'pass' : 'review', ref: 'BS 6399-2; UNDP/RMSI 2006 Fig. 19' });
  const rain = rainwaterDesign(m);
  const cfg = getRoofDrainageConfig(m.roof);
  const gut = cfg.gutterEnabled || m.roof.type === 'flat';
  add({ group: 'Wind & rain', item: 'Roof drainage', requirement: `${rain.outlets} rainwater pipes for ${rain.totalFlow.toFixed(1)} l/s at ${rain.intensity} mm/h`, actual: gut ? `${cfg.downpipeCount} × Ø100` : 'No gutters: free drip eaves', status: !gut ? 'review' : cfg.downpipeCount >= rain.outlets ? 'pass' : 'fail', ref: 'BS EN 12056-3', fix: gut && cfg.downpipeCount < rain.outlets ? 'rain' : undefined });
  if (m.roof.type !== 'flat') {
    const MIN: Record<string, number> = { clay_tile: 20, natural_slate: 22.5, asphalt_shingle: 14, cedar_shake: 14, thatch_palm: 35, corrugated_metal: 6, marine_metal: 4, standing_seam: 3 };
    const min = MIN[m.roof.material] ?? 5;
    add({ group: 'Wind & rain', item: 'Roof pitch', requirement: `≥ ${min}° for ${m.roof.material.replace(/_/g, ' ')} in driving rain`, actual: `${m.roof.pitchDeg}°`, status: m.roof.pitchDeg >= min ? 'pass' : 'fail', ref: 'BS 5534; BS EN 12056-3' });
  } else add({ group: 'Wind & rain', item: 'Roof fall', requirement: 'Fall ≥ 1:40 designed (1:80 finished), overflows through the parapet', actual: `${m.roof.pitchDeg}°`, status: m.roof.pitchDeg >= 1.4 ? 'pass' : 'review', ref: 'BS 6229' });
  const thin = m.levels.flatMap((l) => l.walls.filter((w) => w.isExterior && w.thickness < 0.15));
  add({ group: 'Wind & rain', item: 'Outside walls', requirement: 'Rendered single leaf ≥ 190 mm in very severe exposure', actual: thin.length ? `${thin.length} thinner than 150 mm` : `${Math.round(Math.min(...m.levels.flatMap((l) => l.walls.filter((w) => w.isExterior).map((w) => w.thickness * 1000)), 999))} mm`, status: thin.length ? 'fail' : m.levels.some((l) => l.walls.some((w) => w.isExterior && w.thickness < 0.19)) ? 'review' : 'pass', ref: 'BS 5628-3 Table 11' });

  const solar = getSolarConfig(m);
  if (solar.enabled && m.roof.type !== 'flat' && !(m.roof.sections?.length)) {
    const lay = computeSolarArrayLayout(m);
    const cosP = Math.cos((m.roof.pitchDeg * Math.PI) / 180);
    const off = lay.panels.filter((p) => !onOneSlope(m, p.fitted || p.rotationDeg % 180 !== 0 ? p : { ...p, depth: p.depth * cosP }, 0)).length;
    const want = solar.strings && solar.panelsPerString ? solar.strings * solar.panelsPerString : solar.panelCount;
    const short = want - lay.panels.length;
    add({ group: 'Wind & rain', item: 'Solar panels', requirement: 'Every panel flat on one slope, 400 mm clear of edges', actual: off ? `${off} of ${lay.panels.length} panels cross a hip, ridge or eave` : short > 0 ? `${lay.panels.length} of ${want} panels fit the roof` : `${lay.panels.length} panels on the roof`, status: off || short > 0 ? 'fail' : 'pass', ref: 'MCS 012; BS EN 1991-1-4', fix: off || short > 0 ? 'solar' : undefined });
  }

  /* Attached baths */
  for (const l of m.levels)
    for (const r of l.rooms) {
      const bed = r.attachedTo ? l.rooms.find((q) => q.id === r.attachedTo) : null;
      if (!bed) continue;
      const bad = badAttached(m).find((b) => b.bath.id === r.id);
      add({ group: 'Doors', item: `${r.name} (attached)`, requirement: `Entered only from inside ${bed.name}`, actual: bad ? (bad.doors.length ? `Door from ${bad.doors.join(', ')}` : 'No door') : `Door from ${bed.name}`, status: bad ? 'fail' : 'pass', ref: 'Brief', level: m.levels.indexOf(l), fix: bad ? 'doors' : undefined });
    }

  /* Column heads */
  if (m.roof.type !== 'flat' && m.levels.length && m.levels[m.levels.length - 1].columns.length) {
    const loose = untiedColumns(m);
    add({ group: 'Structure', item: 'Roof tie beams', requirement: 'Every column top held by beams in both directions', actual: loose.length ? `${loose.map((c) => c.label).join(', ')} free` : `${m.levels[m.levels.length - 1].columns.length} columns tied both ways`, status: loose.length ? 'fail' : 'pass', ref: 'BS 8110 3.12.3', fix: loose.length ? 'structure' : undefined });
  }

  /* Structure */
  const s = structuralDesign(m);
  const any = (p: CheckStatus) => s.issues.some((x) => x.severity === p);
  for (const x of s.issues) add({ group: 'Structure', item: 'Structure', requirement: 'Frame, foundations', actual: x.text, status: x.severity, ref: x.ref, fix: x.severity === 'fail' ? 'structure' : undefined });
  const small = s.columns.filter((c) => c.modelWidth + 0.001 < c.width || c.modelDepth + 0.001 < c.depth);
  add({ group: 'Structure', item: 'Columns', requirement: 'Unbraced, biaxial, with slenderness', actual: small.length ? `${small.length} smaller than needed (${small.slice(0, 3).map((c) => `${c.label} ${Math.round(c.width * 1000)}×${Math.round(c.depth * 1000)}`).join(', ')})` : `${s.columns.length} columns adequate`, status: small.length ? 'fail' : 'pass', ref: 'BS 8110 3.8', fix: small.length ? 'structure' : undefined });
  const worst = s.raft ? s.raft.bearing : s.footings.reduce((a, f) => Math.max(a, f.bearing), 0);
  add({ group: 'Structure', item: s.raft ? 'Raft' : 'Footings', requirement: `Bearing ≤ ${s.bearing} kN/m²`, actual: `${worst.toFixed(0)} kN/m² at most`, status: worst <= s.bearing + (s.raft ? 0 : 8.5) ? 'pass' : 'fail', ref: 'BS 8004' });
  add({ group: 'Structure', item: 'Roof holding down', requirement: `Net uplift ${Math.max(0, ...s.roof.trusses.map((t) => t.net)).toFixed(1)} kN per truss end`, actual: s.roof.pitched ? s.roof.strap : 'RC roof slab', status: s.roof.strap.startsWith('Engineered') ? 'review' : 'pass', ref: 'BS 6399-2; BS EN 845-1' });
  void any;
  return out;
}

export interface VentRow {
  level: string;
  room: string;
  area: number;
  marks: string;
  required: number;
  provided: number | null;
  note: string;
}
/** The 10% ventilation schedule approvals ask for: openings serving each room, against a tenth of its floor. */
export function ventilationSchedule(m: BuildingProject): VentRow[] {
  const rows: VentRow[] = [];
  m.levels.forEach((lvl) => {
    if (lvl.decorative) return;
    for (const r of lvl.rooms) {
      if (['porch', 'balcony'].includes(r.category) || /stair/i.test(r.name)) continue;
      const area = polygonArea(r.polygon);
      const o = roomOpenings(lvl, r.id, m);
      const open = o.win.filter((w) => w.style !== 'picture').reduce((s, w) => s + w.width * w.height * (w.style === 'sliding' ? 0.5 : 1), 0) + o.ext.reduce((s, w) => s + w.width * w.height * (w.style === 'sliding' ? 0.5 : 1), 0);
      const marks = [...new Set([...o.win, ...o.ext].map((w) => w.label ?? (w.kind === 'door' ? 'D' : 'W')))].join(', ');
      const wet = r.category === 'bathroom' || r.category === 'utility';
      const mech = lvl.mepNodes.some((n) => n.label === 'EF' && n.roomId === r.id);
      const ac = lvl.mepNodes.some((n) => n.kind === 'ac_split' && n.label !== 'EF' && n.roomId === r.id);
      const req = area * STD.vent.openRatio;
      const ok = open >= req - 0.02;
      rows.push({ level: lvl.name.replace(/\s*\(.*\)/, ''), room: r.name, area, marks: marks || '—', required: req, provided: open > 0 ? open : null, note: ok ? 'Complies' : wet && mech ? 'Mechanically ventilated' : r.category === 'hallway' ? 'Circulation, open to adjoining rooms' : ac ? 'Air-conditioned; opening short of 10%' : wet ? 'Extract fan to be provided' : 'Short of 10%' });
    }
  });
  return rows;
}

/** Windows and outside doors that serve a room. */
function roomOpenings(lvl: FloorLevel, roomId: string, _m: BuildingProject) {
  const win: Opening[] = [];
  const ext: Opening[] = [];
  for (const o of lvl.openings) {
    const w = lvl.walls.find((x) => x.id === o.wallId);
    if (!w) continue;
    const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1;
    const c = { x: w.start.x + (w.end.x - w.start.x) * o.offset, y: w.start.y + (w.end.y - w.start.y) * o.offset };
    const n = { x: (-(w.end.y - w.start.y) / L) * (w.thickness / 2 + 0.15), y: ((w.end.x - w.start.x) / L) * (w.thickness / 2 + 0.15) };
    const a = roomAtPoint(lvl, { x: c.x + n.x, y: c.y + n.y });
    const b = roomAtPoint(lvl, { x: c.x - n.x, y: c.y - n.y });
    if (a?.id !== roomId && b?.id !== roomId) continue;
    const other = a?.id === roomId ? b : a;
    const outside = !other || other.category === 'porch' || other.category === 'balcony';
    if (!outside) continue;
    if (o.kind === 'window' || o.open) win.push(o);
    else ext.push(o);
  }
  return { win, ext };
}

export const summariseChecks = (c: Check[]) => ({ pass: c.filter((x) => x.status === 'pass').length, review: c.filter((x) => x.status === 'review').length, fail: c.filter((x) => x.status === 'fail').length });
