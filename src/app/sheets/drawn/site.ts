/**
 * Location plan and site plan, as submitted for approval: the plot among its roads and
 * neighbours, the building on it with setbacks, the areas, and the garbage storage area.
 * What the model does not know (road widths, neighbouring buildings, plot number) is assumed
 * and every assumption is written on the sheet.
 */
import type { BuildingProject, PlotSide } from '../../../model/types';
import { getSite } from '../../../model/types';
import { computeTotalFloorArea } from '../../../engine/geometry';
import { siteLayout } from '../../drawing/model3d/site';
import { buildFrame } from '../../drawing/model3d/faces';
import { DRAWING_AREA, SCALES, type LegendEntry } from '../../../export/sheet';
import { dataBox, INK, INK2, INK3, L, RECT, T, TW } from './svg';
import { geoFrame, KIND_WIDTH, qiblaBearing, type XY } from '../../../model/siteGeo';
import type { DrawnPage } from './electrical';

const A = DRAWING_AREA;
const SIDES: PlotSide[] = ['N', 'E', 'S', 'W'];
const mm = (m: number) => Math.round(m * 1000).toLocaleString('en-US').replace(/,/g, ' ');
const OUT: Record<PlotSide, { x: number; y: number }> = { N: { x: 0, y: -1 }, S: { x: 0, y: 1 }, W: { x: -1, y: 0 }, E: { x: 1, y: 0 } };
const SIDE_NAME: Record<PlotSide, string> = { N: 'north', E: 'east', S: 'south', W: 'west' };
/** Assumed when not known: a local island road, and single-storey houses next door. */
export const ASSUMED_ROAD_WIDTH = 6;
export const ASSUMED_NEIGHBOUR = { storeys: 1, height: 4.5 };
/** Regulation 2019/R-1002 cl. 21: garbage storage of at least 1.5% of the footprint. */
const GARBAGE_SHARE = 0.015;
const GARBAGE_THRESHOLD_M2 = 1000 * 0.09290304; // 1,000 sq ft

type Box = { x0: number; y0: number; x1: number; y1: number };
type Pt = { x: number; y: number };

const polyArea = (q: Pt[]) => Math.abs(q.reduce((t, a, i) => { const b = q[(i + 1) % q.length]; return t + a.x * b.y - b.x * a.y; }, 0)) / 2;
const inPoly = (q: Pt[], p: Pt) => {
  let c = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++)
    if (q[i].y > p.y !== q[j].y > p.y && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) c = !c;
  return c;
};
const boxIn = (q: Pt[], b: Box) => [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }].every((p) => inPoly(q, p));
/** Where a ray from `o` along `d` first meets the outline, or null. */
function hitPoly(q: Pt[], o: Pt, d: Pt): Pt | null {
  let best = Infinity;
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    const b = q[(i + 1) % q.length];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = d.x * ey - d.y * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a.x - o.x) * ey - (a.y - o.y) * ex) / den;
    const u = ((a.x - o.x) * d.y - (a.y - o.y) * d.x) / den;
    if (t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, t);
  }
  return best < Infinity ? { x: o.x + d.x * best, y: o.y + d.y * best } : null;
}

export interface SiteFacts {
  plot: { x: number; y: number; w: number; d: number };
  /** The property line as drawn on both sheets (a rectangle when not on the map). */
  outline: Pt[];
  plotArea: number;
  /** Plot line to the outside face of the walls, square to the walls. */
  setbacks: Record<PlotSide, { m: number; from: Pt; to: Pt }>;
  footprint: Box & { area: number };
  openArea: number;
  floorArea: number;
  roads: { side: PlotSide; width: number; name?: string; assumed: boolean; basis?: string }[];
  neighbours: { side: PlotSide; storeys: number; height: number; assumed: boolean; basis?: string }[];
  garbage: { x: number; y: number; w: number; d: number; area: number; required: number; mandatory: boolean; placed: boolean };
  eave: Box;
  ridge: number;
  plotNumber: string | null;
  location: string;
  /** Where the plot is (the map pin), when located. */
  coords: { lat: number; lng: number } | null;
  assumptions: string[];
}

