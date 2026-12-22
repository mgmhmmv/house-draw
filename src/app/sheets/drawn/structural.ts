/**
 * Structural drawings on A3, from the structural design: foundation and ground-beam plan, a
 * framing plan for every floor, the roof load plan, schedules, typical details and design basis.
 */
import { getRoofStructure, ROOF_STRUCTURE_META, type BuildingProject } from '../../../model/types';
import { clipToBox, partOver } from '../../../engine/roofParts';
import { MAT, structuralDesign, type BeamSpan, type RoofPartLoads, type StructuralDesign } from '../../../engine/structure';
import { CPI } from '../../../engine/climate';
import { ventilationSchedule, type VentRow } from '../../../engine/compliance';
import { rainwaterDesign } from '../../../engine/rainwater';
import { DRAWING_AREA, placeDrawing, SCALES, type LegendEntry } from '../../../export/sheet';
import { CIRC, dataBox, INK, INK2, INK3, L, PL, RECT, T, table, TW } from './svg';
import type { DrawnPage } from './electrical';
import { areaAt, enlarge, largest, steps } from './fill';

const A = DRAWING_AREA;
const mm = (m: number) => Math.round(m * 1000).toLocaleString('en-US').replace(/,/g, ' ');
const floorName = (s: string) => s.replace(/\s*\(.*\)/, '');
const PRELIM = 'Preliminary structural design for approval and pricing. To be checked and signed by a registered structural engineer before construction.';

/** How far the drawing reaches beyond the outer grid lines (metres), so dimensions stay clear of the pads. */
interface Reach {
  l: number;
  t: number;
  r: number;
  b: number;
}
interface Map2 {
  X: (x: number) => number;
  Y: (y: number) => number;
  m: number;
  scale: number;
}
/** Place the building plan (with room for grid bubbles and dimensions) on the sheet. */
function place(model: BuildingProject, reach: Reach = { l: 0, t: 0, r: 0, b: 0 }): Map2 {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const l of model.levels) {
    for (const w of l.walls) xs.push(w.start.x, w.end.x), ys.push(w.start.y, w.end.y);
    for (const r of l.rooms) for (const p of r.polygon) xs.push(p.x), ys.push(p.y);
  }
  for (const a of model.grid.xAxes) xs.push(a.coord);
  for (const a of model.grid.yAxes) ys.push(a.coord);
  // Bubbles and dimensions take fixed paper space; try scales until it all fits.
  for (const s of SCALES.filter((x) => x >= 40 && x <= 250)) {
    const k = s / 1000;
    const e = { minX: Math.min(...xs) - reach.l - 26 * k, maxX: Math.max(...xs) + reach.r + 11 * k, minY: Math.min(...ys) - reach.t - 26 * k, maxY: Math.max(...ys) + reach.b + 24 * k };
    const p = placeDrawing(e, s);
    if (p.scale === s) return { X: (x) => p.x0 + x * p.m, Y: (y) => p.y0 + y * p.m, m: p.m, scale: p.scale };
  }
  const e = { minX: Math.min(...xs) - 8, maxX: Math.max(...xs) + 3, minY: Math.min(...ys) - 8, maxY: Math.max(...ys) + 6 };
  const p = placeDrawing(e, 250);
  return { X: (x) => p.x0 + x * p.m, Y: (y) => p.y0 + y * p.m, m: p.m, scale: p.scale };
}

function gridLines(model: BuildingProject, M: Map2, reach: Reach = { l: 0, t: 0, r: 0, b: 0 }): string {
  const { xAxes, yAxes } = model.grid;
  if (!xAxes.length || !yAxes.length) return '';
  const p: string[] = [];
  const x0 = Math.min(...xAxes.map((a) => a.coord));
  const x1 = Math.max(...xAxes.map((a) => a.coord));
  const y0 = Math.min(...yAxes.map((a) => a.coord));
  const y1 = Math.max(...yAxes.map((a) => a.coord));
  const top = M.Y(y0 - reach.t) - 14;
  const left = M.X(x0 - reach.l) - 14;
  // Bubbles too close to their neighbour step outwards.
  let last = -Infinity;
  let step = 0;
  for (const a of xAxes) {
    const x = M.X(a.coord);
    step = x - last < 6.4 ? 1 - step : 0;
    last = x;
    const by = top - step * 6;
    p.push(L(x, by + 2.8, x, M.Y(y1 + reach.b) + 4, INK3, 0.13, '3 0.9 0.6 0.9') + CIRC(x, by, 2.8, { sw: 0.28 }) + T(x, by + 0.9, a.label, 2.4, { w: 700, a: 'middle' }));
  }
  last = -Infinity;
  step = 0;
  for (const a of yAxes) {
    const y = M.Y(a.coord);
    step = y - last < 6.4 ? 1 - step : 0;
    last = y;
    const bx = left - step * 6;
    p.push(L(bx + 2.8, y, M.X(x1 + reach.r) + 4, y, INK3, 0.13, '3 0.9 0.6 0.9') + CIRC(bx, y, 2.8, { sw: 0.28 }) + T(bx, y + 0.9, a.label, 2.4, { w: 700, a: 'middle' }));
  }
  // Dimensions between grid lines, and overall.
  const dimH = (a: number, b: number, y: number) => L(a, y, b, y, INK2, 0.13) + L(a - 0.7, y + 0.7, a + 0.7, y - 0.7, INK, 0.28) + L(b - 0.7, y + 0.7, b + 0.7, y - 0.7, INK, 0.28);
  const dimV = (a: number, b: number, x: number) => L(x, a, x, b, INK2, 0.13) + L(x - 0.7, a + 0.7, x + 0.7, a - 0.7, INK, 0.28) + L(x - 0.7, b + 0.7, x + 0.7, b - 0.7, INK, 0.28);
  const dy = M.Y(y0 - reach.t) - 7;
  for (let i = 1; i < xAxes.length; i++) {
    const a = M.X(xAxes[i - 1].coord);
    const b = M.X(xAxes[i].coord);
    p.push(dimH(a, b, dy) + T((a + b) / 2, dy - 0.8, mm(xAxes[i].coord - xAxes[i - 1].coord), b - a < 9 ? 1.45 : 1.9, { a: 'middle' }));
  }
  const dx = M.X(x0 - reach.l) - 7;
  for (let i = 1; i < yAxes.length; i++) {
    const a = M.Y(yAxes[i - 1].coord);
    const b = M.Y(yAxes[i].coord);
    p.push(dimV(a, b, dx) + T(dx - 0.8, (a + b) / 2, mm(yAxes[i].coord - yAxes[i - 1].coord), b - a < 9 ? 1.45 : 1.9, { a: 'middle', rot: -90 }));
  }
  const by = M.Y(y1 + reach.b) + 8;
  p.push(dimH(M.X(x0), M.X(x1), by) + T((M.X(x0) + M.X(x1)) / 2, by - 0.8, mm(x1 - x0), 2.0, { a: 'middle', w: 600 }));
  const bx = M.X(x1 + reach.r) + 7;
  p.push(dimV(M.Y(y0), M.Y(y1), bx) + T(bx - 0.8, (M.Y(y0) + M.Y(y1)) / 2, mm(y1 - y0), 2.0, { a: 'middle', w: 600, rot: -90 }));
  return p.join('');
}

function walls(model: BuildingProject, level: number, M: Map2, c = '#D9D6CF'): string {
  return model.levels[level].walls.map((w) => `<line x1="${M.X(w.start.x).toFixed(2)}" y1="${M.Y(w.start.y).toFixed(2)}" x2="${M.X(w.end.x).toFixed(2)}" y2="${M.Y(w.end.y).toFixed(2)}" stroke="${c}" stroke-width="${(w.thickness * M.m).toFixed(2)}" stroke-linecap="square"/>`).join('');
}

/** A beam as two lines, with its mark beside it. */
function beam(b: BeamSpan, M: Map2, o: { dash?: string; label?: boolean; flip?: boolean } = {}): string {
  const w = (b.width * M.m) / 2;
  const x1 = M.X(b.a.x);
  const y1 = M.Y(b.a.y);
  const x2 = M.X(b.b.x);
  const y2 = M.Y(b.b.y);
  const p = [b.h ? L(x1, y1 - w, x2, y2 - w, INK, 0.28, o.dash) + L(x1, y1 + w, x2, y2 + w, INK, 0.28, o.dash) : L(x1 - w, y1, x2 - w, y2, INK, 0.28, o.dash) + L(x1 + w, y1, x2 + w, y2, INK, 0.28, o.dash)];
  const len = b.span * M.m;
  if (o.label !== false && len > 7) {
    const txt = `${b.type}`;
    const sub = `${Math.round(b.width * 1000)}×${Math.round(b.depth * 1000)}`;
    const full = len > 24 ? `${txt} ${sub}` : txt;
    const halo = (x: number, y: number, rot?: number) => `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-size="1.75" font-weight="700" fill="${INK}" text-anchor="middle" stroke="#fff" stroke-width="0.7" style="paint-order:stroke"${rot ? ` transform="rotate(${rot} ${x.toFixed(2)} ${y.toFixed(2)})"` : ''}>${full}</text>`;
    if (b.h) p.push(halo((x1 + x2) / 2, y1 - w - 0.8));
    else p.push(halo(x1 - w - 0.8, (y1 + y2) / 2, -90));
  }
  return p.join('');
}

function columnsAt(d: StructuralDesign, level: number, M: Map2, label = true): string {
  return d.columns
    .filter((c) => c.level === level)
    .map((c) => {
      const w = c.modelWidth * M.m;
      const h = c.modelDepth * M.m;
      const x = M.X(c.position.x);
      const y = M.Y(c.position.y);
      return RECT(x - w / 2, y - h / 2, w, h, { fill: INK, sw: 0.2 }) + (label ? `<text x="${(x + w / 2 + 0.7).toFixed(2)}" y="${(y - h / 2 - 0.6).toFixed(2)}" font-size="1.7" font-weight="700" fill="${INK}" stroke="#fff" stroke-width="0.7" style="paint-order:stroke">${c.label}</text>` : '');
    })
    .join('');
}

/* ── Foundation plan ───────────────────────────────────────────────── */

function raftPage(model: BuildingProject, d: StructuralDesign): DrawnPage {
  const r = d.raft!;
  const legend: LegendEntry[] = [
    { sym: 'conc', label: `Raft slab, ${mm(r.thickness)} thick` },
    { sym: 'line', color: INK, weight: 0.3, label: 'Foundation beam (FB), width × depth, see sections' },
    { sym: 'column', tag: 'C1', label: 'RC column with its mark' },
    { sym: 'bubble', tag: 'A', label: 'Structural grid line' },
    { sym: 'dim', label: 'Dimension in millimetres' },
  ];
  const reach: Reach = { l: 0.35, r: 0.35, t: 0.35, b: 0.35 };
  const M = place(model, reach);
  const p: string[] = [];
  const b = r.box;
  p.push(`<rect x="${M.X(b.x0).toFixed(2)}" y="${M.Y(b.y0).toFixed(2)}" width="${((b.x1 - b.x0) * M.m).toFixed(2)}" height="${((b.y1 - b.y0) * M.m).toFixed(2)}" fill="#E7E3DA" fill-opacity="0.6" stroke="${INK}" stroke-width="0.45"/>`);
  for (let t = b.x0 - (b.y1 - b.y0); t < b.x1; t += 0.45) {
    // 45° hatch, clipped to the raft.
    const x0 = Math.max(b.x0, t);
    const x1 = Math.min(b.x1, t + (b.y1 - b.y0));
    if (x1 > x0) p.push(L(M.X(x0), M.Y(b.y1 - (x0 - t)), M.X(x1), M.Y(b.y1 - (x1 - t)), '#B9B4A8', 0.1));
  }
  for (const f of r.beams) {
    const w = (f.width * M.m) / 2;
    p.push(f.h ? RECT(M.X(f.a.x), M.Y(f.a.y) - w, f.span * M.m, 2 * w, { fill: '#fff', sw: 0 }) : RECT(M.X(f.a.x) - w, M.Y(f.a.y), 2 * w, f.span * M.m, { fill: '#fff', sw: 0 }));
  }
  p.push(r.beams.map((f) => beam(f, M)).join('') + gridLines(model, M, reach) + columnsAt(d, 0, M));
  return {
    title: 'Foundation plan',
    body: p.join('') + note(M, [`Raft ${mm(r.thickness)} thick: ${r.bottom} bottom and ${r.top} top, both ways. Formation ${d.depth.toFixed(2)} m below natural ground, on 50 mm lean concrete.`, `Pressure on the ground ${r.bearing.toFixed(0)} kN/m² (allowable ${d.bearing}). Waterproofing to all concrete below ground.`, PRELIM]),
    legend,
    scale: M.scale,
    north: true,
  };
}

