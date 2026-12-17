/**
 * Builds a project from plans read by measurement (readPlan): the walls, openings, columns,
 * stairs, grid and rooms go in exactly where the sheets put them. Nothing is moved to suit a rule:
 * the standards are run afterwards as checks, and only what the sheet leaves open (a door drawn
 * without its swing, the fittings, the services) is filled in by rule.
 */
import { uid } from '../engine/geometry';
import { autoPopulateMEPForLevel } from '../engine/mepEngine';
import { solveAllDoors } from '../engine/doors';
import { checkProject, fixFurniture, fixRain, type Check } from '../engine/compliance';
import { DEFAULT_BOQ_RATES } from '../model/presets';
import { DEFAULT_SOLAR_CONFIG, type BuildingProject, type FloorLevel, type Opening, type Room, type RoomCategory, type Staircase, type Wall } from '../model/types';
import type { MeasuredPlan } from './readPlan';
import { readSite } from './readSite';
import type { VectorSheet } from './vectors';
import polygonClipping, { type MultiPolygon } from 'polygon-clipping';

export interface MeasuredFloor {
  /** The floor's name as the sheet titles it ("Ground Floor Plan" → "Ground Floor"). */
  name: string;
  plan: MeasuredPlan;
  /** Finished floor level above the ground datum (m), from the sections when read. */
  elevation?: number;
  floorToFloor?: number;
  /** The sheet this floor was read from (1-based page), kept as its reference. */
  page?: number;
  /** Or the CAD drawing's region it was read from [x0, y0, x1, y1] in drawing units. */
  region?: [number, number, number, number];
}

/** A door or window type as the drawing's schedule writes it. */
export interface ScheduleType {
  tag: string;
  kind: 'door' | 'window';
  width_mm?: number;
  height_mm?: number;
  sill_mm?: number;
  type?: string;
}

export interface BuildMeasuredResult {
  project: BuildingProject;
  /** What the reading found against the sheet's own figures, and the standards checks. */
  report: { floor: string; checks: MeasuredPlan['checks']; notes: string[] }[];
  /** The standards, run on the building as drawn. Findings are reported, never fixed by moving things. */
  standards: Check[];
}

/** The nearest of the app's room kinds for a name on a sheet. */
export function categoryFor(name: string): RoomCategory {
  const n = name.toLowerCase();
  if (/toilet|bath|wc|shower|powder|ensuite|en-suite/.test(n)) return 'bathroom';
  if (/bed|bunk|master|guest room|staff room|dorm/.test(n)) return 'bedroom';
  if (/kitchen|pantry|counter/.test(n)) return 'kitchen';
  if (/dining|restaurant|cafe|café|canteen/.test(n)) return 'dining';
  if (/living|lounge|majlis|family|sitting|hall(?!way)/.test(n)) return 'living';
  if (/office|control|study|reception|admin|meeting|shop|work/.test(n)) return 'office';
  if (/corridor|passage|lobby|hallway|foyer|entrance|stair|landing/.test(n)) return 'hallway';
  if (/garage|parking|car/.test(n)) return 'garage';
  if (/verandah|veranda|varenda|balcony|terrace|deck/.test(n)) return 'balcony';
  if (/porch|walkway|goalhi|sitout|sit-out/.test(n)) return 'porch';
  return 'utility';
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

function inPoly(p: { x: number; y: number }, poly: { x: number; y: number }[]) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i].y > p.y !== poly[j].y > p.y && p.x < ((poly[j].x - poly[i].x) * (p.y - poly[i].y)) / (poly[j].y - poly[i].y) + poly[i].x) ins = !ins;
  return ins;
}

const tagKey = (t?: string) => (t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]+)0*(\d)/, '$1$2');

