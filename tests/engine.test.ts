/** Engine checks: run with `npm run test:engine`. */
import assert from 'node:assert/strict';
import { buildFromDesign, type AiDesign } from '../src/app/lib/buildFromDesign';
import { structureSolids } from '../src/engine/structureSolids';
import { tiedRuns, untiedColumns } from '../src/engine/structure';
import { applyEdits } from '../src/app/workspace/editOps';
import { arrangePanels, badPanels, movePanels, panelRects, snapPanel } from '../src/engine/solarMove';
import { attachBath, badAttached, bathDoors } from '../src/engine/attachBath';
import { attachedBaths, attachedProblems, wantsAttachedBaths } from '../shared/standards';
import { getRoofDrainageConfig } from '../src/model/types';
import { balconyRailingFaces, buildFrame, lowerFlatRoofs, openFloorColumns, openRoofFrame, stairFaces } from '../src/app/drawing/model3d/faces';
import { solarAfterEdit, syncSolarEquipment } from '../src/engine/solarEquipment';
import { boqPdf } from '../src/export/boqPdf';
import { electricalTree } from '../src/app/sheets/drawn/electrical';
import { computeElectricalSLD, trunkRun } from '../src/engine/mepEngine';
import { withoutWaterHeaters } from '../src/engine/scheduleCircuits';
import { computeLoadCalculation } from '../src/engine/loadCalc';
import { inverterSpec, stringAt, stringSizes, stringsText } from '../src/model/pvModule';
import { DEFAULT_SOLAR_CONFIG } from '../src/model/types';
import { waterRoutes } from '../src/engine/waterRoutes';
import { contractBoq } from '../src/engine/contractBoq';
import { checkProject, summariseChecks, ventilationSchedule } from '../src/engine/compliance';
import { structuralDesign } from '../src/engine/structure';
import { roofParts } from '../src/engine/roofParts';
import { withRailings } from '../src/engine/railings';
import { roofFraming } from '../src/app/drawing/model3d/framing';
import { structuralPages } from '../src/app/sheets/drawn/structural';
import { checkDoors, solveDoors } from '../src/engine/doors';
import { siteClimate, windPressure } from '../src/engine/climate';
import { gutterCapacity, pipeCapacity, rainwaterDesign } from '../src/engine/rainwater';
import { roomAtPoint } from '../src/engine/doors';
import { onOneSlope, roofSlopes } from '../src/engine/solarFit';
import { computeSolarArrayLayout } from '../src/engine/geometry';
import { siteLayout } from '../src/app/drawing/model3d/site';
import { layoutProblems } from '../shared/standards';
import { calculateBOQ } from '../src/engine/boqCalculator';
import { createMaldivesTropicalVilla, createModernCourtyardHouse, createTwoStoryVilla, createCompactEcoBungalow } from '../src/model/presets';

const base = { reasoning: '', summary: '', plot: { width: 12, depth: 18 }, offset: { x: 1, y: 3 }, roof: { type: 'hip' as const, pitchDeg: 22 } };
export const one: AiDesign = {
  ...base, name: 'one',
  floors: [{ name: 'Ground Floor', rooms: [
    { name: 'Master Bedroom', category: 'bedroom', x: 0, y: 0, w: 4, d: 4 }, { name: 'Bath 1', category: 'bathroom', x: 4, y: 0, w: 2, d: 2.4 }, { name: 'Bedroom 2', category: 'bedroom', x: 6, y: 0, w: 4, d: 4 },
    { name: 'Hall', category: 'hallway', x: 4, y: 2.4, w: 2, d: 1.6 }, { name: 'Kitchen', category: 'kitchen', x: 0, y: 4, w: 3.4, d: 4 }, { name: 'Living', category: 'living', x: 3.4, y: 4, w: 6.6, d: 4 },
    { name: 'Porch', category: 'porch', x: 0, y: 8, w: 10, d: 1.6 } ] }],
};
export const two: AiDesign = {
  ...base, name: 'two',
  floors: [
    { name: 'Ground Floor', rooms: [
      { name: 'Living', category: 'living', x: 0, y: 5, w: 6, d: 5 }, { name: 'Dining', category: 'dining', x: 6, y: 5, w: 4, d: 5 }, { name: 'Kitchen', category: 'kitchen', x: 0, y: 0, w: 4, d: 5 },
      { name: 'Stair', category: 'hallway', x: 4, y: 0, w: 2.4, d: 5 }, { name: 'WC', category: 'bathroom', x: 6.4, y: 0, w: 3.6, d: 2 }, { name: 'Guest Room', category: 'bedroom', x: 6.4, y: 2, w: 3.6, d: 3 } ] },
    { name: 'First Floor', rooms: [
      { name: 'Bedroom 1', category: 'bedroom', x: 0, y: 6.2, w: 5, d: 3.8 }, { name: 'Bedroom 2', category: 'bedroom', x: 5, y: 6.2, w: 5, d: 3.8 }, { name: 'Hall', category: 'hallway', x: 0, y: 5, w: 10, d: 1.2 },
      { name: 'Stair', category: 'hallway', x: 4, y: 0, w: 2.4, d: 5 }, { name: 'Bedroom 3', category: 'bedroom', x: 0, y: 0, w: 4, d: 5 }, { name: 'Bath', category: 'bathroom', x: 6.4, y: 0, w: 3.6, d: 2.5 }, { name: 'Bedroom 4', category: 'bedroom', x: 6.4, y: 2.5, w: 3.6, d: 2.5 } ] },
  ],
};
export const L: AiDesign = { ...base, name: 'L', roof: { type: 'flat', pitchDeg: 2 }, floors: [{ name: 'Ground Floor', rooms: [
  { name: 'Living', category: 'living', x: 0, y: 4, w: 5, d: 5 }, { name: 'Bedroom 1', category: 'bedroom', x: 0, y: 0, w: 4, d: 4 }, { name: 'Hall', category: 'hallway', x: 4, y: 0, w: 1.4, d: 4 }, { name: 'Bedroom 2', category: 'bedroom', x: 5.4, y: 0, w: 4, d: 4 }, { name: 'Bath', category: 'bathroom', x: 9.4, y: 0, w: 1.8, d: 4 } ] }] };

/** The plan a user reported: store beside the stair, setbacks of 1.5 m, hip roof, ten panels. */
export const reported: AiDesign = { ...base, name: 'reported', plot: { width: 12, depth: 15 }, offset: { x: 1.5, y: 2 }, site: { boundary_wall: true, meter_at_gate: true, gate: { side: 'S', centre: 6, width: 3, kind: 'sliding', pedestrian_width: 0.9 } }, services: { solar: true, mdb_room: 'Store', inverter_room: 'Store', ac_rooms: ['Bedroom 1', 'Living', 'Kitchen'] },
  floors: [
    { name: 'Ground Floor', rooms: [
      { name: 'Bedroom 1', category: 'bedroom', x: 0, y: 0, w: 3.6, d: 3.6 }, { name: 'Bath 1', category: 'bathroom', x: 3.6, y: 0, w: 1.8, d: 3.6 }, { name: 'Kitchen', category: 'kitchen', x: 5.4, y: 0, w: 3.6, d: 3.6 },
      { name: 'Stair', category: 'hallway', x: 0, y: 3.6, w: 2.4, d: 4.2 }, { name: 'Dining', category: 'dining', x: 2.4, y: 3.6, w: 3, d: 4.2 }, { name: 'Living', category: 'living', x: 5.4, y: 3.6, w: 3.6, d: 4.2 },
      { name: 'Store', category: 'utility', x: 0, y: 7.8, w: 2.4, d: 1.5 }, { name: 'Porch', category: 'porch', x: 2.4, y: 7.8, w: 6.6, d: 1.5 } ] },
    { name: 'First Floor', rooms: [
      { name: 'Bedroom 2', category: 'bedroom', x: 0, y: 0, w: 3.6, d: 3.6 }, { name: 'Bath 2', category: 'bathroom', x: 3.6, y: 0, w: 1.8, d: 3.6 }, { name: 'Bedroom 3', category: 'bedroom', x: 5.4, y: 0, w: 3.6, d: 3.6 },
      { name: 'Stair', category: 'hallway', x: 0, y: 3.6, w: 2.4, d: 4.2 }, { name: 'Hall', category: 'hallway', x: 2.4, y: 3.6, w: 6.6, d: 1.2 }, { name: 'Master Bedroom', category: 'bedroom', x: 2.4, y: 4.8, w: 6.6, d: 3 },
      { name: 'Terrace', category: 'balcony', x: 0, y: 7.8, w: 9, d: 1.5 } ] },
  ] };

