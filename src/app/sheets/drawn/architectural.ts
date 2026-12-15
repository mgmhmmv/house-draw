/**
 * Schedules and typical details, as an approved Maldivian set prints them (after the Coral Berry
 * set, Artefact 2025): the door and window schedule with each type drawn, the staircase plans at
 * 1:50 with a stair section, and the typical details (boundary wall, wet-area floor, ground slab).
 * Every figure comes from the model; typical specifications are marked as such.
 */
import type { BuildingProject, DoorStyle, WindowStyle } from '../../../model/types';
import { getSite } from '../../../model/types';
import { getOpeningMarkMap } from '../../../engine/standardsEngine';
import { stairGeometry } from '../../../engine/stairs';
import { DRAWING_AREA } from '../../../export/sheet';
import { CIRC, INK, INK2, INK3, L, PL, RECT, RULE, T, TW } from './svg';
import type { DrawnPage } from './electrical';

const A = DRAWING_AREA;
const mm = (m: number) => Math.round(m * 1000).toLocaleString('en-US');
const ftIn = (m: number) => {
  const inch = Math.round(Math.abs(m) / 0.0254);
  return inch % 12 ? `[${Math.floor(inch / 12)}'-${inch % 12}"]` : `[${Math.floor(inch / 12)}']`;
};
const GLASS = '#E3EEF8';

/** Dimension with ticks: millimetres on one side, feet and inches on the other. */
function dimH(x0: number, x1: number, y: number, m: number, size = 1.6, below = false) {
  const t = 0.6;
  return (
    L(x0, y, x1, y, INK2, 0.13) +
    L(x0 - t, y + t, x0 + t, y - t, INK, 0.25) +
    L(x1 - t, y + t, x1 + t, y - t, INK, 0.25) +
    T((x0 + x1) / 2, below ? y + size * 1.1 : y - 0.7, mm(m), size, { a: 'middle' }) +
    (Math.abs(x1 - x0) > size * 4.5 ? T((x0 + x1) / 2, below ? y + size * 2.1 : y + size * 1.0, ftIn(m), size * 0.8, { a: 'middle', c: INK2 }) : '')
  );
}
function dimV(y0: number, y1: number, x: number, m: number, size = 1.6) {
  const t = 0.6;
  const my = (y0 + y1) / 2;
  return (
    L(x, y0, x, y1, INK2, 0.13) +
    L(x - t, y0 + t, x + t, y0 - t, INK, 0.25) +
    L(x - t, y1 + t, x + t, y1 - t, INK, 0.25) +
    T(x - 0.7, my, mm(m), size, { a: 'middle', rot: -90 }) +
    (Math.abs(y1 - y0) > size * 4.5 ? T(x + size * 1.0, my, ftIn(m), size * 0.8, { a: 'middle', rot: -90, c: INK2 }) : '')
  );
}
/** A note with a leader from the text to the point it describes. */
function leader(px: number, py: number, tx: number, ty: number, lines: string[], size = 1.45) {
  const right = tx >= px;
  const p = [L(px, py, tx, ty, INK2, 0.15), CIRC(px, py, 0.3, { fill: INK2, stroke: 'none' }), L(tx, ty, tx + (right ? 3 : -3), ty, INK2, 0.15)];
  lines.forEach((ln, i) => p.push(T(tx + (right ? 3.6 : -3.6), ty + 0.5 + i * size * 1.25, ln.toUpperCase(), size, { a: right ? 'start' : 'end' })));
  return p.join('');
}
/** Detail title, underlined, with its scale under it (as the reference set letters them). */
function title(x: number, y: number, s: string, scale: string, a: 'start' | 'middle' = 'start') {
  const w = s.length * 1.55;
  const x0 = a === 'middle' ? x - w / 2 : x;
  return T(x, y, s.toUpperCase(), 2.3, { w: 700, a, ls: 0.15 }) + L(x0, y + 0.9, x0 + w, y + 0.9, INK, 0.3) + T(x, y + 3.3, scale.toUpperCase(), 1.4, { a, c: INK2 });
}
const hatch = (id: string, ang: number, gap: number, color = INK2, w = 0.12) =>
  `<pattern id="${id}" width="${gap}" height="${gap}" patternUnits="userSpaceOnUse" patternTransform="rotate(${ang})"><line x1="0" y1="0" x2="0" y2="${gap}" stroke="${color}" stroke-width="${w}"/></pattern>`;
const DEFS = `<defs>${hatch('ar-conc', 45, 1.2)}${hatch('ar-block', 135, 0.9, INK3, 0.1)}${hatch('ar-earth', 45, 1.6, '#8B7355', 0.15)}<pattern id="ar-hard" width="2" height="2" patternUnits="userSpaceOnUse"><circle cx="0.6" cy="0.6" r="0.28" fill="none" stroke="${INK3}" stroke-width="0.12"/><circle cx="1.5" cy="1.4" r="0.18" fill="${INK3}"/></pattern></defs>`;

/* ── Door and window schedule ──────────────────────────────────────── */

interface OpType {
  mark: string;
  kind: 'door' | 'window';
  style: DoorStyle | WindowStyle;
  w: number;
  h: number;
  sill: number;
  glazed: boolean;
  open: boolean;
  count: number;
  floors: Set<string>;
}