function buildFloor(f: MeasuredFloor, index: number, below: FloorLevel | null, schedule: Map<string, ScheduleType[]>, notes: string[]): FloorLevel {
  const p = f.plan;
  const F2F = f.floorToFloor ?? 3.2;
  const slab = 0.15;
  const prefix = `l${index}`;
  const rooms: Room[] = p.rooms
    .filter((r) => !/^void$/i.test(r.name))
    .map((r) => {
      const category = categoryFor(r.name);
      const wet = category === 'bathroom' || category === 'porch' || category === 'balcony';
      return { id: uid('rm'), name: r.name, category, polygon: r.polygon.map((q) => ({ x: r3(q.x), y: r3(q.y) })), finish: wet ? 'ceramic_antiskid' : 'porcelain', ceilingHeight: r3(F2F - slab) };
    });
  const inside = (q: { x: number; y: number }) => p.rooms.some((r) => inPoly(q, r.polygon));
  const walls: Wall[] = p.walls.map((w, i) => {
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    const n = { x: -(w.b.y - w.a.y) / L, y: (w.b.x - w.a.x) / L };
    // Outside: a room on one face only, at a few points along it.
    let one = 0;
    let both = 0;
    for (const k of [0.2, 0.5, 0.8]) {
      const m = { x: w.a.x + (w.b.x - w.a.x) * k, y: w.a.y + (w.b.y - w.a.y) * k };
      const d = w.thickness / 2 + 0.2;
      const a = inside({ x: m.x + n.x * d, y: m.y + n.y * d });
      const b = inside({ x: m.x - n.x * d, y: m.y - n.y * d });
      if (a && b) both++;
      else if (a || b) one++;
    }
    const isExterior = one > both;
    return {
      id: `${prefix}w${i}`,
      start: { x: r3(w.a.x), y: r3(w.a.y) },
      end: { x: r3(w.b.x), y: r3(w.b.y) },
      thickness: w.thickness,
      height: r3(w.height ?? F2F - slab),
      isExterior,
      isLoadBearing: isExterior || w.thickness >= 0.2,
      material: 'cmu',
    };
  });
  const openings: Opening[] = [];
  for (const o of p.openings) {
    const w = walls[o.wall];
    if (!w) continue;
    const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1;
    const offset = Math.min(1, Math.max(0, o.at / L));
    const label = o.label?.replace(/\s+/g, '');
    // The schedule's size for the tag: the drawing's own specification of the opening.
    // One tag written for several sizes: the size nearest the opening drawn.
    const sc = label ? schedule.get(tagKey(label))?.slice().sort((p, q) => Math.abs((p.width_mm ?? 0) / 1000 - o.width) - Math.abs((q.width_mm ?? 0) / 1000 - o.width))[0] : undefined;
    const sw = sc?.width_mm && sc.width_mm > 200 && sc.width_mm < 6000 ? sc.width_mm / 1000 : undefined;
    const sh = sc?.height_mm && sc.height_mm > 200 && sc.height_mm < 4000 ? sc.height_mm / 1000 : undefined;
    if (sw && Math.abs(sw - o.width) > 0.12) notes.push(`${label} on ${f.name}: the plan's opening is ${Math.round(o.width * 1000)} mm, the schedule gives ${Math.round(sw * 1000)} mm (the schedule's size is used, centred where the plan has it).`);
    const width = sw ?? o.width;
    if (o.kind === 'window') {
      // Sill and head from the schedule; heads in line with the doors (2.1 m) when only the height is given.
      const small = width <= 0.7;
      const height = sh ?? (small ? 0.6 : 1.35);
      let sill = sc?.sill_mm != null && sc.sill_mm >= 0 && sc.sill_mm < 2500 ? sc.sill_mm / 1000 : sh ? Math.max(0, r3(2.1 - sh)) : small ? 1.5 : 0.9;
      // A window can't run past the top of its wall: the head stops 100 mm under the slab.
      const top = F2F - slab - 0.1;
      let height0 = height;
      if (sill + height0 > top) {
        notes.push(`${label ?? 'A window'} on ${f.name}: the schedule's sill ${Math.round(sill * 1000)} + height ${Math.round(height0 * 1000)} mm runs past the ${Math.round((F2F - slab) * 1000)} mm wall; drawn to fit under the slab.`);
        height0 = Math.max(0.3, r3(top - sill));
        if (height0 <= 0.3) sill = Math.max(0, r3(top - 0.3));
      }
      const style = /slid/i.test(sc?.type ?? '') || o.sliding ? 'sliding' : /fixed|picture/i.test(sc?.type ?? '') ? 'picture' : 'casement';
      openings.push({ id: uid('op'), wallId: w.id, kind: 'window', style, offset, width, height: height0, sillHeight: sill, swingDirection: 1, label });
    } else if (o.kind === 'open') {
      openings.push({ id: uid('op'), wallId: w.id, kind: 'door', style: 'single', offset, width: o.width, height: 2.1, sillHeight: 0, swingDirection: 1, open: true });
    } else {
      const t = sc?.type ?? '';
      const style = /slid/i.test(t) || (o.sliding && !/swing|hinged/i.test(t)) ? 'sliding' : /double/i.test(t) || o.double ? 'double' : 'single';
      const read = !!o.hinge && !!o.side;
      openings.push({ id: uid('op'), wallId: w.id, kind: 'door', style, offset, width, height: sh ?? 2.1, sillHeight: 0, swingDirection: o.side ?? 1, hinge: o.hinge, swingLocked: read || undefined, label, glazed: /glass|glaz/i.test(t) || undefined });
    }
  }
  const stairs: Staircase[] = p.stairs.map((s) => {
    const long = Math.max(s.w, s.d);
    const short = Math.min(s.w, s.d);
    // Two flights side by side (a U) when the box is wide enough for both with a gap.
    const shape: Staircase['shape'] = short >= 1.6 && long < 4.5 ? 'u_shape' : 'straight';
    return {
      id: uid('st'),
      origin: { x: r3(s.x), y: r3(s.y) },
      width: r3(shape === 'u_shape' ? short / 2 : short),
      length: r3(long),
      direction: s.w >= s.d ? 'E' : 'S',
      shape,
      risers: s.risers ?? Math.max(1, Math.round(F2F / 0.175)),
    };
  });
  return {
    id: `lvl_${index}`,
    index,
    name: f.name,
    elevation: f.elevation ?? (below ? below.elevation + below.floorToFloorHeight : 0.45),
    floorToFloorHeight: F2F,
    slabThickness: slab,
    walls,
    openings,
    rooms,
    columns: p.columns.map((c, i) => ({ id: uid('col'), position: { x: r3(c.x), y: r3(c.y) }, width: c.w, depth: c.d, label: `C${i + 1}`, footingSize: 1.2, rebarSpec: '4T16 + R8@150' })),
    stairs,
    furniture: [],
    mepNodes: [],
    mepCircuits: [],
  };
}