/** Everything the two sheets state, from the model and (where it is silent) assumptions. */
export function siteFacts(model: BuildingProject): SiteFacts {
  const s = getSite(model);
  const lay = siteLayout(model);
  const plot = lay.plot;
  const g0 = model.levels[0];
  const ext = g0.walls.filter((w) => w.isExterior);
  const walls = ext.length ? ext : g0.walls;
  const fx = walls.flatMap((w) => [w.start.x - w.thickness / 2, w.end.x - w.thickness / 2, w.start.x + w.thickness / 2, w.end.x + w.thickness / 2]);
  const fy = walls.flatMap((w) => [w.start.y - w.thickness / 2, w.end.y - w.thickness / 2, w.start.y + w.thickness / 2, w.end.y + w.thickness / 2]);
  const fp = { x0: Math.min(...fx), x1: Math.max(...fx), y0: Math.min(...fy), y1: Math.max(...fy) };
  const fpArea = (fp.x1 - fp.x0) * (fp.y1 - fp.y0);
  const outline = lay.outline;
  const plotArea = polyArea(outline);
  // Off the middle of each face, so the dimension clears the plot side's own length label.
  const fmx = (fp.x0 + fp.x1) / 2 + (fp.x1 - fp.x0) * 0.22;
  const fmy = (fp.y0 + fp.y1) / 2 + (fp.y1 - fp.y0) * 0.22;
  const sbOf = (from: Pt, d: Pt) => {
    const to = hitPoly(outline, from, d) ?? from;
    return { m: Math.hypot(to.x - from.x, to.y - from.y), from, to };
  };
  const setbacks: SiteFacts['setbacks'] = {
    N: sbOf({ x: fmx, y: fp.y0 }, { x: 0, y: -1 }),
    S: sbOf({ x: fmx, y: fp.y1 }, { x: 0, y: 1 }),
    W: sbOf({ x: fp.x0, y: fmy }, { x: -1, y: 0 }),
    E: sbOf({ x: fp.x1, y: fmy }, { x: 1, y: 0 }),
  };
  const assumptions: string[] = [];

  const gateSides = [...new Set(s.gates.map((g) => g.side))];
  const roads: SiteFacts['roads'] = s.roads?.length
    ? s.roads.map((r) => ({ ...r, assumed: !!r.assumed }))
    : (gateSides.length ? gateSides : (['S'] as PlotSide[])).map((side) => ({ side, width: ASSUMED_ROAD_WIDTH, assumed: true }));
  for (const r of roads.filter((x) => x.assumed))
    assumptions.push(
      r.basis === 'map'
        ? `Road on the ${SIDE_NAME[r.side]} side measured as ${r.width.toFixed(1)} m wide from the satellite map and OpenStreetMap (not surveyed).`
        : `Road on the ${SIDE_NAME[r.side]} side taken as ${r.width.toFixed(1)} m wide (not surveyed).`
    );
  const roadSides = new Set(roads.map((r) => r.side));
  const neighbours: SiteFacts['neighbours'] = s.neighbours?.length
    ? s.neighbours.map((n) => ({ ...n, assumed: !!n.assumed }))
    : SIDES.filter((x) => !roadSides.has(x)).map((side) => ({ side, ...ASSUMED_NEIGHBOUR, assumed: true }));
  const assumedN = neighbours.filter((n) => n.assumed);
  const sidesTxt = (l: { side: PlotSide }[]) => `${l.map((n) => SIDE_NAME[n.side]).join(', ')} side${l.length > 1 ? 's' : ''}`;
  if (assumedN.length)
    assumptions.push(
      assumedN.every((n) => n.basis === 'map')
        ? `Buildings on the ${sidesTxt(assumedN)} are on the map without their height: taken as ${assumedN[0].storeys} storey, about ${assumedN[0].height.toFixed(1)} m high (not surveyed).`
        : `Buildings on the ${sidesTxt(assumedN)} taken as ${ASSUMED_NEIGHBOUR.storeys} storey, about ${ASSUMED_NEIGHBOUR.height.toFixed(1)} m high (not surveyed).`
    );
  const emptyN = neighbours.filter((n) => n.storeys === 0);
  if (emptyN.length) assumptions.push(`No building is mapped on the ${sidesTxt(emptyN)} (OpenStreetMap); confirm on site.`);
  if (s.geo?.plot && s.geo.plotSource === 'auto') assumptions.push('Plot outline estimated from the roads and neighbouring buildings on the map; confirm against the land registry plan.');
  else if (s.geo?.plot && s.geo.plotSource === 'typed') assumptions.push('Plot outline as entered in the app; its position on the map is approximate. Confirm against the land registry plan.');
  else if (s.geo && s.geo.plotSource !== 'osm' && s.geo.plot) assumptions.push('Plot outline traced on the satellite image; confirm against the land registry plan.');
  if (!s.plotNumber) assumptions.push(s.geo ? 'Plot number to be confirmed from the land registry plan.' : 'Plot number and the plot’s position in its block to be confirmed from the land registry plan; the location plan is schematic.');

  // Garbage store: on the road side, in the corner away from the gate, clear of the building.
  const required = GARBAGE_SHARE * fpArea;
  const side = Math.max(1.2, Math.sqrt(required));
  let garbage = s.garbage ? { ...s.garbage } : null;
  if (!garbage) {
    const inset = s.boundaryThickness + 0.1;
    const road = roads[0]?.side ?? 'S';
    const gatesHere = lay.gates.filter((g) => g.gate.side === road).map((g) => ({ x0: Math.min(g.span.a.x, g.span.b.x) - 0.5, x1: Math.max(g.span.a.x, g.span.b.x) + 0.5, y0: Math.min(g.span.a.y, g.span.b.y) - 1.2, y1: Math.max(g.span.a.y, g.span.b.y) + 1.2 }));
    const clear = (b: Box) => !(b.x0 < fp.x1 + 0.3 && b.x1 > fp.x0 - 0.3 && b.y0 < fp.y1 + 0.3 && b.y1 > fp.y0 - 0.3) && gatesHere.every((g) => !(b.x0 < g.x1 && b.x1 > g.x0 && b.y0 < g.y1 && b.y1 > g.y0));
    const cands: Box[] = [];
    const { x, y, w, d } = plot;
    if (road === 'S' || road === 'N') {
      const yy = road === 'S' ? y + d - inset - side : y + inset;
      cands.push({ x0: x + inset, x1: x + inset + side, y0: yy, y1: yy + side }, { x0: x + w - inset - side, x1: x + w - inset, y0: yy, y1: yy + side });
    } else {
      const xx = road === 'E' ? x + w - inset - side : x + inset;
      cands.push({ x0: xx, x1: xx + side, y0: y + inset, y1: y + inset + side }, { x0: xx, x1: xx + side, y0: y + d - inset - side, y1: y + d - inset });
    }
    const gc = lay.gates[0] ? { x: (lay.gates[0].span.a.x + lay.gates[0].span.b.x) / 2, y: (lay.gates[0].span.a.y + lay.gates[0].span.b.y) / 2 } : null;
    const far = (b: Box) => (gc ? Math.hypot((b.x0 + b.x1) / 2 - gc.x, (b.y0 + b.y1) / 2 - gc.y) : 0);
    // On an irregular plot, slide each candidate inward along the road until it sits inside the line.
    const along = road === 'S' || road === 'N' ? { x: 1, y: 0 } : { x: 0, y: 1 };
    const inward = (b: Box, sgn: number): Box => {
      for (let k = 0; k <= 60; k++) {
        const o = k * 0.1 * sgn;
        const bb = { x0: b.x0 + along.x * o, x1: b.x1 + along.x * o, y0: b.y0 + along.y * o, y1: b.y1 + along.y * o };
        if (boxIn(outline, bb)) return bb;
      }
      return b;
    };
    cands.splice(0, 2, inward(cands[0], 1), inward(cands[1], -1));
    const pick = cands.filter(clear).sort((a, b) => far(b) - far(a))[0] ?? cands[0];
    garbage = { x: pick.x0, y: pick.y0, w: pick.x1 - pick.x0, d: pick.y1 - pick.y0 };
  }
  const mandatory = fpArea >= GARBAGE_THRESHOLD_M2;
  assumptions.push(
    `Garbage store sized at 1.5% of the building footprint (Regulation 2019/R-1002 cl. 21(a), (b)): ${required.toFixed(2)} m² needed, ${(garbage.w * garbage.d).toFixed(2)} m² shown.${mandatory ? '' : ' Footprint is under 1,000 sq ft, so provided although not mandatory.'}${s.garbage ? '' : ' Position proposed; confirm on site.'}`
  );
  const frame = buildFrame(model);
  return {
    plot,
    outline,
    plotArea,
    setbacks,
    footprint: { ...fp, area: fpArea },
    openArea: plotArea - fpArea,
    floorArea: computeTotalFloorArea(model),
    roads,
    neighbours,
    garbage: { ...garbage, area: garbage.w * garbage.d, required, mandatory, placed: !!s.garbage },
    eave: { x0: frame.bounds.minX, y0: frame.bounds.minY, x1: frame.bounds.maxX, y1: frame.bounds.maxY },
    ridge: frame.ridgeZ,
    plotNumber: s.plotNumber ?? null,
    location: model.meta.location || '',
    coords: s.geo ? s.geo.center : null,
    assumptions,
  };
}