export function openingTypes(model: BuildingProject): OpType[] {
  const marks = getOpeningMarkMap(model);
  const by = new Map<string, OpType>();
  for (const lv of model.levels) {
    if (lv.decorative) continue;
    for (const o of lv.openings) {
      const mark = marks.get(o.id) ?? o.label ?? (o.kind === 'door' ? 'D' : 'W');
      const t = by.get(mark) ?? { mark, kind: o.kind, style: o.style, w: o.width, h: o.height, sill: o.kind === 'door' ? 0 : o.sillHeight, glazed: !!o.glazed, open: !!o.open, count: 0, floors: new Set<string>() };
      t.count++;
      t.floors.add(lv.name);
      by.set(mark, t);
    }
  }
  const num = (m: string) => parseInt(m.replace(/\D/g, ''), 10) || 0;
  return [...by.values()].sort((a, b) => (a.kind === b.kind ? num(a.mark) - num(b.mark) : a.kind === 'door' ? -1 : 1));
}

const STYLE_NAME: Record<string, string> = {
  'door|single': 'Single leaf door',
  'door|double': 'Double leaf door',
  'door|sliding': 'Sliding door',
  'door|garage': 'Garage door',
  'window|casement': 'Casement window',
  'window|sliding': 'Sliding window',
  'window|picture': 'Fixed window',
  'window|bay': 'Bay window',
};

/** The opening seen from inside, frame outline at (x, y) top-left, k mm per metre. */
function elevation(t: OpType, x: number, y: number, k: number): string {
  const w = t.w * k;
  const h = t.h * k;
  const f = Math.max(0.6, 0.05 * k);
  const p: string[] = [RECT(x, y, w, h, { fill: '#fff', sw: 0.35 })];
  if (t.open) return p.join('') + T(x + w / 2, y + h / 2, 'OPEN', 1.4, { a: 'middle', c: INK2 });
  const ix = x + f;
  const iy = y + f;
  const iw = w - 2 * f;
  const ih = h - (t.kind === 'door' ? f : 2 * f);
  p.push(RECT(ix, iy, iw, ih, { fill: 'none', sw: 0.18 }));
  // Opening indication: dashed lines meet at the hinge side (BS 8888 / ISO convention).
  const swing = (x0: number, y0: number, ww: number, hh: number, hingeLeft: boolean) => {
    const hx = hingeLeft ? x0 : x0 + ww;
    const ox = hingeLeft ? x0 + ww : x0;
    return PL([[ox, y0], [hx, y0 + hh / 2], [ox, y0 + hh]], INK2, 0.15, '0.8 0.5');
  };
  const leaf = (x0: number, ww: number, hingeLeft: boolean) => {
    const out: string[] = [RECT(x0, iy, ww, ih, { fill: t.glazed ? GLASS : '#fff', sw: 0.2 })];
    if (t.glazed) out.push(RECT(x0 + ww * 0.12, iy + ih * 0.06, ww * 0.76, ih * 0.82, { fill: GLASS, sw: 0.12 }));
    else {
      out.push(RECT(x0 + ww * 0.15, iy + ih * 0.08, ww * 0.7, ih * 0.36, { fill: 'none', sw: 0.12 }));
      out.push(RECT(x0 + ww * 0.15, iy + ih * 0.52, ww * 0.7, ih * 0.38, { fill: 'none', sw: 0.12 }));
    }
    const hx = hingeLeft ? x0 + ww - 1.2 : x0 + 1.2;
    out.push(L(hx, iy + ih * 0.5 - 0.6, hx, iy + ih * 0.5 + 0.6, INK, 0.35));
    out.push(swing(x0, iy, ww, ih, hingeLeft));
    return out.join('');
  };
  const slide = (x0: number, ww: number, y0: number, hh: number) => {
    const half = ww / 2;
    const out = [RECT(x0, y0, half + 0.6, hh, { fill: GLASS, sw: 0.18 }), RECT(x0 + half - 0.6, y0, half + 0.6, hh, { fill: GLASS, sw: 0.18 })];
    const ay = y0 + hh * 0.55;
    out.push(L(x0 + half * 0.35, ay, x0 + half * 0.8, ay, INK, 0.2) + `<path d="M${x0 + half * 0.8} ${ay - 0.5} l0.9 0.5 l-0.9 0.5 Z" fill="${INK}"/>`);
    return out.join('');
  };
  if (t.kind === 'door') {
    if (t.style === 'double') p.push(leaf(ix, iw / 2, true), leaf(ix + iw / 2, iw / 2, false));
    else if (t.style === 'sliding') p.push(slide(ix, iw, iy, ih));
    else if (t.style === 'garage') for (let i = 1; i < 5; i++) p.push(L(ix, iy + (ih * i) / 5, ix + iw, iy + (ih * i) / 5, INK2, 0.15));
    else p.push(leaf(ix, iw, true));
  } else {
    if (t.style === 'sliding') p.push(slide(ix, iw, iy, ih));
    else if (t.style === 'picture') {
      p.push(RECT(ix, iy, iw, ih, { fill: GLASS, sw: 0.15 }) + T(ix + iw / 2, iy + ih / 2 + 0.5, 'FIXED', 1.3, { a: 'middle', c: INK2 }));
    } else {
      // Casement / bay: sashes side by side, a fixed top light over tall windows.
      const n = t.style === 'bay' ? 3 : t.w > 1.6 ? 3 : t.w > 0.8 ? 2 : 1;
      const top = t.h > 1.4 ? ih * 0.24 : 0;
      if (top) p.push(RECT(ix, iy, iw, top, { fill: GLASS, sw: 0.15 }));
      const sw = iw / n;
      for (let i = 0; i < n; i++) {
        const x0 = ix + i * sw;
        p.push(RECT(x0, iy + top, sw, ih - top, { fill: GLASS, sw: 0.18 }));
        // Outer sashes open; a middle one of three is fixed.
        if (!(n === 3 && i === 1)) p.push(swing(x0 + 0.5, iy + top + 0.5, sw - 1, ih - top - 1, i < n / 2));
      }
    }
  }
  return p.join('');
}

