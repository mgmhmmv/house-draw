/**
 * The inverter and battery on the plan follow the solar settings: placed when solar is switched on
 * (the battery when it has a size), taken off when it is switched off. Equipment already placed is
 * never moved, and no other service is touched.
 */
import { getSolarConfig, type BuildingProject, type FloorLevel, type MEPNode, type Room } from '../model/types';
import { roomAtPoint } from './doors';
import { uid } from './geometry';
import { autoPopulateMEPForLevel, boardSpot } from './mepEngine';

const isSolar = (n: MEPNode) => n.kind === 'solar_pv' || n.kind === 'solar_inv' || n.kind === 'solar_bess';

const spans = (r: Room) => {
  const xs = r.polygon.map((p) => p.x);
  const ys = r.polygon.map((p) => p.y);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
};

/** Rooms for the inverter, best first: with the main board when it is out of the way, a store or utility, then circulation. */
function equipmentRooms(lvl: FloorLevel): Room[] {
  const mdb = lvl.mepNodes.find((n) => n.kind === 'mdb');
  const home = mdb ? roomAtPoint(lvl, mdb.position) : null;
  const order = ['utility', 'garage', 'hallway', 'dining', 'living', 'kitchen'];
  return lvl.rooms
    .filter((r) => order.includes(r.category) && !/stair/i.test(r.name))
    .map((r) => ({ r, k: order.indexOf(r.category) - (r.id === home?.id ? (order.indexOf(r.category) < 2 ? 9 : 0.5) : 0) }))
    .sort((p, q) => p.k - q.k)
    .map((x) => x.r);
}

/** The model with solar equipment matching its settings (the same object when nothing is to do). */
export function syncSolarEquipment(m: BuildingProject): BuildingProject {
  const cfg = getSolarConfig(m);
  const i = m.levels.findIndex((l) => l.index === 0);
  const lvl = m.levels[i];
  if (!lvl || !lvl.rooms.length) return m;
  const has = (k: MEPNode['kind']) => lvl.mepNodes.some((n) => n.kind === k);
  const put = (next: FloorLevel) => ({ ...m, levels: m.levels.map((l, k) => (k === i ? next : l)) });
  if (!cfg.enabled) {
    if (!lvl.mepNodes.some(isSolar) && !lvl.mepCircuits.some((c) => c.system === 'electrical_pv')) return m;
    return put({ ...lvl, mepNodes: lvl.mepNodes.filter((n) => !isSolar(n)), mepCircuits: lvl.mepCircuits.filter((c) => c.system !== 'electrical_pv') });
  }
  const wantBattery = cfg.batteryKWh > 0;
  if (has('solar_inv') && has('solar_pv') && has('solar_bess') === wantBattery) return m;

  const at = (...kinds: MEPNode['kind'][]) => lvl.mepNodes.filter((n) => kinds.includes(n.kind)).map((n) => n.position);
  const boards = at('mdb', 'sub_db', 'solar_inv', 'solar_bess');
  const switches = at('switch_1g');
  const rooms = equipmentRooms(lvl);
  const extra: MEPNode[] = [];
  const place = (kind: 'solar_inv' | 'solar_bess', label: string) => {
    if (has(kind)) return;
    // An inverter drawn as an object stays where it is drawn.
    const item = kind === 'solar_inv' ? lvl.furniture.find((f) => /inverter/i.test(f.type)) : undefined;
    let pick: { position: MEPNode['position']; wallSide?: string; roomId?: string } | null = item ? { position: { ...item.position } } : null;
    // Clear of the boards and, if there is room, of the light switches; both in one room where they fit.
    const inv = lvl.mepNodes.find((n) => n.kind === 'solar_inv') ?? extra[0];
    const beside = inv ? rooms.filter((r) => roomAtPoint(lvl, inv.position)?.id === r.id) : [];
    // A battery stands on the floor: not in a narrow hall.
    const wide = kind === 'solar_bess' ? rooms.filter((r) => r.category !== 'hallway' || Math.min(...spans(r)) >= 1.6) : rooms;
    const main = [...at('mdb', 'solar_inv'), ...extra.map((n) => n.position)];
    const tries: [Room[], MEPNode['position'][]][] = [
      [kind === 'solar_bess' ? beside : [], [...boards, ...switches]],
      [kind === 'solar_bess' ? beside : [], boards],
      [kind === 'solar_bess' ? beside : [], main],
      [wide, [...boards, ...switches]],
      [wide, boards],
      [wide, main],
    ];
    for (const [list, keep] of tries)
      for (const r of list) {
        if (pick) break;
        const q = boardSpot(r, lvl, keep);
        if (keep.every((k) => Math.hypot(k.x - q.position.x, k.y - q.position.y) >= 0.64)) pick = { ...q, roomId: r.id };
      }
    if (!pick) return;
    boards.push(pick.position);
    extra.push({ id: uid('mep'), kind, system: 'electrical', label, ...pick } as MEPNode);
  };
  place('solar_inv', 'INV');
  if (wantBattery) place('solar_bess', 'BAT');
  const kept = [...lvl.mepNodes.filter((n) => wantBattery || n.kind !== 'solar_bess'), ...extra];
  // Cable route and array marker as the services engine lays them, with everything else left alone.
  const laid = autoPopulateMEPForLevel({ ...lvl, mepNodes: kept }, true, false, false);
  const nodes = [...kept];
  for (const k of ['solar_pv', 'solar_inv', ...(wantBattery ? (['solar_bess'] as const) : [])] as MEPNode['kind'][])
    if (!nodes.some((n) => n.kind === k)) nodes.push(...laid.mepNodes.filter((n) => n.kind === k));
  return put({ ...lvl, mepNodes: nodes, mepCircuits: [...lvl.mepCircuits.filter((c) => c.system !== 'electrical_pv'), ...laid.mepCircuits.filter((c) => c.system === 'electrical_pv')] });
}

/** After an edit: only when the solar settings that decide the equipment changed. */
export function solarAfterEdit(prev: BuildingProject | null, next: BuildingProject): BuildingProject {
  if (!prev) return next;
  const a = getSolarConfig(prev);
  const b = getSolarConfig(next);
  return a.enabled !== b.enabled || (b.enabled && a.batteryKWh > 0 !== b.batteryKWh > 0) ? syncSolarEquipment(next) : next;
}