let n = 0;
const test = (name: string, fn: () => void) => { fn(); n++; console.log(`ok  ${name}`); };
const meta = { title: 't', client: 'c', location: 'Hulhumalé, Kaafu' };

for (const d of [one, two, L, reported]) {
  const m = buildFromDesign(d, meta);
  const s = structuralDesign(m);
  test(`${d.name}: no door fails the rules`, () => {
    m.levels.forEach((l, i) => assert.deepEqual(checkDoors(l, i ? m.levels[i - 1] : null).filter((f) => f.severity === 'fail').map((f) => `${f.label}: ${f.text}`), []));
  });
  test(`${d.name}: loads on the pads equal the loads applied`, () => {
    const G = s.footings.reduce((a, f) => a + f.G, 0);
    const Q = s.footings.reduce((a, f) => a + f.Q, 0);
    assert.ok(Math.abs(G - s.applied.G) < s.applied.G * 0.01, `G ${G.toFixed(0)} vs ${s.applied.G}`);
    assert.ok(Math.abs(Q - s.applied.Q) < Math.max(1, s.applied.Q * 0.01), `Q ${Q.toFixed(0)} vs ${s.applied.Q}`);
  });
  test(`${d.name}: every column is continuous and pads fit the bearing`, () => {
    for (let i = 1; i < m.levels.length; i++) for (const c of m.levels[i].columns) assert.ok(m.levels[i - 1].columns.some((k) => Math.hypot(k.position.x - c.position.x, k.position.y - c.position.y) < 0.05));
    for (const f of s.footings) assert.ok(f.bearing <= s.bearing + 8.5, `${f.mark} ${f.bearing}`);
  });
  test(`${d.name}: no structural failure`, () => assert.deepEqual(s.issues.filter((x) => x.severity === 'fail'), []));
  const c = checkProject(m);
  console.log('   ', summariseChecks(c), c.filter((x) => x.status === 'fail').map((x) => `${x.item}: ${x.requirement} → ${x.actual}`));
  console.log('    columns', m.levels.map((l) => l.columns.length), 'footings', s.footings.map((f) => `${f.mark} ${f.w}×${f.d}×${f.t} ${f.columns.join('+')} G${f.G.toFixed(0)}`).join(' | '));
  console.log('    beams', s.beams.map((b) => b.map((x) => `${x.span}:${x.depth}`).join(' ')).join(' || '));
}
for (const d of [one, two, reported]) {
  const m = buildFromDesign(d, meta);
  test(`${d.name}: furniture clears doors, rooms are fitted out, boards and fans are on walls`, () => {
    const c = checkProject(m);
    assert.deepEqual(c.filter((x) => x.fix === 'furniture').map((x) => `${x.item}: ${x.actual}`), []);
    for (const l of m.levels)
      for (const r of l.rooms) {
        const has = (t: string) => l.furniture.some((f) => f.type.startsWith(t) && roomAtPoint(l, f.position)?.id === r.id);
        if (r.category === 'bathroom') assert.ok(has('wc') && has('basin') && has('shower'), `${r.name} fittings`);
        if (r.category === 'bedroom') assert.ok(has('bed'), `${r.name} bed`);
        if (r.category === 'kitchen') assert.ok(has('kitchen_counter'), `${r.name} counter`);
      }
    const onWall = (l: (typeof m.levels)[number], p: { x: number; y: number }) => l.walls.some((w) => { const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y); const dx = (w.end.x - w.start.x) / L; const dy = (w.end.y - w.start.y) / L; const s = (p.x - w.start.x) * dx + (p.y - w.start.y) * dy; return s > -0.1 && s < L + 0.1 && Math.abs((p.x - w.start.x) * dy - (p.y - w.start.y) * dx) < 0.42; });
    for (const l of m.levels) for (const n2 of l.mepNodes) if (n2.kind === 'ac_split' || (n2.kind === 'mdb' && l.index === 0)) assert.ok(onWall(l, n2.position), `${n2.kind} ${n2.label} off the wall`);
  });
  test(`${d.name}: every solar panel lies on one slope`, () => {
    const lay = computeSolarArrayLayout(m).panels;
    assert.ok(lay.length > 0);
    for (const p of lay) assert.ok(onOneSlope(m, p.fitted ? p : { ...p, depth: p.depth * Math.cos((m.roof.pitchDeg * Math.PI) / 180) }, 0.15), `panel ${p.index}`);
    for (let i = 0; i < lay.length; i++) for (let j = i + 1; j < lay.length; j++) assert.ok(Math.abs(lay[i].x - lay[j].x) >= (lay[i].width + lay[j].width) / 2 - 0.01 || Math.abs(lay[i].y - lay[j].y) >= (lay[i].depth + lay[j].depth) / 2 - 0.01, `panels ${i} and ${j} overlap`);
  });
}
test('reported: the stair reaches the hall on both floors, and no room is entered through a bedroom', () => {
  const c = checkProject(buildFromDesign(reported, meta));
  assert.deepEqual(c.filter((x) => x.status === 'fail').map((x) => `${x.item}: ${x.actual}`), []);
});
test('gates open into the plot', () => assert.equal(siteLayout(buildFromDesign(reported, meta)).gates[0].rot, 180));
test('wall direction does not change which way a door opens', () => {
  const m = buildFromDesign(one, meta);
  const l = m.levels[0];
  const flip = { ...l, walls: l.walls.map((w) => ({ ...w, start: w.end, end: w.start })), openings: l.openings.map((o) => ({ ...o, offset: 1 - o.offset, swingDirection: 1 as const, hinge: undefined })) };
  const a = solveDoors(l, null);
  const b = solveDoors(flip, null);
  a.openings.filter((o) => o.kind === 'door').forEach((o) => { const k = b.openings.find((x) => x.id === o.id)!; assert.equal(k.swingDirection, -o.swingDirection, o.label); assert.notEqual(k.hinge, o.hinge, o.label); });
});
test('a layout that can only be entered through a bathroom is caught', () => {
  const bad = [{ name: 'G', rooms: [{ name: 'Hall', category: 'hallway', x: 0, y: 0, w: 1.4, d: 4 }, { name: 'Bath', category: 'bathroom', x: 1.4, y: 0, w: 2, d: 4 }, { name: 'Bed', category: 'bedroom', x: 3.4, y: 0, w: 4, d: 4 }] }];
  assert.ok(layoutProblems(bad).some((p) => p.includes('"Bed" has no way in')));
  assert.deepEqual(layoutProblems(one.floors), []);
});
test('the bill takes its concrete from the structural design', () => {
  const m = buildFromDesign(two, meta);
  const f = calculateBOQ(m).items.find((i) => i.code === '01.04')!;
  const q = structuralDesign(m).quantities;
  assert.ok(Math.abs(f.quantity - q[0].concrete - q[1].concrete) < 0.06, `${f.quantity}`);
});
test('a user-handed door is left alone', () => {
  const l = buildFromDesign(one, meta).levels[0];
  const d = l.openings.find((o) => o.kind === 'door')!;
  const locked = { ...l, openings: l.openings.map((o) => (o.id === d.id ? { ...o, swingDirection: -o.swingDirection as 1 | -1, swingLocked: true } : o)) };
  assert.equal(solveDoors(locked, null).openings.find((o) => o.id === d.id)!.swingDirection, -d.swingDirection);
});
{
  const up = two.floors[1];
  const six: AiDesign = { ...two, name: 'six', roof: { type: 'flat', pitchDeg: 0 }, floors: [two.floors[0], ...[1, 2, 3, 4, 5].map((i) => ({ ...up, name: `Floor ${i}` }))] };
  const m = buildFromDesign(six, meta);
  const s = structuralDesign(m);
  test('a six-storey house gets a raft with enough steel and deeper beams', () => {
    assert.ok(s.raft);
    const area = (t: string) => { const k = /T(\d+)@(\d+)/.exec(t)!; return ((Math.PI * Number(k[1]) ** 2) / 4) * (1000 / Number(k[2])); };
    assert.ok(area(s.raft!.bottom) >= 0.0013 * 1e6 * s.raft!.thickness, s.raft!.bottom);
    for (const b of s.raft!.beams) assert.ok(b.depth >= s.raft!.thickness + 0.19, `${b.mark} ${b.depth}`);
    assert.ok(!s.quantities.some((q) => q.part === 'Footings' && q.concrete > 0));
  });
  test('columns are 200 wide blades or larger and never grow going up', () => {
    for (const c of s.columns) assert.ok(Math.min(c.width, c.depth) >= 0.2 && c.ok, `${c.label} ${c.level}`);
    for (const c of s.columns) { const below = s.columns.find((k) => k.label === c.label && k.level === c.level - 1); if (below) assert.ok(c.width * c.depth <= below.width * below.depth + 1e-6, `${c.label} ${c.level}`); }
  });
  test('the contract bill adds up and takes its steel from the design', () => {
    const b = contractBoq(m);
    const sum = b.lines.reduce((t, l) => t + Math.round(l.qty * l.material * 100) / 100 + Math.round(l.qty * l.labour * 100) / 100, 0);
    assert.ok(Math.abs(sum - b.subtotal) < 0.5, `${sum} ${b.subtotal}`);
    assert.ok(Math.abs(b.total - b.subtotal * 1.08) < 0.02);
    for (const x of b.bills) assert.ok(Math.abs(Object.values(x.byLevel).reduce((t, v) => t + v, 0) - x.total) < 0.1);
    const kg = b.lines.filter((l) => l.key === 'rebar' && !/Ground slab/.test(l.section)).reduce((t, l) => t + l.qty, 0);
    const st = s.quantities.reduce((t, q) => t + q.steel, 0);
    assert.ok(Math.abs(kg - st) < st * 0.005, `${kg} ${st}`);
    assert.ok(b.lines.every((l) => l.qty > 0 && Number.isFinite(l.material + l.labour)));
    const m3 = b.lines.filter((l) => l.key === 'concrete').reduce((t, l) => t + l.qty, 0);
    console.log('    six storeys', Math.round(b.total), 'MVR', Math.round(m3), 'm3', Math.round(kg / m3), 'kg/m3');
  });
}
{
  // A drawn shell with outside openings and no rooms, split by the AI's set_rooms edit.
  const shell = buildFromDesign({ ...one, name: 'shell', floors: [{ name: 'Ground Floor', rooms: [{ name: 'All', category: 'living', x: 0, y: 0, w: 11.65, d: 7.85 }] }] }, meta);
  const l0 = shell.levels[0];
  const bare = { ...shell, levels: [{ ...l0, rooms: [], furniture: [], columns: [], mepNodes: [], mepCircuits: [] }] };
  const R = (name: string, category: string, x: number, y: number, w: number, d: number) => ({ name, category, x, y, w, d });
  const rooms = [R('Bedroom 1', 'bedroom', 0, 0, 4.35, 3.65), R('Bathroom', 'bathroom', 4.35, 0, 2.1, 3.65), R('Bedroom 2', 'bedroom', 6.45, 0, 5.2, 3.65), R('Living', 'living', 0, 3.65, 7.65, 4.2), R('Kitchen', 'kitchen', 7.65, 3.65, 4, 4.2)];
  test('set_rooms splits a drawn shell into rooms with partitions and doors, keeping the outside walls', () => {
    const r = applyEdits(bare, [{ op: 'set_rooms', rooms }]);
    assert.deepEqual(r.failed, []);
    const l = r.next.levels[0];
    assert.equal(l.rooms.length, 5);
    for (const w of l0.walls) assert.ok(l.walls.some((x) => x.id === w.id && x.isExterior));
    assert.ok(l.walls.some((w) => !w.isExterior));
    for (const o of l.openings) assert.ok(l.walls.some((w) => w.id === o.wallId), o.label);
    for (const c of l.columns) for (const o of l.openings.filter((x) => x.kind === 'door')) {
      const w = l.walls.find((x) => x.id === o.wallId)!;
      const p = { x: w.start.x + (w.end.x - w.start.x) * o.offset, y: w.start.y + (w.end.y - w.start.y) * o.offset };
      assert.ok(Math.hypot(p.x - c.position.x, p.y - c.position.y) > o.width / 2 - 0.02, `${o.label} ${c.label}`);
    }
    assert.deepEqual(checkDoors(l, null).filter((f) => f.severity === 'fail').map((f) => f.text), []);
    assert.deepEqual(ventilationSchedule(r.next).filter((v) => /bed|living|kitchen/i.test(v.room) && (v.provided ?? 0) < v.required).map((v) => v.room), []);
  });
  test('set_rooms slides windows clear of new partitions and can be done again', () => {
    const r1 = applyEdits(bare, [{ op: 'set_rooms', rooms }]).next;
    const again = applyEdits(r1, [{ op: 'set_rooms', rooms: rooms.map((q) => (q.name === 'Living' ? { ...q, w: 6.9 } : q.name === 'Kitchen' ? { ...q, x: 6.9, w: 4.75 } : q.name === 'Bathroom' ? { ...q, x: 3.6, w: 2.1 } : q.name === 'Bedroom 1' ? { ...q, w: 3.6 } : q.name === 'Bedroom 2' ? { ...q, x: 5.7, w: 5.95 } : q)) }]);
    assert.deepEqual(again.failed, []);
    const l = again.next.levels[0];
    assert.equal(l.rooms.length, 5);
    for (const o of l.openings) {
      const w = l.walls.find((x) => x.id === o.wallId)!;
      if (!w.isExterior) continue;
      const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
      for (const q of l.walls.filter((x) => !x.isExterior)) for (const e of [q.start, q.end]) {
        const off = Math.abs((e.x - w.start.x) * (w.end.y - w.start.y) - (e.y - w.start.y) * (w.end.x - w.start.x)) / L;
        const s = ((e.x - w.start.x) * (w.end.x - w.start.x) + (e.y - w.start.y) * (w.end.y - w.start.y)) / L;
        if (off < 0.08 && s > 0.1 && s < L - 0.1) assert.ok(Math.abs(s - o.offset * L) > o.width / 2 + 0.06, `${o.label} on a partition`);
      }
    }
  });
  test('set_rooms refuses overlaps, gaps and rooms outside the walls, and changes nothing', () => {
    for (const bad of [rooms.slice(1), [...rooms, R('X', 'bedroom', 1, 1, 2, 2)], rooms.map((q) => (q.name === 'Kitchen' ? { ...q, w: 6 } : q))]) {
      const r = applyEdits(bare, [{ op: 'set_rooms', rooms: bad }]);
      assert.equal(r.failed.length, 1);
      assert.equal(r.next.levels[0].rooms.length, 0);
    }
  });
}
for (const type of ['hip', 'gable', 'flat'] as const) {
  const m0 = buildFromDesign({ ...two, name: type, roof: { type, pitchDeg: 22 }, services: { solar: true } }, meta);
  const m = { ...m0, solar: { ...m0.solar!, panelCount: 9, strings: undefined, panelsPerString: undefined, panelOffsets: { 5: { x: 0.91, y: -0.98 } }, offsetX: 0.4 } };
  test(`${type}: re-arranging puts every panel on the roof and moving one leaves the rest alone`, () => {
    const a = arrangePanels(m);
    assert.equal(a.placed, 9);
    assert.equal(badPanels(a.next).size, 0);
    const before = panelRects(a.next);
    const moved = { ...a.next, solar: movePanels(a.next, 2, 0.05, 0.03) };
    const after = panelRects(moved);
    assert.equal(after.length, before.length);
    before.forEach((p, i) => {
      const d = p.index === 2 ? [0.05, 0.03] : [0, 0];
      assert.ok(Math.abs(after[i].x - p.x - d[0]) < 0.003 && Math.abs(after[i].y - p.y - d[1]) < 0.003, `${type} ${p.index}`);
    });
    const all = panelRects({ ...a.next, solar: movePanels(a.next, 'array', 0.1, -0.1) });
    before.forEach((p, i) => assert.ok(Math.abs(all[i].x - p.x - 0.1) < 0.003 && Math.abs(all[i].y - p.y + 0.1) < 0.003));
    assert.ok(badPanels({ ...a.next, solar: movePanels(a.next, 0, before[1].x - before[0].x, before[1].y - before[0].y) }).has(0));
    const q = snapPanel(a.next, 2, 0.06, 0.04);
    assert.ok(Math.abs(q.dx) < 0.003 && Math.abs(q.dy) < 0.003, `snap ${q.dx} ${q.dy}`);
    assert.equal(summariseChecks(checkProject(a.next).filter((c) => c.item === 'Solar panels')).fail, 0);
  });
}
for (const d of [one, two, reported]) {
  const m = buildFromDesign(d, meta);
  const s = structuralDesign(m);
  test(`${d.name}: roof beams cross the house and tie every column top both ways`, () => {
    assert.deepEqual(untiedColumns(m), []);
    const b = s.beams[m.levels.length - 1];
    const xs = m.levels[m.levels.length - 1].walls.filter((w) => w.isExterior).flatMap((w) => [w.start.x, w.end.x]);
    if (m.roof.type !== 'flat') assert.ok(b.some((q) => !q.h && q.a.x > Math.min(...xs) + 0.5 && q.a.x < Math.max(...xs) - 0.5), 'no beam inside the outline');
    assert.ok(b.every((q) => q.ok), b.filter((q) => !q.ok).map((q) => q.mark).join());
  });
  test(`${d.name}: every beam and column is in the 3D structure, touching what it should`, () => {
    const { boxes, slabs } = structureSolids(m);
    assert.equal(boxes.filter((q) => q.part === 'beams' && q.level >= 0).length, s.beams.flat().length);
    assert.equal(boxes.filter((q) => q.part === 'columns' && q.level >= 0).length, m.levels.reduce((n, l) => n + l.columns.length, 0));
    for (const q of boxes) assert.ok(q.x1 > q.x0 && q.y1 > q.y0 && q.z1 > q.z0, `${q.part} ${q.label}`);
    // Column tops meet the beam tops.
    for (let i = 0; i < m.levels.length; i++) {
      const c = boxes.find((q) => q.part === 'columns' && q.level === i)!;
      const b = boxes.find((q) => q.part === 'beams' && q.level === i)!;
      assert.ok(Math.abs(c.z1 - b.z1) < 0.001, `${c.z1} ${b.z1}`);
    }
    assert.ok(slabs.length > 0 && slabs.every((q) => q.z1 > q.z0));
  });
}
{
  const R = (name: string, category: string, x: number, y: number, w: number, d: number, attached_to?: string) => ({ name, category, x, y, w, d, ...(attached_to !== undefined ? { attached_to } : {}) }) as AiDesign['floors'][number]['rooms'][number];
  // The plan a user reported: baths beside their bedrooms but also beside the living room.
  const vishah: AiDesign = { ...base, name: 'vishah', attached_baths: 'all', plot: { width: 12.2, depth: 15.2 }, offset: { x: 1, y: 2 }, floors: [
    { name: 'Ground Floor', rooms: [R('Master Bedroom', 'bedroom', 0, 0, 3.6, 3.9), R('Bath 1', 'bathroom', 0, 3.9, 3.6, 2.4), R('Porch', 'porch', 0, 6.3, 3.6, 2.1), R('Hall', 'hallway', 3.6, 0, 1.2, 4.2), R('Dining', 'dining', 4.8, 0, 2.8, 4.2), R('Kitchen', 'kitchen', 7.6, 0, 2.4, 3), R('Store', 'utility', 7.6, 3, 2.4, 1.4), R('Living', 'living', 3.6, 4.2, 4, 4.2), R('Stair', 'hallway', 7.6, 4.4, 2.4, 4)] },
    { name: 'First Floor', rooms: [R('Bedroom 2', 'bedroom', 0, 0, 3.6, 4), R('Bath 2', 'bathroom', 0, 4, 3.6, 2.2), R('Balcony', 'balcony', 0, 6.2, 3.6, 2.2), R('Upper Hall', 'hallway', 3.6, 0, 1.2, 4.4), R('Bedroom 3', 'bedroom', 4.8, 0, 3.2, 4.4), R('Bath 3', 'bathroom', 8, 0, 2, 4.4), R('Lounge', 'living', 3.6, 4.4, 4, 4), R('Stair', 'hallway', 7.6, 4.4, 2.4, 4)] } ] };
  test('attached baths are entered only from inside their bedrooms', () => {
    const m = buildFromDesign(vishah, meta);
    const pairs = m.levels.flatMap((l) => l.rooms.filter((r) => r.category === 'bathroom').map((b) => [b.name, bathDoors(l, b).map((d) => d.other?.name).join()]));
    assert.deepEqual(pairs, [['Bath 1', 'Master Bedroom'], ['Bath 2', 'Bedroom 2'], ['Bath 3', 'Bedroom 3']]);
    assert.deepEqual(badAttached(m), []);
    m.levels.forEach((l, i) => assert.deepEqual(checkDoors(l, i ? m.levels[i - 1] : null).filter((f) => f.severity === 'fail').map((f) => `${f.label}: ${f.text}`), []));
    // Every room still has a way in.
    for (const l of m.levels) for (const r of l.rooms) if (['bedroom', 'kitchen', 'bathroom', 'utility'].includes(r.category)) assert.ok(bathDoors(l, r).length >= 1, r.name);
  });
  test('a built plan can have its baths attached, and the check catches one that is not', () => {
    const m = buildFromDesign({ ...vishah, attached_baths: undefined, floors: vishah.floors.map((f) => ({ ...f, rooms: f.rooms.map((r) => (r.category === 'bathroom' ? { ...r, attached_to: '' } : r)) })) }, meta);
    const l = m.levels[0];
    const id = (n: string) => l.rooms.find((r) => r.name === n)!.id;
    assert.deepEqual(bathDoors(l, l.rooms.find((r) => r.name === 'Bath 1')!).map((d) => d.other?.name), ['Living']);
    const marked = { ...m, levels: m.levels.map((q, i) => (i ? q : { ...q, rooms: q.rooms.map((r) => (r.name === 'Bath 1' ? { ...r, attachedTo: id('Master Bedroom') } : r)) })) };
    assert.ok(checkProject(marked).some((c) => /Bath 1/.test(c.item) && c.status === 'fail'));
    const n = attachBath(m, id('Bath 1'), id('Master Bedroom'));
    assert.deepEqual(bathDoors(n.levels[0], n.levels[0].rooms.find((r) => r.name === 'Bath 1')!).map((d) => d.other?.name), ['Master Bedroom']);
    assert.throws(() => attachBath(m, id('Bath 1'), id('Kitchen') && l.rooms.find((r) => r.name === 'Kitchen')!.id));
  });
  test('the brief is read: attached to every room, and only then', () => {
    for (const t of ['3 bedroom house with attached bath to every room', 'attached bathrooms for all bedrooms', 'every bedroom should have an attached toilet', 'each room with en-suite', 'three bedrooms with attached baths', 'Attached barth to every room', 'all rooms attached bath']) assert.ok(wantsAttachedBaths(t), t);
    for (const t of ['3 bedrooms and 2 bathrooms', 'attached garage, 3 bedrooms', 'one attached bath for the master', 'no attached baths in any room']) assert.ok(!wantsAttachedBaths(t), t);
  });
  test('a layout with a bedroom lacking its own bath is sent back; a common bath stays common', () => {
    assert.equal(attachedProblems(vishah.floors).length, 0);
    assert.equal(attachedProblems([{ name: 'G', rooms: one.floors[0].rooms }]).length, 1);
    assert.equal(attachedBaths(two.floors[1].rooms).size, 0);
    assert.equal(attachedBaths(one.floors[0].rooms).size, 0);
  });
}
test('the contract bill carries the solar system as configured, and nothing when it is off', () => {
  const m = buildFromDesign(one, meta);
  const on = { ...m, solar: { ...m.solar!, enabled: true, panelCount: 10, strings: 2, panelsPerString: 5, panelWattage: 590, inverterKW: 6, batteryKWh: 10 } };
  const q = (b: ReturnType<typeof contractBoq>, k: string) => b.lines.filter((l) => l.key === k).reduce((t, l) => t + l.qty, 0);
  const b = contractBoq(on);
  assert.deepEqual(['pv_panel', 'pv_mount', 'pv_inverter', 'pv_battery', 'pv_dc'].map((k) => q(b, k)), [10, 10, 6, 10, 2]);
  assert.ok(b.bills.find((x) => x.bill === '3.5')!.total > 0);
  assert.ok(Math.abs(b.bills.reduce((t, x) => t + x.total, 0) - b.subtotal) < 0.05);
  assert.equal(q(contractBoq({ ...on, solar: { ...on.solar, batteryKWh: 0 } }), 'pv_battery'), 0);
  assert.equal(contractBoq({ ...on, solar: { ...on.solar, enabled: false } }).bills.find((x) => x.bill === '3.5')!.total, 0);
});
test('strings that are not equal keep their panel count: 13 in two strings is 7 + 6, never 14', () => {
  const m = buildFromDesign(one, meta);
  const on = { ...m, solar: { ...m.solar!, enabled: true, panelCount: 13, strings: 2, panelsPerString: undefined, columns: 7, panelWattage: 590, inverterKW: 8, batteryKWh: 0 } };
  const pv = computeElectricalSLD(on).solarPV;
  assert.equal(pv.stringsText, '7 + 6');
  assert.equal(pv.arrayKwp, 7.67);
  const lines = contractBoq(on).lines;
  assert.deepEqual(['pv_panel', 'pv_dc'].map((k) => lines.filter((l) => l.key === k).reduce((t, l) => t + l.qty, 0)), [13, 2]);
});
test('switching solar on places the inverter and battery clear of doors, and off removes them', () => {
  for (const d of [one, two, reported]) {
    const off = buildFromDesign({ ...d, services: { ...d.services, solar: false } }, meta);
    const k = (m: typeof off) => m.levels.flatMap((l) => l.mepNodes).filter((n) => /solar/.test(n.kind)).map((n) => n.kind).sort();
    assert.deepEqual(k(off), []);
    const edited = { ...off, solar: { ...off.solar!, enabled: true, batteryKWh: 10 } };
    const on = solarAfterEdit(off, edited);
    assert.deepEqual(k(on), ['solar_bess', 'solar_inv', 'solar_pv']);
    const l = on.levels[0];
    const inv = l.mepNodes.find((n) => n.kind === 'solar_inv')!;
    const bat = l.mepNodes.find((n) => n.kind === 'solar_bess')!;
    for (const n of [inv, bat]) {
      const r = roomAtPoint(l, n.position);
      assert.ok(r && !['bedroom', 'bathroom'].includes(r.category), `${d.name} ${n.kind} in ${r?.name}`);
      for (const o of l.openings.filter((x) => x.kind === 'door')) {
        const w = l.walls.find((x) => x.id === o.wallId)!;
        const p = { x: w.start.x + (w.end.x - w.start.x) * o.offset, y: w.start.y + (w.end.y - w.start.y) * o.offset };
        assert.ok(Math.hypot(p.x - n.position.x, p.y - n.position.y) > o.width / 2, `${d.name} ${n.kind} in door`);
      }
    }
    assert.ok(Math.hypot(inv.position.x - bat.position.x, inv.position.y - bat.position.y) >= 0.6, d.name);
    assert.ok(l.mepCircuits.some((c) => c.system === 'electrical_pv'));
    // Nothing else moved, and it is stable.
    assert.deepEqual(l.mepNodes.filter((n) => !/solar/.test(n.kind)), off.levels[0].mepNodes);
    assert.equal(syncSolarEquipment(on), on);
    const noBat = solarAfterEdit(on, { ...on, solar: { ...on.solar!, batteryKWh: 0 } });
    assert.deepEqual(k(noBat), ['solar_inv', 'solar_pv']);
    assert.deepEqual(noBat.levels[0].mepNodes.find((n) => n.kind === 'solar_inv'), inv);
    const back = solarAfterEdit(on, { ...on, solar: { ...on.solar!, enabled: false } });
    assert.deepEqual(k(back), []);
    assert.ok(!back.levels[0].mepCircuits.some((c) => c.system === 'electrical_pv'));
  }
});
{
  const m = buildFromDesign(two, meta);
  const doc = await boqPdf(m, { date: 'December 2026', client: 'Test' });
  const raw = Buffer.from(doc.output('arraybuffer'));
  const b = contractBoq(m);
  test('the BOQ PDF has a cover, summary, every priced bill and the addition sheet', () => {
    assert.equal(raw.subarray(0, 5).toString(), '%PDF-');
    const bills = b.bills.filter((x) => x.total > 0).length;
    assert.ok(doc.getNumberOfPages() >= 2 + bills + 1, `${doc.getNumberOfPages()} pages`);
    assert.ok(doc.getNumberOfPages() < 2 + bills * 2 + 6);
  });
}
for (const d of [one, two, reported]) {
  const m = buildFromDesign(d, meta);
  test(`${d.name}: one board a floor, sockets on walls and none in bathrooms, pipes along walls`, () => {
    for (const l of m.levels) {
      assert.equal(l.mepNodes.filter((n) => n.kind === 'sub_db').length, 0);
      assert.equal(l.mepNodes.filter((n) => n.kind === 'mdb').length, 1);
      for (const n of l.mepNodes.filter((q) => q.kind === 'outlet_duplex')) {
        assert.notEqual(roomAtPoint(l, n.position)?.category, 'bathroom');
        const near = Math.min(...l.walls.map((w) => { const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y); const t = Math.max(0, Math.min(1, ((n.position.x - w.start.x) * (w.end.x - w.start.x) + (n.position.y - w.start.y) * (w.end.y - w.start.y)) / (L * L))); return Math.hypot(w.start.x + (w.end.x - w.start.x) * t - n.position.x, w.start.y + (w.end.y - w.start.y) * t - n.position.y) - w.thickness / 2; }));
        assert.ok(near < 0.25, `${d.name} socket ${near.toFixed(2)} m off a wall`);
      }
      const wet = l.mepNodes.filter((n) => /^plumb_/.test(n.kind)).length;
      if (wet) assert.ok(waterRoutes(l).filter((w) => !w.hot).length >= wet);
      for (const s of l.rooms.filter((r) => /store/i.test(r.name))) assert.ok(!l.mepNodes.some((n) => n.kind === 'plumb_sink' && n.roomId === s.id));
    }
    const boards = electricalTree(m, computeElectricalSLD(m)).filter((b) => b.id !== 'PMP');
    assert.equal(boards.length, m.levels.length);
    assert.ok(boards.every((b) => b.circuits.length > 0 && b.circuits.every((c) => c.points.length <= 10)));
  });
}
test('rainwater runs to the garden unless a tank is asked for', () => {
  const m = buildFromDesign(one, meta);
  assert.equal(getRoofDrainageConfig(m.roof).waterCollectionMode, 'garden_redirect');
  assert.equal(getRoofDrainageConfig({ ...m.roof, waterCollectionMode: undefined }).waterCollectionMode, 'garden_redirect');
  assert.equal(buildFrame(m).drainage!.collection, null);
  assert.equal(getRoofDrainageConfig(m.roof).firstFlushDiverter, false);
  assert.ok(!calculateBOQ(m).items.some((q) => /tank|cistern/i.test(q.description) && /rain/i.test(q.description)));
  const t = buildFromDesign({ ...one, services: { rainwater_tank_litres: 5000 } }, meta);
  assert.equal(getRoofDrainageConfig(t.roof).harvestingTankLiters, 5000);
  assert.ok(buildFrame(t).drainage!.collection);
});
for (const d of [one, two, reported]) {
  const m = buildFromDesign(d, meta);
  test(`${d.name}: ventilation schedule has every room, and living rooms reach 10%`, () => {
    for (const r of ventilationSchedule(m)) if (/^(bed|living|dining|master|guest|kitchen)/i.test(r.room)) assert.ok((r.provided ?? 0) >= r.required - 0.01, `${r.room} ${r.provided} < ${r.required}`);
  });
  const b = contractBoq(m);
  console.log('   ', d.name, Math.round(b.total), 'MVR');
}
test('wind and rain by location', () => {
  const at = (location: string) => siteClimate({ ...buildFromDesign(one, { ...meta, location }) });
  assert.deepEqual(['Dhidhdhoo, Haa Alif', 'Kaashidhoo, Kaafu', 'Hulhumalé, Kaafu', 'Thinadhoo, Gaafu Dhaalu', 'Kudahuvadhoo, Dhaalu', 'Hithadhoo, Addu City'].map((l) => at(l).zone), [5, 4, 3, 1, 2, 1]);
  assert.ok(at('Hithadhoo, Addu City').rainEaves > at('Malé, Kaafu').rainEaves);
  assert.equal(at('Malé, Kaafu').rainEaves, 210);
  assert.ok(Math.abs(windPressure(25.5, 5).q - (0.613 * (25.5 * 1.65) ** 2) / 1000) < 1e-9);
});
test('gutters and pipes match the published capacities', () => {
  assert.ok(Math.abs(gutterCapacity('half_round_pvc', 3) - 2.16) < 0.06); // AD H Table 2: 150 mm, 2.16 l/s
  assert.ok(Math.abs(pipeCapacity(100) - 10.7) < 0.2); // BS EN 12056-3 Table 8
  const m = buildFromDesign(one, meta);
  assert.ok((m.roof.downpipeCount ?? 4) >= rainwaterDesign(m).outlets);
});
/** A top floor half under a mono-pitch section, half open deck, with a level slab section lower down. */
const sectioned = () => {
  const m = buildFromDesign({ ...base, name: 'sectioned', roof: { type: 'shed', pitchDeg: 8 }, floors: [
    { name: 'Ground Floor', rooms: [{ name: 'Hall', category: 'living', x: 0, y: 2, w: 4, d: 12 }, { name: 'Kitchen', category: 'kitchen', x: 4, y: 2, w: 4, d: 6 }, { name: 'WC', category: 'bathroom', x: 0, y: 0, w: 2, d: 2 }] },
    { name: 'First Floor', rooms: [{ name: 'Dining', category: 'dining', x: 4, y: 2, w: 4, d: 6 }, { name: 'Roof Deck', category: 'balcony', x: 0, y: 2, w: 4, d: 12 }] },
  ] }, meta);
  const box = (name: string) => {
    const p = m.levels.flatMap((l) => l.rooms).filter((q) => q.name === name).pop()!.polygon;
    return { x0: Math.min(...p.map((q) => q.x)), x1: Math.max(...p.map((q) => q.x)), y0: Math.min(...p.map((q) => q.y)), y1: Math.max(...p.map((q) => q.y)) };
  };
  const head = (i: number) => m.levels[i].elevation + m.levels[i].floorToFloorHeight;
  const wc = box('WC');
  const shed = box('Dining');
  m.roof = { ...m.roof, type: 'shed', pitchDeg: 8, overhang: 0.3, sections: [
    { type: 'plane', ...wc, eaveZ: head(0), pitchDeg: 0, overhang: 0, material: 'concrete_slab', pts: [{ x: wc.x0, y: wc.y0, z: head(0) }, { x: wc.x1, y: wc.y0, z: head(0) }, { x: wc.x1, y: wc.y1, z: head(0) }, { x: wc.x0, y: wc.y1, z: head(0) }] },
    { type: 'shed', ...shed, eaveZ: head(1), pitchDeg: 8, overhang: 0.3, slopeTo: 'S' },
  ] };
  return { m, wc, shed };
};
test('sectioned mono-pitch roof: trusses, zones and area only where the roof is', () => {
  const { m, wc, shed } = sectioned();
  const r = structuralDesign(m).roof;
  const [slab, mono] = r.parts;
  const plan = (shed.x1 - shed.x0 + 0.6) * (shed.y1 - shed.y0 + 0.6);
  assert.equal(r.parts.length, 2);
  assert.equal(slab.pitched, false);
  assert.equal(slab.trusses.length, 0);
  assert.ok(Math.abs(slab.area - (wc.x1 - wc.x0) * (wc.y1 - wc.y0)) < 0.02);
  assert.ok(Math.abs(mono.area - plan) < 0.02, `${mono.area} ${plan}`);
  assert.deepEqual([mono.part!.level, mono.part!.slopeTo], [1, 'S']);
  // Wind zones from this section's own size.
  assert.ok(Math.abs(mono.e - (shed.y1 - shed.y0 + 0.6)) < 0.02);
  // Trusses run down the slope from wall to wall, over the section and not the deck.
  assert.equal(r.trusses.length, Math.ceil((shed.x1 - shed.x0) / 1.2 - 1e-6) + 1);
  for (const t of r.trusses) {
    assert.ok(Math.abs(t.a.x - t.b.x) < 1e-6 && t.a.x > shed.x0 - 0.01 && t.a.x < shed.x1 + 0.01, `${t.tag} at ${t.a.x}`);
    assert.ok(Math.abs(t.a.y - shed.y0) < 0.01 && Math.abs(t.b.y - shed.y1) < 0.01, t.tag);
  }
  // The truss ends carry the whole section, no more.
  const imposed = r.trusses.reduce((s, t) => s + 2 * t.imposed, 0);
  assert.ok(Math.abs(imposed - mono.imposed * plan) < 0.2, `${imposed} ${mono.imposed * plan}`);
});
test('sectioned roof: 3D frame, bills and sheet agree with the roof loads', () => {
  const { m, shed } = sectioned();
  const r = structuralDesign(m).roof;
  const f = roofFraming(m)!;
  assert.equal(f.trussCount, r.trusses.length);
  assert.deepEqual(f.marks.map((q) => q.tag), r.trusses.map((t) => t.tag));
  f.marks.forEach((q, i) => assert.ok(Math.abs(q.a.x - r.trusses[i].a.x) < 0.07, q.tag));
  for (const q of f.members) for (const p of [q.a, q.b]) assert.ok(p.x > shed.x0 - 0.45 && p.x < shed.x1 + 0.45 && p.y > shed.y0 - 0.45 && p.y < shed.y1 + 0.45, `${q.kind} at ${p.x}, ${p.y}`);
  const slope = roofParts(m).filter((p) => p.pitched).reduce((t, p) => t + p.slopeArea, 0);
  assert.ok(Math.abs(calculateBOQ(m).items.find((q) => q.code === '03.05')!.quantity - slope) < 0.02);
  assert.ok(Math.abs(contractBoq(m).lines.find((q) => q.key === 'roof_cover')!.qty - slope) < 0.02);
  const page = structuralPages(m).find((p) => p.title === 'Roof load plan')!.body;
  assert.ok(page.includes('OPEN DECK') && page.includes(`>T${r.trusses.length}<`) && !page.includes(`>T${r.trusses.length + 1}<`));
});
test('sloping plane past the last columns: a cross beam under its end, and panels sit on it', () => {
  const { m, shed } = sectioned();
  const z = m.roof.sections![1].eaveZ;
  const x0 = shed.x0;
  const x1 = shed.x1;
  // The mono-pitch as a plain plane, stopping short of the south columns.
  const end = shed.y1 - 1.2;
  const pts = [{ x: x0, y: end, z: z }, { x: x1, y: end, z: z }, { x: x1, y: shed.y0, z: z + 0.5 }, { x: x0, y: shed.y0, z: z + 0.5 }];
  const before = tiedRuns(m, m.levels.length - 1).filter((r) => r.h && Math.abs(r.c - end) < 0.1).length;
  m.roof = { ...m.roof, sections: [{ type: 'plane', x0, x1, y0: shed.y0, y1: end, eaveZ: z, pitchDeg: 8, overhang: 0, pts }] };
  assert.equal(before, 0);
  assert.equal(tiedRuns({ ...m }, m.levels.length - 1).filter((r) => r.h && Math.abs(r.c - end) < 0.1).length, 1);
  const slopes = roofSlopes({ ...m });
  assert.equal(slopes.length, 1);
  assert.equal(slopes[0].side, 'south');
});