/** The opening in plan: wall jambs, frame and the leaf swing or glazing line. */
function planSymbol(t: OpType, cx: number, y: number, k: number): string {
  const w = t.w * k;
  const wt = 0.2 * k;
  const x0 = cx - w / 2;
  const p: string[] = [];
  // Wall stubs either side.
  for (const sx of [x0 - 4, x0 + w]) p.push(RECT(sx, y, 4, wt, { fill: 'url(#ar-conc)', sw: 0.25 }));
  if (t.kind === 'window') {
    p.push(L(x0, y, x0 + w, y, INK, 0.2), L(x0, y + wt, x0 + w, y + wt, INK, 0.2), L(x0, y + wt / 2, x0 + w, y + wt / 2, '#3D7AB8', 0.3));
    if (t.style === 'sliding') p.push(L(x0, y + wt / 2 - 0.5, x0 + w * 0.55, y + wt / 2 - 0.5, '#3D7AB8', 0.25));
    return p.join('');
  }
  p.push(L(x0, y + wt, x0 + w, y + wt, INK3, 0.12, '0.6 0.4'));
  if (t.style === 'sliding') return p.join('') + L(x0, y + wt / 2 - 0.4, x0 + w * 0.55, y + wt / 2 - 0.4, INK, 0.35) + L(x0 + w * 0.45, y + wt / 2 + 0.4, x0 + w, y + wt / 2 + 0.4, INK, 0.35);
  if (t.style === 'garage') return p.join('') + L(x0, y + wt / 2, x0 + w, y + wt / 2, INK, 0.3, '1 0.6');
  const leaves: [number, number, number][] = t.style === 'double' ? [[x0, w / 2, 1], [x0 + w, w / 2, -1]] : [[x0, w, 1]];
  for (const [hx, lw, dir] of leaves) {
    const ly = y + wt;
    p.push(L(hx, ly, hx, ly + lw, INK, 0.35));
    p.push(`<path d="M${hx} ${ly + lw} A${lw} ${lw} 0 0 ${dir > 0 ? 0 : 1} ${hx + dir * lw} ${ly}" fill="none" stroke="${INK2}" stroke-width="0.15"/>`);
  }
  return p.join('');
}