export function buildMeasured(
  floors0: MeasuredFloor[],
  meta: { title: string; client: string; location: string; plot?: { w: number; d: number } },
  opts: { schedule?: ScheduleType[]; roof?: string; site?: VectorSheet } = {}
): BuildMeasuredResult {
  // Floor-to-floor from the written levels where a storey's own height was not written.
  const floors = floors0.map((f, i) => {
    const next = floors0[i + 1]?.elevation;
    const f2f = f.floorToFloor ?? (f.elevation != null && next != null && next - f.elevation > 2.2 && next - f.elevation < 8 ? r3(next - f.elevation) : undefined);
    // On the ground floor a slab edge outside a door is the floor above drawn over the plan, not a ledge.
    const plan = i === 0 ? { ...f.plan, rooms: f.plan.rooms.filter((r) => r.name !== 'Balcony ledge'), notes: f.plan.notes.filter((n) => !/balcony ledge/.test(n)) } : f.plan;
    return { ...f, plan, floorToFloor: f2f };
  });
  const schedule = new Map<string, ScheduleType[]>();
  for (const t of opts.schedule ?? []) if (t?.tag) schedule.set(tagKey(t.tag), [...(schedule.get(tagKey(t.tag)) ?? []), t]);
  const notes: string[] = [];
  for (const [k, list] of schedule) {
    const sizes = [...new Set(list.map((t) => `${t.width_mm ?? '?'}×${t.height_mm ?? '?'}`))];
    if (sizes.length > 1) notes.push(`Schedule: ${k} is written for ${sizes.length} sizes (${sizes.join(', ')}); each ${k} takes the size nearest its opening on the plan.`);
  }
  const levels: FloorLevel[] = [];
  floors.forEach((f, i) => levels.push(buildFloor(f, i, levels[i - 1] ?? null, schedule, notes)));
  levels.forEach((_, i) => carryBalconies(levels, i, notes, floors[i].plan.rooms.filter((r) => /^void$/i.test(r.name)).map((r) => r.polygon)));
  if (levels.length > 1) {
    const top = floors[floors.length - 1].plan;
    const voids = floors[floors.length - 2].plan.rooms.filter((r) => /^void$/i.test(r.name)).map((r) => r.polygon);
    // A void the top sheet also names stays open to the sky.
    const open = voids.filter((v) => top.labels.some((l) => /^void$/i.test(l.text.trim()) && inPoly(l, v)));
    finishTerrace(levels, notes, voids.filter((v) => !open.includes(v)), open);
  }
  endStairs(levels, notes);
  const g = floors[0]?.plan.grid ?? { x: [], y: [] };
  const ext = levels.flatMap((l) => l.walls.flatMap((w) => [w.start, w.end]));
  const bx = ext.length ? Math.max(...ext.map((q) => q.x)) - Math.min(...ext.map((q) => q.x)) : 10;
  const by = ext.length ? Math.max(...ext.map((q) => q.y)) - Math.min(...ext.map((q) => q.y)) : 10;
  let project: BuildingProject = {
    id: uid('proj'),
    meta: {
      title: meta.title,
      projectCode: '',
      client: meta.client,
      architect: '',
      location: meta.location,
      revision: 'P1',
      date: new Date().toISOString().slice(0, 10),
      scale: '1:100 @ A3',
      plotWidth: meta.plot?.w ?? r3(bx + 4),
      plotDepth: meta.plot?.d ?? r3(by + 4),
      currency: '$',
    },
    grid: { xAxes: g.x.map((a) => ({ label: a.label, coord: r3(a.at) })), yAxes: g.y.map((a) => ({ label: a.label, coord: r3(a.at) })) },
    levels,
    roof:
      opts.roof && opts.roof !== 'flat' && ['hip', 'gable', 'shed'].includes(opts.roof)
        ? { type: opts.roof as 'hip' | 'gable' | 'shed', pitchDeg: 22, overhang: 0.6, material: 'marine_metal', parapetHeight: 0.5 }
        : { type: 'flat', pitchDeg: 2, overhang: 0.3, material: 'concrete_slab', parapetHeight: 1.0 },
    sections: [],
    rates: { ...DEFAULT_BOQ_RATES },
  };
  // The site plan: north, the plot round the building, and the roads, as drawn.
  const siteNotes: string[] = [];
  if (opts.site && floors[0]) {
    const pts = levels.flatMap((l) => [...l.walls.flatMap((w) => [w.start, w.end]), ...l.rooms.flatMap((r) => r.polygon)]);
    if (pts.length) {
      const ms = readSite(opts.site, floors[0].plan.toPlan, { x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)) });
      siteNotes.push(...ms.notes);
      if (ms.plot) {
        project.site = {
          plot: ms.plot,
          boundary: false,
          boundaryHeight: 1.8,
          boundaryThickness: 0.15,
          gates: [],
          meterAtGate: false,
          boundaryFinish: 'painted_render',
          roads: ms.roads.length ? ms.roads : undefined,
          neighbours: ms.neighbours.length ? ms.neighbours : undefined,
          roundedCorner: ms.roundedCorner,
          drawnNorthDeg: ms.northDeg,
        };
        project.meta.plotWidth = ms.plot.w;
        project.meta.plotDepth = ms.plot.d;
      }
    }
  }
  // Doors the sheet drew without a swing are hung by the standards; none is moved along its wall.
  project = solveAllDoors(project, { reposition: false });
  project = fixRain(project);
  project.solar = { ...DEFAULT_SOLAR_CONFIG, enabled: false };
  project = fixFurniture(project);
  project.levels = project.levels.map((lvl) => autoPopulateMEPForLevel({ ...lvl, mepNodes: [], mepCircuits: [] }, false, true, false));
  const report = floors.map((f) => ({ floor: f.name, checks: f.plan.checks, notes: [...new Set([...f.plan.notes, ...notes.filter((n) => n.includes(` on ${f.name}:`))])] }));
  const general = notes.filter((n) => n.startsWith('Schedule:'));
  if (general.length) report.push({ floor: 'Schedule', checks: [], notes: general });
  if (siteNotes.length) report.push({ floor: 'Site plan', checks: [], notes: siteNotes });
  return { project, report, standards: checkProject(project) };
}

