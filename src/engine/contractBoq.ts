/**
 * Bill of quantities the way Maldivian contracts are priced: bills 1.0–3.x, floor by floor, with
 * separate material and labour rates and reinforcement by bar size, in MVR with GST. Quantities
 * come from the model and the structural design. Default rates are from a May 2026 Maldivian
 * contract BOQ (6-storey building); every rate can be changed per project.
 */
import type { BuildingProject, FloorLevel } from '../model/types';
import { polygonArea, polygonPerimeter } from './geometry';
import { getSolarConfig } from '../model/types';
import { computePlumbingRiser } from './mepEngine';
import { structuralDesign, type Quantity } from './structure';
import { siteLayout } from '../app/drawing/model3d/site';
import { roofParts } from './roofParts';
import { framingQuantities, roofFraming } from '../app/drawing/model3d/framing';

export interface ContractRate {
  key: string;
  label: string;
  unit: string;
  material: number;
  labour: number;
  bill: string;
}
const R = (key: string, label: string, unit: string, material: number, labour: number, bill: string): ContractRate => ({ key, label, unit, material, labour, bill });

/** Rates marked est are estimates: the reference BOQ has no such item. */
export const CONTRACT_RATES: ContractRate[] = [
  R('mobilization', 'Mobilization and demobilization', 'item', 15000, 8500, '1.0'),
  R('management', 'Site management', 'item', 15000, 50000, '1.0'),
  R('safety', 'Site safety and protection', 'item', 8333.33, 3750, '1.0'),
  R('plant', 'Plant and machinery', 'item', 25000, 10416.67, '1.0'),
  R('services', 'Temporary water and power', 'item', 35000, 5416.67, '1.0'),
  R('temporary', 'Hoarding, scaffolding, temporary structures', 'item', 15000, 6500, '1.0'),
  R('signboard', 'Sign board', 'item', 833.33, 416.67, '1.0'),
  R('cleanup', 'Cleaning up and handover', 'item', 3750, 5000, '1.0'),
  R('excavation', 'Excavation for foundations', 'm³', 342, 144, '2.1'),
  R('backfill', 'Backfilling in compacted layers', 'm³', 60, 90, '2.1'),
  R('dewatering', 'Dewatering, incl. approvals', 'L/S', 35000, 15000, '2.1'),
  R('lean', 'Lean concrete blinding', 'm³', 4000, 1800, '2.2'),
  R('concrete', 'Reinforced concrete', 'm³', 5166, 2200, '2.2'),
  R('formwork', 'Formwork', 'm²', 280, 120, '2.2'),
  R('rebar', 'Reinforcement', 'kg', 26.5, 5, '2.2'),
  R('lintels', 'RC lintels, sill beams and stiffener columns', 'm', 190, 80, '2.2'),
  R('dpm', 'Polythene DPM under concrete', 'm²', 100, 50, '2.3'),
  R('wp_below', 'Bituminous waterproofing to concrete below ground', 'm²', 300, 75, '2.3'),
  R('wp_wet', 'Waterproofing to toilets and balconies', 'm²', 120, 50, '2.3'),
  R('block', '100 mm solid block walls', 'm²', 320, 100, '2.4'),
  R('block150', '150 mm solid block walls', 'm²', 440, 130, '2.4'),
  R('block200', '200 mm block walls', 'm²', 560, 160, '2.4'),
  R('plaster_ext', '20 mm plaster, external', 'm²', 200, 115, '2.4'),
  R('plaster_int', '13 mm plaster, internal', 'm²', 190, 100, '2.4'),
  R('door_main', 'Entrance door, complete', 'nos', 6296.4, 699.6, '2.5'),
  R('door', 'Internal door, complete', 'nos', 4614.98, 512.78, '2.5'),
  R('door_wet', 'Toilet / utility door, complete', 'nos', 3845.81, 427.31, '2.5'),
  R('door_glass', 'Glazed aluminium door', 'm²', 2400, 270, '2.5'),
  R('window', 'Aluminium window, 6 mm tinted glass', 'm²', 2052, 228, '2.5'),
  R('screed', '35 mm cement and sand screed', 'm²', 272.92, 85, '2.6'),
  R('tile_floor', 'Floor tiles 600×600 on adhesive', 'm²', 410, 130, '2.6'),
  R('tile_wet', 'Non-slip floor tiles, wet areas', 'm²', 425, 130, '2.6'),
  R('tile_wall', 'Wall tiles 600×300, wet areas', 'm²', 357.61, 125, '2.6'),
  R('tile_stair', 'Stair tiles with nosing', 'm²', 547.21, 130, '2.6'),
  R('tile_balcony', 'Outdoor non-slip tiles', 'm²', 435.41, 130, '2.6'),
  R('paint_ext', 'External texture paint system', 'm²', 250, 80, '2.7'),
  R('paint_int', 'Internal painting', 'm²', 120, 75, '2.7'),
  R('paint_ceiling', 'Skim coat and paint to ceilings', 'm²', 185, 75, '2.7'),
  R('ceiling', 'Gypsum board ceiling on frame', 'm²', 320, 120, '2.8'),
  R('railing', 'Stainless or steel railing', 'm', 1800, 450, '2.8'),
  R('roof_frame', 'Roof trusses or rafters, purlins, plates', 'm²', 520, 180, '2.8'),
  R('roof_cover', 'Roof covering, flashings and fixings', 'm²', 480, 150, '2.8'),
  R('gutter', 'Gutter and rainwater pipe', 'm', 320, 110, '2.8'),
  R('boundary', 'Boundary wall complete', 'm²', 1350, 600, '2.9'),
  R('gate', 'Gate, complete', 'nos', 28000, 5000, '2.9'),
  R('el_mains', 'Electrical mains connection', 'item', 35000, 12250, '3.1'),
  R('el_board', 'Main board and distribution boards', 'item', 45000, 11250, '3.1'),
  R('el_light', 'Lighting and fan points, 1.5 mm²', 'point', 500, 150, '3.1'),
  R('el_power', 'Power points, 2.5 mm²', 'point', 550, 200, '3.1'),
  R('el_fitting', 'Light fittings and switches', 'nos', 325, 75, '3.1'),
  R('el_socket', 'Socket outlets', 'nos', 125, 25.5, '3.1'),
  R('el_smoke', 'Smoke detector, complete', 'nos', 450, 100, '3.1'),
  R('pl_mains', 'Water and sewer mains connections', 'item', 50000, 15000, '3.2'),
  R('pl_pump', 'Pressure pump', 'nos', 18000, 4000, '3.2'),
  R('pl_tank', 'Ground water storage tank on plinth, with fittings', 'L', 5, 1.2, '3.2'),
  R('pl_chamber', 'Inspection chambers and grease traps', 'item', 10000, 3500, '3.2'),
  R('pl_pipes', 'Water and drainage pipes per wet room', 'room', 13216.87, 3304.22, '3.2'),
  R('pl_wc', 'Water closet', 'set', 4000, 1000, '3.2'),
  R('pl_basin', 'Wash basin with mixer, mirror', 'set', 8300, 2000, '3.2'),
  R('pl_shower', 'Shower mixer, muslim shower, floor trap', 'set', 5600, 500, '3.2'),
  R('pl_heater', 'Water heater', 'set', 2500, 500, '3.2'),
  R('pl_sink', 'Kitchen sink with mixer', 'set', 4500, 900, '3.2'),
  R('ac', 'Wall-mounted split AC, complete', 'nos', 12500, 1000, '3.3'),
  R('exhaust', 'Extract fan with duct', 'nos', 1500, 500, '3.3'),
  R('pv_panel', 'Solar PV panel', 'nos', 3000, 400, '3.5'),
  R('pv_mount', 'Panel rails, clamps and roof fixings', 'panel', 1400, 400, '3.5'),
  R('pv_inverter', 'Inverter', 'kW', 5200, 660, '3.5'),
  R('pv_battery', 'Lithium battery storage', 'kWh', 7400, 620, '3.5'),
  R('pv_dc', 'DC cabling, connectors, isolator and surge protection', 'string', 3500, 1200, '3.5'),
  R('pv_ac', 'AC cabling, isolators, protection and board', 'item', 9500, 3500, '3.5'),
  R('pv_earth', 'Earthing and bonding of the array', 'item', 6000, 2500, '3.5'),
  R('pv_commission', 'Testing, commissioning and utility application', 'item', 4000, 6000, '3.5'),
];