function schedulePages(model: BuildingProject): DrawnPage[] {
  const types = openingTypes(model);
  if (!types.length) return [];
  const labW = 30;
  const maxHead = Math.max(...types.map((t) => t.sill + t.h));
  // 1:50 as the reference set draws them; 1:75 only for very tall openings.
  const scale = (maxHead * 1000) / 50 <= 70 ? 50 : 75;
  const k = 1000 / scale;
  // Each type gets the column it needs (wide garage doors, long windows), at least 36 mm.
  const colOf = (t: OpType) => Math.max(36, t.w * k + 14);
  const groups: OpType[][] = [];
  let cur: OpType[] = [];
  let used = labW;
  for (const t of types) {
    if (cur.length && used + colOf(t) > A.w) {
      groups.push(cur);
      cur = [];
      used = labW;
    }
    cur.push(t);
    used += colOf(t);
  }
  if (cur.length) groups.push(cur);
  const pages: DrawnPage[] = [];
  // Height of one band (table rows, plan symbols, elevations); as many bands per page as fit.
  const bandH = 7 * 4.2 + 16 + maxHead * k + 13 + 3;
  const perPage = Math.max(1, Math.floor((A.h - 16) / bandH));
  let p: string[] = [];
  let y = 0;
  const finish = (last: boolean) => {
    const x0 = A.x;
    p.push(title(x0, y + 6, 'Door window schedule tables', `Scale 1:${scale}`));
    if (last) {
      const notes = [
        'Sizes are the structural opening, width × height, in millimetres; sill and head heights from the finished floor level (F.F.L).',
        'Frames: powder-coated aluminium, 6 mm toughened glass to doors and to glazing below 800 mm. Doors to wet areas: PVC or aluminium, louvred or undercut 10 mm for the extract fan.',
        'Verify every opening on site before ordering. Marks as on the floor plans.',
      ];
      let ny = y + 13;
      for (const n of notes) {
        const tw = TW(x0 + 90, ny - 6, n, 1.5, 130, { c: INK2 });
        p.push(tw.svg);
        ny += tw.h + 0.8;
      }
    }
    pages.push({ title: pages.length ? `Door and window schedule (${pages.length + 1})` : 'Door and window schedule', body: p.join(''), legend: [{ sym: 'mark', tag: 'D1', label: 'Door / window mark, as on the plans' }, { sym: 'dim', label: 'Millimetres, feet and inches in brackets' }], scale });
  };
  for (const [gi, cols] of groups.entries()) {
    if (gi % perPage === 0) {
      if (gi) finish(false);
      p = [DEFS];
      y = A.y + 2;
    } else y += 3;
    const widths = cols.map(colOf);
    const lefts = widths.map((_, i) => A.x + labW + widths.slice(0, i).reduce((a, b) => a + b, 0));
    const x0 = A.x;
    const W = labW + widths.reduce((a, b) => a + b, 0);
    if (gi % perPage === 0) {
      p.push(T(x0 + W / 2, y + 3, 'ALL OPENINGS SCHEDULE', 2.4, { w: 700, a: 'middle', ls: 0.2 }));
      y += 5;
    }
    const rowH = 4.2;
    const rows: [string, (t: OpType) => string, boolean?][] = [
      ['Element ID', (t) => t.mark, true],
      ['Type', (t) => (t.open ? 'Open void' : STYLE_NAME[`${t.kind}|${t.style}`] ?? t.style) + (t.glazed ? ', glazed' : '')],
      ['Quantity', (t) => String(t.count)],
      ['W x H size', (t) => `${mm(t.w)} × ${mm(t.h)}`],
      ['Sill height', (t) => mm(t.sill)],
      ['Head height', (t) => mm(t.sill + t.h)],
      ['Floors', (t) => [...t.floors].map((f) => f.replace(/ floor$/i, '')).join(', ')],
    ];
    const tableTop = y;
    for (const [ri, [label, get, bold]] of rows.entries()) {
      const ry = y + ri * rowH;
      if (ri === 0) p.push(RECT(x0, ry, W, rowH, { fill: '#F1F2F4', stroke: 'none' }));
      p.push(T(x0 + 1.2, ry + rowH * 0.68, label, 1.6, { w: 700 }));
      cols.forEach((t, ci) => {
        const v = get(t);
        const size = Math.min(1.6, (widths[ci] - 2) / (Math.max(4, v.length) * 0.56));
        p.push(T(lefts[ci] + widths[ci] / 2, ry + rowH * 0.68, v, size, { a: 'middle', w: bold ? 700 : 400 }));
      });
      p.push(L(x0, ry + rowH, x0 + W, ry + rowH, RULE, 0.15));
    }
    y += rows.length * rowH;
    // Plan symbol row.
    // Plan symbols at half the elevation scale, so a full door swing fits the row.
    const symH = 16;
    p.push(T(x0 + 1.2, y + symH / 2 + 0.5, '2D symbol', 1.6, { w: 700 }), T(x0 + 1.2, y + symH / 2 + 2.9, `1:${scale * 2}`, 1.3, { c: INK2 }));
    cols.forEach((t, ci) => p.push(planSymbol(t, lefts[ci] + widths[ci] / 2, y + 2.5, k / 2)));
    y += symH;
    p.push(L(x0, y, x0 + W, y, RULE, 0.15));
    // Elevations from inside, standing on a common finished floor line.
    const elH = maxHead * k + 13;
    const ffl = y + elH - 4;
    p.push(T(x0 + 1.2, y + 6, 'Elevation', 1.6, { w: 700 }), T(x0 + 1.2, y + 8.4, '(from inside)', 1.4, { c: INK2 }));
    p.push(L(x0 + labW - 2, ffl, x0 + W, ffl, INK2, 0.2, '3 0.8 0.6 0.8'), T(x0 + 1.2, ffl - 0.8, 'F.F.L', 1.6, { w: 700 }));
    cols.forEach((t, ci) => {
      const cx = lefts[ci] + widths[ci] / 2;
      const w = t.w * k;
      const top = ffl - (t.sill + t.h) * k;
      p.push(elevation(t, cx - w / 2, top, k));
      p.push(dimH(cx - w / 2, cx + w / 2, top - 4, t.w, 1.4));
      p.push(dimV(top, top + t.h * k, cx - w / 2 - 3, t.h, 1.4));
      if (t.sill > 0.05) p.push(dimV(top + t.h * k, ffl, cx + w / 2 + 2.6, t.sill, 1.3));
    });
    y += elH;
    // Grid of the table.
    p.push(RECT(x0, tableTop, W, y - tableTop, { fill: 'none', sw: 0.3 }));
    for (const lx of [...lefts, x0 + W]) p.push(L(lx, tableTop, lx, y, RULE, 0.15));
  }
  finish(true);
  return pages;
}

/* ── Staircases ────────────────────────────────────────────────────── */

const ORD = ['GROUND', 'FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH'];