function foundationPage(model: BuildingProject, d: StructuralDesign): DrawnPage {
  if (d.raft) return raftPage(model, d);
  const legend: LegendEntry[] = [
    { sym: 'footing', label: 'Reinforced concrete pad footing with its mark and size' },
    { sym: 'column', tag: 'C1', label: 'RC column with its mark' },
    { sym: 'line', color: INK, weight: 0.3, label: 'Ground beam (GB), see beam schedule' },
    { sym: 'bubble', tag: 'A', label: 'Structural grid line' },
    { sym: 'text', tag: 'T12@150', label: 'High-yield bar, 12 mm, at 150 mm centres (B500B)' },
    { sym: 'dim', label: 'Dimension in millimetres' },
  ];
  const gx = model.grid.xAxes.map((a) => a.coord);
  const gy = model.grid.yAxes.map((a) => a.coord);
  const far = (f: (x: (typeof d.footings)[number]) => number) => Math.max(0, ...d.footings.map(f)) + 0.1;
  const reach: Reach = gx.length && gy.length ? { l: far((f) => Math.min(...gx) - (f.center.x - f.w / 2)), r: far((f) => f.center.x + f.w / 2 - Math.max(...gx)), t: far((f) => Math.min(...gy) - (f.center.y - f.d / 2)), b: far((f) => f.center.y + f.d / 2 - Math.max(...gy)) } : { l: 0, t: 0, r: 0, b: 0 };
  const M = place(model, reach);
  const p: string[] = [];
  const plot = model.site?.plot;
  // The plot line only where it fits on the sheet.
  if (plot && M.X(plot.x) > A.x && M.X(plot.x + plot.w) < A.x + A.w && M.Y(plot.y) > A.y && M.Y(plot.y + plot.d) < A.y + A.h) p.push(RECT(M.X(plot.x), M.Y(plot.y), plot.w * M.m, plot.d * M.m, { fill: 'none', stroke: INK3, sw: 0.2, dash: '5 1.2 1 1.2' }));
  p.push(walls(model, 0, M, '#EFEDE8'));
  p.push(d.groundBeams.map((b) => beam(b, M)).join(''));
  for (const f of d.footings) {
    const x = M.X(f.center.x - f.w / 2);
    const y = M.Y(f.center.y - f.d / 2);
    const w = f.w * M.m;
    const h = f.d * M.m;
    p.push(RECT(x - 0.75 * (M.m / 10), y - 0.75 * (M.m / 10), w + 1.5 * (M.m / 10), h + 1.5 * (M.m / 10), { fill: 'none', stroke: INK3, sw: 0.12, dash: '0.8 0.6' }));
    p.push(`<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="#E7E3DA" fill-opacity="0.55" stroke="${f.ok ? INK : '#B42318'}" stroke-width="0.4"/>`);
  }
  p.push(gridLines(model, M, reach));
  p.push(columnsAt(d, 0, M));
  for (const f of d.footings) {
    const x = M.X(f.center.x);
    const y = M.Y(f.center.y + f.d / 2);
    const halo = (s: string, yy: number, size: number, w: number) => `<text x="${x.toFixed(2)}" y="${yy.toFixed(2)}" font-size="${size}" font-weight="${w}" fill="${INK}" text-anchor="middle" stroke="#fff" stroke-width="0.7" style="paint-order:stroke">${s}</text>`;
    p.push(halo(f.type, y - 2.9, 2.0, 700) + halo(`${mm(f.w)}×${mm(f.d)}×${mm(f.t)}`, y - 0.8, Math.min(1.5, (f.w * M.m) / 9), 500));
  }
  return { title: 'Foundation plan', body: p.join('') + note(M, [`Formation ${d.depth.toFixed(2)} m below natural ground, on 75 mm lean concrete. Allowable bearing ${d.bearing} kN/m².`, 'Pads centred on columns unless dimensioned. Ground beams top at floor slab underside, tied into every column.', PRELIM]), legend, scale: M.scale, north: true };
}
/** Notes in the bottom-left corner of the drawing area. */
function note(_M: Map2, lines: string[]): string {
  let y = A.y + A.h - 1;
  const out: string[] = [];
  for (const ln of [...lines].reverse()) {
    const t = TW(0, 0, ln, 1.75, 150, {}, 3);
    y -= t.h;
    out.push(TW(A.x, y + 1.75, ln, 1.75, 150, { c: INK2 }, 3).svg);
    y -= 0.8;
  }
  return out.join('');
}

/* ── Framing plans ─────────────────────────────────────────────────── */

/** Column marks grouped: the same sizes and bars on every floor make one type. */
export function columnTypes(d: StructuralDesign): { type: string; labels: string[]; lifts: { level: number; w: number; dd: number; bars: string; links: string }[] }[] {
  const byCol = new Map<string, { level: number; w: number; dd: number; bars: string; links: string }[]>();
  for (const c of d.columns) {
    const w = Math.max(c.width, c.modelWidth);
    const dd = Math.max(c.depth, c.modelDepth);
    byCol.set(c.label, [...(byCol.get(c.label) ?? []), { level: c.level, w: Math.min(w, dd), dd: Math.max(w, dd), bars: c.bars, links: c.links }]);
  }
  const types = new Map<string, { labels: string[]; lifts: { level: number; w: number; dd: number; bars: string; links: string }[] }>();
  for (const [label, lifts] of byCol) {
    const k = JSON.stringify(lifts);
    const t = types.get(k) ?? { labels: [], lifts };
    t.labels.push(label);
    types.set(k, t);
  }
  const sorted = [...types.values()].sort((a, b) => b.lifts[0].dd * b.lifts[0].w - a.lifts[0].dd * a.lifts[0].w || b.lifts.length - a.lifts.length);
  return sorted.map((t, i) => ({ type: `CT${i + 1}`, ...t }));
}

function columnPage(model: BuildingProject, d: StructuralDesign, levels: number[]): DrawnPage {
  const i = levels[0];
  const types = columnTypes(d);
  const typeOf = new Map(types.flatMap((t) => t.labels.map((l) => [l, t.type] as [string, string])));
  const legend: LegendEntry[] = [
    { sym: 'column', tag: 'C1', label: 'RC column: mark, type (CT) and size; sections on the column sheet' },
    { sym: 'wallGrey', label: 'Walls on this floor' },
    { sym: 'bubble', tag: 'A', label: 'Structural grid line' },
    { sym: 'dim', label: 'Dimension in millimetres' },
  ];
  const reach: Reach = { l: 0.3, r: 1.1, t: 0.6, b: 0.4 };
  const M = place(model, reach);
  const p: string[] = [walls(model, i, M, '#F1EFEA'), gridLines(model, M, reach), columnsAt(d, i, M, false)];
  for (const c of d.columns.filter((x) => x.level === i)) {
    const w = Math.max(c.width, c.modelWidth);
    const h = Math.max(c.depth, c.modelDepth);
    const x = M.X(c.position.x + w / 2) + 0.8;
    const y = M.Y(c.position.y - h / 2) - 0.8;
    const halo = (t: string, yy: number, size: number, wt: number) => `<text x="${x.toFixed(2)}" y="${yy.toFixed(2)}" font-size="${size}" font-weight="${wt}" fill="${INK}" stroke="#fff" stroke-width="0.7" style="paint-order:stroke">${t}</text>`;
    p.push(halo(`${c.label} · ${typeOf.get(c.label) ?? ''}`, y - 1.9, 1.8, 700) + halo(`${mm(Math.min(w, h))}×${mm(Math.max(w, h))}`, y, 1.5, 500));
    // Size beside the blade from the grid line it stands on.
    const gx = model.grid.xAxes.map((a) => a.coord).sort((a, b) => Math.abs(a - c.position.x) - Math.abs(b - c.position.x))[0];
    const gy = model.grid.yAxes.map((a) => a.coord).sort((a, b) => Math.abs(a - c.position.y) - Math.abs(b - c.position.y))[0];
    const ox = Math.round((c.position.x - (gx ?? c.position.x)) * 1000);
    const oy = Math.round((c.position.y - (gy ?? c.position.y)) * 1000);
    if (ox || oy) p.push(halo(`${ox ? `${ox > 0 ? '+' : ''}${ox} E` : ''}${ox && oy ? ' ' : ''}${oy ? `${oy > 0 ? '+' : ''}${oy} S` : ''}`, M.Y(c.position.y + h / 2) + 2, 1.25, 400));
  }
  const name = levels.length > 1 ? `${floorName(model.levels[levels[0]].name)} to ${floorName(model.levels[levels[levels.length - 1]].name)}` : floorName(model.levels[i].name);
  return { title: `Column layout, ${name}`, body: p.join('') + note(M, ['Columns centred on the grid unless an offset is given (mm, E east and S south of the grid lines). Long side as drawn, in the wall.', PRELIM]), legend, scale: M.scale, north: true };
}

/** Bars drawn as they are fixed: bottom both ways across each panel, top bars over each beam. */
function slabSteelPage(model: BuildingProject, d: StructuralDesign, i: number): DrawnPage {
  const top = i === model.levels.length - 1;
  const panels = d.slabs[i];
  const base = Math.min(...panels.map((s) => s.h));
  const thick = Math.max(...panels.map((s) => s.h));
  const common = panels.map((s) => s.short).sort((a, b) => panels.filter((s) => s.short === b).length - panels.filter((s) => s.short === a).length)[0];
  const legend: LegendEntry[] = [
    { sym: 'line', color: INK, weight: 0.35, label: 'Top bar over the support, length each side in mm' },
    { sym: 'line', color: INK2, weight: 0.18, label: 'Bottom bars, both ways across the panel' },
    ...(thick > base ? [{ sym: 'block', label: `Slab ${thick} mm thick (elsewhere ${base} mm)` } as LegendEntry] : []),
    { sym: 'dashed', color: INK2, label: 'Beam below' },
    { sym: 'bubble', tag: 'A', label: 'Structural grid line' },
  ];
  const M = place(model);
  const p: string[] = [];
  for (const s of panels)
    if (s.h > base) {
      const x0 = M.X(s.box.x0);
      const y0 = M.Y(s.box.y0);
      const w = (s.box.x1 - s.box.x0) * M.m;
      const h = (s.box.y1 - s.box.y0) * M.m;
      for (let t = -h; t < w; t += 1.8) {
        const a = Math.max(0, t);
        const b = Math.min(w, t + h);
        if (b > a) p.push(L(x0 + a, y0 + h - (a - t), x0 + b, y0 + h - (b - t), '#CFCBC1', 0.1));
      }
    }
  p.push((d.beams[i] ?? []).map((b) => beam(b, M, { dash: '1.4 0.8', label: false })).join(''));
  p.push(gridLines(model, M) + columnsAt(d, i, M, false));
  const halo = (x: number, y: number, t: string, size: number, w: number, rot?: number) => `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-size="${size}" font-weight="${w}" fill="${INK}" text-anchor="middle" stroke="#fff" stroke-width="0.7" style="paint-order:stroke"${rot ? ` transform="rotate(${rot} ${x.toFixed(2)} ${y.toFixed(2)})"` : ''}>${t}</text>`;
  const dot = (x: number, y: number) => CIRC(x, y, 0.5, { fill: INK, sw: 0.1 });
  for (const s of panels) {
    const X0 = M.X(s.box.x0);
    const X1 = M.X(s.box.x1);
    const Y0 = M.Y(s.box.y0);
    const Y1 = M.Y(s.box.y1);
    const cx = X0 + (X1 - X0) * 0.42;
    const cy = Y0 + (Y1 - Y0) * 0.58;
    // Bottom bars with hooked ends.
    const bx = Y0 + (Y1 - Y0) * 0.72;
    const by = X0 + (X1 - X0) * 0.72;
    p.push(L(X0 + 1, bx, X1 - 1, bx, INK2, 0.18) + L(X0 + 1, bx, X0 + 1.8, bx - 0.8, INK2, 0.18) + L(X1 - 1, bx, X1 - 1.8, bx - 0.8, INK2, 0.18) + dot(by, bx));
    p.push(L(by, Y0 + 1, by, Y1 - 1, INK2, 0.18) + L(by, Y0 + 1, by + 0.8, Y0 + 1.8, INK2, 0.18) + L(by, Y1 - 1, by + 0.8, Y1 - 1.8, INK2, 0.18));
    const wide = (X1 - X0) > 16 && (Y1 - Y0) > 12;
    p.push(halo(cx, cy - 2.2, s.mark, 1.8, 700));
    if (wide) p.push(halo(cx, cy, `${s.short} B`, 1.45, 500) + (s.long !== s.short ? halo(cx, cy + 1.9, `${s.long} B (long way)`, 1.3, 400) : ''));
    // Top bars on the panel's side of each edge.
    const t = s.topLen * M.m;
    const lx = Math.min(t, (X1 - X0) * 0.45);
    const ly = Math.min(t, (Y1 - Y0) * 0.45);
    const yA = Y0 + (Y1 - Y0) * 0.3;
    const xA = X0 + (X1 - X0) * 0.25;
    const label = `${Math.round(s.topLen * 1000)}`;
    p.push(L(X0, yA, X0 + lx, yA, INK, 0.35) + dot(X0 + lx * 0.5, yA) + halo(X0 + lx * 0.5, yA - 0.9, label, 1.2, 500));
    p.push(L(X1 - lx, yA, X1, yA, INK, 0.35) + dot(X1 - lx * 0.5, yA) + halo(X1 - lx * 0.5, yA - 0.9, label, 1.2, 500));
    p.push(L(xA, Y0, xA, Y0 + ly, INK, 0.35) + dot(xA, Y0 + ly * 0.5) + halo(xA - 0.9, Y0 + ly * 0.5, label, 1.2, 500, -90));
    p.push(L(xA, Y1 - ly, xA, Y1, INK, 0.35) + dot(xA, Y1 - ly * 0.5) + halo(xA - 0.9, Y1 - ly * 0.5, label, 1.2, 500, -90));
  }
  for (const st of top && model.roof.type !== 'flat' ? [] : model.levels[i].stairs) {
    const along = st.direction === 'N' || st.direction === 'S';
    const w = (along ? st.width : st.length) * M.m;
    const h = (along ? st.length : st.width) * M.m;
    p.push(RECT(M.X(st.origin.x), M.Y(st.origin.y), w, h, { fill: '#fff', sw: 0.2 }) + L(M.X(st.origin.x), M.Y(st.origin.y), M.X(st.origin.x) + w, M.Y(st.origin.y) + h, INK3, 0.15) + L(M.X(st.origin.x) + w, M.Y(st.origin.y), M.X(st.origin.x), M.Y(st.origin.y) + h, INK3, 0.15) + halo(M.X(st.origin.x) + w / 2, M.Y(st.origin.y) + h / 2, 'STAIR VOID', 1.7, 600));
  }
  const tops = [...new Set(panels.map((s) => s.top))];
  const name = top ? 'Roof slab' : `${floorName(model.levels[i + 1].name)} slab`;
  return {
    title: `${name} reinforcement`,
    body: p.join('') + note(M, [`Slab ${base} mm thick${thick > base ? `, ${thick} mm where hatched` : ''}. Bottom ${common} both ways unless marked. Top ${tops.join(' / ')} over all supports (shown). Top distribution T10@300.`, 'Trim every void with 3T10 top and bottom each side. Bars stop at voids. Cover 30 mm.', PRELIM]),
    legend,
    scale: M.scale,
    north: true,
  };
}