const centroid = (poly: { x: number; y: number }[]) => ({ x: poly.reduce((a, q) => a + q.x, 0) / poly.length, y: poly.reduce((a, q) => a + q.y, 0) / poly.length });
const polyArea = (poly: { x: number; y: number }[]) => Math.abs(poly.reduce((a, q, i) => a + q.x * poly[(i + 1) % poly.length].y - poly[(i + 1) % poly.length].x * q.y, 0)) / 2;

/** Where an opening sits, and a point just beyond each face of its wall. */
function openingSides(lvl: FloorLevel, o: Opening, off = 0.45) {
  const w = lvl.walls.find((x) => x.id === o.wallId);
  if (!w) return null;
  const dx = w.end.x - w.start.x;
  const dy = w.end.y - w.start.y;
  const L = Math.hypot(dx, dy) || 1;
  const c = { x: w.start.x + dx * o.offset, y: w.start.y + dy * o.offset };
  const n = { x: -dy / L, y: dx / L };
  const d = w.thickness / 2 + off;
  return { w, c, a: { x: c.x + n.x * d, y: c.y + n.y * d }, b: { x: c.x - n.x * d, y: c.y - n.y * d } };
}

/**
 * A door on an upper floor must open onto something. Where the sheet leaves the balcony it opens
 * onto unlabelled (one sheet writes "Varenda", the next "Goalhi" or nothing), it is the balcony the
 * floor below has at that spot, or else the one above.
 */