function stairPages(model: BuildingProject): DrawnPage[] {
  const flights = model.levels.flatMap((lv, li) => (lv.decorative ? [] : lv.stairs.map((s) => ({ s, lv, li }))));
  if (!flights.length) return [];
  const k = 20; // 1:50
  const p: string[] = [DEFS];
  // Plans across the left two thirds; the section on the right.
  const planW = A.w * 0.62;
  const slot = planW / Math.min(3, flights.length);
  const shown = flights.slice(0, 3);
  let maxH = 0;
  shown.forEach(({ s, lv, li }, i) => {
    const g = stairGeometry(s);
    const rise = lv.floorToFloorHeight / g.n;
    const W = g.U * k;
    const H = g.T * k;
    maxH = Math.max(maxH, H);
    const ox = A.x + i * slot + (slot - W) / 2;
    const oy = A.y + 14;
    // Local (a across, t up the run) to paper, running up the sheet.
    const P = (a: number, t: number): [number, number] => [ox + a * k, oy + H - t * k];
    const wt = 0.2 * k;
    // Enclosing walls: three sides, open at the foot.
    p.push(RECT(ox - wt, oy - wt, wt, H + wt, { fill: 'url(#ar-block)', sw: 0.35 }), RECT(ox + W, oy - wt, wt, H + wt, { fill: 'url(#ar-block)', sw: 0.35 }), RECT(ox, oy - wt, W, wt, { fill: 'url(#ar-block)', sw: 0.35 }));
    p.push(RECT(ox, oy, W, H, { fill: '#fff', sw: 0.25 }));
    const half = g.U / 2;
    let no = 1;
    const num = (a: number, t: number) => {
      const [x, y] = P(a, t);
      return T(x, y + 0.5, String(no++), 1.2, { a: 'middle', c: INK2 });
    };
    if (g.u) {
      const g2 = g.run / Math.max(1, g.n2);
      for (let j = 0; j <= g.n1; j++) p.push(PL([P(0, j * g.going), P(half - 0.05, j * g.going)], INK, 0.18));
      for (let j = 0; j <= g.n2; j++) p.push(PL([P(half + 0.05, j * g2), P(g.U, j * g2)], INK, 0.18));
      p.push(PL([P(half - 0.05, 0), P(half - 0.05, g.run), P(half + 0.05, g.run), P(half + 0.05, 0)], INK, 0.3));
      for (let j = 0; j < g.n1; j++) p.push(num(half / 2, (j + 0.5) * g.going));
      for (let j = g.n2 - 1; j >= 0; j--) p.push(num(half * 1.5, (j + 0.5) * g2));
      p.push(PL([P(half / 2, 0.1), P(half / 2, (g.run + g.T) / 2), P(half * 1.5, (g.run + g.T) / 2), P(half * 1.5, 0.25)], INK2, 0.2));
      const [ex, ey] = P(half * 1.5, 0.25);
      p.push(`<path d="M${ex - 0.8} ${ey - 1.4} L${ex} ${ey} L${ex + 0.8} ${ey - 1.4} Z" fill="${INK2}"/>`);
    } else {
      for (let j = 0; j <= g.n; j++) p.push(PL([P(0, j * g.going), P(g.U, j * g.going)], INK, 0.18));
      for (let j = 0; j < g.n; j++) p.push(num(g.U * 0.78, (j + 0.5) * g.going));
      p.push(PL([P(half, 0.1), P(half, g.T - 0.25)], INK2, 0.2));
      const [ex, ey] = P(half, g.T - 0.25);
      p.push(`<path d="M${ex - 0.8} ${ey + 1.4} L${ex} ${ey} L${ex + 0.8} ${ey + 1.4} Z" fill="${INK2}"/>`);
    }
    const [fx, fy] = P(g.u ? half / 2 : half, 0);
    p.push(CIRC(fx, fy - 1, 0.5, { fill: INK2, stroke: 'none' }), T(fx, fy + 3, 'UP', 1.7, { w: 700, a: 'middle' }));
    // Riser and going, as the reference set letters them.
    const goings = g.n - (g.u ? 2 : 1);
    p.push(T(ox + W / 2, oy + H + 8, `${g.n}R x ${rise.toFixed(3)}`, 1.6, { w: 700, a: 'middle' }), T(ox + W / 2, oy + H + 10.4, `${goings}G x ${g.going.toFixed(3)}`, 1.6, { w: 700, a: 'middle' }));
    p.push(dimH(ox, ox + W, oy - wt - 4, g.U, 1.5));
    p.push(dimV(oy, oy + H, ox - wt - 4, g.T, 1.5));
    if (g.u) p.push(dimV(oy, oy + (g.T - g.run) * k, ox + W + wt + 4, g.T - g.run, 1.3));
    const lvName = ORD[li] ?? `LEVEL ${li}`;
    p.push(title(ox + W / 2, oy + H + 17, `S-${i + 1} ${lvName} floor staircase plan`, 'Scale 1:50', 'middle'));
  });

  // Section through the first flight with its reinforcement (typical), at 1:25.
  const { s, lv } = flights[0];
  const g = stairGeometry(s);
  const rise = lv.floorToFloorHeight / g.n;
  const n1 = g.u ? g.n1 : Math.min(g.n, 9);
  const ks = 40; // 1:25
  const sx = A.x + planW + 14;
  const baseY = A.y + 30 + n1 * rise * ks;
  const pitch = Math.atan2(rise, g.going);
  const waist = 0.15;
  const cov = 0.025;
  const pts: [number, number][] = [[sx, baseY]];
  for (let j = 0; j < n1; j++) {
    const x = sx + j * g.going * ks;
    const yy = baseY - (j + 1) * rise * ks;
    pts.push([x, yy], [x + g.going * ks, yy]);
  }
  const topX = sx + n1 * g.going * ks;
  const topY = baseY - n1 * rise * ks;
  // Soffit parallel to the pitch, the waist below the nosings.
  const off = (waist / Math.cos(pitch)) * ks;
  const soffit: [number, number][] = [[sx, baseY + off], [topX, topY + off]];
  p.push(`<polygon points="${[...pts, [topX + 1.2 * ks, topY], [topX + 1.2 * ks, topY + 0.15 * ks], [topX, topY + 0.15 * ks + 0.1], ...[...soffit].reverse()].map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')}" fill="url(#ar-conc)" stroke="${INK}" stroke-width="0.35"/>`);
  // Starter beam at the foot, ground slab, landing / floor slab at the head.
  p.push(RECT(sx - 0.2 * ks, baseY, 0.25 * ks, 0.3 * ks, { fill: 'url(#ar-conc)', sw: 0.35 }));
  p.push(RECT(sx - 1.0 * ks, baseY, 0.8 * ks, 0.15 * ks, { fill: 'url(#ar-conc)', sw: 0.3 }));
  p.push(RECT(sx - 1.2 * ks, baseY + 0.15 * ks, 1.0 * ks, 0.15 * ks, { fill: 'url(#ar-hard)', stroke: 'none' }));
  // Main bars along the soffit at the cover, distribution bars as dots just inside them,
  // top bars over the head support, starter bars from the beam into the waist.
  const REB = '#B42318';
  const soffitY = (x: number) => baseY + off + ((topY - baseY) * (x - sx)) / (topX - sx);
  const cv = (cov / Math.cos(pitch)) * ks + 0.3;
  const lsY = topY + 0.15 * ks - cov * ks - 0.3; // bottom bars of the landing / floor slab
  p.push(PL([[sx - 0.12 * ks, baseY + 0.27 * ks], [sx - 0.12 * ks, soffitY(sx - 0.12 * ks) - cv], [topX + 0.05 * ks, soffitY(topX + 0.05 * ks) - cv], [topX + 1.1 * ks, lsY]], REB, 0.35));
  for (let j = 1; j < n1 * 2; j++) {
    const fx = sx + (j / (n1 * 2)) * (topX - sx);
    p.push(CIRC(fx, soffitY(fx) - cv - 0.75, 0.3, { fill: REB, stroke: 'none' }));
  }
  const ttY = topY + cov * ks + 0.3;
  const back = 0.9 * ks;
  p.push(PL([[topX - back, ttY + back * Math.tan(pitch)], [topX, ttY], [topX + 1.1 * ks, ttY]], REB, 0.35));
  p.push(PL([[sx + 0.02 * ks, baseY + 0.27 * ks], [sx + 0.02 * ks, baseY + 0.02 * ks], [sx + 0.5 * ks, baseY - 0.5 * ks * Math.tan(pitch) + 0.02 * ks]], REB, 0.3));
  p.push(L(sx - 1.4 * ks, baseY, sx + 0.3 * ks, baseY, INK2, 0.2, '3 0.8 0.6 0.8'), T(sx - 1.4 * ks, baseY - 0.8, 'GROUND SLAB LVL', 1.4, { c: INK2 }));
  p.push(L(topX - 0.2 * ks, topY, topX + 1.6 * ks, topY, INK2, 0.2, '3 0.8 0.6 0.8'), T(topX + 1.6 * ks, topY - 0.8, g.u ? 'LANDING LVL' : 'FLOOR SLAB LVL', 1.4, { a: 'end', c: INK2 }));
  const mx = (sx + topX) / 2;
  const my = (baseY + topY) / 2;
  p.push(leader(mx, soffitY(mx) - cv, mx + 18, soffitY(mx) + 8, ['T10@100 c/c main bars']));
  p.push(leader(mx - 5, soffitY(mx - 5) - cv - 0.75, mx - 28, soffitY(mx - 5) + 14, ['T10@200 c/c distribution']));
  p.push(leader(topX + 0.4 * ks, ttY, topX + 0.6 * ks, topY - 10, ['T10@200 c/c top bars']));
  p.push(leader(sx + 0.03 * ks, baseY + 0.22 * ks, sx + 0.7 * ks, baseY + 0.42 * ks, ['Starter beam 250 × 300', '2T12 top + 2T12 bottom, R6@150']));
  p.push(leader(mx + 8, my - 6, mx + 8, my - 22, [`Waist ${mm(waist)} thick`]));
  // Rise and going on the first step.
  p.push(dimV(baseY - rise * ks, baseY, sx - 1.5, rise, 1.3), dimH(sx, sx + g.going * ks, baseY - rise * ks - 2.5, g.going, 1.3));
  p.push(title(sx, baseY + 0.55 * ks + 16, 'Stair reinforcement detail', 'Scale 1:25 · typical'));
  // Note box: what the section shows and the riser / going check.
  const twoRG = 2 * rise + g.going;
  const okRG = twoRG >= 0.55 && twoRG <= 0.7;
  const notes = [
    'NOTE:-',
    'Cover to stairs 25 mm, to starter beam 30 mm',
    'Laps 45 Ø; anchorage 450 mm min.',
    'Concrete C25 (1:1.5:3), fy 460 high-yield bars',
    `Rise ${mm(rise)}, going ${mm(g.going)}: 2R + G = ${mm(twoRG)} ${okRG ? '(within 550–700)' : '(outside 550–700: revise)'}`,
    `Clear width ${mm(g.flight)}, headroom 2 000 min.`,
    'Reinforcement typical: confirm with the structural engineer.',
  ];
  let ny = Math.max(A.y + 14 + maxH + 26, baseY + 0.55 * ks + 26);
  ny = Math.min(ny, A.y + A.h - notes.length * 2.4 - 4);
  const nx = sx;
  p.push(RECT(nx - 2, ny - 3.5, A.x + A.w - nx, notes.length * 2.4 + 3, { fill: 'none', sw: 0.25 }));
  notes.forEach((n, i) => p.push(T(nx, ny + i * 2.4, n, 1.5, { w: i ? 400 : 700, c: i === 4 && !okRG ? '#B42318' : INK })));
  if (flights.length > 3) p.push(T(A.x, A.y + A.h - 1, `${flights.length - 3} more staircase(s) as the plans: same treads and reinforcement.`, 1.5, { c: INK2 }));
  return [{ title: 'Staircase plans and section', body: p.join(''), legend: [{ sym: 'dim', label: 'Millimetres, feet and inches in brackets' }, { sym: 'conc', label: 'Reinforced concrete' }], asShown: true }];
}