/* ── Sections of every type ────────────────────────────────────────── */

const parseBars = (t: string) => {
  const k = /(\d+)[TR](\d+)/.exec(t);
  return k ? { n: Number(k[1]), d: Number(k[2]) } : { n: 2, d: 12 };
};
/** A beam cross-section, mm-true at the given mm per metre. Returns markup and its width. */
function beamSection(x: number, y: number, b: { width: number; depth: number; top: string; bottom: string; links: string }, k: number, label: string, cover = 35): { svg: string; w: number; h: number } {
  const bw = b.width * k;
  const bh = b.depth * k;
  const c = Math.max(0.9, (cover / 1000) * k);
  let s = hatch(x, y, bw, bh) + RECT(x + c, y + c, bw - 2 * c, bh - 2 * c, { fill: 'none', sw: 0.35, rx: 0.6 });
  const row = (t: string, yy: number, dir: 1 | -1) => {
    const { n, d } = parseBars(t);
    const rad = Math.max(0.45, ((d / 1000) * k) / 2);
    const per = Math.max(2, Math.min(n, Math.floor((bw - 2 * c) / (rad * 2 + 0.9))));
    for (let i = 0; i < Math.min(per, n); i++) s += bar(x + c + rad + 0.25 + ((bw - 2 * c - 2 * rad - 0.5) * i) / Math.max(1, Math.min(per, n) - 1), yy, rad);
    for (let i = 0; i < n - per; i++) s += bar(x + c + rad + 0.25 + ((bw - 2 * c - 2 * rad - 0.5) * i) / Math.max(1, n - per - 1 || 1), yy + dir * (rad * 2 + 1), rad);
  };
  row(b.top, y + c + 0.9, 1);
  row(b.bottom, y + bh - c - 0.9, -1);
  // Side bars in deep beams.
  if (b.depth > 0.75) for (const f of [0.35, 0.65]) s += bar(x + c + 0.6, y + bh * f, 0.45) + bar(x + bw - c - 0.6, y + bh * f, 0.45);
  const tx = x + bw + 2.5;
  s += L(x + bw - c, y + c + 0.9, tx, y + 1.6, INK2, 0.13) + T(tx + 0.5, y + 2.1, b.top, 1.6);
  s += L(x + bw - c, y + bh / 2, tx, y + bh / 2, INK2, 0.13) + T(tx + 0.5, y + bh / 2 + 0.5, b.links, 1.6);
  s += L(x + bw - c, y + bh - c - 0.9, tx, y + bh - 1.4, INK2, 0.13) + T(tx + 0.5, y + bh - 0.9, b.bottom, 1.6);
  s += T(x + bw / 2, y - 1.2, mm(b.width), 1.5, { a: 'middle' }) + T(x - 1, y + bh / 2, mm(b.depth), 1.5, { a: 'middle', rot: -90 });
  s += T(x + bw / 2, y + bh + 2.6, label, 1.5, { a: 'middle', c: INK2 });
  return { svg: s, w: bw + 17, h: bh };
}
function columnSectionSvg(x: number, y: number, c: { w: number; dd: number; bars: string; links: string }, k: number): { svg: string; w: number; h: number } {
  const bw = c.w * k;
  const bh = c.dd * k;
  const cv = 0.04 * k;
  let s = hatch(x, y, bw, bh) + RECT(x + cv, y + cv, bw - 2 * cv, bh - 2 * cv, { fill: 'none', sw: 0.4, rx: 0.7 });
  const { n, d } = parseBars(c.bars);
  const per = n / 2;
  const rad = Math.max(0.5, ((d / 1000) * k) / 2);
  for (let i = 0; i < per; i++) {
    const yy = y + cv + rad + 0.3 + ((bh - 2 * cv - 2 * rad - 0.6) * i) / Math.max(1, per - 1);
    s += bar(x + cv + rad + 0.3, yy, rad) + bar(x + bw - cv - rad - 0.3, yy, rad);
    // Cross ties at alternate inner bars.
    if (i > 0 && i < per - 1 && i % 2 === 1) s += L(x + cv, yy, x + bw - cv, yy, INK, 0.3);
  }
  const tx = x + bw + 2;
  s += T(tx, y + bh / 2 - 1, c.bars, 1.7, { w: 700 }) + T(tx, y + bh / 2 + 1.6, `${c.links}`, 1.5) + (per > 2 ? T(tx, y + bh / 2 + 3.9, `${c.links.split('@')[0]} cross ties`, 1.3, { c: INK2 }) : '');
  s += T(x + bw / 2, y - 1.2, mm(c.w), 1.5, { a: 'middle' }) + T(x - 1, y + bh / 2, mm(c.dd), 1.5, { a: 'middle', rot: -90 });
  return { svg: s, w: bw + 18, h: bh };
}

type Block = { w: number; h: number; draw: (x: number, y: number) => string };
/** Magnifications of the 1:20 layout, each a true scale. */
const SECTION_SCALES = [
  { k: 2, scale: '1:10' },
  { k: 20 / 12.5, scale: '1:12.5' },
  { k: 20 / 15, scale: '1:15' },
  { k: 1, scale: '1:20' },
];

function sectionPages(model: BuildingProject, d: StructuralDesign): DrawnPage[] {
  const pages: DrawnPage[] = [];
  /** Rows of blocks on sheets drawn for a magnification of k. */
  const pack = (blocks: Block[], k: number) => {
    const V = areaAt(k);
    const sheets: { rows: Block[][] }[] = [];
    let rows: Block[][] = [[]];
    let x = 0;
    let used = 0;
    let rowH = 0;
    for (const b of blocks) {
      if (x + b.w > V.w - 6 && rows[rows.length - 1].length) {
        rows.push([]);
        used += rowH + 6;
        x = 0;
        rowH = 0;
      }
      if (used + b.h > V.h - 12 && rows.flat().length) {
        sheets.push({ rows: rows.filter((r) => r.length) });
        rows = [[]];
        x = 0;
        used = 0;
        rowH = 0;
      }
      rows[rows.length - 1].push(b);
      x += b.w + 4;
      rowH = Math.max(rowH, b.h);
    }
    sheets.push({ rows: rows.filter((r) => r.length) });
    return sheets;
  };
  /** As few sheets as at 1:20, then each sheet's blocks as large as they still fit on it, spread over it. */
  const flow = (title2: string, blocks: Block[], div = 1) => {
    if (!blocks.length) return;
    const n = pack(blocks, 1).length;
    const sheets = largest(SECTION_SCALES, (s) => pack(blocks, s.k), (t) => t.length <= n);
    sheets.forEach((sh, i) => {
      const all = sh.rows.flat();
      const s = SECTION_SCALES.find((c) => pack(all, c.k).length === 1) ?? SECTION_SCALES[SECTION_SCALES.length - 1];
      const rows = pack(all, s.k)[0].rows;
      const V = areaAt(s.k);
      const free = V.h - 12 - rows.reduce((q, r) => q + Math.max(...r.map((b) => b.h)) + 6, -6);
      const vg = Math.max(0, Math.min(16, free / rows.length));
      const cols = Math.max(...rows.map((r) => r.length));
      const widest = Math.max(...rows.map((r) => r.reduce((q, b) => q + b.w + 4, -4)));
      const hg = Math.max(0, Math.min(14, (V.w - 6 - widest) / Math.max(1, cols)));
      const p: string[] = [];
      let y = V.y + 6 + vg / 2;
      for (const r of rows) {
        let x = V.x + 4 + hg / 2;
        for (const b of r) {
          p.push(b.draw(x, y));
          x += b.w + 4 + hg;
        }
        y += Math.max(...r.map((b) => b.h)) + 6 + vg;
      }
      const n1 = Number(s.scale.slice(2)) * div;
      const label = `1:${n1}`;
      pages.push({ title: i ? `${title2} (${i + 1})` : title2, body: enlarge(p.join(''), s.k) + T(A.x, A.y + A.h - 1, `Scale ${label} at A3. ${PRELIM}`, 1.75, { c: INK2 }), legend: [], scale: n1 });
    });
  };
  const tag = (x: number, y: number, t: string) => CIRC(x + 3.4, y, 3.4, { sw: 0.3 }) + T(x + 3.4, y + 0.7, t, t.length > 4 ? 1.4 : 1.8, { w: 700, a: 'middle' });

  const also = (x: number, y: number, marks: string[]) => (marks.length > 1 ? T(x, y, `also ${marks.slice(1, 6).join(', ')}${marks.length > 6 ? '…' : ''}`, 1.4, { c: INK2 }) : '');

  const uniq = (list: BeamSpan[]) => {
    const m = new Map<string, BeamSpan>();
    for (const b of list) if (!m.has(b.type) || b.sag > m.get(b.type)!.sag) m.set(b.type, b);
    // The same section under several marks is drawn once.
    const same = new Map<string, { b: BeamSpan; marks: string[] }>();
    for (const b of m.values()) {
      const k = `${b.type.replace(/[\d-]+/g, '')}|${b.width}|${b.depth}|${b.top}|${b.bottom}|${b.links}`;
      const g = same.get(k);
      if (g) g.marks.push(b.type);
      else same.set(k, { b, marks: [b.type] });
    }
    return [...same.values()];
  };
  const kb = 50; // 1:20
  const beams = uniq([...(d.raft ? [] : d.groundBeams), ...d.beams.flat()]);
  const beamBlocks: Block[] = beams.map(({ b, marks }) => {
    const w = 2 * (b.width * kb + 17) + 6;
    const h = b.depth * kb + 12;
    return {
      w,
      h,
      draw: (x, y) => {
        const mid = beamSection(x + 2, y, { ...b, top: '2T12' }, kb, 'MID-SPAN');
        const sup = beamSection(x + 2 + mid.w + 3, y, { ...b, bottom: parseBars(b.bottom).n > 3 ? `${Math.ceil(parseBars(b.bottom).n / 2)}T${parseBars(b.bottom).d}` : b.bottom }, kb, 'SUPPORT');
        return mid.svg + sup.svg + tag(x + 2, y + b.depth * kb + 8, marks[0]) + also(x + 10, y + b.depth * kb + 8.6, marks);
      },
    };
  });
  if (d.raft) {
    const kf = 25; // 1:40
    flow('Foundation beam sections', uniq(d.raft.beams).map(({ b, marks }) => ({ w: b.width * kf + 28, h: b.depth * kf + 14, draw: (x, y) => beamSection(x + 6, y, b, kf, `${mm(b.width)}×${mm(b.depth)}`, 50).svg + [[x, x + 6], [x + 6 + b.width * kf, x + 6 + b.width * kf + 2]].map(([u, v]) => hatch(u, y + (b.depth - d.raft!.thickness) * kf, v - u, d.raft!.thickness * kf)).join('') + tag(x + 2, y + b.depth * kf + 8, b.type) + also(x + 10, y + b.depth * kf + 8.6, marks) })), 2);
  }
  const kc = 50; // 1:20
  const types = columnTypes(d);
  const blocks = types.flatMap((t) => {
    // One section per change of size or bars, from the bottom up.
    const lifts: { from: number; to: number; c: (typeof t.lifts)[number] }[] = [];
    for (const l of [...t.lifts].sort((a, b) => a.level - b.level)) {
      const last = lifts[lifts.length - 1];
      if (last && last.c.w === l.w && last.c.dd === l.dd && last.c.bars === l.bars && last.c.links === l.links) last.to = l.level;
      else lifts.push({ from: l.level, to: l.level, c: l });
    }
    const nm = (i: number) => floorName(model.levels[i].name);
    return lifts.map((lf) => ({
      w: Math.max(34, lf.c.w * kc + 22),
      h: lf.c.dd * kc + 18,
      draw: (x: number, y: number) => {
        const sct = columnSectionSvg(x + 3, y, lf.c, kc);
        const by = y + lf.c.dd * kc;
        const who = `${t.labels.slice(0, 6).join(', ')}${t.labels.length > 6 ? '…' : ''}`;
        return sct.svg + tag(x, by + 7, t.type) + T(x + 8.4, by + 6.4, lf.from === lf.to ? nm(lf.from) : `${nm(lf.from)} to ${nm(lf.to)}`, 1.5, { w: 600 }) + T(x + 8.4, by + 8.6, who, 1.3, { c: INK2 });
      },
    }));
  });
  // Columns follow the beams, so a few of them do not take a sheet of their own.
  flow('Beam and column sections', [...beamBlocks, ...blocks]);
  return pages;
}