function carryBalconies(levels: FloorLevel[], i: number, notes: string[], voids: { x: number; y: number }[][]) {
  const lvl = levels[i];
  if (i === 0) return;
  const inRoom = (l: FloorLevel, q: { x: number; y: number }) => l.rooms.find((r) => inPoly(q, r.polygon));
  for (const o of lvl.openings) {
    if (o.kind !== 'door' || o.open) continue;
    const sd = openingSides(lvl, o);
    if (!sd) continue;
    const ra = inRoom(lvl, sd.a);
    const rb = inRoom(lvl, sd.b);
    if ((ra && rb) || (!ra && !rb)) continue;
    const out = ra ? sd.b : sd.a;
    // Into a void (a shaft or double height): the drawing's own matter, not a balcony.
    if (voids.some((v) => inPoly(out, v))) continue;
    // A balcony on this floor that stops just short of the door: it runs on to the building's end.
    const xs = lvl.walls.flatMap((w) => [w.start.x, w.end.x]);
    const ys = lvl.walls.flatMap((w) => [w.start.y, w.end.y]);
    const ext = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    const short = lvl.rooms.find((r) => {
      if (r.category !== 'balcony' || r.polygon.length !== 4) return false;
      const b = { x0: Math.min(...r.polygon.map((q) => q.x)), x1: Math.max(...r.polygon.map((q) => q.x)), y0: Math.min(...r.polygon.map((q) => q.y)), y1: Math.max(...r.polygon.map((q) => q.y)) };
      const reach = o.width / 2 + 1.0;
      if (out.y > b.y0 && out.y < b.y1 && (b.x0 - out.x > 0 || out.x - b.x1 > 0) && Math.min(Math.abs(b.x0 - out.x), Math.abs(out.x - b.x1)) < reach) {
        if (out.x > b.x1) b.x1 = Math.max(b.x1, Math.min(ext.x1, out.x + reach));
        else b.x0 = Math.min(b.x0, Math.max(ext.x0, out.x - reach));
      } else if (out.x > b.x0 && out.x < b.x1 && Math.min(Math.abs(b.y0 - out.y), Math.abs(out.y - b.y1)) < reach && (out.y < b.y0 || out.y > b.y1)) {
        if (out.y > b.y1) b.y1 = Math.max(b.y1, Math.min(ext.y1, out.y + reach));
        else b.y0 = Math.min(b.y0, Math.max(ext.y0, out.y - reach));
      } else return false;
      r.polygon = [{ x: r3(b.x0), y: r3(b.y0) }, { x: r3(b.x1), y: r3(b.y0) }, { x: r3(b.x1), y: r3(b.y1) }, { x: r3(b.x0), y: r3(b.y1) }];
      return true;
    });
    if (short) {
      notes.push(`${short.name} on ${lvl.name}: run on to the end of the building, where ${o.label ?? 'a door'} opens onto it.`);
      continue;
    }
    const src = [levels[i - 1], levels[i + 1]]
      .filter((l): l is FloorLevel => !!l)
      .map((l) => l.rooms.find((r) => r.category === 'balcony' && inPoly(out, r.polygon) && !lvl.rooms.some((m) => inPoly(centroid(r.polygon), m.polygon)) && polyArea(r.polygon) < 60))
      .find(Boolean);
    if (!src) {
      notes.push(`${o.label ?? 'A door'} on ${lvl.name}: it opens to the outside with nothing drawn to step onto; a guard rail is set across it.`);
      continue;
    }
    lvl.rooms.push({ ...src, id: uid('rm'), polygon: src.polygon.map((q) => ({ ...q })) });
    notes.push(`${src.name} on ${lvl.name}: the sheet does not name it, but its doors open onto it; taken as on the floor ${levels[i - 1]?.rooms.includes(src) ? 'below' : 'above'}.`);
  }
}

