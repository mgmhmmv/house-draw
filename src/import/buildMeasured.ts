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
      height: r3(F2F - slab),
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
  opts: { schedule?: ScheduleType[]; roof?: string } = {}
): BuildMeasuredResult {
  // Floor-to-floor from the written levels where a storey's own height was not written.
  const floors = floors0.map((f, i) => {
    const next = floors0[i + 1]?.elevation;
    const f2f = f.floorToFloor ?? (f.elevation != null && next != null && next - f.elevation > 2.2 && next - f.elevation < 8 ? r3(next - f.elevation) : undefined);
    return { ...f, floorToFloor: f2f };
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
  // Doors the sheet drew without a swing are hung by the standards; none is moved along its wall.
  project = solveAllDoors(project, { reposition: false });
  project = fixRain(project);
  project.solar = { ...DEFAULT_SOLAR_CONFIG, enabled: false };
  project = fixFurniture(project);
  project.levels = project.levels.map((lvl) => autoPopulateMEPForLevel({ ...lvl, mepNodes: [], mepCircuits: [] }, false, true, false));
  const report = floors.map((f) => ({ floor: f.name, checks: f.plan.checks, notes: [...new Set([...f.plan.notes, ...notes.filter((n) => n.includes(` on ${f.name}:`))])] }));
  const general = notes.filter((n) => n.startsWith('Schedule:'));
  if (general.length) report.push({ floor: 'Schedule', checks: [], notes: general });
  return { project, report, standards: checkProject(project) };
}
