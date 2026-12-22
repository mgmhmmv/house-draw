/**
 * Solar PV system sheet (E-101, last page), for every project with solar: what is installed and
 * where, how it is wired and protected, and what it gives. The array plan shows each module where
 * it is fixed (roof slope or deck canopy), coloured by string; beside it the module data, the
 * string design checked against the inverter, the protection and the energy balance. Figures are
 * the same ones the single-line diagram and the load calculation print.
 */
import { getSolarConfig, type BuildingProject } from '../../../model/types';
import { moduleLabel, moduleOf, pvString } from '../../../model/pvModule';
import type { ElectricalSLDReport } from '../../../engine/mepEngine';
import type { LoadCalculationReport } from '../../../engine/loadCalc';
import { computeSolarArrayLayout } from '../../../engine/geometry';
import { roofParts } from '../../../engine/roofParts';
import { panelRects, slopeAt } from '../../../engine/solarMove';
import { roofSlopes, SOLAR_EDGE } from '../../../engine/solarFit';
import { chooseScale, DRAWING_AREA, type LegendEntry } from '../../../export/sheet';
import { CIRC, COLD, COOL, dataBox, INK, INK2, INK3, L, POWER, RECT, RULE, SOLAR, T, table, TW } from './svg';
import type { DrawnPage } from './electrical';

const STRING_COLORS = [SOLAR, COOL, POWER, COLD, '#8E5BB5', '#5E8C31'];
/** Grid emission factor for island diesel generation, kg CO2 per kWh (typical Maldives utility). */
const DIESEL_CO2 = 0.75;

type Mount = 'roof' | 'canopy' | 'frame';