/**
 * The top floor drawn as a roof terrace (only open-air rooms on it): its floor is the whole roof
 * of the storey below; the stair comes up into a stair room with its own roof, walled as on the
 * floor below where this sheet leaves a side out; the other walls are parapets, at the height
 * the sheet writes against them, or as the wall they continue.
 */
function finishTerrace(levels: FloorLevel[], notes: string[], belowVoids: { x: number; y: number }[][] = [], openVoids: { x: number; y: number }[][] = []) {
  const top = levels[levels.length - 1];
  const below = levels[levels.length - 2];
  if (!top.rooms.length || !top.rooms.every((r) => r.category === 'balcony')) return;
  const full = below.floorToFloorHeight > 0 ? r3(top.floorToFloorHeight - top.slabThickness) : 2.85;
  const box = (poly: { x: number; y: number }[]) => ({ x0: Math.min(...poly.map((q) => q.x)), y0: Math.min(...poly.map((q) => q.y)), x1: Math.max(...poly.map((q) => q.x)), y1: Math.max(...poly.map((q) => q.y)) });

  // The stair room: as on the floor below, round the stair that arrives here.
  const heads: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const st of below.stairs) {
    const c = { x: st.origin.x + 0.3, y: st.origin.y + 0.3 };
    const room = below.rooms.find((r) => /stair/i.test(r.name) && inPoly(c, r.polygon));
    // Only a stair this sheet draws arriving (the others end on the floor below).
    if (!room || !top.stairs.some((t) => Math.hypot(t.origin.x - st.origin.x, t.origin.y - st.origin.y) < 0.5)) continue;
    const b = box(room.polygon);
    heads.push(b);
    top.rooms.push({ id: uid('rm'), name: 'Stair', category: categoryFor('Stair'), polygon: [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }], finish: 'porcelain', ceilingHeight: full });
    // Each side of it the sheet leaves without a wall: the wall below, with its door and windows.
    const sides = [
      { horiz: true, v: b.y0, lo: b.x0, hi: b.x1 },
      { horiz: true, v: b.y1, lo: b.x0, hi: b.x1 },
      { horiz: false, v: b.x0, lo: b.y0, hi: b.y1 },
      { horiz: false, v: b.x1, lo: b.y0, hi: b.y1 },
    ];
    const along = (w: Wall, sd: (typeof sides)[number]) => {
      const h = Math.abs(w.start.y - w.end.y) < 0.05;
      if (h !== sd.horiz) return null;
      const at = h ? (w.start.y + w.end.y) / 2 : (w.start.x + w.end.x) / 2;
      if (Math.abs(at - sd.v) > w.thickness / 2 + 0.12) return null;
      const lo = Math.max(sd.lo, Math.min(h ? w.start.x : w.start.y, h ? w.end.x : w.end.y));
      const hi = Math.min(sd.hi, Math.max(h ? w.start.x : w.start.y, h ? w.end.x : w.end.y));
      return hi - lo > 0.2 ? { lo, hi } : null;
    };
    for (const sd of sides) {
      const have = top.walls.map((w) => along(w, sd)).filter(Boolean) as { lo: number; hi: number }[];
      if (have.reduce((a, r) => a + r.hi - r.lo, 0) > (sd.hi - sd.lo) * 0.5) continue;
      for (const w of below.walls) {
        const r = along(w, sd);
        if (!r) continue;
        const h = sd.horiz;
        const wl = h ? [w.start.x, w.end.x] : [w.start.y, w.end.y];
        const id = uid('w');
        const at = h ? (w.start.y + w.end.y) / 2 : (w.start.x + w.end.x) / 2;
        const p = (u: number) => (h ? { x: r3(u), y: r3(at) } : { x: r3(at), y: r3(u) });
        top.walls.push({ ...w, id, start: p(r.lo), end: p(r.hi), height: full, isExterior: true });
        const nL = r.hi - r.lo;
        for (const o of below.openings) {
          if (o.wallId !== w.id) continue;
          // The opening's place along the wall below, in the new wall's own terms.
          const u = wl[0] + (wl[1] - wl[0]) * o.offset;
          if (u - o.width / 2 < r.lo - 0.01 || u + o.width / 2 > r.hi + 0.01) continue;
          const t = (u - r.lo) / nL;
          top.openings.push({ ...o, id: uid('op'), wallId: id, offset: Math.min(1, Math.max(0, t)), swingDirection: (Math.sign(wl[1] - wl[0]) || 1) > 0 ? o.swingDirection : (-o.swingDirection as 1 | -1), hinge: o.hinge ? ((Math.sign(wl[1] - wl[0]) || 1) > 0 ? o.hinge : o.hinge === 'start' ? 'end' : 'start') : undefined });
        }
      }
      notes.push(`${top.name}: the stair room's ${sd.horiz ? (sd.v === b.y0 ? 'north' : 'south') : sd.v === b.x0 ? 'west' : 'east'} wall is not drawn on this sheet; taken from ${below.name} with its door and windows.`);
    }
  }
  // The stair from below arrives here; nothing goes up from the terrace.
  top.stairs = [];

  // The terrace floor: the whole roof of the storey below, less the stair room.
  try {
    const ring = (poly: { x: number; y: number }[]) => [...poly.map((q) => [q.x, q.y] as [number, number]), [poly[0].x, poly[0].y] as [number, number]];
    // Each room as its box where it is near enough a rectangle (so the small jogs of measured
    // outlines don't leave notches in the roof), as drawn otherwise.
    // Voids below are roofed over too, unless this sheet shows them open.
    const parts = [...below.rooms.map((r) => r.polygon), ...belowVoids]
      .filter((poly) => poly.length >= 3)
      .map((poly) => {
        const b = box(poly);
        const sq = [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
        return [ring((b.x1 - b.x0) * (b.y1 - b.y0) <= polyArea(poly) * 1.6 ? sq : poly)] as [number, number][][];
      });
    if (!parts.length) throw new Error('no rooms');
    let roof: MultiPolygon = polygonClipping.union(parts[0], ...parts.slice(1));
    for (const h of heads) roof = polygonClipping.difference(roof, [ring([{ x: h.x0, y: h.y0 }, { x: h.x1, y: h.y0 }, { x: h.x1, y: h.y1 }, { x: h.x0, y: h.y1 }])]);
    for (const v of openVoids) {
      roof = polygonClipping.difference(roof, [ring(v)]);
      notes.push(`${top.name}: the void below stays open here, as this sheet shows it, with a guard round it.`);
    }
    // The largest piece; an open void inside it is stitched into its outline where the two come
    // nearest (a room is one ring), so the void stays open.
    const piece = roof.slice().sort((a, b) => polyArea(b[0].map(([x, y]) => ({ x, y }))) - polyArea(a[0].map(([x, y]) => ({ x, y }))))[0];
    let biggest = piece?.[0];
    if (piece && openVoids.length)
      for (const hole of piece.slice(1)) {
        const h = hole.slice(0, -1);
        const o = biggest.slice(0, -1);
        let bi = 0, bj = 0, bd = Infinity;
        o.forEach((p, i) => h.forEach((q, j) => {
          const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
          if (d < bd) (bd = d), (bi = i), (bj = j);
        }));
        const loop = [...h.slice(bj), ...h.slice(0, bj), h[bj]];
        const merged = [...o.slice(0, bi + 1), ...(bd > 1e-6 ? loop : loop.slice(1)), ...(bd > 1e-6 ? [o[bi]] : []), ...o.slice(bi + 1)];
        biggest = [...merged, merged[0]];
      }
    const terrace = top.rooms.filter((r) => r.category === 'balcony').sort((a, b) => polyArea(b.polygon) - polyArea(a.polygon))[0];
    if (biggest && terrace) {
      const poly = biggest.slice(0, -1).map(([x, y]) => ({ x: r3(x), y: r3(y) }));
      if (polyArea(poly) > polyArea(terrace.polygon) + 1) {
        notes.push(`${top.name}: ${terrace.name} taken as the whole roof of ${below.name} (${Math.round(polyArea(poly))} m²), not only the part round its name.`);
        terrace.polygon = poly;
      }
      for (const r of top.rooms.filter((x) => x !== terrace && x.category === 'balcony')) if (inPoly(centroid(r.polygon), terrace.polygon)) top.rooms.splice(top.rooms.indexOf(r), 1);
    }
  } catch {
    /* keep the terrace as read */
  }

  // A wall that runs along a side of the stair room and on past it: split there, so the stair
  // room's part can be full height.
  for (const b of heads) {
    for (const w of top.walls.slice()) {
      const h = Math.abs(w.start.y - w.end.y) < 0.05;
      const v = Math.abs(w.start.x - w.end.x) < 0.05;
      if (!h && !v) continue;
      const at = h ? (w.start.y + w.end.y) / 2 : (w.start.x + w.end.x) / 2;
      if (!(h ? [b.y0, b.y1] : [b.x0, b.x1]).some((e) => Math.abs(e - at) <= w.thickness / 2 + 0.12)) continue;
      const u0 = h ? w.start.x : w.start.y;
      const u1 = h ? w.end.x : w.end.y;
      const [lo, hi] = h ? [b.x0, b.x1] : [b.y0, b.y1];
      const cuts = [lo, hi].filter((c) => c > Math.min(u0, u1) + 0.2 && c < Math.max(u0, u1) - 0.2).sort((p, q) => (u1 > u0 ? p - q : q - p));
      if (!cuts.length || top.openings.some((o) => o.wallId === w.id)) continue;
      const pts = [u0, ...cuts, u1];
      const P = (u: number) => (h ? { x: r3(u), y: w.start.y } : { x: w.start.x, y: r3(u) });
      top.walls.splice(top.walls.indexOf(w), 1, ...pts.slice(1).map((u, k) => ({ ...w, id: k ? uid('w') : w.id, start: P(pts[k]), end: P(u) })));
    }
  }

  // Walls: the stair room's are full height; the rest are parapets, at the height written for
  // them, or for the wall they run on from, or 1.0 m.
  const onHead = (w: Wall) => heads.some((b) => [w.start, w.end].every((q) => q.x >= b.x0 - 0.15 && q.x <= b.x1 + 0.15 && q.y >= b.y0 - 0.15 && q.y <= b.y1 + 0.15));
  const written = new Map(top.walls.map((w) => [w.id, w.height < full - 0.01 ? w.height : undefined]));
  const join = (a: Wall, b: Wall) => [a.start, a.end].some((p) => [b.start, b.end].some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.3));
  for (const w of top.walls) {
    if (onHead(w)) {
      w.height = full;
      continue;
    }
    const own = written.get(w.id);
    const next = top.walls.find((o) => o !== w && written.get(o.id) && !onHead(o) && join(o, w));
    w.height = own ?? (next ? written.get(next.id)! : 1.0);
    w.isLoadBearing = false;
  }
  // Windows and doors in a parapet would stand above it.
  top.openings = top.openings.filter((o) => {
    const w = top.walls.find((x) => x.id === o.wallId);
    return !!w && o.sillHeight + o.height <= w.height + 0.01;
  });
}