/** The 10% ventilation schedule, as approvals ask for it. */
export function ventilationPages(model: BuildingProject): DrawnPage[] {
  const rows = ventilationSchedule(model);
  const cols: Parameters<typeof table<VentRow>>[3] = [
    { label: 'Floor', w: 38, get: (r) => r.level },
    { label: 'Room', w: 56, get: (r) => r.room, bold: true },
    { label: 'Room area m²', w: 30, get: (r) => r.area.toFixed(2), align: 'end' },
    { label: 'D / W no.', w: 44, get: (r) => r.marks },
    { label: 'Required m²', w: 30, get: (r) => r.required.toFixed(2), align: 'end' },
    { label: 'Designed m²', w: 30, get: (r) => (r.provided === null ? '—' : r.provided.toFixed(2)), align: 'end' },
    { label: 'Remarks', w: 84, get: (r) => r.note },
  ];
  const per = 40;
  const pages: DrawnPage[] = [];
  for (let i = 0; i < Math.max(1, rows.length); i += per) {
    const part = rows.slice(i, i + per);
    const t = largest(steps(1.9), (k) => table(A.x, A.y, '10% ventilation schedule', cols, part, { rowH: 5 * k, size: 1.75 * Math.min(k, 1.5), fit: true }), (q) => q.h <= A.h - 8);
    pages.push({ title: 'Ventilation schedule', body: t.svg + T(A.x, A.y + A.h - 1, 'Openable area of windows and outside doors (sliding: half) against 10% of the room. Wet rooms without it are mechanically ventilated.', 1.7, { c: INK2 }), legend: [] });
  }
  return pages;
}

function framingPage(model: BuildingProject, d: StructuralDesign, i: number): DrawnPage {
  const top = i === model.levels.length - 1;
  const pitched = model.roof.type !== 'flat';
  const roof = top && pitched;
  // Each roof section's trusses are on the plan of the floor that carries them.
  const trusses = d.roof.parts.filter((q) => (q.part ? q.part.level === i : roof)).flatMap((q) => q.trusses);
  const legend: LegendEntry[] = [
    { sym: 'line', color: INK, weight: 0.3, label: roof ? 'RC ring or tie beam (RB), width × depth' : 'RC beam under the slab, width × depth' },
    { sym: 'column', tag: 'C1', label: 'RC column below' },
    ...(roof ? [{ sym: 'line', color: INK2, weight: 0.2, dash: '1.6 0.5 0.3 0.5', label: `Roof ${ROOF_STRUCTURE_META[getRoofStructure(model.roof).system].kind}, see roof load plan` } as LegendEntry] : [{ sym: 'arrow', tag: 'S1.1', label: 'Slab panel: main (short) span, mark and thickness' } as LegendEntry, ...(trusses.length ? [{ sym: 'line', color: INK2, weight: 0.2, dash: '1.6 0.5 0.3 0.5', label: `Roof ${ROOF_STRUCTURE_META[getRoofStructure(model.roof).system].kind}, see roof load plan` } as LegendEntry] : [])]),
    { sym: 'bubble', tag: 'A', label: 'Structural grid line' },
    { sym: 'dim', label: 'Dimension in millimetres' },
  ];
  const M = place(model);
  const p: string[] = [walls(model, i, M, '#F1EFEA')];
  for (const t of trusses) p.push(L(M.X(t.a.x), M.Y(t.a.y), M.X(t.b.x), M.Y(t.b.y), INK2, 0.18, '1.6 0.5 0.3 0.5'));
  p.push(gridLines(model, M));
  // Double-headed span arrows; a diagonal cross marks the stair opening.
  for (const s of d.slabs[i] ?? []) {
    const cx = M.X((s.box.x0 + s.box.x1) / 2);
    const cy = M.Y((s.box.y0 + s.box.y1) / 2);
    const half = Math.min(9, (s.lx * M.m) / 2 - 2.5);
    const head = (x: number, y: number, dx: number, dy: number) => PL([[x - dx * 1.4 - dy * 0.6, y - dy * 1.4 - dx * 0.6], [x, y], [x - dx * 1.4 + dy * 0.6, y - dy * 1.4 + dx * 0.6]], INK2, 0.22);
    const arrow = (h: boolean, len: number, dash?: string) => (h ? L(cx - len, cy, cx + len, cy, INK2, 0.2, dash) + head(cx - len, cy, -1, 0) + head(cx + len, cy, 1, 0) : L(cx, cy - len, cx, cy + len, INK2, 0.2, dash) + head(cx, cy - len, 0, -1) + head(cx, cy + len, 0, 1));
    if (half > 2) p.push(arrow(s.spanH, half) + (s.twoWay ? arrow(!s.spanH, half * 0.75, '1 0.6') : ''));
    const wide = s.lx * M.m > 12;
    p.push(`<text x="${(cx + (s.spanH ? 0 : 1.2)).toFixed(2)}" y="${(cy - 1.4).toFixed(2)}" font-size="1.9" font-weight="700" fill="${s.ok ? INK : '#B42318'}" text-anchor="${s.spanH ? 'middle' : 'start'}" stroke="#fff" stroke-width="0.8" style="paint-order:stroke">${s.mark}</text>`);
    if (wide) p.push(`<text x="${(cx + (s.spanH ? 0 : 1.2)).toFixed(2)}" y="${(cy + 3).toFixed(2)}" font-size="1.6" fill="${INK2}" text-anchor="${s.spanH ? 'middle' : 'start'}" stroke="#fff" stroke-width="0.8" style="paint-order:stroke">${s.h} thk</text>`);
  }
  for (const st of top && pitched ? [] : model.levels[i].stairs) {
    const along = st.direction === 'N' || st.direction === 'S';
    const w = along ? st.width : st.length;
    const h = along ? st.length : st.width;
    p.push(RECT(M.X(st.origin.x), M.Y(st.origin.y), w * M.m, h * M.m, { fill: '#fff', sw: 0.2 }) + L(M.X(st.origin.x), M.Y(st.origin.y), M.X(st.origin.x + w), M.Y(st.origin.y + h), INK3, 0.15) + L(M.X(st.origin.x + w), M.Y(st.origin.y), M.X(st.origin.x), M.Y(st.origin.y + h), INK3, 0.15) + `<text x="${M.X(st.origin.x + w / 2).toFixed(2)}" y="${M.Y(st.origin.y + h / 2).toFixed(2)}" font-size="1.7" fill="${INK2}" text-anchor="middle" stroke="#fff" stroke-width="0.8" style="paint-order:stroke">STAIR</text>`);
  }
  p.push((d.beams[i] ?? []).map((b) => beam(b, M)).join(''));
  p.push(columnsAt(d, i, M));
  const title = roof ? 'Roof beam plan' : top ? 'Roof beam plan' : `${floorName(model.levels[i + 1].name)} beam plan`;
  return { title, body: p.join('') + note(M, [roof ? `Ring beam on the outside walls, tie beams between, all at plate level. Ring beam cast with ${d.roof.anchor}.` : 'Beams 200 wide, top level with the slab. Slab bars: short span in the outer layer.', PRELIM]), legend, scale: M.scale, north: true };
}

/* ── Roof load plan ────────────────────────────────────────────────── */

const ZC: Record<string, string> = { F: '#E9A79C', G: '#F2CBA6', H: '#F6EFD8', J: '#D9E6C8', I: '#EAF1E4' };

/** Top-floor decks and terraces with no roof section over them. */
function openDecks(model: BuildingProject): { x0: number; x1: number; y0: number; y1: number }[] {
  const i = model.levels.length - 1;
  return model.levels[i].rooms
    .filter((q) => q.category === 'balcony' || q.category === 'porch')
    .map((q) => ({ x0: Math.min(...q.polygon.map((c) => c.x)), x1: Math.max(...q.polygon.map((c) => c.x)), y0: Math.min(...q.polygon.map((c) => c.y)), y1: Math.max(...q.polygon.map((c) => c.y)) }))
    .filter((b) => !partOver(model, i, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }));
}
const sectionName = (q: RoofPartLoads) => (q.part!.pitched ? `${{ hip: 'hip', gable: 'gable', shed: 'mono-pitch', flat: '' }[q.part!.shape]} ${Math.round(q.part!.pitchDeg * 10) / 10}°` : 'level RC slab');