/** Not in the reference BOQ (or scaled from it): estimates, shown as such. */
export const ESTIMATED = new Set(['management', 'backfill', 'lintels', 'wp_below', 'block150', 'block200', 'door_glass', 'ceiling', 'railing', 'roof_frame', 'roof_cover', 'gutter', 'gate', 'el_board', 'pl_mains', 'pl_pump', 'pl_pipes', 'pl_sink', 'ac', 'exhaust', 'el_smoke', 'pl_tank', 'pv_panel', 'pv_mount', 'pv_inverter', 'pv_battery', 'pv_dc', 'pv_ac', 'pv_earth', 'pv_commission', 'door_main', 'door', 'door_wet', 'window', 'el_fitting']);

export const CONTRACT_BILLS: [string, string][] = [
  ['1.0', 'General and preliminaries'],
  ['2.1', 'Earthworks'],
  ['2.2', 'Concrete works'],
  ['2.3', 'Waterproofing'],
  ['2.4', 'Masonry and plastering'],
  ['2.5', 'Doors and windows'],
  ['2.6', 'Screeding and tiling'],
  ['2.7', 'Putty and painting'],
  ['2.8', 'Wood, glass, metal and roof works'],
  ['2.9', 'External development'],
  ['3.1', 'Electrical installation'],
  ['3.2', 'Sanitary and plumbing'],
  ['3.3', 'AC and exhaust'],
  ['3.5', 'Solar PV system'],
];

