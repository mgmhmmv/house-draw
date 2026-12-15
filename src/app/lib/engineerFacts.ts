/**
 * What the structural engineer reads: the BS 8110 design the engine works out for a proposed
 * layout (beams, slabs, columns, footings, issues), in short lines. The engineer agent argues
 * from these numbers only; it never sizes anything itself.
 */
import type { BuildingProject } from '../../model/types';
import { structuralDesign } from '../../engine/structure';
import { checkProject } from '../../engine/compliance';

const f2 = (n: number) => n.toFixed(2);

export function engineerFacts(model: BuildingProject): string {
  const s = structuralDesign(model);
  const lines: string[] = [];
  const levels = model.levels.filter((l) => !l.decorative);
  const lv0 = levels[0];
  lines.push(`Concrete C25, fy 460, BS 8110-1:1997. Residential imposed 1.5 kPa; total characteristic load on the frame G ${Math.round(s.applied.G)} kN, Q ${Math.round(s.applied.Q)} kN. Floor to floor ${lv0 ? f2(lv0.floorToFloorHeight) : '3.05'} m, slab ${lv0 ? Math.round(lv0.slabThickness * 1000) : 150} mm, door heads 2.10 m.`);
  lines.push(`Ground: bearing ${Math.round(s.bearing)} kPa (${s.bearingSource}), founding depth ${f2(s.depth)} m, groundwater ${f2(s.groundwater)} m. ${s.raft ? 'Raft foundation.' : `${s.footings.length} pad footings.`}`);

  s.beams.forEach((row, i) => {
    if (!row.length) return;
    const name = levels[i]?.name ?? `Level ${i}`;
    const longest = [...row].sort((a, b) => b.span - a.span).slice(0, 4);
    const deep = row.filter((b) => b.depth >= 600);
    const bad = row.filter((b) => !b.ok);
    lines.push(`${name} beams (${row.length}): longest spans ${longest.map((b) => `${b.mark} ${f2(b.span)} m → ${b.width}×${b.depth}`).join('; ')}.`);
    if (deep.length) lines.push(`  Deep beams (≥ 600, soffit ${f2((lv0?.floorToFloorHeight ?? 3.05) - deep[0].depth / 1000)} m or lower): ${deep.map((b) => `${b.mark} ${f2(b.span)} m ${b.width}×${b.depth}`).join('; ')}.`);
    if (bad.length) lines.push(`  FAIL: ${bad.map((b) => `${b.mark} ${f2(b.span)} m ${b.note}`).join('; ')}.`);
  });
  s.slabs.forEach((row, i) => {
    const big = row.filter((p) => !p.ok || p.h > 150 || Math.min(p.lx, p.ly) > 4.5);
    if (big.length) lines.push(`${levels[i]?.name ?? `Level ${i}`} slabs needing attention: ${big.map((p) => `${p.room} ${f2(p.lx)}×${f2(p.ly)} m ${p.h} mm${p.ok ? '' : ' FAIL'}`).join('; ')}.`);
  });
  const worst = [...s.columns].sort((a, b) => b.use - a.use).slice(0, 3);
  if (worst.length) lines.push(`Columns (${s.columns.length}): highest use ${worst.map((c) => `${c.label} ${c.width}×${c.depth} ${Math.round(c.use * 100)}%${c.ok ? '' : ' FAIL'}`).join('; ')}.`);
  const badCols = s.columns.filter((c) => !c.ok || c.width !== c.modelWidth || c.depth !== c.modelDepth);
  if (badCols.length) lines.push(`  Columns resized or failing: ${badCols.slice(0, 6).map((c) => `${c.label} needs ${c.width}×${c.depth}`).join('; ')}.`);
  const badFoot = s.footings.filter((f) => !f.ok || f.eccentric);
  if (badFoot.length) lines.push(`Footings to look at: ${badFoot.slice(0, 6).map((f) => `${f.mark} under ${f.columns.join('+')} ${f2(f.w)}×${f2(f.d)} m${f.eccentric ? ' eccentric (on the boundary)' : ''}${f.ok ? '' : ' FAIL'}`).join('; ')}${badFoot.some((f) => f.eccentric) ? '. Pads crossing the plot line need eccentric pads with strap beams to the next pad inward' : ''}.`);
  for (const i of s.issues.filter((x) => !/crosses the plot boundary/.test(x.text)).slice(0, 8)) lines.push(`Engine ${i.severity.toUpperCase()}: ${i.text} (${i.ref})`);
  const checks = checkProject(model).filter((c) => c.status !== 'pass' && ['Structure', 'Stairs', 'Rooms', 'Light & air'].includes(c.group) && !/crosses the plot boundary/.test(c.actual));
  for (const c of checks.slice(0, 10)) lines.push(`Check ${c.status.toUpperCase()} [${c.group}] ${c.item}: needs ${c.requirement}; has ${c.actual} (${c.ref})`);
  return lines.join('\n').slice(0, 6000);
}
