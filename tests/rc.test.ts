/** The RC engine against an engineer's published calculations (TCC RCC53 sheets, BS 8110, unbraced columns). */
import assert from 'node:assert/strict';
import { asFor, checkColumn, momentCapacity, type ColumnCase, type ColumnSection } from '../src/engine/rc';

type Ref = { name: string; b: number; h: number; lo: number; perB: number; perH: number; rows: [string, number, number, number, number][] };
// name, N, Mx (about X: bends the h side), My (bends the b side), design moment M', bar picked
const C1: Ref = { name: 'C1 G-2', b: 250, h: 550, lo: 4.2, perB: 2, perH: 5, rows: [['axial', 1768, 7.3, 10, 45.4], ['My', 1746, 3, 21, 69.9], ['Mx', 1496, 18, 3, 39.7]] };
const C1b: Ref = { name: 'C1 3-5', b: 200, h: 550, lo: 2.5, perB: 2, perH: 5, rows: [['axial', 1279, 11, 31, 51.7], ['My', 1264, 8, 32, 52.4], ['Mx', 850, 21, 10, 30.0]] };
const C1c: Ref = { name: 'C1 6-9', b: 200, h: 450, lo: 2.5, perB: 2, perH: 4, rows: [['axial', 754, 16, 26, 44.9], ['My', 741, 15, 27, 45.7], ['Mx', 153, 32, 15, 29.9]] };
const picked: Record<string, number[]> = { 'C1 G-2': [16, 20, 12], 'C1 3-5': [20, 20, 12], 'C1 6-9': [20, 20, 12] };
let n = 0;
for (const r of [C1, C1b, C1c])
  r.rows.forEach(([name, N, Mx, My, M], i) => {
    const dia = picked[r.name][i];
    const s: ColumnSection = { bx: r.b, by: r.h, n: 2 * r.perH, dia };
    const c: ColumnCase = { name, N, Mx: My, My: Mx };
    const res = checkColumn(s, r.lo, [c]);
    assert.ok(Math.abs(res.govern.M - M) < Math.max(1.6, M * 0.045), `${r.name} ${name}: M' ${res.govern.M.toFixed(1)} vs ${M}`);
    // Their bar works; the next size down does not (within 3%).
    assert.ok(res.use <= 1.03, `${r.name} ${name} T${dia}: ${res.use.toFixed(2)}`);
    const down = { 20: 16, 16: 12, 12: 0 }[dia as 20 | 16 | 12];
    if (down) assert.ok(checkColumn({ ...s, dia: down }, r.lo, [c]).use > 0.97, `${r.name} ${name} T${down} should not pass easily: ${checkColumn({ ...s, dia: down }, r.lo, [c]).use.toFixed(2)}`);
    n++;
  });
// Beam B1 span: M 108 kNm on 250 × 530, d 456.5 → 658.8 mm² (p.21); FB1: 3700 kNm on 1000 × 1169.8, fcu 30 → 8909 (p.31).
assert.ok(Math.abs(asFor(108, 250, 456.5).As - 658.8) < 4, `${asFor(108, 250, 456.5).As}`);
assert.ok(Math.abs(asFor(3700, 1000, 1169.78, 30).As - 8909) < 30, `${asFor(3700, 1000, 1169.78, 30).As}`);
assert.ok(momentCapacity({ bx: 200, by: 400, n: 6, dia: 16 }, 'y', 0) > momentCapacity({ bx: 200, by: 400, n: 6, dia: 16 }, 'x', 0));
console.log(`${n + 3} passed (rc, against Kafamaage calculations)`);