/* ── Drawing helpers (millimetres on the sheet) ─────────────────────── */

interface Map2 {
  X: (x: number) => number;
  Y: (y: number) => number;
  m: number;
  scale: number;
}
/** The largest true scale at which the extent fits the given part of the drawing area. */
function place(e: Box, w: number, h: number, min: number): Map2 {
  const W = e.x1 - e.x0;
  const H = e.y1 - e.y0;
  const scale = SCALES.find((s) => s >= min && (W * 1000) / s <= w && (H * 1000) / s <= h) ?? 1000;
  const m = 1000 / scale;
  const ox = A.x + (w - W * m) / 2 - e.x0 * m;
  const oy = A.y + (h - H * m) / 2 - e.y0 * m;
  return { X: (x) => ox + x * m, Y: (y) => oy + y * m, m, scale };
}
const rect = (M: Map2, b: Box, o: Parameters<typeof RECT>[4] = {}) => RECT(M.X(b.x0), M.Y(b.y0), (b.x1 - b.x0) * M.m, (b.y1 - b.y0) * M.m, o);
const DEFS = `<defs>
<pattern id="st-hatch" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="1.6" stroke="${INK2}" stroke-width="0.18"/></pattern>
<pattern id="st-bin" width="1.1" height="1.1" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="1.1" stroke="#B42318" stroke-width="0.22"/><line x1="0" y1="0" x2="1.1" y2="0" stroke="#B42318" stroke-width="0.22"/></pattern>
<pattern id="st-road" width="2.4" height="2.4" patternUnits="userSpaceOnUse"><circle cx="1.2" cy="1.2" r="0.12" fill="${INK3}"/></pattern>
</defs>`;
/** Feet and inches, as printed under the millimetres: [69'-3"]. */
const ftIn = (m: number) => {
  const inch = Math.round(Math.abs(m) / 0.0254);
  return inch % 12 ? `[${Math.floor(inch / 12)}'-${inch % 12}"]` : `[${Math.floor(inch / 12)}']`;
};
/** Whole feet, for road widths and heights ("30FT"). */
const ft = (m: number) => `${Math.round(m / 0.3048)}FT`;
const sqft = (a: number) => `${Math.round(a / 0.09290304).toLocaleString('en-US')} sq ft`;
/** A dimension: millimetres above the line and, given the length `m`, feet and inches below it. */
const dimH = (x0: number, x1: number, y: number, txt: string, size = 1.9, m?: number) =>
  L(x0, y, x1, y, INK2, 0.13) + L(x0 - 0.7, y + 0.7, x0 + 0.7, y - 0.7, INK, 0.28) + L(x1 - 0.7, y + 0.7, x1 + 0.7, y - 0.7, INK, 0.28) + T((x0 + x1) / 2, y - 0.9, txt, size, { a: 'middle' }) + (m != null && Math.abs(x1 - x0) > size * 5 ? T((x0 + x1) / 2, y + size * 0.95, ftIn(m), size * 0.8, { a: 'middle', c: INK2 }) : '');
const dimV = (y0: number, y1: number, x: number, txt: string, size = 1.9, m?: number) =>
  L(x, y0, x, y1, INK2, 0.13) + L(x - 0.7, y0 + 0.7, x + 0.7, y0 - 0.7, INK, 0.28) + L(x - 0.7, y1 + 0.7, x + 0.7, y1 - 0.7, INK, 0.28) + T(x - 0.9, (y0 + y1) / 2, txt, size, { a: 'middle', rot: -90 }) + (m != null && Math.abs(y1 - y0) > size * 5 ? T(x + size * 0.95, (y0 + y1) / 2, ftIn(m), size * 0.8, { a: 'middle', rot: -90, c: INK2 }) : '');
const halo = (x: number, y: number, s: string, size: number, o: { w?: number; c?: string; a?: 'start' | 'middle' | 'end'; rot?: number } = {}) =>
  `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-size="${size}" font-weight="${o.w ?? 400}" fill="${o.c ?? INK}" text-anchor="${o.a ?? 'middle'}" stroke="#fff" stroke-width="0.8" style="paint-order:stroke"${o.rot ? ` transform="rotate(${o.rot} ${x.toFixed(2)} ${y.toFixed(2)})"` : ''}>${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`;

/** Notes column on the right of the drawing area. */
const COL_W = 88;
function notesColumn(blocks: { title: string; rows: [string, string][] }[], assumptions: string[]) {
  const x = A.x + A.w - COL_W;
  let y = A.y;
  const out: string[] = [];
  for (const b of blocks) {
    const box = dataBox(x, y, COL_W, b.title, b.rows, 1.75);
    out.push(box.svg);
    y += box.h + 4;
  }
  if (assumptions.length) {
    out.push(RECT(x, y, COL_W, 5, { fill: '#FFF4E5', stroke: '#B54708', sw: 0.3 }) + T(x + 2, y + 3.5, 'ASSUMPTIONS · TO BE VERIFIED', 1.9, { w: 700, c: '#B54708', ls: 0.2 }));
    let yy = y + 9;
    for (const [i, a] of assumptions.entries()) {
      const t = TW(x + 5, yy, a, 1.7, 60, { c: INK }, 6);
      out.push(T(x + 1.5, yy, `${i + 1}.`, 1.7, { w: 700 }) + t.svg);
      yy += t.h + 1.2;
    }
    out.push(RECT(x, y, COL_W, yy - y, { fill: 'none', stroke: '#B54708', sw: 0.3 }));
  }
  return out.join('');
}

