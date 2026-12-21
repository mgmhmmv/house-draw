/**
 * Final circuits from the equipment schedule: every listed item on a circuit of its floor, so the
 * single line, the circuit schedules and the load calculation all add up to the same load.
 */
import { scopeLevels, type BuildingProject, type FloorLevel, type LoadItemGroup, type LoadScheduleItem } from '../model/types';
import { waterRoutes } from './waterRoutes';

export interface ScheduleCircuit {
  kind: 'L' | 'F' | 'K' | 'R' | 'AC' | 'WH' | 'E' | 'S' | 'M';
  /** L1, K2, AC1: numbered within its floor. */
  ref: string;
  desc: string;
  items: LoadScheduleItem[];
  watts: number;
  demandW: number;
}

const watts = (it: LoadScheduleItem) => it.qty * it.unitWatts;
const demand = (it: LoadScheduleItem) => watts(it) * Math.max(0, Math.min(1, it.diversity));

/** "Water boiler / tea urn" -> "Water boiler": enough to know the item on a circuit. */
export const shortName = (it: LoadScheduleItem) => it.item.split(/[,/(~]|\s\d/)[0].replace(/^Sockets:\s*/, '').trim();

export const listedItems = (m: BuildingProject) => (m.loadSchedule?.items ?? []).filter((it) => it.qty > 0 && it.unitWatts > 0);
export const listedPumps = (m: BuildingProject) => listedItems(m).filter((it) => it.group === 'Pumps');

/** How each group is wired: the most a circuit carries, and what gets a way of its own. */
const RULES: { groups: LoadItemGroup[]; kind: ScheduleCircuit['kind']; desc: string; maxW: number; ownW: number }[] = [
  { groups: ['Lighting'], kind: 'L', desc: 'Lighting', maxW: 1400, ownW: Infinity },
  { groups: ['Fans'], kind: 'F', desc: 'Ceiling and exhaust fans', maxW: 1400, ownW: Infinity },
  { groups: ['Kitchen', 'Appliances'], kind: 'K', desc: 'Kitchen equipment', maxW: 3000, ownW: 2000 },
  // Two or so to a circuit, so one trip does not warm every fridge.
  { groups: ['Refrigeration'], kind: 'R', desc: 'Refrigeration', maxW: 1100, ownW: 1100 },
  { groups: ['HVAC'], kind: 'AC', desc: 'air-conditioner', maxW: 0, ownW: 0 },
  { groups: ['Water Heater'], kind: 'WH', desc: 'water heater', maxW: 0, ownW: 0 },
  { groups: ['Electronics'], kind: 'E', desc: 'Electronics and data', maxW: 2000, ownW: 2000 },
  { groups: ['Sockets'], kind: 'S', desc: 'Socket outlets 13A twin', maxW: 3000, ownW: 3000 },
  { groups: ['Common'], kind: 'M', desc: 'Common service', maxW: 0, ownW: 0 },
];
const MAX_ITEMS = 9;

/** A floor's circuits. Items with no floor in scope go on the first one; pumps have their own way. */
export function scheduleCircuits(m: BuildingProject, level: FloorLevel): ScheduleCircuit[] {
  const scope = scopeLevels(m);
  const first = scope[0]?.id === level.id;
  const mine = listedItems(m).filter((it) => it.group !== 'Pumps' && (it.levelId === level.id || (first && !scope.some((l) => l.id === it.levelId))));
  const out: ScheduleCircuit[] = [];
  for (const rule of RULES) {
    // Heavy equipment is wired unit by unit: two of them are two circuits.
    const own = (it: LoadScheduleItem) => it.unitWatts >= rule.ownW;
    const units = mine.filter((it) => rule.groups.includes(it.group)).flatMap((it) => {
      const whole = Math.floor(it.qty);
      return own(it) && whole > 1 && whole === it.qty ? Array.from({ length: whole }, () => ({ ...it, qty: 1 })) : [it];
    });
    const packs: LoadScheduleItem[][] = units.filter(own).map((it) => [it]);
    let pack: LoadScheduleItem[] = [];
    for (const it of units.filter((q) => !own(q))) {
      if (pack.length && (pack.length >= MAX_ITEMS || pack.reduce((t, q) => t + watts(q), 0) + watts(it) > rule.maxW)) {
        packs.push(pack);
        pack = [];
      }
      pack.push(it);
    }
    if (pack.length) packs.push(pack);
    packs.forEach((items, i) => {
      const w = items.reduce((t, q) => t + watts(q), 0);
      const solo = items.length === 1 && own(items[0]);
      const desc =
        rule.kind === 'AC' || rule.kind === 'WH'
          ? `${items[0].zone ?? ''} ${rule.desc} ${(w / 1000).toFixed(1)} kW`.trim()
          : solo
            ? shortName(items[0])
            : rule.desc;
      out.push({ kind: rule.kind, ref: `${rule.kind}${i + 1}`, desc, items, watts: w, demandW: items.reduce((t, q) => t + demand(q), 0) });
    });
  }
  return out;
}

/** The project has an equipment schedule, and it lists no water heater. */
export const noHeatersListed = (m: BuildingProject) => listedItems(m).length > 0 && !listedItems(m).some((it) => it.group === 'Water Heater');

/** The floor without water heaters: the units, their feeds and hot pipes, and the cold water re-run past them. */
export function withoutWaterHeaters(level: FloorLevel): FloorLevel {
  const gone = level.mepNodes.filter((n) => n.kind === 'water_heater');
  if (!gone.length) return level;
  const nodes = level.mepNodes.filter((n) => n.kind !== 'water_heater');
  // A room's "AC / dedicated feed" served its heater when the room has no air-conditioner.
  const acRooms = new Set(nodes.filter((n) => n.kind === 'ac_split' && n.label !== 'EF').map((n) => n.roomId));
  const feeds = new Set(gone.filter((h) => !acRooms.has(h.roomId)).map((h) => (h.circuitId ?? '').replace(/^WH-/, 'AC-')));
  const water = level.mepCircuits.filter((c) => c.system === 'plumbing_cold');
  const kept = level.mepCircuits.filter((c) => c.system !== 'plumbing_hot' && c.system !== 'plumbing_cold' && !feeds.has(c.id));
  const next = { ...level, mepNodes: nodes, mepCircuits: kept };
  const cold = waterRoutes(next).filter((w) => !w.hot);
  return { ...next, mepCircuits: [...kept, ...cold.map((w, i) => ({ ...(water[i] ?? water[0]), id: `CW${level.index + 1}-${i + 1}`, points: w.points })).filter((c) => c.system)] };
}