/* ── Typical details ───────────────────────────────────────────────── */

function detailsPage(model: BuildingProject): DrawnPage {
  const s = getSite(model);
  const p: string[] = [DEFS];
  const H = s.boundaryHeight;
  const t = s.boundaryThickness;

  // 1. Boundary wall elevation, one bay between stiffener columns, 1:50.
  {
    const k = 20;
    const bay = 3;
    const x0 = A.x + 16;
    const ngl = A.y + 18 + H * k;
    const sc = 0.15 * k;
    p.push(RECT(x0, ngl - H * k, bay * k, H * k, { fill: 'url(#ar-block)', sw: 0.3 }));
    for (const cx of [x0 - sc, x0 + bay * k]) p.push(RECT(cx, ngl - H * k, sc, H * k, { fill: 'url(#ar-conc)', sw: 0.35 }), T(cx + sc / 2, ngl - H * k * 0.5, 'SC', 1.2, { a: 'middle', w: 700 }));
    p.push(RECT(x0 - sc, ngl - H * k - 0.15 * k, bay * k + 2 * sc, 0.15 * k, { fill: 'url(#ar-conc)', sw: 0.35 }));
    p.push(L(x0 - 8, ngl, x0 + bay * k + 10, ngl, INK, 0.35), T(x0 + bay * k + 10, ngl - 0.8, 'NATURAL GROUND LEVEL', 1.3, { a: 'end', c: INK2 }));
    p.push(RECT(x0 - sc - 2, ngl, bay * k + 2 * sc + 4, 0.3 * k, { fill: 'none', stroke: INK3, sw: 0.2, dash: '1.2 0.8' }));
    p.push(dimH(x0, x0 + bay * k, ngl + 0.3 * k + 5, bay, 1.5, true));
    p.push(dimV(ngl - H * k - 0.15 * k, ngl, x0 - sc - 5, H + 0.15, 1.5));
    p.push(leader(x0 + bay * k * 0.5, ngl - H * k - 0.07 * k, x0 + bay * k * 0.62, ngl - H * k - 9, ['Capping beam 150 × ' + mm(t + 0.05), '2T10, R6@200']));
    p.push(leader(x0 + bay * k * 0.4, ngl - H * k * 0.45, x0 + bay * k * 0.55, ngl - H * k * 0.3, [`${mm(t)} solid block masonry wall`, 'with 15 mm plaster on both sides']));
    p.push(title(x0, ngl + 0.3 * k + 16, 'Boundary wall elevation', 'Scale 1:50'));
  }

  // 2. Boundary wall section with its strip beam, 1:20.
  {
    const k = 50;
    const x0 = A.x + 110;
    const ngl = A.y + 22 + Math.min(H, 2.1) * k * 0.62;
    const kk = Math.min(k, (ngl - A.y - 14) / (H + 0.15));
    const wt = t * kk;
    const cx = x0 + 20;
    const fbW = 0.25 * kk;
    const fbD = 0.3 * kk;
    const fTop = ngl + 0.25 * kk;
    p.push(RECT(cx - wt / 2, ngl - H * kk, wt, H * kk + 0.25 * kk, { fill: 'url(#ar-block)', sw: 0.3 }));
    p.push(L(cx - wt / 2 - 0.015 * kk, ngl - H * kk, cx - wt / 2 - 0.015 * kk, ngl, INK2, 0.15), L(cx + wt / 2 + 0.015 * kk, ngl - H * kk, cx + wt / 2 + 0.015 * kk, ngl, INK2, 0.15));
    p.push(RECT(cx - (wt + 0.05 * kk) / 2, ngl - H * kk - 0.15 * kk, wt + 0.05 * kk, 0.15 * kk, { fill: 'url(#ar-conc)', sw: 0.35 }));
    p.push(RECT(cx - fbW / 2, fTop, fbW, fbD, { fill: 'url(#ar-conc)', sw: 0.35 }));
    p.push(RECT(cx - fbW / 2 - 0.05 * kk, fTop + fbD, fbW + 0.1 * kk, 0.05 * kk, { fill: '#E8E6E0', sw: 0.2 }));
    p.push(RECT(cx - fbW / 2 - 0.4 * kk, ngl, 0.4 * kk - 0.2, fTop + fbD - ngl, { fill: 'url(#ar-earth)', stroke: 'none' }), RECT(cx + fbW / 2 + 0.2, ngl, 0.4 * kk, fTop + fbD - ngl, { fill: 'url(#ar-earth)', stroke: 'none' }));
    p.push(L(cx - fbW / 2 - 0.5 * kk, ngl, cx + fbW / 2 + 0.5 * kk, ngl, INK, 0.35), T(cx + fbW / 2 + 0.5 * kk, ngl - 0.8, 'NGL', 1.3, { a: 'end', c: INK2 }));
    for (const [bx, by] of [[-1, 0.06], [1, 0.06], [-1, 0.24], [1, 0.24]]) p.push(CIRC(cx + bx * (fbW / 2 - 0.04 * kk), fTop + by * kk, 0.45, { fill: '#B42318', stroke: 'none' }));
    p.push(RECT(cx - fbW / 2 + 0.03 * kk, fTop + 0.03 * kk, fbW - 0.06 * kk, fbD - 0.06 * kk, { fill: 'none', stroke: '#B42318', sw: 0.2 }));
    p.push(dimV(ngl - H * kk, ngl, cx - wt / 2 - 6, H, 1.4));
    p.push(dimH(cx - fbW / 2, cx + fbW / 2, fTop + fbD + 6, 0.25, 1.3, true));
    p.push(leader(cx + fbW / 2, fTop + fbD / 2, cx + 18, fTop + 6, ['FB 250 × 300 strip beam', '2T12 top, 2T12 bottom', 'R6@150 links']));
    p.push(leader(cx, fTop + fbD + 0.025 * kk, cx + 18, fTop + fbD + 8, ['50 lean concrete blinding']));
    p.push(leader(cx + wt / 2, ngl - H * kk * 0.5, cx + 18, ngl - H * kk * 0.55, [`${mm(t)} solid block, 15 plaster`, 'both sides']));
    p.push(leader(cx, ngl - H * kk - 0.07 * kk, cx + 18, ngl - H * kk - 4, ['Capping beam']));
    p.push(title(cx - 12, fTop + fbD + 20, 'Boundary wall section', 'Scale 1:20'));
  }

  // 3. Stiffener column, 1:10.
  {
    const k = 100;
    const x0 = A.x + 190;
    const y0 = A.y + 14;
    const sz = Math.max(0.15, t) * k;
    p.push(RECT(x0, y0, sz, sz, { fill: 'url(#ar-conc)', sw: 0.4 }));
    p.push(RECT(x0 + 0.025 * k, y0 + 0.025 * k, sz - 0.05 * k, sz - 0.05 * k, { fill: 'none', stroke: '#B42318', sw: 0.3 }));
    for (const [bx, by] of [[0, 0], [1, 0], [0, 1], [1, 1]]) p.push(CIRC(x0 + 0.035 * k + bx * (sz - 0.07 * k), y0 + 0.035 * k + by * (sz - 0.07 * k), 0.5, { fill: '#B42318', stroke: 'none' }));
    p.push(dimH(x0, x0 + sz, y0 - 3.5, sz / k, 1.3), leader(x0 + sz, y0 + sz / 2, x0 + sz + 8, y0 + sz + 4, ['4T10', 'R6@150 links']));
    p.push(title(x0, y0 + sz + 13, 'Stiffener column', 'Scale 1:10 · at 3 000 c/c'));
  }

  // 4 and 5. Floor build-ups at 1:10, each layer noted in a stacked column.
  const rowY = A.y + 122;
  const buildUp = (x0: number, name: string, items: [number, string, string[]][], wall: boolean) => {
    const k = 100;
    const W = 62;
    let y = rowY + 8;
    const top = y;
    if (wall) {
      // Wall at the left with the membrane turned up 300 and the 50 high kicker under it.
      const total = items.reduce((a, [h]) => a + h, 0);
      p.push(RECT(x0 - 0.15 * k, top - 0.4 * k, 0.15 * k, 0.4 * k + total * k, { fill: 'url(#ar-block)', sw: 0.3 }));
      p.push(RECT(x0 - 0.15 * k, top + (total - 0.15) * k - 0.05 * k, 0.15 * k, 0.05 * k, { fill: 'url(#ar-conc)', sw: 0.3 }));
    }
    let membraneY = 0;
    items.forEach(([h, fill, label], i) => {
      const hh = Math.max(0.5, h * k);
      p.push(RECT(x0, y, W, hh, { fill, sw: 0.25 }));
      if (fill === '#2F6FD4') membraneY = y;
      p.push(leader(x0 + W * (0.9 - i * 0.1), y + hh / 2, x0 + W + 8, top - 2 + i * 6.2, label, 1.35));
      y += hh;
    });
    if (wall && membraneY) p.push(L(x0 + 0.2, top - 0.3 * k, x0 + 0.2, membraneY, '#2F6FD4', 0.5));
    p.push(title(x0, y + 9, name, 'Scale 1:10'));
  };
  buildUp(A.x + 22, 'Typical toilet floor detail', [
    [0.01, '#F4F1EA', ['300 × 300 non-slip floor tiles', 'on tile adhesive']],
    [0.04, '#ECE9E2', ['40 cement screed to falls 1:100', 'towards the floor trap']],
    [0.004, '#2F6FD4', ['Waterproofing membrane, turned', 'up 300 on walls, over the kicker']],
    [0.15, 'url(#ar-conc)', ['150 RC slab, sunk 50 at wet areas', 'with 50 high kicker under walls']],
  ], true);
  buildUp(A.x + 150, 'Ground floor slab detail', [
    [0.012, '#F4F1EA', ['600 × 600 homogeneous tiles', 'on adhesive']],
    [0.04, '#ECE9E2', ['40 cement floor screed']],
    [0.15, 'url(#ar-conc)', ['150 RC ground slab', 'R6@300 c/c both ways, two layers']],
    [0.004, '#2F6FD4', ['Polythene damp-proof membrane']],
    [0.05, '#E8E6E0', ['50 sand blinding']],
    [0.15, 'url(#ar-hard)', ['150 compacted hardcore']],
    [0.1, 'url(#ar-earth)', ['Compacted earth']],
  ], false);

  // General notes for the details.
  const notes = [
    'Typical details: they apply wherever they occur unless shown otherwise. Dimensions in millimetres.',
    'Concrete C25 (1:1.5:3) to BS 8110-1:1997; high-yield bars fy 460; mild steel links R6.',
    'Covers: foundations 50, columns 40, beams 30, slabs 25. Laps 45 Ø.',
    'Waterproof wet areas before screeding; flood-test 24 h before tiling.',
  ];
  let ny = A.y + A.h - notes.length * 2.6 - 2;
  for (const n of notes) {
    p.push(T(A.x + 230, ny, n, 1.45, { c: INK2 }));
    ny += 2.6;
  }
  return { title: 'Typical details', body: p.join(''), legend: [{ sym: 'conc', label: 'Reinforced concrete' }, { sym: 'earth', label: 'Natural ground / compacted earth' }, { sym: 'hardcore', label: 'Compacted hardcore fill' }, { sym: 'dim', label: 'Millimetres, feet and inches in brackets' }], asShown: true };
}

/** All pages of the schedules and details sheet. */
export function architecturalPages(model: BuildingProject): DrawnPage[] {
  return [...schedulePages(model), ...stairPages(model), detailsPage(model)];
}

