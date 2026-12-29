/**
 * Solar PV system sheet (E-101, last page), for every project with solar: what is installed and
 * where, how it is wired and protected, and what it gives. The array plan is the furnished floor
 * plan with the solid roof laid over it, and each module on it where it is fixed (roof slope
 * or deck canopy), numbered by string; beside it the module data, the
 * string design checked against the inverter, the protection and the energy balance. Figures are
 * the same ones the single-line diagram and the load calculation print.
 */
import { getSolarConfig, type BuildingProject } from '../../../model/types';
import { moduleLabel, moduleOf, pvString, stringAt, stringSizes } from '../../../model/pvModule';
import type { ElectricalSLDReport } from '../../../engine/mepEngine';
import type { LoadCalculationReport } from '../../../engine/loadCalc';
import { computeSolarArrayLayout } from '../../../engine/geometry';
import { polyArea, roofParts } from '../../../engine/roofParts';
import { panelRects, slopeAt } from '../../../engine/solarMove';
import { roofSlopes, SOLAR_EDGE } from '../../../engine/solarFit';
import { chooseScale, DRAWING_AREA, type LegendEntry } from '../../../export/sheet';
import { buildFrame } from '../../drawing/model3d/faces';
import { fmtMM } from '../../drawing/plan/kernel';
import { planUnder } from './planUnder';
import { CIRC, COLD, COOL, dataBox, INK, INK2, INK3, L, POWER, RECT, RULE, SOLAR, T, table, TW } from './svg';
import type { DrawnPage } from './electrical';

const STRING_COLORS = [SOLAR, COOL, POWER, COLD, '#8E5BB5', '#5E8C31'];
const GLASS = '#34506F';
const ROOF_SHEET = '#E6EAEE';
const ROOF_LINE = '#8C98A5';
/** Grid emission factor for island diesel generation, kg CO2 per kWh (typical Maldives utility). */
const DIESEL_CO2 = 0.75;

type Mount = 'roof' | 'canopy' | 'frame';

/** Draws the 3D model from straight above over a plan box (metres), as an image URL; the app passes it in, tests have none. */
export type TopView = (model: BuildingProject, box: { x0: number; x1: number; y0: number; y1: number }) => string | null;