export function solarPage(model: BuildingProject, lc: LoadCalculationReport, r: ElectricalSLDReport, inv: { mode: string; acSpec: string; acAmps: number }): DrawnPage | null {
  const cfg = getSolarConfig(model);
  if (!cfg.enabled || !lc.solar.enabled) return null;
  const pv = r.solarPV;
  const mod = moduleOf(cfg);
  const layout = computeSolarArrayLayout(model);
  const panels = layout.panels;
  if (!panels.length) return null;
  const A = DRAWING_AREA;
  const p: string[] = [];

  // Where each module is fixed: on a roof slope, on a canopy over a deck or terrace, or on low
  // frames on a flat roof.
  const sections = model.roof.sections ?? [];
  const parts = roofParts(model);
  const inPoly = (pts: { x: number; y: number }[], x: number, y: number) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
      if (pts[i].y > y !== pts[j].y > y && x < ((pts[j].x - pts[i].x) * (y - pts[i].y)) / (pts[j].y - pts[i].y) + pts[i].x) inside = !inside;
    return inside;
  };
  const overTerrace = (x: number, y: number) => model.levels.some((l) => l.rooms.some((rm) => (rm.category === 'balcony' || rm.category === 'porch') && rm.polygon.length >= 3 && inPoly(rm.polygon, x, y)));
  const mountOf = (x: number, y: number): Mount => {
    if (sections.length) return parts.some((s) => s.pitched && inPoly(s.outline, x, y)) ? 'roof' : overTerrace(x, y) ? 'canopy' : 'roof';
    if (model.roof.type === 'flat') return model.roof.deck ? 'canopy' : 'frame';
    return 'roof';
  };
  const mounts = panels.map((q) => mountOf(q.x, q.y));
  const roofSec = sections.find((s) => s.type === 'shed' || s.type === 'gable' || s.type === 'hip');
  const pitch = roofSec?.pitchDeg ?? model.roof.pitchDeg;
  const face = roofSec?.type === 'shed' ? ({ S: 'south', N: 'north', E: 'east', W: 'west' } as const)[roofSec.slopeTo ?? 'S'] : cfg.roofFace ?? 'south';
  // On a roof of sections, every way the modules face, and how near they come to a roof edge.
  const slopes = sections.length ? roofSlopes(model) : [];
  const rects = sections.length ? panelRects(model) : [];
  const faces = [...new Set(panels.flatMap((q, i) => (mounts[i] === 'roof' ? slopeAt(slopes, q.x, q.y)?.side ?? [] : [])))];
  const edge = rects.reduce((least, q, i) => {
    const s = mounts[i] === 'roof' ? slopeAt(slopes, q.x, q.y) : null;
    if (!s) return least;
    const [ax, ay] = s.u.x ? [q.width / 2, q.depth / 2] : [q.depth / 2, q.width / 2];
    const t = (q.x - s.o.x) * s.up.x + (q.y - s.o.y) * s.up.y;
    const a = Math.abs((q.x - s.o.x) * s.u.x + (q.y - s.o.y) * s.u.y);
    return Math.min(least, s.half - a - ax, t - ay, s.depth - t - ay);
  }, SOLAR_EDGE);
  const mountText: Record<Mount, string> = {
    roof: `Roof, flush on rails, ${pitch}° to ${faces.length ? faces.join(' and ') : face}`,
    canopy: 'Steel canopy over the deck, 5° to south, 2.6 m clear',
    frame: 'Low frames on the roof slab, 5° to south',
  };

  // Strings, in panel order.
  const strings = pv.stringsCount > 0 ? pv.stringsCount : 1;
  const per = pv.panelsPerString > 0 ? pv.panelsPerString : panels.length;
  const stringOf = (i: number) => Math.min(strings - 1, Math.floor(i / per));
  const str = pvString(per, mod);

  /* ── Key figures ────────────────────────────────────────────────── */
  const kwp = lc.solar.arrayKwp;
  const daily = lc.solar.estDailyKWh;
  const annual = lc.solar.estAnnualKWh;
  const kpis: [string, string, string][] = [
    ['PV ARRAY', `${kwp.toFixed(2)} kWp`, `${panels.length} × ${cfg.panelWattage} Wp modules`],
    ['INVERTER', `${pv.inverterKW.toFixed(1)} kW`, `${inv.mode}, ${lc.isThreePhase ? '3-phase 400 V' : '1-phase 230 V'}`],
    ['EST. YIELD', `${annual.toLocaleString('en-US')} kWh/yr`, `${daily.toFixed(1)} kWh a day`],
    ['SOLAR SHARE', `${lc.solar.offsetPct}%`, `of ${lc.totalDailyKWh.toFixed(1)} kWh/d used`],
    ['CO2 AVOIDED', `${((annual * DIESEL_CO2) / 1000).toFixed(1)} t/yr`, `at ${DIESEL_CO2} kg/kWh, diesel grid`],
  ];
  const gap = 2.5;
  const cardW = (A.w - gap * (kpis.length - 1)) / kpis.length;
  kpis.forEach(([lbl, val, sub], i) => {
    const cx = A.x + i * (cardW + gap);
    p.push(RECT(cx, A.y, cardW, 14.5, { fill: '#F7F6F2', sw: 0.25 }));
    p.push(T(cx + 2.2, A.y + 4, lbl, 1.45, { w: 700, c: INK2, ls: 0.12 }));
    p.push(T(cx + 2.2, A.y + 9.4, val, 3.1, { w: 700 }));
    p.push(T(cx + 2.2, A.y + 12.8, sub, 1.4, { c: INK3 }));
  });

  /* ── Array layout plan ──────────────────────────────────────────── */
  const planX = A.x;
  const planY = A.y + 20;
  const planW = 146;
  const planH = A.h - 20;
  p.push(T(planX, planY + 2.6, '1. ARRAY LAYOUT (PLAN)', 2, { w: 700, ls: 0.2 }));
  const pts = model.levels.flatMap((l) => l.walls.flatMap((w) => [w.start, w.end]));
  for (const s of parts) pts.push(...s.outline);
  for (const q of panels) pts.push({ x: q.x - q.width / 2, y: q.y - q.depth / 2 }, { x: q.x + q.width / 2, y: q.y + q.depth / 2 });
  const bx0 = Math.min(...pts.map((q) => q.x)) - 0.6;
  const bx1 = Math.max(...pts.map((q) => q.x)) + 0.6;
  const by0 = Math.min(...pts.map((q) => q.y)) - 0.6;
  const by1 = Math.max(...pts.map((q) => q.y)) + 0.6;
  const boxTop = planY + 8;
  const boxH = planH - 8 - 30; // room under the plan for its key
  // A standard scale, the largest the plan fits at.
  const fit = chooseScale(bx1 - bx0, by1 - by0, planW, boxH);
  const scale = [20, 25, 50, 75, 100, 125, 150, 200, 250, 500, 1000].find((n) => n >= fit) ?? fit;
  const k = 1000 / scale; // mm on paper per metre
  const ox = planX + (planW - (bx1 - bx0) * k) / 2 - bx0 * k;
  const oy = boxTop + (boxH - (by1 - by0) * k) / 2 - by0 * k;
  const X = (x: number) => ox + x * k;
  const Y = (y: number) => oy + y * k;
  // Grid lines and bubbles.
  for (const a of model.grid.xAxes) {
    p.push(L(X(a.coord), Y(by0 + 0.3), X(a.coord), Y(by1 - 0.3), RULE, 0.15, '2 0.8 0.4 0.8'));
    p.push(CIRC(X(a.coord), Y(by0) - 2.4, 2.1, { sw: 0.2 }) + T(X(a.coord), Y(by0) - 1.7, a.label, 1.9, { w: 700, a: 'middle' }));
  }
  for (const a of model.grid.yAxes) {
    p.push(L(X(bx0 + 0.3), Y(a.coord), X(bx1 - 0.3), Y(a.coord), RULE, 0.15, '2 0.8 0.4 0.8'));
    p.push(CIRC(X(bx0) - 2.4, Y(a.coord), 2.1, { sw: 0.2 }) + T(X(bx0) - 2.4, Y(a.coord) + 0.7, a.label, 1.9, { w: 700, a: 'middle' }));
  }
  // Walls of every floor, the top floor darker; roof sections outlined.
  model.levels.forEach((l, li) => {
    const top = li === model.levels.length - 1;
    for (const w of l.walls) p.push(L(X(w.start.x), Y(w.start.y), X(w.end.x), Y(w.end.y), top ? INK2 : INK3, top ? 0.45 : 0.25));
  });
  for (const s of parts) {
    p.push(`<polygon points="${s.outline.map((q) => `${X(q.x).toFixed(2)},${Y(q.y).toFixed(2)}`).join(' ')}" fill="#F4F3EF" stroke="${INK2}" stroke-width="0.3"/>`);
    if (s.pitched && s.slopeTo) {
      const dir = s.slopeTo;
      const cx = X((s.eave.x0 + s.eave.x1) / 2);
      const cy = Y((s.eave.y0 + s.eave.y1) / 2);
      const d = { S: [0, 1], N: [0, -1], E: [1, 0], W: [-1, 0] }[dir];
      p.push(L(cx - d[0] * 4, cy - d[1] * 4, cx + d[0] * 4, cy + d[1] * 4, INK3, 0.25) + T(cx + 1.5, cy - 1, `${Math.round(s.pitchDeg * 10) / 10}° FALL`, 1.4, { c: INK3 }));
    }
  }
  // Canopy frames: the outline of each canopy group, dashed.
  const canopyIdx = panels.map((_, i) => i).filter((i) => mounts[i] === 'canopy');
  let canopyBox: { cx0: number; cx1: number; cy0: number; cy1: number } | null = null;
  if (canopyIdx.length) {
    const xs = canopyIdx.flatMap((i) => [panels[i].x - panels[i].width / 2, panels[i].x + panels[i].width / 2]);
    const ys = canopyIdx.flatMap((i) => [panels[i].y - panels[i].depth / 2, panels[i].y + panels[i].depth / 2]);
    const cx0 = Math.min(...xs) - 0.05, cx1 = Math.max(...xs) + 0.05, cy0 = Math.min(...ys) - 0.05, cy1 = Math.max(...ys) + 0.05;
    p.push(RECT(X(cx0), Y(cy0), (cx1 - cx0) * k, (cy1 - cy0) * k, { fill: 'none', stroke: INK2, sw: 0.3, dash: '1.2 0.6' }));
    canopyBox = { cx0, cx1, cy0, cy1 };
  }
  // The modules, coloured by string and numbered within it.
  panels.forEach((q, i) => {
    const si = stringOf(i);
    const c = STRING_COLORS[si % STRING_COLORS.length];
    const w = q.width * k;
    const h = q.depth * k;
    p.push(`<rect x="${(X(q.x) - w / 2).toFixed(2)}" y="${(Y(q.y) - h / 2).toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="${c}" fill-opacity="0.22" stroke="${c}" stroke-width="0.35"/>`);
    p.push(L(X(q.x) - w / 2, Y(q.y) - h / 6, X(q.x) + w / 2, Y(q.y) - h / 6, c, 0.1) + L(X(q.x) - w / 2, Y(q.y) + h / 6, X(q.x) + w / 2, Y(q.y) + h / 6, c, 0.1));
    p.push(T(X(q.x), Y(q.y) + 0.7, `S${si + 1}.${i - si * per + 1}`, Math.min(2, w / 4.5), { w: 700, a: 'middle', c: INK }));
  });
  // Canopy posts, over the modules, on its beam lines (north, middle, south) at about 3.6 m bays.
  if (canopyBox) {
    const { cx0, cx1, cy0, cy1 } = canopyBox;
    const bays = Math.max(1, Math.ceil((cx1 - cx0) / 3.6));
    for (const yy of [cy0 + 0.4, (cy0 + cy1) / 2, cy1 - 0.4])
      for (let b = 0; b <= bays; b++) {
        const xx = cx0 + 0.2 + ((cx1 - cx0 - 0.4) * b) / bays;
        p.push(RECT(X(xx) - 0.6, Y(yy) - 0.6, 1.2, 1.2, { fill: INK, stroke: INK, sw: 0.1 }));
      }
  }
  // Under the plan: what is where, and the scale.
  let ky = boxTop + boxH + 4;
  p.push(T(planX, ky, `SCALE 1:${scale} AT A3`, 1.6, { w: 700, c: INK2 }));
  ky += 4;
  const byMount = (['roof', 'canopy', 'frame'] as Mount[]).map((m) => ({ m, n: mounts.filter((x) => x === m).length })).filter((x) => x.n > 0);
  for (const { m, n } of byMount) {
    p.push(T(planX, ky, `${n} modules · ${(n * cfg.panelWattage / 1000).toFixed(2)} kWp`, 1.6, { w: 700 }) + T(planX + 38, ky, mountText[m], 1.6, { c: INK2 }));
    ky += 3.4;
  }
  for (let si = 0; si < strings; si++) {
    const c = STRING_COLORS[si % STRING_COLORS.length];
    const n = panels.filter((_, i) => stringOf(i) === si).length;
    p.push(`<rect x="${planX + (si % 3) * 48}" y="${(ky - 1.8 + Math.floor(si / 3) * 3.4).toFixed(2)}" width="3" height="2" fill="${c}" fill-opacity="0.22" stroke="${c}" stroke-width="0.3"/>` + T(planX + 4.5 + (si % 3) * 48, ky + Math.floor(si / 3) * 3.4, `String S${si + 1}: ${n} modules`, 1.6));
  }
  ky += Math.ceil(strings / 3) * 3.4;
  p.push(TW(planX, ky + 0.6, `${edge < SOLAR_EDGE - 0.03 ? `Modules come within ${Math.max(0, edge).toFixed(2)} m of a roof edge, inside the ${SOLAR_EDGE} m wind edge zone: clamps and rails there to be designed for the edge uplift.` : `Modules kept ${SOLAR_EDGE} m from roof edges, ridges and verges (wind edge zones).`} Labels S1.1… give string and position in it, for wiring and commissioning records.`, 1.4, 105, { c: INK3 }, 3).svg);

  /* ── Right column: data, strings, protection, energy ────────────── */
  const rx = A.x + planW + 8;
  const rw = A.x + A.w - rx;
  let ry = A.y + 20;
  const half = (rw - 4) / 2;
  const modBox = dataBox(rx, ry, half, '2. PV module', [
    ['Make / model', moduleLabel(cfg)],
    ['Rated power (STC)', `${cfg.panelWattage} Wp`],
    ['Voc / Isc', `${mod.vocV} V / ${mod.iscA} A`],
    ['Vmp / Imp', `${mod.vmpV} V / ${mod.impA} A`],
    ['Efficiency', `${((cfg.panelWattage / (mod.length * mod.width * 1000)) * 100).toFixed(1)}%`],
    ['Size', `${Math.round(mod.length * 1000)} × ${Math.round(mod.width * 1000)} mm`],
    ['Weight', mod.weightKg ? `${mod.weightKg} kg` : '—'],
    ['Temp. coeff. Pmax', mod.tempCoeffPmaxPct != null ? `${mod.tempCoeffPmaxPct}%/°C` : '—'],
  ], 1.65);
  const dcac = pv.inverterKW > 0 ? kwp / pv.inverterKW : 0;
  const invBox = dataBox(rx + half + 4, ry, half, '3. Inverter & protection', [
    ['Inverter', `${pv.inverterKW.toFixed(1)} kW ${inv.mode}`],
    ['Grid connection', lc.isThreePhase ? '3-phase 400/230 V, 50 Hz' : '1-phase 230 V, 50 Hz'],
    ['DC / AC ratio', `${dcac.toFixed(2)} (${kwp.toFixed(2)} kWp / ${pv.inverterKW.toFixed(1)} kW)`],
    ['MPPT inputs', `${strings} used (one string each)`],
    ['DC isolator & SPD', pv.dcIsolatorSpec],
    ['String fuse', pv.stringFuseSpec],
    ['DC cable', pv.dcCableSpec],
    ['AC protection', inv.acSpec],
    ['Battery', pv.batteryKWh > 0 ? `${pv.batteryKWh} kWh LiFePO4` : 'None (grid-tied)'],
  ], 1.65);
  p.push(modBox.svg, invBox.svg);
  ry += Math.max(modBox.h, invBox.h) + 5;

  // String design, checked against the module's and inverter's limits.
  type SRow = { s: string; n: string; where: string; voc: string; cold: string; vmp: string; isc: string; fuse: string };
  const rows: SRow[] = Array.from({ length: strings }, (_, si) => {
    const idx = panels.map((_, i) => i).filter((i) => stringOf(i) === si);
    const n = idx.length;
    const s2 = pvString(n, mod);
    const where = (['roof', 'canopy', 'frame'] as Mount[]).map((m) => ({ m, c: idx.filter((i) => mounts[i] === m).length })).filter((x) => x.c > 0).map((x) => `${x.c} ${x.m}`).join(' + ');
    return { s: `S${si + 1}`, n: String(n), where, voc: `${s2.vocV} V`, cold: `${s2.vocColdV} V`, vmp: `${s2.vmpV} V`, isc: `${s2.iscA} A`, fuse: `${s2.fuseA} A gPV` };
  });
  const sCols = [
    { label: 'String', w: 14, get: (x: SRow) => x.s, bold: true },
    { label: 'Modules', w: 16, get: (x: SRow) => x.n, align: 'end' as const },
    { label: 'Where', w: rw - 14 - 16 - 21 - 23 - 21 - 17 - 22, get: (x: SRow) => x.where },
    { label: 'Voc 25 °C', w: 21, get: (x: SRow) => x.voc, align: 'end' as const },
    { label: 'Voc 20 °C cell', w: 23, get: (x: SRow) => x.cold, align: 'end' as const, bold: true },
    { label: 'Vmp', w: 21, get: (x: SRow) => x.vmp, align: 'end' as const },
    { label: 'Isc', w: 17, get: (x: SRow) => x.isc, align: 'end' as const },
    { label: 'Fuse', w: 22, get: (x: SRow) => x.fuse, align: 'end' as const },
  ];
  const tS = table(rx, ry, '4. String design (IEC 62548)', sCols, rows, { rowH: 4.6, size: 1.9, fit: true });
  p.push(tS.svg);
  ry += tS.h + 2;
  const maxV = mod.maxSystemV ?? 1000;
  p.push(TW(rx, ry + 2.2, `Highest string voltage ${str.vocColdV} V at the coolest cell temperature, under the ${maxV} V module rating and the inverter's DC input limit (check the chosen inverter, usually 1000–1100 V). Fuse at 1.56 × Isc. Module frames and ${canopyIdx.length ? 'the canopy steel' : 'mounting rails'} bonded to the main earthing terminal.`, 1.45, 118, { c: INK2 }, 4).svg);
  ry += 4 * 1.45 * 1.3 + 4;

  // Energy balance: a bar for each, to one scale.
  p.push(T(rx, ry + 2.6, '5. ENERGY BALANCE', 2, { w: 700, ls: 0.2 }));
  ry += 6;
  const use = lc.totalDailyKWh;
  const barMax = Math.max(use, daily) || 1;
  const barW = rw - 52;
  const bar = (label: string, v: number, c: string, sub: string) => {
    p.push(T(rx, ry + 3, label, 1.7, { w: 700 }) + T(rx, ry + 5.6, sub, 1.35, { c: INK3 }));
    p.push(RECT(rx + 34, ry, barW, 6, { fill: '#F4F3EF', stroke: RULE, sw: 0.15 }) + RECT(rx + 34, ry, (barW * v) / barMax, 6, { fill: c, stroke: c, sw: 0.1 }));
    p.push(T(rx + 34 + barW + 2, ry + 4.1, `${v.toFixed(1)} kWh/d`, 1.8, { w: 700 }));
    ry += 8.5;
  };
  bar('Building use', use, INK3, `${lc.estMonthlyKWh.toLocaleString('en-US')} kWh a month`);
  bar('Solar yield', daily, SOLAR, `${Math.round(daily * 30).toLocaleString('en-US')} kWh a month`);
  bar('From the grid', Math.max(0, use - daily), COLD, 'net, over a day');
  const eb = dataBox(rx, ry + 1, rw, 'Basis', [
    ['Specific yield', `${(daily / (kwp || 1)).toFixed(1)} kWh per kWp a day (${Math.round((annual / (kwp || 1))).toLocaleString('en-US')} kWh/kWp a year), Maldives irradiance, after losses`],
    ['Self-use', 'Midday output above the load at that moment is exported (net metering) or limited by the inverter; the share above is of daily energy.'],
    ['CO2', `Island grid on diesel at about ${DIESEL_CO2} kg CO2 per kWh.`],
  ], 1.55);
  p.push(eb.svg);
  ry += eb.h + 5;

  // Notes.
  const notes = [
    'Grid connection and net metering to be approved by the utility (STELCO / FENAKA) before installation; inverter with anti-islanding to IEC 62116 / IEC 61727.',
    canopyIdx.length
      ? 'Roof fixings into the purlins and the canopy frame to be designed for the site wind (BS 6399-2 / cyclone zone) by the structural engineer; canopy posts on the deck slab with flashed base plates.'
      : 'Module fixings to be designed for the site wind (BS 6399-2 / cyclone zone) by the structural engineer; on a sheeted roof, into the purlins.',
    'Installation and commissioning to IEC 62548 and IEC 62446-1: polarity, Voc and Isc of each string, insulation resistance, and earth continuity recorded.',
    'Clean modules every 1–3 months (salt and dust); keep a 0.6 m access path to every module.',
  ];
  p.push(T(rx, ry + 2.6, '6. NOTES', 2, { w: 700, ls: 0.2 }));
  ry += 5.5;
  notes.forEach((n, i) => {
    const t = TW(rx + 4, ry + 1.8, n, 1.45, 112, { c: INK2 }, 3);
    p.push(T(rx, ry + 1.8, `${i + 1}.`, 1.45, { w: 700, c: INK2 }) + t.svg);
    ry += t.h + 1.2;
  });

  const legend: LegendEntry[] = [
    ...Array.from({ length: strings }, (_, si) => ({ sym: 'chip' as const, tag: `S${si + 1}`, color: STRING_COLORS[si % STRING_COLORS.length], label: `PV modules of string S${si + 1}` })),
    ...(canopyIdx.length ? [{ sym: 'dashed' as const, label: 'Canopy frame outline; ■ steel post' }] : []),
    { sym: 'text', tag: 'kWp', label: 'Array power at STC (1000 W/m², 25 °C)' },
    { sym: 'text', tag: 'Voc', label: 'Open-circuit voltage; Isc short-circuit current' },
    { sym: 'text', tag: 'MPPT', label: 'Maximum power point tracker (inverter input)' },
  ];
  return { title: 'Solar PV system', body: p.join(''), legend, asShown: true, north: true };
}