/**
 * Plans draw each stair on the floor it leaves and again where it arrives. A stair goes up from a
 * floor only where the floor above shows it too (its flight or its stair room); otherwise this is
 * where it arrives, and it ends here.
 */
function endStairs(levels: FloorLevel[], notes: string[]) {
  const fp = (s: Staircase) => {
    const w = s.shape === 'u_shape' ? s.width * 2 : s.width;
    const across = s.direction === 'E' || s.direction === 'W';
    return { x0: s.origin.x, y0: s.origin.y, x1: s.origin.x + (across ? s.length : w), y1: s.origin.y + (across ? w : s.length) };
  };
  const overlap = (a: ReturnType<typeof fp>, b: ReturnType<typeof fp>) => {
    const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
    const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    const small = Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)) || 1;
    return (ix * iy) / small;
  };
  levels.forEach((lvl, i) => {
    const next = levels[i + 1];
    const prev = levels[i - 1];
    lvl.stairs = lvl.stairs.filter((s) => {
      const f = fp(s);
      const c = { x: (f.x0 + f.x1) / 2, y: (f.y0 + f.y1) / 2 };
      // On the top floor: the arrival of a stair from below, unless it goes on up to a roof deck.
      if (!next) return !prev?.stairs.some((t) => overlap(f, fp(t)) > 0.3);
      const up = !!next && (next.stairs.some((t) => overlap(f, fp(t)) > 0.3) || next.rooms.some((r) => /stair/i.test(r.name) && inPoly(c, r.polygon)));
      if (!up && next) notes.push(`${lvl.name}: the stair at ${c.x.toFixed(1)}, ${c.y.toFixed(1)} m arrives here; ${next.name} does not show it going on.`);
      return up;
    });
  });
}