export function solarPages(model: BuildingProject, lc: LoadCalculationReport, r: ElectricalSLDReport, inv: { mode: string; acSpec: string; acAmps: number }, topView?: TopView): DrawnPage[] {
  const cfg = getSolarConfig(model);
  if (!cfg.enabled || !lc.solar.enabled) return [];
  const pv = r.solarPV;
  const mod = moduleOf(cfg);
  const layout = computeSolarArrayLayout(model);
  const panels = layout.panels;
  if (!panels.length) return [];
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
  const lengths = stringSizes(cfg);
  const stringOf = (i: number) => stringAt(lengths, i);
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
  const pts = model.levels.flatMap((l) => l.walls.flatMap((w) => [w.start, w.end]));
  for (const s of parts) pts.push(...s.outline);
  const frame = buildFrame(model);
  for (const pl of frame.roofPlanes) pts.push(...pl.pts.map((q) => ({ x: q.x, y: q.y })));
  for (const q of panels) pts.push({ x: q.x - q.width / 2, y: q.y - q.depth / 2 }, { x: q.x + q.width / 2, y: q.y + q.depth / 2 });
  const planes = frame.roofPlanes.map((pl) => {
    const [a, b, c] = pl.pts;
    const nx = (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y);
    const ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
    const nz = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const h = Math.hypot(nx, ny);
    const sg = Math.sign(nz) || 1;
    // Unit vector down the slope, or none for a level slab.
    const down = h > 1e-3 * Math.abs(nz) ? { x: (nx * sg) / h, y: (ny * sg) / h } : null;
    return { pts: pl.pts, down, pitch: Math.round(((Math.atan2(h, Math.abs(nz)) * 180) / Math.PI) * 10) / 10 };
  });
  planes.sort((a, b) => Math.max(...a.pts.map((q) => q.z)) - Math.max(...b.pts.map((q) => q.z)));
  const sloped = planes.filter((pl) => pl.down);
  const bx0 = Math.min(...pts.map((q) => q.x)) - 0.6;
  const bx1 = Math.max(...pts.map((q) => q.x)) + 0.6;
  const by0 = Math.min(...pts.map((q) => q.y)) - 0.6;
  const by1 = Math.max(...pts.map((q) => q.y)) + 0.6;
  const canopyIdx = panels.map((_, i) => i).filter((i) => mounts[i] === 'canopy');
  /** The roof over the floor plan, fitted in a box on the paper, bare or with the modules on it. */
  const drawPlan = (planX: number, boxTop: number, planW: number, boxH: number, withPanels: boolean, id: string, picture?: string | null): { svg: string; scale: number } => {
    const p: string[] = [];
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
    // Roof sizes, along the bottom and the right.
    const sizes = () => {
      const dimOf = (sloped.length ? sloped : planes).flatMap((pl) => pl.pts);
      const stops = (v: number[]) => [...v].sort((a, b) => a - b).filter((q, i, all) => !i || q - all[i - 1] > 0.02).reduce<number[]>((out, q) => (out.length && q - out[out.length - 1] < 0.3 ? out : [...out, q]), []);
      const tick = (x: number, y: number) => L(x - 0.7, y + 0.7, x + 0.7, y - 0.7, INK, 0.3);
      const xs = stops(dimOf.map((q) => q.x));
      const ys = stops(dimOf.map((q) => q.y));
      const dy = Y(by1) + 3;
      const dx = X(bx1) + 3;
      if (xs.length > 1) p.push(L(X(xs[0]), dy, X(xs[xs.length - 1]), dy, INK2, 0.15));
      if (ys.length > 1) p.push(L(dx, Y(ys[0]), dx, Y(ys[ys.length - 1]), INK2, 0.15));
      xs.forEach((q, i) => {
        p.push(L(X(q), dy - 1.6, X(q), dy + 1, INK3, 0.12) + tick(X(q), dy));
        if (i) p.push(T((X(q) + X(xs[i - 1])) / 2, dy - 0.7, fmtMM(q - xs[i - 1]), 1.6, { a: 'middle' }));
      });
      ys.forEach((q, i) => {
        p.push(L(dx - 1.6, Y(q), dx + 1, Y(q), INK3, 0.12) + tick(dx, Y(q)));
        if (i) p.push(T(dx - 0.7, (Y(q) + Y(ys[i - 1])) / 2, fmtMM(q - ys[i - 1]), 1.6, { a: 'middle', rot: -90 }));
      });
    };
    if (picture) {
      const [x, y, w, h] = [X(bx0), Y(by0), (bx1 - bx0) * k, (by1 - by0) * k];
      p.push(`<image href="${picture}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" preserveAspectRatio="none"/>` + RECT(x, y, w, h, { fill: 'none', stroke: INK2, sw: 0.2 }));
      sizes();
      return { svg: p.join(''), scale };
    }
    // The floor plan, then the solid roof over it with its ribs running down the slope, the highest last.
    const modBlocks = (withPanels ? panels : []).map((q) => ({ x0: q.x - q.width / 2, x1: q.x + q.width / 2, y0: q.y - q.depth / 2, y1: q.y + q.depth / 2 }));
    // Fall of each slope: an arrow off its low edge, clear of the modules, with room names kept off it.
    const falls = planes.flatMap((pl) => {
      if (!pl.down) return [];
      const d = pl.down;
      const reach = Math.max(...pl.pts.map((q) => q.x * d.x + q.y * d.y));
      const low = pl.pts.filter((q) => q.x * d.x + q.y * d.y > reach - 0.05);
      return [{ d, pitch: pl.pitch, x: low.reduce((t, q) => t + q.x, 0) / low.length, y: low.reduce((t, q) => t + q.y, 0) / low.length }];
    });
    const fallBlocks = falls.map(({ d, x, y }) => {
      const [a, b] = [4.8 / k, 8.5 / k];
      const v = Math.abs(d.y) > 0.5;
      return { x0: x + Math.min(0, d.x * a) - (v ? 1 / k : 3 / k), x1: x + Math.max(0, d.x * a) + (v ? b : 3 / k), y0: y + Math.min(0, d.y * a) - (v ? 0 : 3 / k), y1: y + Math.max(0, d.y * a) + (v ? 0 : 1 / k) };
    });
    // Rooms under a roof are out of sight, and so are their names.
    const roofBlocks = planes.map(({ pts: q }) => ({ x0: Math.min(...q.map((v) => v.x)), x1: Math.max(...q.map((v) => v.x)), y0: Math.min(...q.map((v) => v.y)), y1: Math.max(...q.map((v) => v.y)) }));
    const under = planUnder(model, X, Y, k, [...roofBlocks, ...modBlocks, ...fallBlocks]);
    p.push(under.plan);
    planes.forEach((pl, i) => {
      const poly = pl.pts.map((q) => `${X(q.x).toFixed(2)},${Y(q.y).toFixed(2)}`).join(' ');
      p.push(`<polygon points="${poly}" fill="${ROOF_SHEET}" stroke="none"/>`);
      if (pl.down) {
        const d = pl.down;
        const u = { x: -d.y, y: d.x };
        const su = pl.pts.map((q) => q.x * u.x + q.y * u.y);
        const sd = pl.pts.map((q) => q.x * d.x + q.y * d.y);
        const [d0, d1] = [Math.min(...sd), Math.max(...sd)];
        let ribs = '';
        for (let t = Math.min(...su) + 0.125; t < Math.max(...su); t += 0.25)
          ribs += `M${X(u.x * t + d.x * d0).toFixed(2)} ${Y(u.y * t + d.y * d0).toFixed(2)}L${X(u.x * t + d.x * d1).toFixed(2)} ${Y(u.y * t + d.y * d1).toFixed(2)}`;
        p.push(`<clipPath id="pv-${id}-${i}"><polygon points="${poly}"/></clipPath><path d="${ribs}" clip-path="url(#pv-${id}-${i})" fill="none" stroke="${ROOF_LINE}" stroke-width="0.08" stroke-opacity="0.55"/>`);
      }
      p.push(`<polygon points="${poly}" fill="none" stroke="${INK}" stroke-width="0.4" stroke-linejoin="round"/>`);
    });
    for (const g of frame.drainage?.gutters ?? []) p.push(L(X(g.a.x), Y(g.a.y), X(g.b.x), Y(g.b.y), INK2, 0.6));
    p.push(under.names);
    // On the bare roof, the levels of its low and high edges.
    if (!withPanels) {
      const seen = new Set<string>();
      for (const { pts: q, down: d } of sloped) {
        if (!d) continue;
        const along = q.map((v) => v.x * d.x + v.y * d.y);
        for (const [name, end, inward] of [['EAVE', Math.max(...along), -1], ['HIGH EDGE', Math.min(...along), 1]] as const) {
          const e = q.filter((_, i) => Math.abs(along[i] - end) < 0.05);
          if (e.length < 2) continue;
          const len = Math.hypot(e[0].x - e[1].x, e[0].y - e[1].y);
          const [mx, my, mz] = [(e[0].x + e[1].x) / 2, (e[0].y + e[1].y) / 2, e[0].z];
          const at = `${mx.toFixed(2)},${my.toFixed(2)}`;
          // A high edge two slopes share is a ridge.
          const shared = name !== 'EAVE' && sloped.filter((o) => e.every((v) => o.pts.some((w) => Math.hypot(v.x - w.x, v.y - w.y, v.z - w.z) < 0.02))).length > 1;
          const label = `${shared ? 'RIDGE' : name} +${mz.toFixed(3)}`;
          if (seen.has(at) || len * k < label.length * 1.1) continue;
          seen.add(at);
          const v = Math.abs(d.y) > 0.5;
          const x = X(mx) + d.x * inward * 2.4;
          const y = Y(my) + d.y * inward * 2.4;
          p.push(T(x + (v ? 0 : 0.5), y + (v ? 0.5 : 0), label, 1.5, { w: 600, a: 'middle', c: INK2, rot: v ? undefined : -90 }));
        }
      }
    }
    // Canopy frames: the outline of each canopy group, dashed.
    let canopyBox: { cx0: number; cx1: number; cy0: number; cy1: number } | null = null;
    if (withPanels && canopyIdx.length) {
      const xs = canopyIdx.flatMap((i) => [panels[i].x - panels[i].width / 2, panels[i].x + panels[i].width / 2]);
      const ys = canopyIdx.flatMap((i) => [panels[i].y - panels[i].depth / 2, panels[i].y + panels[i].depth / 2]);
      const cx0 = Math.min(...xs) - 0.05, cx1 = Math.max(...xs) + 0.05, cy0 = Math.min(...ys) - 0.05, cy1 = Math.max(...ys) + 0.05;
      p.push(RECT(X(cx0), Y(cy0), (cx1 - cx0) * k, (cy1 - cy0) * k, { fill: 'none', stroke: INK2, sw: 0.3, dash: '1.2 0.6' }));
      canopyBox = { cx0, cx1, cy0, cy1 };
    }
    // The modules: dark glass in a pale frame with its half-cell lines, its number ringed in the string's colour.
    if (withPanels) panels.forEach((q, i) => {
      const si = stringOf(i);
      const c = STRING_COLORS[si % STRING_COLORS.length];
      const w = q.width * k;
      const h = q.depth * k;
      const x0 = X(q.x) - w / 2;
      const y0 = Y(q.y) - h / 2;
      const at = (u: number, v: number) => `${(x0 + u * w).toFixed(2)} ${(y0 + v * h).toFixed(2)}`;
      const tall = h >= w;
      // 6 cells across the short side, 24 half cells along the long one with a gap at the middle.
      let cells = '';
      for (let n = 1; n < 6; n++) cells += tall ? `M${at(n / 6, 0)}L${at(n / 6, 1)}` : `M${at(0, n / 6)}L${at(1, n / 6)}`;
      for (let n = 1; n < 12; n++) if (n !== 6) cells += tall ? `M${at(0, n / 12)}L${at(1, n / 12)}` : `M${at(n / 12, 0)}L${at(n / 12, 1)}`;
      const mid = tall ? `M${at(0, 0.5)}L${at(1, 0.5)}` : `M${at(0.5, 0)}L${at(0.5, 1)}`;
      p.push(`<rect x="${x0.toFixed(2)}" y="${y0.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="${GLASS}"/>`);
      p.push(`<path d="${cells}" fill="none" stroke="#9DB4D0" stroke-width="0.06" stroke-opacity="0.6"/><path d="${mid}" fill="none" stroke="#C9D6E6" stroke-width="0.14"/>`);
      p.push(`<rect x="${x0.toFixed(2)}" y="${y0.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="none" stroke="#fff" stroke-width="0.5"/><rect x="${x0.toFixed(2)}" y="${y0.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="none" stroke="${GLASS}" stroke-width="0.18"/>`);
      const size = Math.min(1.9, w / 4.8);
      const tag = `S${si + 1}.${i - lengths.slice(0, si).reduce((a, b) => a + b, 0) + 1}`;
      const tw = tag.length * size * 0.6 + 1.2;
      p.push(RECT(X(q.x) - tw / 2, Y(q.y) - size * 0.8, tw, size * 1.6, { fill: '#fff', stroke: c, sw: 0.3, rx: 0.5 }) + T(X(q.x), Y(q.y) + size * 0.36, tag, size, { w: 700, a: 'middle', c: INK }));
    });
    for (const { d, x, y, pitch: deg } of falls) {
      const [ex, ey] = [X(x), Y(y)];
      const [tx, ty] = [ex + d.x * 4.6, ey + d.y * 4.6];
      const [sx, sy] = [-d.y * 0.7, d.x * 0.7];
      p.push(L(ex + d.x * 0.6, ey + d.y * 0.6, tx - d.x * 1.4, ty - d.y * 1.4, COLD, 0.3));
      p.push(`<path d="M${tx.toFixed(2)} ${ty.toFixed(2)}L${(tx - d.x * 1.8 + sx).toFixed(2)} ${(ty - d.y * 1.8 + sy).toFixed(2)}L${(tx - d.x * 1.8 - sx).toFixed(2)} ${(ty - d.y * 1.8 - sy).toFixed(2)}Z" fill="${COLD}"/>`);
      const side = Math.abs(d.y) > 0.5;
      p.push(`<g stroke="#fff" stroke-width="0.7" stroke-linejoin="round" paint-order="stroke">${T(side ? ex + 1.4 : ex + d.x * 2.6, side ? ey + d.y * 2.6 + 0.6 : ey - 1.2, `${deg}° fall`, 1.6, { w: 700, c: COLD, a: side ? 'start' : 'middle' })}</g>`);
    }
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
    sizes();
    return { svg: p.join(''), scale };
  };
  const boxTop = planY + 8;
  const boxH = planH - 8 - 34; // room under the plan for its dimensions and key
  // The model itself from above where it can be drawn; the layout sheet has the numbered plan.
  const picture = topView?.(model, { x0: bx0, x1: bx1, y0: by0, y1: by1 });
  p.push(T(planX, planY + 2.6, picture ? '1. 3D VIEW FROM ABOVE' : '1. ARRAY ON THE ROOF', 2, { w: 700, ls: 0.2 }));
  const main = drawPlan(planX, boxTop, planW, boxH, true, 'main', picture);
  const scale = main.scale;
  p.push(main.svg);
  // Under the plan: what is where, and the scale.
  let ky = boxTop + boxH + 9;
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
    p.push(`<rect x="${planX + (si % 3) * 48}" y="${(ky - 1.8 + Math.floor(si / 3) * 3.4).toFixed(2)}" width="3" height="2" rx="0.5" fill="#fff" stroke="${c}" stroke-width="0.4"/>` + T(planX + 4.5 + (si % 3) * 48, ky + Math.floor(si / 3) * 3.4, `String S${si + 1}: ${n} modules`, 1.6));
  }
  ky += Math.ceil(strings / 3) * 3.4;
  p.push(TW(planX, ky + 0.6, `${edge < SOLAR_EDGE - 0.03 ? `Modules come within ${Math.max(0, edge).toFixed(2)} m of a roof edge, inside the ${SOLAR_EDGE} m wind edge zone: clamps and rails there to be designed for the edge uplift.` : `Modules kept ${SOLAR_EDGE} m from roof edges, ridges and verges (wind edge zones).`} ${picture ? 'Module numbers (S1.1…) are on the Solar PV layout sheet.' : 'Labels S1.1… give string and position in it, for wiring and commissioning records.'}`, 1.4, 105, { c: INK3 }, 3).svg);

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
    ...(sloped.length ? [{ sym: 'text' as const, tag: '→', label: 'Roof fall, arrow to the low edge; dimensions are the roof on plan, mm' }] : []),
    { sym: 'text', tag: 'kWp', label: 'Array power at STC (1000 W/m², 25 °C)' },
    { sym: 'text', tag: 'Voc', label: 'Open-circuit voltage; Isc short-circuit current' },
    { sym: 'text', tag: 'MPPT', label: 'Maximum power point tracker (inverter input)' },
  ];

  /* ── Before and after, side by side ─────────────────────────────── */
  const mid = 10;
  const colW = (A.w - mid) / 2;
  const sideH = A.h - 42; // titles and grid bubbles above, dimensions and captions below
  const area = (sloped.length ? sloped : planes).reduce((t, pl) => t + polyArea(pl.pts), 0);
  const cover = panels.reduce((t, q) => t + q.width * q.depth, 0);
  const side = (x: number, name: string, withPanels: boolean, id: string, caption: string) => {
    // Room at the left for the grid letters and at the right for the dimensions.
    const d = drawPlan(x + 5, A.y + 14, colW - 10, sideH, withPanels, id);
    const y = A.y + 14 + sideH + 14;
    return T(x, A.y + 3, name, 2.4, { w: 700, ls: 0.2 }) + d.svg + L(x, y - 4, x + colW, y - 4, RULE, 0.15) + T(x, y, `SCALE 1:${d.scale} AT A3`, 1.6, { w: 700, c: INK2 }) + TW(x, y + 3.6, caption, 1.6, 150, { c: INK2 }, 3).svg;
  };
  const pitches = [...new Set(sloped.map((pl) => pl.pitch))].map((v) => `${v}°`).join(' and ');
  const pair = [
    side(A.x, 'A. ROOF WITHOUT PANELS', false, 'bare', `Roof: ${area.toFixed(1)} m² on plan${pitches ? `, falling ${pitches}` : ''}.`),
    L(A.x + colW + mid / 2, A.y, A.x + colW + mid / 2, A.y + A.h - 4, RULE, 0.2),
    side(A.x + colW + mid, 'B. ROOF WITH PANELS', true, 'pv', `${panels.length} modules, ${kwp.toFixed(2)} kWp, covering ${cover.toFixed(1)} m² on plan. ${byMount.map(({ m }) => mountText[m]).join('; ')}.`),
  ].join('');
  return [
    { title: 'Solar PV layout', body: pair, legend: legend.filter((e) => e.tag !== 'Voc' && e.tag !== 'MPPT'), asShown: true, north: true },
    { title: 'Solar PV system', body: p.join(''), legend, asShown: true, north: true },
  ];
}