export interface ContractLine {
  bill: string;
  /** −1 below ground, 0… floors, 99 common to the building. */
  level: number;
  ref: string;
  section: string;
  text: string;
  unit: string;
  qty: number;
  material: number;
  labour: number;
  key: string;
}
export interface ContractBoq {
  lines: ContractLine[];
  levels: { id: number; name: string }[];
  rates: ContractRate[];
  bills: { bill: string; title: string; material: number; labour: number; total: number; byLevel: Record<number, number> }[];
  material: number;
  labour: number;
  subtotal: number;
  gstPct: number;
  gst: number;
  total: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function contractRates(m: BuildingProject): ContractRate[] {
  const o = m.contractRates ?? {};
  return CONTRACT_RATES.map((r) => ({ ...r, material: o[r.key]?.material ?? r.material, labour: o[r.key]?.labour ?? r.labour }));
}

export function contractBoq(m: BuildingProject): ContractBoq {
  const rates = contractRates(m);
  const rate = new Map(rates.map((r) => [r.key, r]));
  const st = structuralDesign(m);
  const lines: ContractLine[] = [];
  const put = (key: string, level: number, qty: number, o: { section?: string; text?: string; ref?: string } = {}) => {
    const q = r2(qty);
    if (!(q > 0)) return;
    const r = rate.get(key)!;
    lines.push({ bill: r.bill, level, ref: o.ref ?? '', section: o.section ?? '', text: o.text ?? r.label, unit: r.unit, qty: q, material: r.material, labour: r.labour, key });
  };
  const scope = m.levels.map((l, i) => ({ l, i })).filter((x) => !x.l.decorative);
  const COMMON = 99;

  for (const k of ['mobilization', 'management', 'safety', 'plant', 'services', 'temporary', 'signboard', 'cleanup']) put(k, COMMON, 1);

  /* Earthworks */
  const gbLen = st.groundBeams.reduce((t, b) => t + b.span, 0);
  const dig = st.raft ? st.raft.area * 1.1 * st.depth : st.footings.reduce((t, f) => t + (f.w + 0.6) * (f.d + 0.6) * st.depth, 0) + gbLen * 0.5 * 0.3;
  const inGround = st.quantities.filter((q) => q.level === -1).reduce((t, q) => t + q.concrete, 0);
  put('excavation', -1, dig);
  put('backfill', -1, Math.max(0, dig - inGround));
  if (st.depth + 0.2 >= st.groundwater) put('dewatering', -1, 1);

  /* Concrete, part by part with its formwork and bars by size */
  const lean = st.raft ? st.raft.area * 1.05 * 0.05 : st.footings.reduce((t, f) => t + (f.w + 0.15) * (f.d + 0.15) * 0.075, 0) + gbLen * 0.35 * 0.05;
  put('lean', -1, lean, { section: 'Blinding' });
  const concretePart = (q: Quantity) => {
    put('concrete', q.level, q.concrete, { section: q.part, text: 'Concrete' });
    put('formwork', q.level, q.formwork, { section: q.part, text: 'Formwork' });
    for (const [bar, kg] of Object.entries(q.bars).sort((a, b) => Number(a[0].slice(1)) - Number(b[0].slice(1)))) put('rebar', q.level, kg, { section: q.part, text: `${bar.slice(1)} mm dia bars${bar[0] === 'R' ? ' (plain mild steel)' : ''}` });
  };
  for (const q of st.quantities) concretePart(q);
  const g0 = scope[0]?.l;
  if (g0) {
    const a = g0.rooms.reduce((t, r) => t + polygonArea(r.polygon), 0);
    put('concrete', 0, a * 0.1, { section: 'Ground slab, 100 mm', text: 'Concrete' });
    put('rebar', 0, a * ((Math.PI * 9) / 0.175) * 2 * 0.00785 * 1.05, { section: 'Ground slab, 100 mm', text: '6 mm dia bars (R6@175 both ways)' });
    put('dpm', -1, a + (st.raft ? st.raft.area : st.footings.reduce((t, f) => t + f.w * f.d, 0)));
    const sides = st.raft ? 2 * (st.raft.box.x1 - st.raft.box.x0 + st.raft.box.y1 - st.raft.box.y0) * st.depth + st.raft.area : st.footings.reduce((t, f) => t + f.w * f.d + 2 * (f.w + f.d) * f.t, 0) + gbLen * 1.0;
    put('wp_below', -1, sides);
    // Walls from the foundation beams up to the ground slab.
    if (st.raft) put('block200', -1, st.raft.beams.reduce((t, b) => t + b.span * Math.max(0, st.depth + g0.elevation - b.depth - 0.1), 0));
  }

  /* Floor by floor */
  const floor = (lvl: FloorLevel, i: number) => {
    const open = (id: string) => lvl.openings.filter((o) => o.wallId === id).reduce((t, o) => t + o.width * o.height, 0);
    let ext = 0;
    let extFace = 0;
    let intFace = 0;
    const by: Record<string, number> = { block: 0, block150: 0, block200: 0 };
    for (const w of lvl.walls) {
      const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
      const a = Math.max(0, L * w.height - open(w.id));
      by[w.thickness >= 0.175 ? 'block200' : w.thickness >= 0.135 ? 'block150' : 'block'] += a;
      if (w.isExterior) {
        ext += a;
        extFace += a;
        intFace += a;
      } else intFace += 2 * a;
    }
    void ext;
    put('block', i, by.block);
    put('block150', i, by.block150);
    put('block200', i, by.block200);
    put('lintels', i, lvl.openings.reduce((t, o) => t + o.width + 0.4, 0));
    put('plaster_ext', i, extFace);
    put('plaster_int', i, intFace);
    for (const o of lvl.openings) void o;
    const main = lvl.openings.filter((o) => o.kind === 'door' && o.label === 'D0' && !o.open).length;
    const glass = lvl.openings.filter((o) => o.kind === 'door' && !o.open && (o.glazed || o.style === 'sliding'));
    const wetDoor = lvl.openings.filter((o) => o.kind === 'door' && !o.open && !o.glazed && o.style === 'single' && o.label !== 'D0' && o.width < 0.85).length;
    const other = lvl.openings.filter((o) => o.kind === 'door' && !o.open).length - main - glass.length - wetDoor;
    put('door_main', i, main);
    put('door', i, other);
    put('door_wet', i, wetDoor);
    put('door_glass', i, glass.reduce((t, o) => t + o.width * o.height, 0));
    put('window', i, lvl.openings.filter((o) => o.kind === 'window' && !o.open).reduce((t, o) => t + o.width * o.height, 0));
    let dry = 0;
    let wet = 0;
    let out = 0;
    let wetWall = 0;
    let ceil = 0;
    for (const r of lvl.rooms) {
      const a = polygonArea(r.polygon);
      if (/stair/i.test(r.name)) continue;
      if (r.category === 'bathroom' || (r.category === 'utility' && /laundry|wash/i.test(r.name))) {
        wet += a;
        wetWall += polygonPerimeter(r.polygon) * 2.4 - lvl.openings.filter((o) => o.width < 1 && lvl.walls.some((w) => w.id === o.wallId)).length * 0;
        ceil += a;
      } else if (r.category === 'porch' || r.category === 'balcony') out += a;
      else {
        dry += a;
        ceil += a;
      }
    }
    put('screed', i, dry + wet + out);
    put('tile_floor', i, dry);
    put('tile_wet', i, wet);
    put('tile_wall', i, wetWall);
    put('tile_balcony', i, out);
    put('wp_wet', i, wet * 1.5 + (i > 0 ? out * 1.2 : 0));
    put('tile_stair', i, lvl.stairs.reduce((t, s) => t + s.risers * (s.shape === 'u_shape' ? s.width / 2 : s.width) * 0.45 + (s.shape === 'u_shape' ? s.width * 1.0 : 0), 0));
    put('paint_ext', i, extFace);
    put('paint_int', i, Math.max(0, intFace - wetWall));
    const pitchedTop = i === m.levels.length - 1 && m.roof.type !== 'flat';
    if (pitchedTop) put('ceiling', i, ceil);
    put('paint_ceiling', i, ceil);
    put('railing', i, lvl.furniture.filter((f) => f.id.startsWith('rail-') || /railing/.test(f.type)).reduce((t, f) => t + f.width, 0));
    const n = (kind: string, label?: (l?: string) => boolean) => lvl.mepNodes.filter((x) => x.kind === kind && (!label || label(x.label))).length;
    const lights = n('light_ceiling', (l) => l !== 'SD') + n('ceiling_fan');
    put('el_smoke', i, n('light_ceiling', (l) => l === 'SD'));
    const sockets = n('outlet_duplex');
    const acs = n('ac_split', (l) => l !== 'EF');
    const fans = n('ac_split', (l) => l === 'EF');
    put('el_light', i, lights + fans);
    put('el_power', i, sockets + acs + n('water_heater'));
    put('el_fitting', i, lights + n('switch_1g'));
    put('el_socket', i, sockets);
    const wetRooms = lvl.rooms.filter((r) => ['bathroom', 'kitchen'].includes(r.category) || (r.category === 'utility' && /laundry|wash/i.test(r.name))).length;
    put('pl_pipes', i, wetRooms);
    put('pl_wc', i, n('plumb_wc'));
    put('pl_basin', i, n('plumb_basin'));
    put('pl_shower', i, n('plumb_shower'));
    put('pl_heater', i, n('water_heater'));
    put('pl_sink', i, n('plumb_sink'));
    put('ac', i, acs);
    put('exhaust', i, fans);
  };
  for (const { l, i } of scope) floor(l, i);

  /* Roof, site and mains */
  const top = m.levels.length - 1;
  if (m.roof.type !== 'flat') {
    // A sectioned roof: each pitched section along its own slope. Level slabs are measured with the concrete.
    const parts = roofParts(m);
    const area = parts.length ? parts.reduce((t, p) => t + (p.pitched ? p.slopeArea : 0), 0) : st.roof.area / Math.max(0.5, Math.cos((m.roof.pitchDeg * Math.PI) / 180));
    put('roof_frame', top, area);
    put('roof_cover', top, area);
    try {
      const f = roofFraming(m);
      if (f) void framingQuantities(f);
    } catch {
      /* measured by area */
    }
    const e = st.roof.eave;
    const per = parts.length ? parts.reduce((t, p) => t + p.eaveLength, 0) : m.roof.type === 'hip' ? 2 * (e.x1 - e.x0 + e.y1 - e.y0) : 2 * Math.max(e.x1 - e.x0, e.y1 - e.y0);
    if ((m.roof.gutterEnabled ?? true) && per > 0) put('gutter', top, per + (m.roof.downpipeCount ?? 4) * (m.levels[top].elevation + 3));
  }
  if (m.site?.boundary) {
    const s = siteLayout(m);
    put('boundary', COMMON, s.wallLength * s.height);
    put('gate', COMMON, s.gates.length);
  }
  put('el_mains', COMMON, 1);
  put('el_board', COMMON, 1);
  put('pl_mains', COMMON, 1);
  put('pl_chamber', COMMON, 1);
  if ((m.waterSupply?.mode ?? 'ground_tank_pump') === 'ground_tank_pump') {
    put('pl_pump', COMMON, 1);
    put('pl_tank', COMMON, computePlumbingRiser(m).storageTankLiters);
  }

  /* Solar: the array on the roof, the rest with the common works */
  const pv = getSolarConfig(m);
  if (pv.enabled) {
    const strings = pv.strings && pv.panelsPerString ? pv.strings : 0;
    const panels = strings ? strings * pv.panelsPerString! : pv.panelCount;
    if (panels > 0) {
      put('pv_panel', top, panels, { text: `Solar PV panel, ${pv.panelWattage} Wp (${((panels * pv.panelWattage) / 1000).toFixed(2)} kWp in all)` });
      put('pv_mount', top, panels);
      put('pv_inverter', COMMON, pv.inverterKW, { text: `${pv.batteryKWh > 0 ? 'Hybrid' : 'Grid-tied'} inverter, ${pv.inverterKW} kW` });
      put('pv_battery', COMMON, pv.batteryKWh, { text: `Lithium battery storage, ${pv.batteryKWh} kWh` });
      put('pv_dc', COMMON, strings || pv.strings || Math.max(1, Math.ceil(panels / 12)));
      put('pv_ac', COMMON, 1);
      put('pv_earth', COMMON, 1);
      put('pv_commission', COMMON, 1);
    }
  }

  const levels = [{ id: COMMON, name: 'Common works' }, { id: -1, name: 'Below ground floor' }, ...scope.map(({ l, i }) => ({ id: i, name: l.name.replace(/\s*\(.*\)/, '') }))];
  const bills = CONTRACT_BILLS.map(([bill, title]) => {
    const ls = lines.filter((l) => l.bill === bill);
    const byLevel: Record<number, number> = {};
    let material = 0;
    let labour = 0;
    for (const l of ls) {
      const a = r2(l.qty * l.material);
      const b = r2(l.qty * l.labour);
      material += a;
      labour += b;
      byLevel[l.level] = r2((byLevel[l.level] ?? 0) + a + b);
    }
    return { bill, title, material: r2(material), labour: r2(labour), total: r2(material + labour), byLevel };
  });
  const material = r2(bills.reduce((t, b) => t + b.material, 0));
  const labour = r2(bills.reduce((t, b) => t + b.labour, 0));
  const subtotal = r2(material + labour);
  const gstPct = m.contractGst ?? 8;
  const gst = r2((subtotal * gstPct) / 100);
  return { lines, levels, rates, bills, material, labour, subtotal, gstPct, gst, total: r2(subtotal + gst) };
}

/** The bill as CSV: summary, then each bill floor by floor. */
export function contractCsv(m: BuildingProject, b: ContractBoq): string {
  const q = (t: string) => `"${t.replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}"`;
  const n = (x: number) => x.toFixed(2);
  const rows: string[] = [`${q('Project')},${q(m.meta.title)}`, `${q('Currency')},MVR`, '', [q('Bill'), q('Description'), ...b.levels.map((l) => q(l.name)), q('Material'), q('Labour'), q('Total')].join(',')];
  for (const x of b.bills) rows.push([q(x.bill), q(x.title), ...b.levels.map((l) => n(x.byLevel[l.id] ?? 0)), n(x.material), n(x.labour), n(x.total)].join(','));
  const blank = ',,' + ','.repeat(b.levels.length) + ',,';
  rows.push(`${q('Sub total')}${blank}${n(b.subtotal)}`, `${q(`GST ${b.gstPct}%`)}${blank}${n(b.gst)}`, `${q('Total')}${blank}${n(b.total)}`, '');
  rows.push(['Bill', 'Floor', 'No.', 'Section', 'Description', 'Unit', 'Qty', 'Material rate', 'Labour rate', 'Material', 'Labour', 'Amount', 'Rate basis'].map(q).join(','));
  for (const x of b.bills)
    for (const l of b.levels)
      for (const i of numberedLines(b, x.bill, l.id)) rows.push([q(x.bill), q(l.name), q(i.no), q(i.section), q(i.text), q(i.unit), n(i.qty), n(i.material), n(i.labour), n(r2(i.qty * i.material)), n(r2(i.qty * i.labour)), n(r2(i.qty * i.material) + r2(i.qty * i.labour)), q(rateBasis(m, i.key))].join(','));
  return rows.join('\n');
}
export const rateBasis = (m: BuildingProject, key: string) => (m.contractRates?.[key] ? 'Project rate' : ESTIMATED.has(key) ? 'Estimate' : 'Reference BOQ');

/** Item references: bill.level.n, in order. */
export function numberedLines(b: ContractBoq, bill: string, level: number): (ContractLine & { no: string })[] {
  const ls = b.lines.filter((l) => l.bill === bill && l.level === level);
  let sec = 0;
  let k = 0;
  let last = '';
  return ls.map((l) => {
    if (l.section && l.section !== last) {
      sec++;
      k = 0;
      last = l.section;
    }
    k++;
    return { ...l, no: l.section ? `${sec}.${k}` : String(k) };
  });
}