/* ── Location plan ─────────────────────────────────────────────────── */

const fmtLat = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(6)}° ${v >= 0 ? pos : neg}`;
const pts = (M: Map2, l: XY[]) => l.map((q) => `${M.X(q.x).toFixed(2)},${M.Y(q.y).toFixed(2)}`).join(' ');

/** The plot among the real roads and buildings, from the map picker. */
function mappedLocationPage(model: BuildingProject, f: SiteFacts): DrawnPage | null {
  const s = getSite(model);
  const g = s.geo;
  const fr = geoFrame(s);
  if (!g || !fr || (!g.roads.length && !g.buildings.length && !g.coast?.length)) return null;
  const P = f.plot;
  const W = A.w - COL_W - 6;
  const H = A.h - 10;
  const c = { x: P.x + P.w / 2, y: P.y + P.d / 2 };
  // About 90 m round the plot, then widened to fill the drawing area at the scale chosen.
  const half = Math.max(40, Math.max(P.w, P.d) * 2);
  const M0 = place({ x0: c.x - half, x1: c.x + half, y0: c.y - half * 0.75, y1: c.y + half * 0.75 }, W, H, 200);
  const hw = (W / M0.m) / 2;
  const hh = (H / M0.m) / 2;
  const M = place({ x0: c.x - hw, x1: c.x + hw, y0: c.y - hh, y1: c.y + hh }, W, H, M0.scale);
  const p: string[] = [DEFS, `<clipPath id="st-loc"><rect x="${A.x}" y="${A.y}" width="${W}" height="${H}"/></clipPath>`, `<g clip-path="url(#st-loc)">`];
  p.push(RECT(A.x, A.y, W, H, { fill: '#FBFAF7', stroke: 'none' }));
  const roads = g.roads.map((r) => ({ ...r, w: r.width ?? KIND_WIDTH[r.kind ?? ''] ?? 6, pl: r.pts.map(fr.toPlan) }));
  const coast = (g.coast ?? []).map((l) => l.map(fr.toPlan));
  // The shoreline, where it comes into view.
  for (const l of coast) p.push(`<polyline points="${pts(M, l)}" fill="none" stroke="#4A7FA7" stroke-width="0.5" stroke-dasharray="3 0.8"/>`);
  // Road edges first, then the surface over them, so crossings merge.
  for (const r of roads) p.push(`<polyline points="${pts(M, r.pl)}" fill="none" stroke="${INK3}" stroke-width="${(r.w * M.m + 0.35).toFixed(2)}" stroke-linejoin="round" stroke-linecap="round"/>`);
  for (const r of roads) p.push(`<polyline points="${pts(M, r.pl)}" fill="none" stroke="#ECEAE4" stroke-width="${(r.w * M.m).toFixed(2)}" stroke-linejoin="round" stroke-linecap="round"/>`);
  for (const b of g.buildings) p.push(`<polygon points="${pts(M, b.pts.map(fr.toPlan))}" fill="url(#st-hatch)" stroke="${INK3}" stroke-width="0.2"/>`);
  // The site.
  const outline = g.plot && g.plot.length >= 3 ? g.plot.map(fr.toPlan) : [{ x: P.x, y: P.y }, { x: P.x + P.w, y: P.y }, { x: P.x + P.w, y: P.y + P.d }, { x: P.x, y: P.y + P.d }];
  p.push(`<polygon points="${pts(M, outline)}" fill="#FDECEA" stroke="#B42318" stroke-width="0.6"/>`);
  p.push(rect(M, f.footprint, { fill: INK2, stroke: INK, sw: 0.25 }));
  // Road names, once each, along the longest straight piece inside the view.
  const named = new Map<string, { a: XY; b: XY; len: number; w: number }>();
  const nameW = new Map<string, number>(f.roads.filter((r) => r.name).map((r) => [r.name!, r.width]));
  for (const r of roads) {
    if (!r.name) continue;
    for (let i = 0; i + 1 < r.pl.length; i++) {
      const a = r.pl[i];
      const b = r.pl[i + 1];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (Math.abs(mid.x - c.x) > hw * 0.85 || Math.abs(mid.y - c.y) > hh * 0.85) continue;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len > (named.get(r.name)?.len ?? 0)) named.set(r.name, { a, b, len, w: r.w });
    }
  }
  for (const [name, q] of named) {
    let ang = (Math.atan2(q.b.y - q.a.y, q.b.x - q.a.x) * 180) / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang < -90) ang += 180;
    const x = M.X((q.a.x + q.b.x) / 2);
    const y = M.Y((q.a.y + q.b.y) / 2);
    const size = Math.min(2.4, Math.max(1.5, q.w * M.m * 0.55));
    p.push(halo(x, y + size * 0.35, `${name.toUpperCase()} - ${ft(nameW.get(name) ?? q.w)}`, size, { w: 700, c: INK2, rot: ang }));
  }
  const sx = M.X(c.x);
  const sy = Math.max(...outline.map((q) => M.Y(q.y)));
  p.push(halo(sx, sy + 4.5, 'SITE', 3, { w: 800, c: '#B42318' }));
  p.push(halo(sx, sy + 7.6, f.plotNumber ? `PLOT ${f.plotNumber}` : 'PLOT No. TO BE CONFIRMED', 1.8, { w: 600, c: '#B42318' }));
  p.push('</g>', RECT(A.x, A.y, W, H, { fill: 'none', stroke: INK3, sw: 0.2 }));
  if (coast.length) p.push(keyPlan(coast, roads.map((r) => r.pl), outline, { x0: c.x - hw, x1: c.x + hw, y0: c.y - hh, y1: c.y + hh }, A.x + W - 2, A.y + 2, Math.min(56, W * 0.3), Math.min(56, H * 0.38), f.location));
  const ml = [...new Set(g.buildings.map((b) => b.src).filter((x) => x === 'google' || x === 'microsoft'))];
  const credit = `Roads${coast.length ? ', shoreline' : ''} and buildings: © OpenStreetMap contributors${ml.includes('google') ? '; Google Open Buildings (CC BY 4.0)' : ''}${ml.includes('microsoft') ? '; Microsoft Building Footprints (ODbL)' : ''}${ml.length ? ', via Overture Maps' : ''}`;
  const plotFrom = g.plotSource === 'auto' ? 'plot estimated from the roads and neighbouring buildings' : g.plotSource === 'osm' ? 'plot from OpenStreetMap' : g.plotSource === 'typed' ? 'plot outline as entered' : 'plot from the satellite image';
  p.push(T(A.x, A.y + A.h - 1, `${credit}. ${plotFrom[0].toUpperCase()}${plotFrom.slice(1)}, ${f.location || 'island to be stated'}. Verify against the land registry plan.`, 1.75, { c: INK2 }));
  p.push(
    notesColumn(
      [
        {
          title: 'Location',
          rows: [
            ['Island', f.location || 'To be stated'],
            ['Coordinates', `${fmtLat(g.center.lat, 'N', 'S')}, ${fmtLat(g.center.lng, 'E', 'W')}`],
            ['Plot number', f.plotNumber ?? 'To be confirmed'],
            ['Plot size', `${P.w.toFixed(2)} × ${P.d.toFixed(2)} m`],
            ['Plot area', `${f.plotArea.toFixed(1)} m² (${sqft(f.plotArea)})`],
            ['True north', `${Math.abs(fr.northDeg).toFixed(1)}° ${fr.northDeg >= 0 ? 'clockwise' : 'anticlockwise'} of sheet north`],
            ['Qibla bearing', `${qiblaBearing(g.center).toFixed(1)}° from true north`],
            ...f.roads.map((r) => [`Road, ${SIDE_NAME[r.side]}`, `${r.name ? `${r.name}, ` : ''}${r.width.toFixed(1)} m (${ft(r.width)})${r.assumed ? ', from map' : ''}`] as [string, string]),
          ],
        },
      ],
      f.assumptions.filter((a) => !a.startsWith('Garbage'))
    )
  );
  const legend: LegendEntry[] = [
    { sym: 'block', label: 'The site (this application)' },
    { sym: 'dashed', color: INK3, label: 'Existing buildings, hatched' },
    { sym: 'note', label: 'Roads, drawn to their width' },
    ...(coast.length ? [{ sym: 'dashed' as const, color: '#4A7FA7', label: 'Shoreline (OpenStreetMap)' }] : []),
  ];
  return { title: 'Location plan', body: p.join(''), legend, scale: M.scale, north: true };
}

/**
 * The whole island at a small scale in the top-right corner of the location plan: shoreline,
 * streets, the site as a red dot and the extent of the main view. (x1, y0) is its top-right.
 */
function keyPlan(coast: XY[][], roads: XY[][], site: XY[], view: Box, x1: number, y0: number, bw: number, bh: number, island: string): string {
  const all = coast.flat();
  const e = { x0: Math.min(...all.map((q) => q.x)), x1: Math.max(...all.map((q) => q.x)), y0: Math.min(...all.map((q) => q.y)), y1: Math.max(...all.map((q) => q.y)) };
  const head = 5;
  const k = Math.min((bw - 4) / Math.max(1, e.x1 - e.x0), (bh - head - 4) / Math.max(1, e.y1 - e.y0));
  const w = (e.x1 - e.x0) * k + 4;
  const h = (e.y1 - e.y0) * k + head + 4;
  const ox = x1 - w;
  const X = (x: number) => ox + 2 + (x - e.x0) * k;
  const Y = (y: number) => y0 + head + 2 + (y - e.y0) * k;
  const line = (l: XY[]) => l.map((q) => `${X(q.x).toFixed(2)},${Y(q.y).toFixed(2)}`).join(' ');
  const o: string[] = [`<g>`, RECT(ox, y0, w, h, { fill: '#FFFFFF', stroke: INK3, sw: 0.2 })];
  o.push(`<clipPath id="st-key"><rect x="${ox}" y="${y0 + head}" width="${w}" height="${h - head}"/></clipPath><g clip-path="url(#st-key)">`);
  for (const l of coast) {
    const ring = l.length > 3 && Math.hypot(l[0].x - l[l.length - 1].x, l[0].y - l[l.length - 1].y) < 1;
    o.push(ring ? `<polygon points="${line(l)}" fill="#F3F0E8" stroke="#4A7FA7" stroke-width="0.3"/>` : `<polyline points="${line(l)}" fill="none" stroke="#4A7FA7" stroke-width="0.3"/>`);
  }
  for (const l of roads) o.push(`<polyline points="${line(l)}" fill="none" stroke="${INK3}" stroke-width="0.2"/>`);
  o.push(`<rect x="${X(view.x0).toFixed(2)}" y="${Y(view.y0).toFixed(2)}" width="${((view.x1 - view.x0) * k).toFixed(2)}" height="${((view.y1 - view.y0) * k).toFixed(2)}" fill="none" stroke="${INK2}" stroke-width="0.25" stroke-dasharray="1 0.6"/>`);
  const sx = site.reduce((a, q) => a + q.x, 0) / site.length;
  const sy = site.reduce((a, q) => a + q.y, 0) / site.length;
  o.push(`<circle cx="${X(sx).toFixed(2)}" cy="${Y(sy).toFixed(2)}" r="1.1" fill="#B42318" stroke="#FFFFFF" stroke-width="0.3"/>`, '</g>');
  o.push(T(ox + 2, y0 + 3.4, `KEY PLAN${island ? ` · ${island.split(',')[0].trim().toUpperCase()}` : ''} · NTS`, 1.7, { w: 700, c: INK2 }), '</g>');
  return o.join('');
}

function locationPage(f: SiteFacts): DrawnPage {
  const P = f.plot;
  const roadOf = (s: PlotSide) => f.roads.find((r) => r.side === s);
  // The block around the plot: a plot-sized neighbour on each side, roads where there are roads.
  const span = (s: PlotSide) => (roadOf(s) ? roadOf(s)!.width : 0) + (s === 'N' || s === 'S' ? P.d : P.w);
  const e: Box = { x0: P.x - span('W') - 2, x1: P.x + P.w + span('E') + 2, y0: P.y - span('N') - 2, y1: P.y + P.d + span('S') + 2 };
  const M = place(e, A.w - COL_W - 6, A.h - 10, 200);
  const p: string[] = [DEFS];
  // Roads: bands across the whole block.
  for (const r of f.roads) {
    const b: Box =
      r.side === 'N' ? { x0: e.x0, x1: e.x1, y0: P.y - r.width, y1: P.y } : r.side === 'S' ? { x0: e.x0, x1: e.x1, y0: P.y + P.d, y1: P.y + P.d + r.width } : r.side === 'W' ? { x0: P.x - r.width, x1: P.x, y0: e.y0, y1: e.y1 } : { x0: P.x + P.w, x1: P.x + P.w + r.width, y0: e.y0, y1: e.y1 };
    p.push(rect(M, b, { fill: '#ECEAE4', stroke: 'none' }) + rect(M, b, { fill: 'url(#st-road)', stroke: 'none' }));
    const label = `${(r.name ?? 'ROAD').toUpperCase()} · ${r.width.toFixed(1)} m WIDE${r.assumed ? ' (ASSUMED)' : ''}`;
    const cx = M.X((b.x0 + b.x1) / 2);
    const cy = M.Y((b.y0 + b.y1) / 2);
    if (r.side === 'N' || r.side === 'S') p.push(halo(M.X(P.x + P.w / 2), cy + 0.8, label, 2.4, { w: 700, c: INK2 }));
    else p.push(halo(cx + 0.8, M.Y(P.y + P.d / 2), label, 2.4, { w: 700, c: INK2, rot: -90 }));
  }
  // Neighbouring plots (schematic): the 3 × 3 block, less the roads.
  const cols = [P.x - span('W'), P.x, P.x + P.w + (roadOf('E')?.width ?? 0)];
  const rows = [P.y - span('N'), P.y, P.y + P.d + (roadOf('S')?.width ?? 0)];
  for (const [i, x] of cols.entries())
    for (const [j, y] of rows.entries()) {
      if (i === 1 && j === 1) continue;
      const b = { x0: x, x1: x + P.w, y0: y, y1: y + P.d };
      p.push(rect(M, b, { fill: 'none', stroke: INK3, sw: 0.2, dash: '2 1' }));
      const n = f.neighbours.find((q) => (q.side === 'W' && i === 0 && j === 1) || (q.side === 'E' && i === 2 && j === 1) || (q.side === 'N' && i === 1 && j === 0) || (q.side === 'S' && i === 1 && j === 2));
      if (n) p.push(halo(M.X(x + P.w / 2), M.Y(y + P.d / 2), 'NEIGHBOUR', 2, { w: 700, c: INK2 }) + halo(M.X(x + P.w / 2), M.Y(y + P.d / 2) + 3, `${n.storeys} storey, approx. ${n.height.toFixed(1)} m${n.assumed ? ' (assumed)' : ''}`, 1.7, { c: INK2 }));
    }
  // The site.
  const site = { x0: P.x, x1: P.x + P.w, y0: P.y, y1: P.y + P.d };
  p.push(rect(M, site, { fill: '#FDECEA', stroke: '#B42318', sw: 0.6 }));
  p.push(rect(M, f.footprint, { fill: INK2, stroke: INK, sw: 0.25 }));
  p.push(halo(M.X(P.x + P.w / 2), M.Y(f.footprint.y1) + 4.5, 'SITE', 3, { w: 800, c: '#B42318' }));
  p.push(halo(M.X(P.x + P.w / 2), M.Y(f.footprint.y1) + 7.6, f.plotNumber ? `PLOT ${f.plotNumber}` : 'PLOT No. TO BE CONFIRMED', 1.8, { w: 600, c: '#B42318' }));
  p.push(dimH(M.X(P.x), M.X(P.x + P.w), M.Y(P.y) - 3, mm(P.w), 1.9, P.w) + dimV(M.Y(P.y), M.Y(P.y + P.d), M.X(P.x) - 3, mm(P.d), 1.9, P.d));
  p.push(T(A.x, A.y + A.h - 1, `Schematic location of the plot in its block, ${f.location || 'island to be stated'}. Not to the registry: verify against the land registry plan.`, 1.75, { c: INK2 }));
  p.push(
    notesColumn(
      [
        {
          title: 'Location',
          rows: [
            ['Island', f.location || 'To be stated'],
            ['Plot number', f.plotNumber ?? 'To be confirmed'],
            ['Plot size', `${P.w.toFixed(2)} × ${P.d.toFixed(2)} m`],
            ['Plot area', `${f.plotArea.toFixed(1)} m² (${Math.round(f.plotArea / 0.09290304).toLocaleString('en-US')} sq ft)`],
            ...f.roads.map((r) => [`Road, ${SIDE_NAME[r.side]}`, `${r.width.toFixed(1)} m${r.assumed ? ' (assumed)' : ''}`] as [string, string]),
          ],
        },
      ],
      f.assumptions.filter((a) => !a.startsWith('Garbage'))
    )
  );
  const legend: LegendEntry[] = [
    { sym: 'block', label: 'The site (this application)' },
    { sym: 'dashed', color: INK3, label: 'Neighbouring plots, schematic' },
    { sym: 'note', label: 'Road, with its width' },
  ];
  return { title: 'Location plan', body: p.join(''), legend, scale: M.scale, north: true };
}

/* ── Site plan ─────────────────────────────────────────────────────── */

function sitePage(model: BuildingProject, f: SiteFacts): DrawnPage {
  const P = f.plot;
  const lay = siteLayout(model);
  const roadOf = (s: PlotSide) => f.roads.find((r) => r.side === s);
  const NB = 2.6; // depth of the neighbour strip shown
  const reach = (s: PlotSide) => (roadOf(s) ? roadOf(s)!.width + 0.6 : NB) + 2.4;
  const e: Box = { x0: P.x - reach('W'), x1: P.x + P.w + reach('E'), y0: P.y - reach('N'), y1: P.y + P.d + reach('S') };
  const M = place(e, A.w - COL_W - 6, A.h - 8, 50);
  const p: string[] = [DEFS];
  // Roads.
  for (const r of f.roads) {
    const b: Box =
      r.side === 'N' ? { x0: e.x0, x1: e.x1, y0: P.y - r.width, y1: P.y } : r.side === 'S' ? { x0: e.x0, x1: e.x1, y0: P.y + P.d, y1: P.y + P.d + r.width } : r.side === 'W' ? { x0: P.x - r.width, x1: P.x, y0: e.y0, y1: e.y1 } : { x0: P.x + P.w, x1: P.x + P.w + r.width, y0: e.y0, y1: e.y1 };
    p.push(rect(M, b, { fill: '#ECEAE4', stroke: 'none' }) + rect(M, b, { fill: 'url(#st-road)', stroke: 'none' }));
    const label = `${(r.name ?? 'ROAD').toUpperCase()} - ${ft(r.width)}${r.assumed ? (r.basis === 'map' ? ' (WIDTH FROM MAP)' : ' (WIDTH ASSUMED)') : ''}`;
    // Width dimension across the road, near the plot's far corner.
    if (r.side === 'N' || r.side === 'S') {
      const x = M.X(P.x + P.w) + 8;
      p.push(dimV(M.Y(b.y0), M.Y(b.y1), x, mm(r.width), 2.1, r.width) + halo(M.X(P.x + P.w / 2), M.Y((b.y0 + b.y1) / 2) + 0.8, label, 2.4, { w: 700, c: INK2 }));
    } else {
      const y = M.Y(P.y + P.d) + 8;
      p.push(dimH(M.X(b.x0), M.X(b.x1), y, mm(r.width), 2.1, r.width) + halo(M.X((b.x0 + b.x1) / 2) + 0.8, M.Y(P.y + P.d / 2), label, 2.4, { w: 700, c: INK2, rot: -90 }));
    }
  }
  // Neighbouring buildings.
  for (const n of f.neighbours) {
    const b: Box =
      n.side === 'N' ? { x0: P.x, x1: P.x + P.w, y0: P.y - NB, y1: P.y - 0.4 } : n.side === 'S' ? { x0: P.x, x1: P.x + P.w, y0: P.y + P.d + 0.4, y1: P.y + P.d + NB } : n.side === 'W' ? { x0: P.x - NB, x1: P.x - 0.4, y0: P.y, y1: P.y + P.d } : { x0: P.x + P.w + 0.4, x1: P.x + P.w + NB, y0: P.y, y1: P.y + P.d };
    p.push(rect(M, b, { fill: n.storeys ? 'url(#st-hatch)' : 'none', stroke: INK3, sw: 0.25, dash: '2 0.8' }));
    const t = n.storeys ? `EXISTING HOUSE · ${String(n.storeys).padStart(2, '0')} STOREY · HEIGHT ${ft(n.height)}${n.assumed ? ' (ASSUMED)' : ''}` : 'NEIGHBOURING PLOT · OPEN LAND';
    const cx = M.X((b.x0 + b.x1) / 2);
    const cy = M.Y((b.y0 + b.y1) / 2);
    p.push(n.side === 'N' || n.side === 'S' ? halo(cx, cy + 0.7, t, 2, { w: 600, c: INK2 }) : halo(cx + 0.7, cy, t, 2, { w: 600, c: INK2, rot: -90 }));
  }
  // Plot line and boundary wall.
  p.push(`<polygon points="${lay.outline.map((q) => `${M.X(q.x).toFixed(2)},${M.Y(q.y).toFixed(2)}`).join(' ')}" fill="#FBFAF7" stroke="${INK}" stroke-width="0.35" stroke-dasharray="6 1.2 1 1.2"/>`);
  for (const r of lay.runs) p.push(L(M.X(r.a.x), M.Y(r.a.y), M.X(r.b.x), M.Y(r.b.y), INK2, Math.max(0.5, lay.thickness * M.m)));
  for (const g of lay.gates) {
    const mx = M.X((g.span.a.x + g.span.b.x) / 2);
    const my = M.Y((g.span.a.y + g.span.b.y) / 2);
    const o = OUT[g.gate.side];
    p.push(halo(mx + o.x * 4, my + o.y * 4 + 0.7, `${g.gate.kind === 'sliding' ? 'SLIDING ' : ''}GATE ${mm(g.gate.width)}`, 1.8, { w: 600 }));
    p.push(L(M.X(g.span.a.x), M.Y(g.span.a.y), M.X(g.span.b.x), M.Y(g.span.b.y), INK, 0.25, '1 0.6'));
  }
  // Roof overhang, then the building footprint.
  p.push(rect(M, f.eave, { fill: 'none', stroke: INK2, sw: 0.25, dash: '2.4 1' }));
  p.push(rect(M, f.footprint, { fill: '#D8D4CB', stroke: INK, sw: 0.5 }) + rect(M, f.footprint, { fill: 'url(#st-hatch)', stroke: 'none' }));
  const fcx = M.X((f.footprint.x0 + f.footprint.x1) / 2);
  const fcy = M.Y((f.footprint.y0 + f.footprint.y1) / 2);
  const g0 = model.levels[0];
  p.push(halo(fcx, fcy - 2.4, `PROPOSED ${model.levels.length}-STOREY HOUSE`, 2.6, { w: 800 }));
  p.push(halo(fcx, fcy + 1.2, `Footprint ${f.footprint.area.toFixed(1)} m² · FFL +${g0.elevation.toFixed(2)} · ridge +${f.ridge.toFixed(2)}`, 1.9, { c: INK2 }));
  p.push(halo(fcx, fcy + 4, 'Roof overhang dashed', 1.7, { c: INK3 }));
  // Setbacks: plot line to the outside face of the walls.
  const sb = { N: f.setbacks.N.m, S: f.setbacks.S.m, W: f.setbacks.W.m, E: f.setbacks.E.m };
  const S0 = f.setbacks;
  if (sb.N > 0.05) p.push(dimV(M.Y(S0.N.to.y), M.Y(S0.N.from.y), M.X(S0.N.from.x), mm(sb.N), 1.8, sb.N));
  if (sb.S > 0.05) p.push(dimV(M.Y(S0.S.from.y), M.Y(S0.S.to.y), M.X(S0.S.from.x), mm(sb.S), 1.8, sb.S));
  if (sb.W > 0.05) p.push(dimH(M.X(S0.W.to.x), M.X(S0.W.from.x), M.Y(S0.W.from.y), mm(sb.W), 1.8, sb.W));
  if (sb.E > 0.05) p.push(dimH(M.X(S0.E.from.x), M.X(S0.E.to.x), M.Y(S0.E.from.y), mm(sb.E), 1.8, sb.E));
  // Plot: every side of the plot line when it is not a plain rectangle, else the overall size.
  const rectangular = f.outline.length === 4 && f.outline.every((q) => (Math.abs(q.x - P.x) < 1e-6 || Math.abs(q.x - P.x - P.w) < 1e-6) && (Math.abs(q.y - P.y) < 1e-6 || Math.abs(q.y - P.y - P.d) < 1e-6));
  if (rectangular) {
    const topNb = roadOf('N') ? roadOf('N')!.width : NB;
    const leftNb = roadOf('W') ? roadOf('W')!.width : NB;
    p.push(dimH(M.X(P.x), M.X(P.x + P.w), M.Y(P.y - topNb) - 3, `${mm(P.w)} (PLOT)`, 2.1, P.w));
    p.push(dimV(M.Y(P.y), M.Y(P.y + P.d), M.X(P.x - leftNb) - 3, `${mm(P.d)} (PLOT)`, 2.1, P.d));
  } else {
    const cx = f.outline.reduce((t, q) => t + q.x, 0) / f.outline.length;
    const cy = f.outline.reduce((t, q) => t + q.y, 0) / f.outline.length;
    f.outline.forEach((a, i) => {
      const b = f.outline[(i + 1) % f.outline.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.3) return;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      let n = { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
      if ((mx - cx) * n.x + (my - cy) * n.y < 0) n = { x: -n.x, y: -n.y };
      let deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      if (deg > 90) deg -= 180;
      if (deg < -90) deg += 180;
      // Inside the line, clear of the wall.
      const tx = M.X(mx) - n.x * 2.6;
      const ty = M.Y(my) - n.y * 2.6 + 0.6;
      p.push(halo(tx, ty, mm(len), 1.9, { w: 700, rot: deg }));
      // Feet and inches a line further in, along the same side.
      const r2 = (deg * Math.PI) / 180;
      p.push(halo(tx - Math.sin(r2) * 2.1, ty + Math.cos(r2) * 2.1, ftIn(len), 1.55, { c: INK2, rot: deg }));
    });
    p.push(halo(M.X(P.x + P.w / 2), M.Y(P.y) - (roadOf('N') ? roadOf('N')!.width * M.m : NB * M.m) - 3, `PLOT ${mm(P.w)} × ${mm(P.d)} OVERALL · ${f.outline.length} SIDES`, 1.8, { w: 600, c: INK2 }));
  }
  // Garbage store.
  const gb = { x0: f.garbage.x, y0: f.garbage.y, x1: f.garbage.x + f.garbage.w, y1: f.garbage.y + f.garbage.d };
  p.push(rect(M, gb, { fill: '#fff', stroke: '#B42318', sw: 0.45 }) + rect(M, gb, { fill: 'url(#st-bin)', stroke: 'none' }));
  const gcx = M.X((gb.x0 + gb.x1) / 2);
  const toRight = gb.x0 - P.x < P.w / 2;
  const lx = toRight ? M.X(gb.x1) + 3 : M.X(gb.x0) - 3;
  const ly = M.Y(gb.y0) - 2.5;
  p.push(L(gcx, M.Y((gb.y0 + gb.y1) / 2), lx, ly, '#B42318', 0.2));
  p.push(halo(lx, ly - 2.4, 'GARBAGE STORAGE AREA', 1.9, { w: 700, c: '#B42318', a: toRight ? 'start' : 'end' }));
  p.push(halo(lx, ly + 0.1, `${mm(f.garbage.w)} × ${mm(f.garbage.d)} = ${f.garbage.area.toFixed(2)} m² (min. ${f.garbage.required.toFixed(2)} m², 1.5%)`, 1.6, { c: '#B42318', a: toRight ? 'start' : 'end' }));

  const pct = (a: number) => `${((a / f.plotArea) * 100).toFixed(1)}%`;
  p.push(
    notesColumn(
      [
        {
          title: 'Project details',
          rows: [
            ['House name', model.meta.title || '—'],
            ['Building type', 'Residential'],
            ['Location', f.location || 'To be stated'],
            ['Plot area', `${f.plotArea.toFixed(1)} m² · ${sqft(f.plotArea)}`],
            ['Footprint area', `${f.footprint.area.toFixed(1)} m² · ${sqft(f.footprint.area)}`],
            ['Building height', `${f.ridge.toFixed(2)} m · ${ft(f.ridge)}`],
            ['Storeys', `${String(model.levels.length).padStart(2, '0')}`],
            ...(f.coords ? [['Qibla bearing', `${qiblaBearing(f.coords).toFixed(1)}° from true north`] as [string, string]] : []),
          ],
        },
        {
          title: 'Areas',
          rows: [
            ['Total plot area', `${f.plotArea.toFixed(1)} m² (${sqft(f.plotArea)})`],
            ['Built-up area (footprint)', `${f.footprint.area.toFixed(1)} m² · ${pct(f.footprint.area)}`],
            ['Open area', `${f.openArea.toFixed(1)} m² · ${pct(f.openArea)}`],
            ['Total floor area', `${f.floorArea.toFixed(1)} m² (${model.levels.length} floors)`],
            ['Garbage storage', `${f.garbage.area.toFixed(2)} m² (min. ${f.garbage.required.toFixed(2)} m²)`],
          ],
        },
        {
          title: 'Setbacks to plot line',
          rows: SIDES.map((s) => [SIDE_NAME[s][0].toUpperCase() + SIDE_NAME[s].slice(1), `${mm(sb[s])} mm`] as [string, string]),
        },
      ],
      f.assumptions
    )
  );
  p.push(T(A.x, A.y + A.h - 1, 'Footprint and setbacks measured to the outside face of the walls. Areas in square metres.', 1.75, { c: INK2 }));
  const legend: LegendEntry[] = [
    { sym: 'note', label: 'Plot line (property boundary)' },
    { sym: 'wallGrey', label: 'Boundary wall' },
    { sym: 'block', label: 'Building footprint; roof overhang dashed' },
    { sym: 'chip', tag: 'G', color: '#B42318', label: 'Garbage storage area, cross-hatched' },
    { sym: 'dashed', color: INK3, label: 'Neighbouring building, hatched' },
    { sym: 'dim', label: 'Dimensions in millimetres' },
  ];
  return { title: 'Site plan', body: p.join(''), legend, scale: M.scale, north: true };
}

export function sitePages(model: BuildingProject): DrawnPage[] {
  const f = siteFacts(model);
  return [mappedLocationPage(model, f) ?? locationPage(f), sitePage(model, f)];
}