test('two slopes meeting at a ridge: trusses overhang at the eave only, never past the ridge', () => {
  const { m, shed } = sectioned();
  const { x0, x1, y0, y1 } = shed;
  const z = m.roof.sections![1].eaveZ;
  const ridge = (y0 + y1) / 2;
  const top = z + 0.6;
  const base = { type: 'plane' as const, x0, x1, pitchDeg: 8, overhang: 0 };
  // The north slope runs 1.4 m past its wall; the south one stops 0.3 m past.
  const north = [{ x: x1, y: y0 - 1.4, z }, { x: x0, y: y0 - 1.4, z }, { x: x0, y: ridge, z: top }, { x: x1, y: ridge, z: top }];
  const south = [{ x: x0, y: y1 + 0.3, z }, { x: x1, y: y1 + 0.3, z }, { x: x1, y: ridge, z: top }, { x: x0, y: ridge, z: top }];
  m.roof = { ...m.roof, sections: [{ ...base, y0, y1: ridge, eaveZ: z, pts: north }, { ...base, y0: ridge, y1, eaveZ: z, pts: south }] };
  const f = roofFraming({ ...m })!;
  const half = f.trussCount / 2;
  const ys = (first: boolean) => f.members.filter((q) => q.n && q.n <= half === first).flatMap((q) => [q.a.y, q.b.y]);
  assert.ok(Math.max(...ys(true)) <= ridge + 1e-6, 'north trusses stop at the ridge');
  assert.ok(Math.min(...ys(false)) >= ridge - 1e-6, 'south trusses stop at the ridge');
  assert.ok(Math.min(...ys(true)) < y0 - 1.2 && Math.max(...ys(false)) > y1 + 0.1, 'tails still reach the eaves');
});