function roofPage(model: BuildingProject, d: StructuralDesign): DrawnPage {
  const r = d.roof;
  // One roof over the whole floor, or each section of a sectioned roof on its own.
  const sectioned = !!r.parts[0].part;
  const pitched = r.parts.filter((q) => q.pitched);
  const slabs = sectioned ? r.parts.filter((q) => !q.pitched) : [];
  const zoned = pitched.length ? pitched : r.parts;
  const decks = sectioned ? openDecks(model) : [];
  const legend: LegendEntry[] = [
    ...(['F', 'G', 'H', ...(zoned.some((q) => q.cpe.ridge) ? ['J'] : [])] as ('F' | 'G' | 'H' | 'J')[]).map((z) => ({ sym: 'chip', tag: z, color: { F: '#B5483A', G: '#B7742B', H: '#8C7A3C', J: '#5E7F43' }[z], label: `${{ F: 'Corner', G: 'Edge', H: 'General', J: 'Ridge' }[z]} zone: net suction ${[...new Set(zoned.filter((q) => z !== 'J' || q.cpe.ridge).map((q) => q.zone[z].toFixed(2)))].join(' / ')} kN/m²` }) as LegendEntry),
    ...(r.pitched ? [{ sym: 'line', color: INK, weight: 0.3, label: 'Truss with its mark; net design uplift at each end (kN)' } as LegendEntry] : []),
    ...(slabs.length ? [{ sym: 'chip', tag: 'RC', color: INK3, label: 'Level RC slab: no trusses, its own weight holds it down' } as LegendEntry] : []),
    ...(decks.length ? [{ sym: 'line', color: INK3, weight: 0.2, dash: '0.8 0.8', label: 'Open deck: no roof over it' } as LegendEntry] : []),
    { sym: 'dashed', color: INK2, label: 'Wall line below (ring beam)' },
    { sym: 'bubble', tag: 'A', label: 'Structural grid line' },
  ];
  const loadBoxes = (ty: number) => {
  const w = r.wind;
  const b1 = dataBox(A.x, ty, 86, 'Wind, BS 6399-2', [
    ['Site', `${d.climate.place.slice(0, 34)}, zone ${d.climate.zone}`],
    ['Basic wind speed Vb', `${w.vb} m/s (hourly mean, 50 yr)`],
    ['Sa · Sd · Ss · Sp', '1.0 (all directions)'],
    ['Sb (coast, country)', `${w.sb.toFixed(2)} at He = ${w.h.toFixed(1)} m`],
    ['Effective speed Ve', `${w.ve.toFixed(1)} m/s`],
    ['Dynamic pressure qs', `${w.q.toFixed(2)} kN/m²`],
    ...zoned.map((q): [string, string] => [`Cpe F / G / H${zoned.length > 1 ? `, section ${q.part!.no}` : ''}`, `${q.cpe.zone.F.toFixed(2)} / ${q.cpe.zone.G.toFixed(2)} / ${q.cpe.zone.H.toFixed(2)}`]),
    ['Cpi', `+${CPI.up} / ${CPI.down}`],
    ['Eaves overhang, net up', `${r.overhang.toFixed(2)} kN/m²`],
    ['Downward', `${r.positive.toFixed(2)} kN/m²`],
    ['Base shear x / y', `${d.baseShear.x.toFixed(0)} / ${d.baseShear.y.toFixed(0)} kN`],
  ], 1.7);
  const st = getRoofStructure(model.roof);
  const meta = ROOF_STRUCTURE_META[st.system];
  const b2 = dataBox(A.x + 90, ty, 92, 'Roof loads and fixing', [
    ['Dead', `${r.dead.toFixed(2)} kN/m² on plan`],
    ['Imposed', `${r.imposed.toFixed(2)} kN/m² (BS 6399-3)`],
    ...(sectioned
      ? r.parts.flatMap((q): [string, string][] => [
          [`Section ${q.part!.no}, ${sectionName(q)}`, `${q.area.toFixed(1)} m² on plan`],
          ['Total dead / imposed / uplift', `${q.total.dead.toFixed(0)} / ${q.total.imposed.toFixed(0)} / ${q.total.uplift.toFixed(0)} kN`],
        ])
      : ([
          ['Roof area', `${r.area.toFixed(1)} m²`],
          ['Total dead / imposed / uplift', `${r.total.dead.toFixed(0)} / ${r.total.imposed.toFixed(0)} / ${r.total.uplift.toFixed(0)} kN`],
        ] as [string, string][])),
    ...(r.pitched
      ? ([
          ['Structure', `${meta.label} at ${sectioned ? [...new Set(pitched.map((q) => mm(q.spacing!)))].join(' / ') : mm(st.spacing)} c/c`],
          ['Holding down, each end', r.strap],
          ['Wall plate', 'M12 A4-70 at 1200 c/c, 600 from corners'],
          ['Purlins, corner & edge zones', `${mm(r.purlin.spacingEdge)} c/c, M = ${r.purlin.momentEdge.toFixed(2)} kNm`],
          ['Purlins elsewhere', `${mm(r.purlin.spacingMid)} c/c, M = ${r.purlin.momentMid.toFixed(2)} kNm`],
          ['', r.purlin.capacity ? 'Timber purlin' : 'Steel purlin'],
          ['Basis', r.purlin.note],
        ] as [string, string][])
      : ([['Roof', 'RC slab: dead load resists uplift']] as [string, string][])),
  ], 1.7);
  return { svg: b1.svg + b2.svg, h: Math.max(b1.h, b2.h) };
  };
  // The plan sits above the load tables, and takes the rest of the sheet.
  const tableH = Math.max(loadBoxes(0).h, 34) + 8;
  const all = [...r.parts.map((q) => q.eave), ...decks];
  const v = { x0: Math.min(...all.map((q) => q.x0)), x1: Math.max(...all.map((q) => q.x1)), y0: Math.min(...all.map((q) => q.y0)), y1: Math.max(...all.map((q) => q.y1)) };
  const availW = A.w - 40;
  const availH = A.h - tableH - 26;
  const scale = SCALES.filter((s) => s >= 40 && s <= 250).find((s) => ((v.x1 - v.x0) * 1000) / s <= availW && ((v.y1 - v.y0) * 1000) / s <= availH) ?? 250;
  const m = 1000 / scale;
  const ox = A.x + 20 + (availW - (v.x1 - v.x0) * m) / 2 - v.x0 * m;
  const oy = A.y + 17 + (availH - (v.y1 - v.y0) * m) / 2 - v.y0 * m;
  const M: Map2 = { X: (x) => ox + x * m, Y: (y) => oy + y * m, m, scale };
  const p: string[] = [];
  // Open decks and level slabs first, then each pitched roof over them.
  for (const k of decks) {
    p.push(RECT(M.X(k.x0), M.Y(k.y0), (k.x1 - k.x0) * m, (k.y1 - k.y0) * m, { fill: 'none', stroke: INK3, sw: 0.2, dash: '0.8 0.8' }));
    const cx = M.X((k.x0 + k.x1) / 2);
    // Clear of a roof reaching over the deck and its truss marks; under the deck when there is no room.
    const over = zoned.filter((q) => q.eave.x0 < k.x1 && q.eave.x1 > k.x0 && q.eave.y0 <= k.y0 + 0.5 && q.eave.y1 > k.y0 - 0.5 && q.eave.y1 < k.y1).map((q) => M.Y(q.eave.y1) + 6.5);
    const from = Math.max(M.Y(k.y0), ...over);
    const cy = M.Y(k.y1) - from > 6 ? (from + M.Y(k.y1)) / 2 : M.Y(k.y1) + 3;
    if ((k.y1 - k.y0) * m > 15 && (k.x1 - k.x0) * m > 18) p.push(T(cx, cy, 'OPEN DECK', 1.8, { w: 700, c: INK2, a: 'middle' }) + T(cx, cy + 2.6, 'no roof', 1.6, { c: INK2, a: 'middle' }));
  }
  for (const q of slabs) {
    const e = q.eave;
    p.push(RECT(M.X(e.x0), M.Y(e.y0), (e.x1 - e.x0) * m, (e.y1 - e.y0) * m, { fill: '#ECEDEF', sw: 0.3 }));
    p.push(T(M.X((e.x0 + e.x1) / 2), M.Y((e.y0 + e.y1) / 2), `SECTION ${q.part!.no}`, 1.7, { w: 700, a: 'middle' }) + T(M.X((e.x0 + e.x1) / 2), M.Y((e.y0 + e.y1) / 2) + 2.4, 'RC slab', 1.6, { c: INK2, a: 'middle' }));
  }
  const trussMarks: string[] = []; // over every section, so a neighbour does not hide them
  for (const q of zoned) {
    const e = q.eave;
    const W = e.x1 - e.x0;
    const D = e.y1 - e.y0;
    // A section that is one plane of a larger roof need not be square: its zones stop at its edge.
    const shape = q.part?.outline;
    const square = !shape || shape.every((c) => (c.x < e.x0 + 1e-6 || c.x > e.x1 - 1e-6) && (c.y < e.y0 + 1e-6 || c.y > e.y1 - 1e-6));
    const poly = (pts: { x: number; y: number }[], fill: string, stroke: string, sw: number) => (pts.length < 3 ? '' : `<polygon points="${pts.map((c) => `${M.X(c.x).toFixed(2)},${M.Y(c.y).toFixed(2)}`).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
    const box = (x0: number, y0: number, x1: number, y1: number, z: string) => !square ? poly(clipToBox(shape!, { x0, x1, y0, y1 }), ZC[z], INK3, 0.15) : `<rect x="${M.X(x0).toFixed(2)}" y="${M.Y(y0).toFixed(2)}" width="${((x1 - x0) * m).toFixed(2)}" height="${((y1 - y0) * m).toFixed(2)}" fill="${ZC[z]}" stroke="${INK3}" stroke-width="0.15"/>`;
    const k10 = Math.min(q.e / 10, W / 3, D / 3);
    const k4x = Math.min(q.e / 4, W / 2);
    const k4y = Math.min(q.e / 4, D / 2);
    p.push(box(e.x0, e.y0, e.x1, e.y1, 'H'));
    // Edge strips all round (envelope of the four wind directions), corners over them.
    p.push(box(e.x0, e.y0, e.x1, e.y0 + k10, 'G') + box(e.x0, e.y1 - k10, e.x1, e.y1, 'G') + box(e.x0, e.y0, e.x0 + k10, e.y1, 'G') + box(e.x1 - k10, e.y0, e.x1, e.y1, 'G'));
    for (const [cx, sx] of [[e.x0, 1], [e.x1, -1]] as const)
      for (const [cy, sy] of [[e.y0, 1], [e.y1, -1]] as const) {
        const seg = (w: number, h: number) => box(Math.min(cx, cx + sx * w), Math.min(cy, cy + sy * h), Math.max(cx, cx + sx * w), Math.max(cy, cy + sy * h), 'F');
        p.push(seg(k4x, k10) + seg(k10, k4y));
      }
    if (q.cpe.ridge) {
      const cx = (e.x0 + e.x1) / 2;
      const cy = (e.y0 + e.y1) / 2;
      p.push(q.alongX ? box(e.x0 + k10, cy - k10 / 2, e.x1 - k10, cy + k10 / 2, 'J') : box(cx - k10 / 2, e.y0 + k10, cx + k10 / 2, e.y1 - k10, 'J'));
      p.push(q.alongX ? L(M.X(e.x0), M.Y(cy), M.X(e.x1), M.Y(cy), INK, 0.35) : L(M.X(cx), M.Y(e.y0), M.X(cx), M.Y(e.y1), INK, 0.35));
    }
    p.push(RECT(M.X(q.wall.x0), M.Y(q.wall.y0), (q.wall.x1 - q.wall.x0) * m, (q.wall.y1 - q.wall.y0) * m, { fill: 'none', stroke: INK2, sw: 0.25, dash: '2 1' }));
    p.push(square ? RECT(M.X(e.x0), M.Y(e.y0), W * m, D * m, { fill: 'none', sw: 0.4 }) : poly(shape!, 'none', INK, 0.4));
    // Trusses, marks and the uplift at their ends.
    const gap = q.trusses.length > 1 ? (q.alongX ? Math.abs(q.trusses[1].a.x - q.trusses[0].a.x) : Math.abs(q.trusses[1].a.y - q.trusses[0].a.y)) * m : 99;
    const every = gap < 5.2 ? Math.ceil(5.2 / gap) : 1;
    q.trusses.forEach((t, i) => {
      const x = M.X(t.a.x);
      const y = M.Y(t.a.y);
      p.push(L(x, y, M.X(t.b.x), M.Y(t.b.y), INK, 0.22));
      if (i % every && i !== q.trusses.length - 1) return;
      // Against another section: inside this one's edge instead.
      const beside = zoned.some((o) => o !== q && (q.alongX ? Math.abs(o.eave.y0 - e.y1) < 0.6 && t.a.x > o.eave.x0 - 0.3 && t.a.x < o.eave.x1 + 0.3 : Math.abs(o.eave.x0 - e.x1) < 0.6 && t.a.y > o.eave.y0 - 0.3 && t.a.y < o.eave.y1 + 0.3));
      if (beside) {
        const halo = (dx: number, dy: number, text: string, size: number, fill: string) => `<text x="${(q.alongX ? Math.min(Math.max(x, M.X(e.x0) + 3), M.X(e.x1) - 3) : M.X(e.x1) - 5 + dx).toFixed(2)}" y="${(q.alongX ? M.Y(e.y1) - 7 + dy : y + dy - 1).toFixed(2)}" font-size="${size}" font-weight="700" fill="${fill}" text-anchor="middle" stroke="#fff" stroke-width="0.6" style="paint-order:stroke">${text}</text>`;
        trussMarks.push(halo(0, 0, t.tag, 1.6, INK) + halo(0, 2.2, `↑${t.net.toFixed(1)}`, 1.45, '#B42318'));
      } else if (q.alongX) p.push(T(x, M.Y(e.y1) + 3, t.tag, 1.6, { w: 700, a: 'middle' }) + T(x, M.Y(e.y1) + 5.2, `↑${t.net.toFixed(1)}`, 1.45, { c: '#B42318', a: 'middle' }));
      else p.push(T(M.X(e.x1) + 1.5, y + 0.3, t.tag, 1.6, { w: 700 }) + T(M.X(e.x1) + 6, y + 0.3, `↑${t.net.toFixed(1)}`, 1.45, { c: '#B42318' }));
    });
    const zoneText = (x: number, y: number, z: 'F' | 'G' | 'H' | 'J') => `<text x="${M.X(x).toFixed(2)}" y="${(M.Y(y) + 0.8).toFixed(2)}" font-size="2" font-weight="700" fill="${INK}" text-anchor="middle" stroke="#fff" stroke-width="0.6" style="paint-order:stroke">${z} ${q.zone[z].toFixed(2)}</text>`;
    p.push(zoneText(e.x0 + k4x / 2 + 0.2, e.y0 + k10 / 2, 'F') + zoneText((e.x0 + e.x1) / 2, e.y0 + k10 / 2, 'G') + zoneText(e.x0 + W * 0.3, e.y0 + D * 0.3, 'H'));
    if (q.part) {
      // Which section this is, and which way the water runs.
      const cx = (e.x0 + e.x1) / 2;
      const cy = (e.y0 + e.y1) / 2;
      p.push(`<text x="${M.X(cx).toFixed(2)}" y="${(M.Y(cy) + (q.cpe.ridge ? 6 : 0)).toFixed(2)}" font-size="2" font-weight="700" fill="${INK}" text-anchor="middle" stroke="#fff" stroke-width="0.8" style="paint-order:stroke">${`Section ${q.part.no}, ${sectionName(q)}`.toUpperCase()}</text>`);
      const to = q.part.slopeTo;
      if (to) {
        const [dx, dy] = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] }[to];
        const x = M.X(cx);
        const y = M.Y(cy) + (dy > 0 ? 3 : dy < 0 ? -5 : 5);
        const tip = [x + dx * 7, y + dy * 7];
        p.push(L(x, y, tip[0], tip[1], INK, 0.3) + PL([[tip[0] - dx * 1.6 - dy * 0.8, tip[1] - dy * 1.6 - dx * 0.8], [tip[0], tip[1]], [tip[0] - dx * 1.6 + dy * 0.8, tip[1] - dy * 1.6 + dx * 0.8]], INK, 0.3));
      }
    }
    if (q.cpe.ridge) p.push(zoneText((e.x0 + e.x1) / 2, (e.y0 + e.y1) / 2, 'J'));
    // Zone sizes.
    p.push(L(M.X(e.x0), M.Y(e.y0) - 3, M.X(e.x0 + k4x), M.Y(e.y0) - 3, INK2, 0.15) + T(M.X(e.x0 + k4x / 2), M.Y(e.y0) - 3.8, `e/4 = ${mm(k4x)}`, 1.5, { a: 'middle' }));
    p.push(L(M.X(e.x0) - 3, M.Y(e.y0), M.X(e.x0) - 3, M.Y(e.y0 + k10), INK2, 0.15) + T(M.X(e.x0) - 3.8, M.Y(e.y0 + k10 / 2), `e/10 = ${mm(k10)}`, 1.4, { a: 'end' }));
  }
  p.push(...trussMarks);
  // Grid letters along the top, from the plan.
  for (const a of model.grid.xAxes) p.push(L(M.X(a.coord), M.Y(v.y0) - 6, M.X(a.coord), M.Y(v.y0), INK3, 0.12, '2 0.8 0.5 0.8'));
  let lastX = -99;
  for (const a of model.grid.xAxes) {
    const x = M.X(a.coord);
    const up = x - lastX < 5.6 ? 5.4 : 0;
    lastX = up ? -99 : x;
    p.push(CIRC(x, M.Y(v.y0) - 8.6 - up, 2.5, { sw: 0.25 }) + T(x, M.Y(v.y0) - 7.8 - up, a.label, 2.1, { w: 700, a: 'middle' }));
  }
  // With roofs in several places, the numbers down the side too.
  if (sectioned) {
    let lastY = -99;
    for (const a of model.grid.yAxes) {
      const y = M.Y(a.coord);
      if (a.coord < v.y0 - 0.5 || a.coord > v.y1 + 0.5) continue;
      const out = y - lastY < 5.6 ? 5.4 : 0;
      lastY = out ? -99 : y;
      p.push(L(M.X(v.x0) - 6 - out, y, M.X(v.x0), y, INK3, 0.12, '2 0.8 0.5 0.8') + CIRC(M.X(v.x0) - 8.6 - out, y, 2.5, { sw: 0.25 }) + T(M.X(v.x0) - 8.6 - out, y + 0.8, a.label, 2.1, { w: 700, a: 'middle' }));
    }
  }

  /* Loads */
  const ty = A.y + A.h - tableH + 2;
  p.push(loadBoxes(ty).svg);
  if (r.trusses.length) {
    // One row per distinct loading.
    const groups = new Map<string, { tags: string[]; t: (typeof r.trusses)[number] }>();
    for (const t of r.trusses) {
      const k = `${t.dead}|${t.imposed}|${t.uplift}`;
      const g = groups.get(k) ?? { tags: [], t };
      g.tags.push(t.tag);
      groups.set(k, g);
    }
    const range = (tags: string[]) => {
      const n = tags.map((x) => Number(x.slice(1)));
      const out: string[] = [];
      let a = n[0];
      for (let i = 1; i <= n.length; i++) if (n[i] !== n[i - 1] + 1) { out.push(a === n[i - 1] ? `T${a}` : `T${a}–${n[i - 1]}`); a = n[i]; }
      return out.join(', ');
    };
    const tb = table(A.x + 186, ty - 1, 'Truss reactions, each end (kN)', [
      { label: 'Trusses', w: 34, get: (g: { tags: string[]; t: (typeof r.trusses)[number] }) => range(g.tags), bold: true },
      { label: 'Dead', w: 15, get: (g) => g.t.dead.toFixed(1), align: 'end' },
      { label: 'Imposed', w: 16, get: (g) => g.t.imposed.toFixed(1), align: 'end' },
      { label: 'Wind up', w: 17, get: (g) => g.t.uplift.toFixed(1), align: 'end' },
      { label: 'Net 1.4W−1.0G', w: 24, get: (g) => g.t.net.toFixed(1), align: 'end', bold: true },
    ], [...groups.values()].slice(0, 9), { rowH: 4 });
    p.push(tb.svg);
  }
  p.push(TW(A.x + 186, A.y + A.h - 7, `${d.climate.vbSource}. Zones are the envelope of wind from all directions (BS EN 1991-1-4 Table 7.2-7.4). ${PRELIM}`, 1.5, 125, { c: INK2 }, 5).svg);
  return { title: 'Roof load plan', body: p.join(''), legend, scale, north: true };
}

/* ── Schedules ─────────────────────────────────────────────────────── */

function schedulePages(model: BuildingProject, d: StructuralDesign): DrawnPage[] {
  // Wider columns and larger lettering, as far as they take no more sheets.
  const n = scheduleSheets(model, d, 1).length;
  return largest(steps(1.5), (k) => scheduleSheets(model, d, k), (t) => t.length <= n);
}

function scheduleSheets(model: BuildingProject, d: StructuralDesign, k: number): DrawnPage[] {
  const pages: DrawnPage[] = [];
  let p: string[] = [];
  let x = A.x;
  let y = A.y + 2;
  let colW = 0;
  const bottom = A.y + A.h - 8;
  const flush = () => {
    if (!p.length) return;
    p.push(T(A.x, A.y + A.h - 1, PRELIM, 1.6, { c: INK2 }));
    pages.push({ title: pages.length ? `Structural schedules (${pages.length + 1})` : 'Structural schedules', body: p.join(''), legend: [] });
    p = [];
  };
  /** Put a table in the next free place: down the column, then across, then on a new sheet. */
  const put = <R,>(title: string, narrow: Parameters<typeof table<R>>[3], rows: R[]) => {
    const rowH = 4.1;
    const cols = narrow.map((c) => ({ ...c, w: c.w * k }));
    const w = cols.reduce((s, c) => s + c.w, 0);
    let rest = rows;
    let part = 0;
    while (rest.length) {
      let fit = Math.floor((bottom - y - 9) / rowH);
      if (fit < Math.min(4, rest.length)) {
        y = A.y + 2;
        x += colW + 5;
        colW = 0;
        fit = Math.floor((bottom - y - 9) / rowH);
      }
      if (x + w > A.x + A.w + 0.5) {
        flush();
        x = A.x;
        y = A.y + 2;
        colW = 0;
        fit = Math.floor((bottom - y - 9) / rowH);
      }
      const now = rest.slice(0, fit);
      rest = rest.slice(fit);
      const t = table(x, y, part ? `${title} (continued)` : title, cols, now, { rowH, size: Math.min(2.35, 1.72 * k), fit: true });
      p.push(t.svg);
      y += t.h + 5;
      colW = Math.max(colW, w);
      part++;
    }
  };

  const ft = new Map<string, { f: (typeof d.footings)[number]; cols: string[]; n: number }>();
  if (d.raft) put('Raft', [
    { label: 'Thickness', w: 24, get: (r: NonNullable<typeof d.raft>) => mm(r.thickness), bold: true },
    { label: 'Area m²', w: 20, get: (r) => r.area.toFixed(1), align: 'end' },
    { label: 'Bottom, both ways', w: 30, get: (r) => r.bottom },
    { label: 'Top, both ways', w: 30, get: (r) => r.top },
    { label: 'kN/m²', w: 18, get: (r) => r.bearing.toFixed(0), align: 'end' },
  ], [d.raft]);
  for (const f of d.raft ? [] : d.footings) {
    const g = ft.get(f.type) ?? { f, cols: [], n: 0 };
    g.cols.push(f.columns.join('+'));
    g.n++;
    if (f.bearing > g.f.bearing) g.f = f;
    ft.set(f.type, g);
  }
  type F = { f: (typeof d.footings)[number]; cols: string[]; n: number };
  if (ft.size) put<F>('Pad footing schedule', [
    { label: 'Mark', w: 12, get: (g) => g.f.type, bold: true },
    { label: 'Nr', w: 8, get: (g) => String(g.n), align: 'end' },
    { label: 'Size mm', w: 30, get: (g) => `${mm(g.f.w)}×${mm(g.f.d)}×${mm(g.f.t)}` },
    { label: 'Bottom, both ways', w: 24, get: (g) => g.f.mesh },
    { label: 'G kN', w: 13, get: (g) => g.f.G.toFixed(0), align: 'end' },
    { label: 'Q kN', w: 13, get: (g) => g.f.Q.toFixed(0), align: 'end' },
    { label: 'kN/m²', w: 14, get: (g) => g.f.bearing.toFixed(0), align: 'end' },
    { label: 'At columns', w: 33, get: (g) => g.cols.join(', ') },
  ], [...ft.values()].sort((a, b) => a.f.type.localeCompare(b.f.type, undefined, { numeric: true })));

  const ct = new Map<string, { level: number; size: string; bars: string; links: string; labels: string[]; N: number; cap: number }>();
  for (const c of d.columns) {
    const w = Math.max(c.width, c.modelWidth);
    const dd = Math.max(c.depth, c.modelDepth);
    const k = `${c.level}|${w}|${dd}|${c.bars}|${c.links}`;
    const g = ct.get(k) ?? { level: c.level, size: `${mm(w)}×${mm(dd)}`, bars: c.bars, links: c.links, labels: [], N: 0, cap: c.capacity };
    g.labels.push(c.label);
    g.N = Math.max(g.N, c.N);
    ct.set(k, g);
  }
  const short = (ls: string[]) => {
    const n = ls.map((l) => Number(l.replace(/\D/g, ''))).sort((a, b) => a - b);
    const out: string[] = [];
    let a = n[0];
    for (let i = 1; i <= n.length; i++) if (n[i] !== n[i - 1] + 1) { out.push(a === n[i - 1] ? `C${a}` : `C${a}–${n[i - 1]}`); a = n[i]; }
    return out.join(', ');
  };
  put('Column schedule', [
    { label: 'Columns', w: 45, get: (g: { level: number; size: string; bars: string; links: string; labels: string[]; N: number; cap: number }) => short(g.labels), bold: true },
    { label: 'Lift', w: 24, get: (g) => floorName(model.levels[g.level].name) },
    { label: 'Size mm', w: 18, get: (g) => g.size },
    { label: 'Main bars', w: 17, get: (g) => g.bars },
    { label: 'Links', w: 16, get: (g) => g.links },
    { label: 'N kN', w: 13, get: (g) => g.N.toFixed(0), align: 'end' },
    { label: 'Mcap kNm', w: 16, get: (g) => g.cap.toFixed(0), align: 'end' },
  ], [...ct.values()]);

  type B = { type: string; n: number; b: BeamSpan; max: number };
  const bt = new Map<string, B>();
  for (const b of [...(d.raft ? d.raft.beams : d.groundBeams), ...d.beams.flat()]) {
    const g = bt.get(b.type) ?? { type: b.type, n: 0, b, max: 0 };
    g.n++;
    g.max = Math.max(g.max, b.span);
    if (b.sag > g.b.sag) g.b = b;
    bt.set(b.type, g);
  }
  put<B>('Beam schedule', [
    { label: 'Mark', w: 13, get: (g) => g.type, bold: true },
    { label: 'Nr', w: 8, get: (g) => String(g.n), align: 'end' },
    { label: 'Size mm', w: 18, get: (g) => `${mm(g.b.width)}×${mm(g.b.depth)}` },
    { label: 'Max span', w: 16, get: (g) => mm(g.max), align: 'end' },
    { label: 'Bottom', w: 14, get: (g) => g.b.bottom },
    { label: 'Top (supports)', w: 20, get: (g) => g.b.top },
    { label: 'Links', w: 16, get: (g) => g.b.links },
    { label: 'M kNm', w: 14, get: (g) => g.b.sag.toFixed(1), align: 'end' },
    { label: 'V kN', w: 13, get: (g) => g.b.shear.toFixed(1), align: 'end' },
  ], [...bt.values()]);

  type S = (typeof d.slabs)[number][number];
  const sl = d.slabs.flat();
  if (sl.length)
    put<S>('Slab schedule', [
      { label: 'Panel', w: 13, get: (s) => s.mark, bold: true },
      { label: 'Over', w: 30, get: (s) => s.room },
      { label: 'Span mm', w: 25, get: (s) => `${mm(s.lx)}×${mm(s.ly)}` },
      { label: 'Type', w: 16, get: (s) => (s.twoWay ? 'Two-way' : 'One-way') },
      { label: 'Thk', w: 10, get: (s) => String(s.h), align: 'end' },
      { label: 'Short span B', w: 21, get: (s) => s.short },
      { label: 'Long span B', w: 21, get: (s) => s.long },
      { label: 'Top', w: 17, get: (s) => s.top },
    ], sl);
  put('Concrete and reinforcement', [
    { label: 'Part', w: 32, get: (q: StructuralDesign['quantities'][number]) => q.part, bold: true },
    { label: 'Concrete m³', w: 24, get: (q) => q.concrete.toFixed(1), align: 'end' },
    { label: 'Steel kg', w: 20, get: (q) => q.steel.toLocaleString('en-US'), align: 'end' },
    { label: 'Formwork m²', w: 24, get: (q) => q.formwork.toFixed(1), align: 'end' },
  ], [...d.quantities.reduce((m2, q) => { const g = m2.get(q.part) ?? { ...q, concrete: 0, steel: 0, formwork: 0 }; g.concrete += q.concrete; g.steel += q.steel; g.formwork += q.formwork; return m2.set(q.part, g); }, new Map<string, StructuralDesign['quantities'][number]>()).values()]);
  // Reinforcement by bar size.
  const bars = new Map<string, number>();
  for (const q of d.quantities) for (const [k, v] of Object.entries(q.bars)) bars.set(k, (bars.get(k) ?? 0) + v);
  put('Reinforcement by size', [
    { label: 'Bar', w: 20, get: (b: [string, number]) => `${b[0]}`, bold: true },
    { label: 'kg', w: 24, get: (b) => Math.round(b[1]).toLocaleString('en-US'), align: 'end' },
  ], [...bars.entries()].sort((a, b) => Number(a[0].slice(1)) - Number(b[0].slice(1))));
  flush();
  return pages;
}

/* ── Details ───────────────────────────────────────────────────────── */

function hatch(x: number, y: number, w: number, h: number): string {
  // Concrete: a light stipple.
  let s = RECT(x, y, w, h, { fill: '#F0EEE9', sw: 0.4 });
  for (let i = 0; i < (w * h) / 9; i++) {
    const px = x + 0.6 + ((i * 7.31) % Math.max(1, w - 1.2));
    const py = y + 0.6 + ((i * 4.77) % Math.max(1, h - 1.2));
    s += `<circle cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="0.16" fill="${INK3}"/>`;
  }
  return s;
}
const bar = (x: number, y: number, rad = 0.55) => `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${rad}" fill="${INK}"/>`;
const leader = (x: number, y: number, tx: number, ty: number, txt: string, chars = 34) => {
  const t = TW(0, 0, txt, 1.65, chars, {}, 3);
  return L(x, y, tx, ty, INK2, 0.15) + bar(x, y, 0.35) + TW(tx + 0.8, ty + 0.6 - (t.h - 2.1) / 2, txt, 1.65, chars, {}, 3).svg;
};
const title = (x: number, y: number, n: number, s: string, sc: string) => CIRC(x + 3, y, 3, { sw: 0.35 }) + T(x + 3, y + 0.9, String(n), 2.6, { w: 700, a: 'middle' }) + T(x + 8, y - 0.2, s.toUpperCase(), 2.1, { w: 700, ls: 0.15 }) + T(x + 8, y + 2.6, `SCALE ${sc}`, 1.5, { c: INK2 }) + L(x + 8, y + 0.6, x + 8 + s.length * 1.75, y + 0.6, INK, 0.25);

function detailsPage(model: BuildingProject, d: StructuralDesign): DrawnPage {
  const p: string[] = [];
  const g = model.levels[0];
  const pad0 = [...d.footings].filter((x) => x.columns.length === 1).sort((a, b) => b.w - a.w)[0] ?? d.footings[0];
  // On a raft the same detail shows a length of raft under the column.
  const f = pad0 && d.raft ? { ...pad0, w: 2.2, d: 2.2, t: d.raft.thickness, bars: `${d.raft.bottom} bottom, ${d.raft.top} top` } : pad0;
  const col = d.columns.find((c) => c.level === 0 && f?.columns.includes(c.label)) ?? d.columns[0];
  if (!f || !col) return { title: 'Structural details', body: T(A.x, A.y + 6, 'No columns in the model yet: regenerate the structure.', 2.4), legend: [] };

  /* 1. Pad, column starter and ground beam: 1:20. */
  const k = 50;
  const cx = A.x + 68;
  const groundY = A.y + 62;
  const zY = (z: number) => groundY - z * k;
  const fw = f.w * k;
  const ft = f.t * k;
  const base = zY(-d.depth);
  const cw = Math.max(col.width, col.modelWidth) * k;
  const ffl = g.elevation;
  const slab = 0.1;
  const gbD = (d.groundBeams.find((b) => b.depth)?.depth ?? 0.4) * k;
  const gbTop = zY(ffl - slab);
  // Earth, ground line.
  p.push(L(cx - 66, groundY, cx - 6, groundY, INK, 0.35));
  for (let x = cx - 64; x < cx - 8; x += 3) p.push(L(x, groundY + 0.3, x - 1.6, groundY + 2, INK3, 0.15));
  p.push(T(cx - 66, groundY - 1, 'NGL ±0.000', 1.6, { w: 700 }));
  // Blinding and pad.
  p.push(RECT(cx - fw / 2 - 3, base, fw + 6, 0.075 * k, { fill: '#E1DED6', sw: 0.2 }));
  p.push(hatch(cx - fw / 2, base - ft, fw, ft));
  p.push(L(cx - fw / 2 + 2, base - 2.4, cx + fw / 2 - 2, base - 2.4, INK, 0.5));
  for (let x = cx - fw / 2 + 3; x <= cx + fw / 2 - 2.5; x += 0.15 * k) p.push(bar(x, base - 3.2, 0.45));
  // Column.
  p.push(hatch(cx - cw / 2, zY(ffl + 0.55), cw, base - ft - zY(ffl + 0.55)));
  for (const s of [-1, 1]) p.push(PL([[cx + s * (cw / 2 - 1.8), zY(ffl + 0.5)], [cx + s * (cw / 2 - 1.8), base - 3.6], [cx + s * (cw / 2 + 6), base - 3.6]], INK, 0.5));
  for (let y = zY(ffl + 0.45); y < base - ft; y += 0.15 * k) p.push(L(cx - cw / 2 + 1.5, y, cx + cw / 2 - 1.5, y, INK, 0.2));
  p.push(PL([[cx - cw / 2 - 2, zY(ffl + 0.55)], [cx - 0.8, zY(ffl + 0.55)], [cx - 0.3, zY(ffl + 0.55) - 1.2], [cx + 0.3, zY(ffl + 0.55) + 1.2], [cx + 0.8, zY(ffl + 0.55)], [cx + cw / 2 + 2, zY(ffl + 0.55)]], INK, 0.25));
  // Ground beam, slab and layers to the right.
  if (d.raft) {
    const top = base - ft - Math.max(0, (d.raft.beams[0]?.depth ?? f.t) - f.t) * k;
    p.push(hatch(cx + cw / 2, top, 36, base - ft - top));
    p.push(RECT(cx + cw / 2, gbTop, 34, top - gbTop, { fill: '#F4F1EA', sw: 0.25 }));
    for (let y = gbTop + 0.2 * k; y < top - 0.5; y += 0.2 * k) p.push(L(cx + cw / 2, y, cx + cw / 2 + 34, y, INK3, 0.15));
  } else {
  p.push(hatch(cx + cw / 2, gbTop, 40, gbD));
  p.push(L(cx + cw / 2 - 1, gbTop + 1.8, cx + cw / 2 + 39, gbTop + 1.8, INK, 0.5) + L(cx + cw / 2 - 1, gbTop + gbD - 1.8, cx + cw / 2 + 39, gbTop + gbD - 1.8, INK, 0.5));
  for (let x = cx + cw / 2 + 2; x < cx + cw / 2 + 39; x += 0.2 * k) p.push(L(x, gbTop + 1.5, x, gbTop + gbD - 1.5, INK, 0.2));
  }
  p.push(hatch(cx + cw / 2, zY(ffl), 44, slab * k) + L(cx + cw / 2, gbTop, cx + cw / 2 + 44, gbTop, INK, 0.4, '2 0.8'));
  // Dimensions.
  const dy = base + 8;
  p.push(L(cx - fw / 2, dy, cx + fw / 2, dy, INK2, 0.15) + L(cx - fw / 2 - 0.7, dy + 0.7, cx - fw / 2 + 0.7, dy - 0.7, INK, 0.3) + L(cx + fw / 2 - 0.7, dy + 0.7, cx + fw / 2 + 0.7, dy - 0.7, INK, 0.3) + T(cx, dy - 0.9, mm(f.w), 1.9, { a: 'middle' }));
  const dx = cx - fw / 2 - 8;
  p.push(L(dx, groundY, dx, base, INK2, 0.15) + L(dx - 0.7, groundY + 0.7, dx + 0.7, groundY - 0.7, INK, 0.3) + L(dx - 0.7, base + 0.7, dx + 0.7, base - 0.7, INK, 0.3) + T(dx - 1, (groundY + base) / 2, mm(d.depth), 1.9, { a: 'middle', rot: -90 }));
  p.push(L(cx - fw / 2 - 4, base - ft, cx - fw / 2 - 4, base, INK2, 0.15) + T(cx - fw / 2 - 4.8, base - ft / 2, mm(f.t), 1.7, { a: 'middle', rot: -90 }));
  const tx = cx + 60;
  if (d.raft) {
    for (let x = cx - fw / 2 + 3; x <= cx + fw / 2 - 2.5; x += 0.2 * k) p.push(bar(x, base - ft + 3.2, 0.45));
    p.push(L(cx - fw / 2 + 2, base - ft + 2.4, cx + fw / 2 - 2, base - ft + 2.4, INK, 0.5));
  }
  p.push(leader(cx + cw / 2 - 1.8, zY(ffl + 0.3), tx, zY(ffl + 0.42), `${col.label} ${mm(Math.max(col.width, col.modelWidth))}×${mm(Math.max(col.depth, col.modelDepth))}: ${col.bars}, links ${col.links}`));
  p.push(leader(cx + 30, zY(ffl - 0.07), tx, zY(ffl + 0.12), '100 ground slab, R6@175 both ways, on polythene DPM'));
  p.push(leader(cx + 36, gbTop + gbD - 1.8, tx, gbTop + gbD - 2, d.raft ? '200 solid block wall on the foundation beam, up to the slab' : `Ground beam ${d.groundBeams[0] ? `${mm(d.groundBeams[0].width)}×${mm(d.groundBeams[0].depth)}` : ''}, see schedule`));
  p.push(leader(cx + cw / 2 + 5, base - 3.6, tx, base - ft - 5, 'Starter bars, 40Ø lap, 300 foot on the mat'));
  p.push(leader(cx + fw / 2 - 4, base - 2.6, tx, base - ft + 3, d.raft ? `Raft: ${d.raft.bottom} bottom, ${d.raft.top} top, both ways, 50 cover` : `${f.mesh} both ways, 50 cover on blinding`));
  p.push(leader(cx + fw / 2 + 1.5, base + 1.5, tx, base + 3, `${d.raft ? 50 : 75} lean concrete on compacted formation`));
  p.push(title(A.x, base + 16, 1, d.raft ? 'Raft at a column' : `Pad ${f.type}, column and ground beam`, '1:20'));

  /* 2. Beam sections: 1:15. */
  const kb = 1000 / 15;
  const bx = A.x + 178;
  const all = [...d.beams.flat()].sort((a, b) => b.sag - a.sag);
  const b = all[0] ?? d.groundBeams[0];
  if (b) {
    const section = (x: number, y: number, label: string, atSupport: boolean) => {
      const bw = b.width * kb;
      const bh = b.depth * kb;
      const nBars = (s: string) => Number(/^(\d+)/.exec(s)?.[1] ?? 2);
      const c = 0.04 * kb;
      let s = hatch(x, y, bw, bh) + RECT(x + c, y + c, bw - 2 * c, bh - 2 * c, { fill: 'none', sw: 0.35, rx: 0.8 });
      const row = (n: number, yy: number, dir: 1 | -1) => {
        const per = Math.min(3, n);
        for (let i = 0; i < per; i++) s += bar(x + c + 1 + ((bw - 2 * c - 2) * i) / Math.max(1, per - 1), yy, 0.7);
        for (let i = 0; i < n - per; i++) s += bar(x + c + 1 + ((bw - 2 * c - 2) * i) / Math.max(1, n - per - 1 || 1), yy + dir * 2.4, 0.7);
      };
      row(atSupport ? nBars(b.top) : 2, y + c + 1, 1);
      row(nBars(b.bottom), y + bh - c - 1, -1);
      s += leader(x + bw - c - 1, y + c + 1, x + bw + 5, y + 2, atSupport ? `${b.top} top` : '2T12 hangers', 22) + leader(x + bw - c, y + bh / 2, x + bw + 5, y + bh / 2, `${b.links} links`, 22) + leader(x + bw - c - 1, y + bh - c - 1, x + bw + 5, y + bh - 2, `${b.bottom} bottom`, 22);
      s += T(x + bw / 2, y - 2, label, 1.7, { a: 'middle', w: 600 }) + T(x + bw / 2, y + bh + 3.2, mm(b.width), 1.7, { a: 'middle' }) + T(x - 1.2, y + bh / 2, mm(b.depth), 1.7, { a: 'middle', rot: -90 });
      return s;
    };
    p.push(section(bx, A.y + 22, 'Mid-span', false) + section(bx + 46, A.y + 22, 'At support', true));
    p.push(title(bx - 4, A.y + 22 + b.depth * kb + 12, 2, `Beam ${b.type}`, '1:15'));
  }

  /* 3. Column section: 1:10. */
  const kc = 100;
  const sx = Math.min(bx + 92, A.x + A.w - 22 - Math.max(col.width, col.modelWidth) * 100);
  const sy = A.y + 22;
  const sw = Math.max(col.width, col.modelWidth) * kc;
  const sh = Math.max(col.depth, col.modelDepth) * kc;
  p.push(hatch(sx, sy, sw, sh) + RECT(sx + 4, sy + 4, sw - 8, sh - 8, { fill: 'none', sw: 0.5, rx: 1 }));
  const nb = Number(/^(\d+)/.exec(col.bars)?.[1] ?? 4);
  const corners: [number, number][] = [[sx + 5.2, sy + 5.2], [sx + sw - 5.2, sy + 5.2], [sx + 5.2, sy + sh - 5.2], [sx + sw - 5.2, sy + sh - 5.2]];
  const mids: [number, number][] = [[sx + sw / 2, sy + 5.2], [sx + sw / 2, sy + sh - 5.2], [sx + 5.2, sy + sh / 2], [sx + sw - 5.2, sy + sh / 2]];
  for (const [x, y] of [...corners, ...mids.slice(0, Math.max(0, nb - 4))]) p.push(bar(x, y, 0.9));
  p.push(T(sx + sw / 2, sy + sh + 3.5, mm(sw / kc), 1.7, { a: 'middle' }) + T(sx - 1.5, sy + sh / 2, mm(sh / kc), 1.7, { a: 'middle', rot: -90 }));
  p.push(leader(sx + sw - 5.2, sy + 5.2, sx + sw + 4, sy + 3, col.bars, 14) + leader(sx + sw - 4, sy + sh / 2 + 4, sx + sw + 4, sy + sh / 2 + 4, `${col.links} links, 40 cover`, 14));
  p.push(title(sx - 4, sy + sh + 12, 3, `Column ${col.label}`, '1:10'));

  /* 4. Holding down at the eaves: 1:10. */
  const ex = A.x + 210;
  const ey = A.y + 138;
  if (d.roof.pitched) {
    const st = ROOF_STRUCTURE_META[getRoofStructure(model.roof).system];
    const kk = 100;
    const bw = 0.2 * kk;
    const rb = (d.beams[model.levels.length - 1]?.[0]?.depth ?? 0.3) * kk;
    p.push(hatch(ex, ey, bw, rb));
    for (const [x, y] of [[ex + 3.6, ey + 3.6], [ex + bw - 3.6, ey + 3.6], [ex + 3.6, ey + rb - 3.6], [ex + bw - 3.6, ey + rb - 3.6]]) p.push(bar(x, y, 0.6));
    p.push(RECT(ex + 2.8, ey + 2.8, bw - 5.6, rb - 5.6, { fill: 'none', sw: 0.3, rx: 0.8 }));
    const ph = st.plate.d * kk;
    const pw = Math.min(bw, st.plate.w * kk);
    p.push(RECT(ex + (bw - pw) / 2, ey - ph, pw, ph, { fill: '#E9DFC9', sw: 0.3 }) + L(ex + bw / 2, ey - ph - 2.5, ex + bw / 2, ey + 0.2 * kk, INK, 0.7) + RECT(ex + bw / 2 - 1.8, ey - ph - 1.4, 3.6, 1.4, { fill: INK, sw: 0.1 }) + L(ex + bw / 2, ey + 0.2 * kk, ex + bw / 2 + 4, ey + 0.2 * kk, INK, 0.7));
    // Truss heel sitting on the plate.
    const tanA = Math.tan((model.roof.pitchDeg * Math.PI) / 180);
    const dep = Math.max(5, st.chord.d * kk * 0.8);
    const tail = 26;
    const y0 = ey - ph;
    p.push(`<path d="M${ex - tail} ${(y0 - dep + tail * tanA).toFixed(2)} L${ex + bw + 30} ${(y0 - dep - (bw + 30) * tanA).toFixed(2)} L${ex + bw + 30} ${(y0 - (bw + 30) * tanA).toFixed(2)} L${ex - tail} ${(y0 + tail * tanA).toFixed(2)} Z" fill="#F3ECDD" stroke="${INK}" stroke-width="0.35"/>`);
    p.push(RECT(ex + 1, y0 - dep, bw + 29, dep, { fill: '#F3ECDD', sw: 0.35 }));
    // Strap over the truss, down the face of the ring beam.
    p.push(PL([[ex + bw + 0.6, ey + 0.22 * kk], [ex + bw + 0.6, y0 - dep - 1.2], [ex - 0.6, y0 - dep - 1.2], [ex - 0.6, ey + 0.22 * kk]], '#B42318', 0.7));
    const lx = ex + bw + 40;
    p.push(leader(ex + bw + 0.6, ey + 8, lx, ey + 16, `${d.roof.strap} at each truss end: ${Math.max(0, ...d.roof.trusses.map((t) => t.net)).toFixed(1)} kN net uplift (1.4W − 1.0G)`));
    p.push(leader(ex + bw / 2, ey + 12, lx, ey + 25, 'M12 A4-70 stainless anchor at 1200 c/c, 200 embedment'));
    p.push(leader(ex + (bw + pw) / 2 - 1, ey - ph / 2, lx, ey + 4, st.plate.name));
    p.push(leader(ex + bw + 20, y0 - dep / 2, lx, y0 - dep - 2, `${st.label} at ${mm(getRoofStructure(model.roof).spacing)} c/c`));
    p.push(title(ex - 14, ey + rb + 12, 4, 'Roof holding down', '1:10'));
  }

  /* Notes */
  const n = [
    `Concrete designed to fcu ${MAT.fcu} (${MAT.fcuFound} in foundations); specify ${MAT.concrete}.`,
    `Reinforcement ${MAT.steel}; cut, bent and scheduled to BS 8666.`,
    `Nominal cover: footings ${MAT.cover.footing}, columns ${MAT.cover.column}, beams ${MAT.cover.beam} (bottom) and 40 (sides), slabs ${MAT.cover.slab} mm.`,
    'Laps 40Ø in tension. No laps at mid-span (bottom) or over supports (top).',
    'River sand and granite aggregate only. No seawater, sea sand or coral aggregate; water free of salt.',
    'Masonry panels tied to columns with stainless ties at 450 mm (BS 5628-3).',
    'Formation to be inspected before blinding. Remove soft spots and organic soil; backfill with compacted coral sand in 150 mm layers.',
    'Work to BS EN 13670; foundations to BS 8004.',
  ];
  let ny = A.y + 176;
  p.push(T(A.x, ny, 'STRUCTURAL NOTES', 2.6, { w: 700, ls: 0.2 }));
  ny += 5.5;
  n.forEach((s, i) => {
    const t = TW(A.x + 5, ny, s, 2.4, 118, { c: INK2 }, 3);
    p.push(T(A.x, ny, `${i + 1}.`, 2.4, { w: 700 }) + t.svg);
    ny += t.h + 1;
  });
  p.push(T(A.x, A.y + A.h - 1, PRELIM, 1.6, { c: INK2 }));
  return { title: 'Structural details', body: p.join(''), legend: [], asShown: true };
}

/* ── Design basis ──────────────────────────────────────────────────── */

function basisPage(model: BuildingProject, d: StructuralDesign): DrawnPage {
  const rain = rainwaterDesign(model);
  // Blocks flow down columns; the sheet is enlarged as far as they still fit.
  const blocks: ((x: number, y: number, w: number) => { svg: string; h: number })[] = [];
  const put = (t: string, rows: [string, string][]) => blocks.push((x, y, w) => dataBox(x, y, w, t, rows, 1.6));
  put('Standards', [
    ['Dead loads', 'BS 648'],
    ['Imposed loads', 'BS 6399-1, BS 6399-3 (roofs)'],
    ['Wind', 'BS 6399-2; coefficients BS EN 1991-1-4'],
    ['Concrete', `BS 8110-1; fcu ${MAT.fcu}, foundations ${MAT.fcuFound}`],
    ['Reinforcement', `fy ${MAT.fy}; links R6/R8 fyv 250; BS 8666`],
    ['Foundations', 'BS 8004; BS 5930 (investigation)'],
    ['Masonry', 'BS 5628-1 and -3'],
    ['Timber roof', 'BS 5268-2'],
    ['Roof drainage', 'BS EN 12056-3'],
    ['Called up by', 'Maldives Approved Document B1/B2'],
    ['Design life', '50 years (MNBC B2.3)'],
  ]);
  put('Loads (kN/m²)', [
    ['Floor imposed', '1.50 (dwelling)'],
    ['Stair imposed', '1.50'],
    ['Roof imposed', `${d.roof.imposed.toFixed(2)}`],
    ['Floor finishes', '1.20'],
    ['Partitions', '1.00'],
    ['Ceiling and services', '0.25'],
    ['Roof dead', d.roof.dead.toFixed(2)],
    ['Concrete', '24 kN/m³'],
    ['Combinations', '1.4G+1.6Q · 1.2(G+Q+W) · 1.0G+1.4W'],
  ]);
  put('Wind and rain', [
    ['Location', d.climate.place],
    ['Cyclone hazard zone', `${d.climate.zone} of 5 (UNDP/RMSI 2006)`],
    ['Vb', `${d.climate.vb} m/s`],
    ['Source', d.climate.vbSource],
    ['qs', `${d.wind.q.toFixed(2)} kN/m² at ${d.wind.h.toFixed(1)} m`],
    ['Base shear', `${d.baseShear.x.toFixed(0)} kN (x), ${d.baseShear.y.toFixed(0)} kN (y), unfactored`],
    ['', 'Rain'],
    ['Design intensity', `${rain.intensity} mm/h (5 min)`],
    ['Roof flow', `${rain.totalFlow.toFixed(1)} l/s`],
    ['Gutter, per outlet', `${rain.gutterCap.toFixed(2)} l/s; pipe Ø100 ${rain.pipeCap.toFixed(1)} l/s`],
    ['Rainwater pipes', `${rain.outlets} needed, ${rain.provided} provided`],
    ['Source', d.climate.rainSource],
  ]);
  put('Ground', [
    ['Allowable bearing', `${d.bearing} kN/m²`],
    ['Source', d.bearingSource],
    ['Formation', `${d.depth.toFixed(2)} m below natural ground`],
    ['Groundwater', `${d.groundwater.toFixed(2)} m (${model.siteConditions?.waterTable ? 'measured' : 'assumed, tidal'})`],
    ['Maximum pressure', d.raft ? `${d.raft.bearing.toFixed(0)} kN/m² under the raft` : `${Math.max(0, ...d.footings.map((f) => f.bearing)).toFixed(0)} kN/m² incl. pad`],
  ]);
  put('Load take-down', [
    ['Dead load applied', `${d.applied.G.toFixed(0)} kN`],
    ['Imposed load applied', `${d.applied.Q.toFixed(0)} kN`],
    ['Dead on foundations', `${d.footings.reduce((s, f) => s + f.G, 0).toFixed(0)} kN`],
    ['Imposed on foundations', `${d.footings.reduce((s, f) => s + f.Q, 0).toFixed(0)} kN`],
    ['Columns / foundation', `${d.columns.filter((c) => c.level === 0).length} / ${d.raft ? 'raft' : `${d.footings.length} pads`}`],
    ['Longest beam', `${Math.max(0, ...d.beams.flat().map((b) => b.span)).toFixed(2)} m`],
    ['Largest column', d.columns.length ? (() => { const c = [...d.columns].sort((a, b) => b.width * b.depth - a.width * a.depth)[0]; return `${mm(Math.min(c.width, c.depth))}×${mm(Math.max(c.width, c.depth))}`; })() : '—'],
    ...(d.raft ? [] : [['Largest pad', d.footings.length ? `${[...d.footings].sort((a, b) => b.w * b.d - a.w * a.d)[0].w.toFixed(2)} m` : '—'] as [string, string]]),
  ]);
  const list = (head: string, color: string | undefined, items: { mark: string; t: string; c: string }[]) =>
    blocks.push((x, y, w) => {
      const out = [T(x, y + 2, head, 2.0, { w: 700, ls: 0.2, c: color })];
      let yy = y + 6;
      for (const it of items) {
        const t = TW(x + 3, yy, it.t, 1.7, Math.floor((w - 4) / 0.9), { c: it.c }, 6);
        out.push(T(x, yy, it.mark, 1.8, { w: it.mark === '!' ? 700 : 400 }) + t.svg);
        yy += t.h + 1;
      }
      return { svg: out.join(''), h: yy - y };
    });
  list('ASSUMPTIONS AND LIMITS', undefined, [
    'Columns unbraced: effective height 1.2 lo, slenderness moments (BS 8110 3.8.3) and biaxial bending; wind shared by column stiffness, inflection at mid-height.',
    'Beams: simple load path room by room, moments by BS 8110 Table 3.5, section design to 3.4.',
    'Slabs: BS 8110 Table 3.14, two adjacent edges discontinuous, or one-way 0.086FL.',
    'Not included: earthquake (zones 1-4 low; Addu, Gaafu higher, PGA to 0.32g), tsunami and wave loads, swimming pools, water tanks on roofs, future floors.',
    'Wind coefficients assume no dominant opening: openings to be shuttered in a cyclone.',
    PRELIM,
  ].map((t) => ({ mark: '•', t, c: INK2 })));
  if (d.issues.length) list('TO RESOLVE', '#B42318', d.issues.slice(0, 8).map((i) => ({ mark: i.severity === 'fail' ? '!' : '•', t: `${i.text} (${i.ref})`, c: i.severity === 'fail' ? '#B42318' : INK2 })));
  const gap = 6;
  const { body } = largest(
    steps(1.9),
    (k) => {
      const V = areaAt(k);
      const n = Math.max(1, Math.floor((V.w + gap) / (88 + gap)));
      const w = (V.w - gap * (n - 1)) / n;
      const h = blocks.map((b) => b(0, 0, w).h + 5);
      // The shortest column height that takes every block in order.
      const cols = (lim: number) => {
        const out: number[][] = [[]];
        let y = 0;
        h.forEach((v, i) => {
          if (y && y + v - 5 > lim) {
            out.push([]);
            y = 0;
          }
          out[out.length - 1].push(i);
          y += v;
        });
        return out;
      };
      let lim = Math.max(...h);
      while (cols(lim).length > n) lim += 2;
      const svg = cols(lim)
        .map((c, ci) => {
          let y = V.y;
          return c.map((i) => {
            const b = blocks[i](V.x + ci * (w + gap), y, w);
            y += b.h + 5;
            return b.svg;
          }).join('');
        })
        .join('');
      return { body: enlarge(svg, k), fits: lim <= V.h };
    },
    (t) => t.fits
  );
  return { title: 'Structural design basis', body, legend: [] };
}

export function structuralPages(model: BuildingProject): DrawnPage[] {
  const d = structuralDesign(model);
  // Floors whose columns are the same share a column sheet.
  const lifts: number[][] = [];
  const sig = (i: number) => JSON.stringify(d.columns.filter((c) => c.level === i).map((c) => [c.label, Math.max(c.width, c.modelWidth), Math.max(c.depth, c.modelDepth), c.bars]));
  model.levels.forEach((_, i) => {
    const last = lifts[lifts.length - 1];
    if (last && sig(last[0]) === sig(i)) last.push(i);
    else lifts.push([i]);
  });
  return [
    foundationPage(model, d),
    ...lifts.map((l) => columnPage(model, d, l)),
    ...model.levels.flatMap((_, i) => [framingPage(model, d, i), ...(d.slabs[i]?.length ? [slabSteelPage(model, d, i)] : [])]),
    roofPage(model, d),
    ...sectionPages(model, d),
    ...schedulePages(model, d),
    detailsPage(model, d),
    basisPage(model, d),
    ...ventilationPages(model),
  ];
}