test('sectioned gable and hip: each section has its own trusses, numbered straight through', () => {
  const m = buildFromDesign(two, meta);
  const z = m.levels[1].elevation + m.levels[1].floorToFloorHeight;
  const xs = m.levels[1].walls.flatMap((w) => [w.start.x, w.end.x]);
  const ys = m.levels[1].walls.flatMap((w) => [w.start.y, w.end.y]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const mid = y0 + 5;
  m.roof = { ...m.roof, sections: [{ type: 'gable', x0, x1, y0, y1: mid, eaveZ: z, pitchDeg: 20, overhang: 0.3 }, { type: 'hip', x0, x1, y0: mid, y1, eaveZ: z, pitchDeg: 25, overhang: 0.3 }] };
  const r = structuralDesign(m).roof;
  assert.ok(r.parts.every((p) => p.trusses.length >= 2 && p.cpe.ridge));
  assert.deepEqual(r.trusses.map((t) => t.tag), r.trusses.map((_, i) => `T${i + 1}`));
  assert.deepEqual(roofFraming(m)!.marks.map((q) => q.tag), r.trusses.map((t) => t.tag));
  assert.ok(r.parts[0].zone.H !== r.parts[1].zone.H);
});
test('stair handrail stays 0.85 to 1.1 m above the steps all the way up, for every shape and direction', () => {
  for (const shape of ['straight', 'u_shape'] as const)
    for (const direction of ['N', 'S', 'E', 'W'] as const) {
      const u = shape === 'u_shape';
      const st = { id: 's', shape, direction, origin: { x: 1, y: 1 }, width: u ? 2 : 0.9, length: u ? 3.5 : 2.24, risers: 15 } as unknown as Parameters<typeof stairFaces>[0];
      const faces = stairFaces(st, 0, 3, '#fff');
      const treads = faces.filter((f) => f.kind === 'slab' && f.n.z > 0.99);
      const tops = faces.filter((f) => f.kind === 'frame' && f.n.z > 0.3 && Math.max(...f.pts.map((q) => Math.hypot(q.x - f.pts[0].x, q.y - f.pts[0].y))) > 0.1);
      assert.ok(tops.length >= 4, `${shape} ${direction}: rails drawn`);
      let high = 0;
      for (const f of tops) {
        const c = { x: f.pts.reduce((a, q) => a + q.x, 0) / 4, y: f.pts.reduce((a, q) => a + q.y, 0) / 4, z: f.pts.reduce((a, q) => a + q.z, 0) / 4 };
        const under = treads.filter((k) => c.x >= Math.min(...k.pts.map((q) => q.x)) - 1e-6 && c.x <= Math.max(...k.pts.map((q) => q.x)) + 1e-6 && c.y >= Math.min(...k.pts.map((q) => q.y)) - 1e-6 && c.y <= Math.max(...k.pts.map((q) => q.y)) + 1e-6);
        const gap = c.z - Math.max(...under.map((k) => k.pts[0].z));
        assert.ok((gap > 0.4 && gap < 0.66) || (gap > 0.84 && gap < 1.11), `${shape} ${direction}: rail ${gap.toFixed(2)} m above the steps`);
        high = Math.max(high, ...f.pts.map((q) => q.z));
      }
      assert.ok(Math.abs(high - 3.9) < 0.01, `${shape} ${direction}: top rail ends 900 above the floor, got ${high.toFixed(2)}`);
    }
});
test('with an equipment schedule, the single line, circuit rows and load calculation carry the same load', () => {
  const m = buildFromDesign(two, meta);
  const it = (id: string, group: string, lvl: number | null, qty: number, unitWatts: number, diversity: number) => ({ id, item: `${group} ${id}`, group, levelId: lvl === null ? undefined : m.levels[lvl].id, zone: 'Hall', qty, unitWatts, source: 'typical', diversity, hoursPerDay: 5, duty: 1 });
  m.loadSchedule = { items: [it('a', 'Lighting', 0, 30, 18, 1), it('b', 'Fans', 1, 3, 75, 0.9), it('c', 'Kitchen', 0, 2, 2500, 0.8), it('d', 'Kitchen', 0, 1, 1200, 0.5), it('e', 'HVAC', 1, 2, 1500, 1), it('f', 'Pumps', 0, 1, 300, 1), it('g', 'Refrigeration', null, 4, 250, 1), it('h', 'Sockets', 1, 1, 500, 0.3)] } as unknown as typeof m.loadSchedule;
  const lc = computeLoadCalculation(m);
  const r = computeElectricalSLD(m);
  const boards = electricalTree(m, r);
  const total = m.loadSchedule!.items.reduce((t, i) => t + i.qty * i.unitWatts, 0);
  assert.ok(Math.abs(lc.totalConnectedKW * 1000 - total) <= 5);
  assert.equal(boards.reduce((t, b) => t + b.watts, 0), total);
  assert.equal(boards.reduce((t, b) => t + b.circuits.reduce((q, c) => q + c.watts, 0), 0), total);
  assert.equal(r.circuits.filter((c) => c.circuitId !== 'CKT-PV').reduce((t, c) => t + c.loadWatts, 0), total);
  assert.ok(!boards.some((b) => b.circuits.some((c) => c.kind === 'WH')), 'no heater unless listed');
  assert.equal(boards.flatMap((b) => b.circuits).filter((c) => c.kind === 'AC').length, 2);
  // Every circuit's breaker covers its current.
  for (const c of boards.flatMap((b) => b.circuits)) assert.ok(Number(/[BC](\d+)/.exec(c.device)![1]) >= c.watts / (230 * 0.88), c.id);
});
test('taking the water heaters out leaves no hot pipe or feed behind, and cold water still reaches every fitting', () => {
  const l = buildFromDesign(two, meta).levels[0];
  const x = withoutWaterHeaters({ ...l, mepNodes: [...l.mepNodes] });
  assert.ok(l.mepNodes.some((n) => n.kind === 'water_heater'));
  assert.ok(!x.mepNodes.some((n) => n.kind === 'water_heater') && !x.mepCircuits.some((c) => c.system === 'plumbing_hot'));
  const fit = x.mepNodes.filter((n) => ['plumb_wc', 'plumb_basin', 'plumb_shower', 'plumb_sink'].includes(n.kind)).length;
  assert.equal(x.mepCircuits.filter((c) => c.system === 'plumbing_cold').length, fit);
});
test('columns standing free under an upper floor are drawn, and those inside walls are not', () => {
  const m = buildFromDesign(two, meta);
  const g = m.levels[0];
  assert.equal(openFloorColumns({ ...m, levels: [{ ...g, walls: g.walls.map((w) => ({ ...w, height: 1 })) }, ...m.levels.slice(1)] }, 0, '#fff').length > 0, true);
  const r = m.levels[1].rooms[0].polygon;
  const mid = { x: (r[0].x + r[2].x) / 2 + 0.31, y: (r[0].y + r[2].y) / 2 + 0.17 };
  const post = { ...g.columns[0], id: 'free', position: mid, width: 0.3, depth: 0.2 };
  const count = (cols: typeof g.columns) => openFloorColumns({ ...m, levels: [{ ...g, columns: cols }, ...m.levels.slice(1)] }, 0, '#fff').length;
  const inWall = g.walls.find((w) => w.isExterior)!;
  assert.ok(count([post]) >= 4);
  assert.equal(count([{ ...post, position: { x: (inWall.start.x + inWall.end.x) / 2, y: (inWall.start.y + inWall.end.y) / 2 } }]), 0);
  assert.equal(openFloorColumns(m, m.levels.length - 1, '#fff').length, 0);
});
test('glass railings stay glass when redrawn, with posts at no more than 1.2 m', () => {
  const m = buildFromDesign(two, meta);
  const l = m.levels[1];
  const room = { id: 'bal', name: 'Balcony', category: 'balcony' as const, finish: 'porcelain' as const, polygon: [{ x: 50, y: 50 }, { x: 55, y: 50 }, { x: 55, y: 52 }, { x: 50, y: 52 }] } as (typeof l.rooms)[number];
  const bare = { ...l, rooms: [room], walls: [], openings: [], furniture: [] };
  const steel = withRailings(bare);
  const glass = withRailings(bare, true);
  assert.ok(steel.furniture.length === 4 && steel.furniture.every((f) => f.type === 'fence_railing'));
  assert.ok(withRailings(glass).furniture.length === 4 && withRailings(glass).furniture.every((f) => f.type === 'fence_glass'));
  const guard = checkProject({ ...m, levels: [m.levels[0], glass] }).find((c) => c.group === 'Safety' && /balconies/.test(c.item))!;
  assert.equal(guard.status, 'pass', guard.actual);
  const panes = balconyRailingFaces(glass).filter((f) => f.kind === 'glass');
  assert.equal(balconyRailingFaces(steel).filter((f) => f.kind === 'glass').length, 0);
  assert.ok(panes.length > 0);
  for (const f of panes) assert.ok(Math.max(...f.pts.map((p) => p.x)) - Math.min(...f.pts.map((p) => p.x)) <= 1.2 && Math.max(...f.pts.map((p) => p.y)) - Math.min(...f.pts.map((p) => p.y)) <= 1.2);
});
test('a mono-pitch roof over an open top floor stands on drawn posts and beams, and on none inside walls', () => {
  const { m } = sectioned();
  const top = m.levels.length - 1;
  const box = roofParts(m)[1];
  assert.equal(box.section.type, 'shed');
  const only = { ...m, roof: { ...m.roof, sections: [box.section] } };
  const head = m.levels[top].elevation + m.levels[top].floorToFloorHeight;
  const open = openRoofFrame({ ...only, levels: only.levels.map((l, i) => (i === top ? { ...l, walls: l.walls.map((w) => ({ ...w, height: 1 })) } : l)) }, '#fff');
  assert.ok(open.length > 0);
  assert.ok(Math.abs(Math.max(...open.flatMap((f) => f.pts.map((p) => p.z))) - head) < 1e-6);
  assert.ok(openRoofFrame(only, '#fff').length < open.length);
});
test('a bathroom without a window complies once it has an extract fan', () => {
  const { m } = sectioned();
  const l = m.levels[0];
  const bath = { ...l.rooms[0], id: 'inner_bath', name: 'Inner bath', category: 'bathroom' as const, polygon: [{ x: 90, y: 0 }, { x: 92, y: 0 }, { x: 92, y: 2 }, { x: 90, y: 2 }] };
  const air = (mepNodes: typeof l.mepNodes) => checkProject({ ...m, levels: [{ ...l, rooms: [...l.rooms, bath], mepNodes }, ...m.levels.slice(1)] }).find((c) => c.item === 'Inner bath' && c.group === 'Light & air')!.status;
  assert.equal(air([]), 'review');
  assert.equal(air([{ id: 'ef', kind: 'ac_split', system: 'electrical', label: 'EF', position: { x: 91, y: 1 }, roomId: 'inner_bath' } as (typeof l.mepNodes)[number]]), 'pass');
});
test('a cable between two buildings goes underground across the open ground, and stays up inside them', () => {
  const room = (id: string, x: number) => ({ id, name: id, category: 'living', polygon: [{ x, y: 0 }, { x: x + 4, y: 0 }, { x: x + 4, y: 4 }, { x, y: 4 }] });
  const { m } = sectioned();
  const lvl = { ...m.levels[0], elevation: 0, rooms: [room('a', 0), room('b', 10)] } as (typeof m.levels)[number];
  const run = trunkRun(lvl, [{ x: 1, y: 2 }, { x: 13, y: 2 }], 2.8);
  assert.deepEqual([run[0].y, run.at(-1)!.y], [2.8, 2.8]);
  const low = run.filter((p) => p.y < 0);
  assert.ok(low.length >= 2 && low.every((p) => p.x > 4 && p.x < 10), JSON.stringify(run));
  assert.ok(trunkRun(lvl, [{ x: 1, y: 1 }, { x: 3, y: 3 }], 2.8).every((p) => p.y === 2.8));
});
test('strings of different lengths keep to their own panels, and the longest sets the voltage', () => {
  const s = { panelCount: 36, strings: 3, stringSizes: [11, 10, 15] };
  assert.deepEqual(stringSizes(s), [11, 10, 15]);
  assert.deepEqual([0, 10, 11, 20, 21, 35].map((i) => stringAt(stringSizes(s), i)), [0, 0, 1, 1, 2, 2]);
  assert.equal(stringsText(stringSizes(s)), '11 + 10 + 15');
  assert.deepEqual(stringSizes({ ...s, panelCount: 24 }), [8, 8, 8]);
  assert.deepEqual(stringSizes({ panelCount: 13, strings: 2 }), [7, 6]);
  const { m } = sectioned();
  const r = computeElectricalSLD({ ...m, solar: { ...DEFAULT_SOLAR_CONFIG, enabled: true, ...s } }).solarPV;
  assert.deepEqual([r.stringsCount, r.panelsPerString, r.stringsText], [3, 15, '11 + 10 + 15']);
});
test('a large solar inverter gets a cable, breaker and main supply that carry its output', () => {
  const { m } = sectioned();
  const pv = (inverterKW: number) => ({ ...m, solar: { ...DEFAULT_SOLAR_CONFIG, enabled: true, inverterKW, batteryKWh: 0 } });
  assert.equal(inverterSpec(6, 0, false).acCableMm, 6);
  assert.match(inverterSpec(6, 0, false).acSpec, /^RCBO B40/);
  assert.deepEqual([inverterSpec(50, 0, true).breakerA, inverterSpec(50, 0, true).acCableMm], [100, 25]);
  assert.match(inverterSpec(50, 0, true).acSpec, /^MCCB 100A 4P/);
  assert.ok(computeLoadCalculation(pv(50)).recommendedBreakerA >= inverterSpec(50, 0, computeLoadCalculation(pv(50)).isThreePhase).breakerA);
});
test('flat roof: parapet walls round a sunk slab, and a roof over a lower wing no floor stands on', () => {
  const { m } = sectioned();
  const flat = { ...m, roof: { ...m.roof, type: 'flat' as const, deck: false, parapetHeight: 0.7, sections: undefined } };
  const top = flat.levels[flat.levels.length - 1];
  const soffit = top.elevation + Math.max(...top.walls.map((w) => w.height));
  const up = buildFrame(flat).faces.filter((f) => f.kind === 'fascia' && f.n.z > 0.9);
  const at = (z: number) => up.some((f) => Math.abs(f.pts[0].z - z) < 0.01);
  assert.ok(at(soffit + 0.2) && at(soffit + 0.9));
  // A single room standing apart on the ground floor gets its own roof at its own height.
  const g = flat.levels[0];
  const x = Math.max(...g.rooms.flatMap((r) => r.polygon.map((p) => p.x))) + 5;
  const wing = { ...g.rooms[0], id: 'wing', category: 'dining' as const, polygon: [{ x, y: 0 }, { x: x + 4, y: 0 }, { x: x + 4, y: 6 }, { x, y: 6 }] };
  const low = lowerFlatRoofs({ ...flat, levels: [{ ...g, rooms: [...g.rooms, wing] }, ...flat.levels.slice(1)] });
  assert.ok(low.some((q) => q.level === 0 && q.outline.some((p) => p[0].some(([px]) => px > x + 3.9))));
});
test('a roof section can stop at the wall on one side and run past it on the others', () => {
  const m = buildFromDesign(two, meta);
  const top = m.levels[m.levels.length - 1];
  const section = { type: 'shed' as const, x0: 0, y0: 0, x1: 6, y1: 8, eaveZ: top.elevation + top.floorToFloorHeight, pitchDeg: 10, overhang: 0.6, overhangSides: { N: 0 }, slopeTo: 'W' as const };
  const x = { ...m, roof: { ...m.roof, sections: [section] } };
  const e = roofParts(x)[0].eave;
  assert.deepEqual([e.x0, e.x1, e.y0, e.y1], [-0.6, 6.6, 0, 8.6]);
  const pts = buildFrame(x).roofPlanes[0].pts;
  assert.deepEqual([Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y))], [0, 8.6]);
});
for (const [k, f] of Object.entries({ createMaldivesTropicalVilla, createModernCourtyardHouse, createTwoStoryVilla, createCompactEcoBungalow })) test(`${k} runs`, () => { const m = f(); const c = checkProject(m); console.log('   ', summariseChecks(c)); });
console.log(`\n${n} passed`);
