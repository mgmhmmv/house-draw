/**
 * Printed drawing sheets: A3 landscape with the drawing on the left and a title-block sidebar on
 * the right, the way drawings are issued in the Maldives (notes, revisions, studio, client,
 * project, title, design stage, drawn/checked, references, drawing number, status).
 * Everything is in millimetres on the paper; drawings are placed at a true scale where they
 * are measured in metres.
 */

import { BRAND, logoMark } from './brand';

export const PAPER = { w: 420, h: 297, name: 'A3' } as const;
const M = 10; // outer margin
const SIDE = 80; // sidebar width
const SX = PAPER.w - M - SIDE; // sidebar left edge
const HEAD = 11; // title strip
const FOOT = 13; // scale + legend strip
const INK = '#14161A';
const INK2 = '#4A4F57';
const INK3 = '#8B9098';
const RULE = '#C9CDD3';
const FONT = 'Inter, Helvetica, Arial, sans-serif';
const MEPW = '#2F6FD4';

export type Stage = 'concept' | 'approval' | 'construction' | 'asbuilt';
export const STAGES: { id: Stage; label: string }[] = [
  { id: 'concept', label: 'CONCEPT / QUOTATION' },
  { id: 'approval', label: 'PLANNING APPROVAL' },
  { id: 'construction', label: 'CONSTRUCTION' },
  { id: 'asbuilt', label: 'AS-BUILT' },
];

/** A symbol in a sheet's key; most draw like the thing on the drawing. */
export type LegendSym =
  | 'wall' | 'wallGrey' | 'door' | 'window' | 'room' | 'mark' | 'dim' | 'section' | 'bubble' | 'dashed' | 'column' | 'footing'
  | 'line' | 'chip' | 'ring' | 'light' | 'outlet' | 'chamber' | 'septic' | 'soak' | 'tank' | 'arrow' | 'ridge' | 'solar'
  | 'datum' | 'note' | 'block' | 'conc' | 'hardcore' | 'earth' | 'truss' | 'text'
  | 'breaker' | 'rcd' | 'isolator' | 'fuse' | 'meter' | 'spd' | 'ground' | 'busbar' | 'inverter' | 'battery' | 'pvarray'
  | 'kwh' | 'rccb' | 'ticks' | 'switchIEC' | 'fanM' | 'socketIEC' | 'equip' | 'heater'
  | 'valve' | 'float' | 'pump' | 'vessel' | 'cowl';

/** One line of a sheet's legend: the symbol as drawn, and what it means. */
export interface LegendEntry {
  sym: LegendSym;
  label: string;
  /** Letters drawn in the symbol (D1, WC, IC, A). */
  tag?: string;
  color?: string;
  /** Dashed line style for `line`. */
  dash?: string;
  /** Line weight (mm) for `line`. */
  weight?: number;
}

export interface SheetInfo {
  title: string; // FLOOR PLAN
  subtitle?: string; // Ground floor
  discipline: string; // Architectural
  sheetCode: string; // A-101
  drawingNumber: string;
  revision: string;
  revisions: { rev: string; desc: string; date: string }[];
  stage: Stage;
  notes: string[];
  studio: { name: string; lines: string[] };
  client: { name: string; lines: string[] };
  project: { name: string; lines: string[] };
  drawn: string;
  checked: string;
  /** Responsible engineer: name, licence number and a space to sign, above the reference grid. */
  engineer?: { role: string; name: string; licence: string; signed: string };
  date: string;
  projectRef: string;
  quotation: string;
  sheetOf: string; // 1 of 9
  legend: LegendEntry[];
  north: boolean;
  /** True north, clockwise from up on the plans (degrees); 0 when the site is not on the map. */
  northDeg?: number;
  /** Qibla, clockwise from true north (degrees), drawn on the north point when the site is located. */
  qiblaDeg?: number;
}

/** The drawing to place: markup in its own units, its extent, and how to scale it. */
export interface SheetContent {
  inner: string;
  defs?: string;
  vb: [number, number, number, number];
  /** Drawing units are metres: place at the best true scale. Otherwise fit to the area. */
  metres: boolean;
  /** Line weights are fixed widths (as on screen), not scaled with the drawing. */
  fixedStrokes?: boolean;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Rough line wrap by character count (sidebar text is small and short). */
export function wrap(text: string, chars: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      if ((line + ' ' + word).trim().length > chars && line) {
        out.push(line);
        line = word;
      } else line = (line + ' ' + word).trim();
    }
    if (line) out.push(line);
  }
  return out;
}

const t = (x: number, y: number, s: string, size: number, o: { w?: number; c?: string; a?: 'start' | 'middle' | 'end'; ls?: number } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${o.w ?? 400}" fill="${o.c ?? INK}" text-anchor="${o.a ?? 'start'}"${o.ls ? ` letter-spacing="${o.ls}"` : ''}>${esc(s)}</text>`;
const label = (x: number, y: number, s: string) => t(x, y, s.toUpperCase(), 1.75, { w: 700, c: INK3, ls: 0.25 });
const hline = (y: number, x0 = SX, x1 = PAPER.w - M) => `<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" stroke="${INK}" stroke-width="0.35"/>`;

/** Scales a sheet can be printed at. */
export const SCALES = [20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 110, 120, 125, 130, 140, 150, 160, 175, 200, 225, 250, 300, 400, 500, 750, 1000];

export function chooseScale(widthM: number, heightM: number, areaW: number, areaH: number) {
  const need = Math.max((widthM * 1000) / areaW, (heightM * 1000) / areaH);
  return SCALES.find((s) => s >= need) ?? 1000;
}

/** Where the drawing goes on the sheet (mm). */
export const DRAWING_AREA = { x: M + 4, y: M + HEAD + 4, w: SX - M - 8, h: PAPER.h - 2 * M - HEAD - FOOT - 8 };

const KEY_ROW = 4.4;
const KEY_CHARS = 56;

export interface Placement {
  scale: number;
  /** mm per drawing unit (metre). */
  m: number;
  /** Translation that puts the drawing (in metres) on the sheet. */
  x0: number;
  y0: number;
}

/** Place a drawing (extent in metres) at the largest true scale that fits the sheet, centred. */
export function placeDrawing(e: { minX: number; minY: number; maxX: number; maxY: number }, minScale = 1): Placement {
  const A = DRAWING_AREA;
  const W = e.maxX - e.minX;
  const H = e.maxY - e.minY;
  const scale = SCALES.find((s) => s >= minScale && (W * 1000) / s <= A.w && (H * 1000) / s <= A.h);
  if (!scale) {
    const s = SCALES[SCALES.length - 1];
    return { scale: s, m: 1000 / s, x0: A.x - (e.minX * 1000) / s, y0: A.y - (e.minY * 1000) / s };
  }
  const m = 1000 / scale;
  return { scale, m, x0: A.x + (A.w - W * m) / 2 - e.minX * m, y0: A.y + (A.h - H * m) / 2 - e.minY * m };
}

/** The legend in the sidebar, between the design stage and the reference grid: every symbol and what it means. */
function drawKey(entries: LegendEntry[], x: number, y: number, h: number) {
  const rows = entries.map((e) => {
    const lines = wrap(e.label, KEY_CHARS);
    return { e, lines, h: Math.max(1, lines.length * 0.72) * KEY_ROW };
  });
  const total = rows.reduce((n, r) => n + r.h, 0);
  // A long legend is set a little smaller; text never below about 1.4 mm.
  const room = h - 8;
  const k = Math.min(1, room / total);
  const parts: string[] = [label(x, y + 4, 'Legend')];
  let cy = 0;
  for (const r of rows) {
    const mid = cy + r.h / 2;
    parts.push(legendSymbol(r.e, 0, mid));
    r.lines.forEach((ln, i) => parts.push(t(15, mid + 0.7 - ((r.lines.length - 1) * 3.1) / 2 + i * 3.1, ln, 2.0, { c: INK2 })));
    cy += r.h;
  }
  return `${parts[0]}<g transform="translate(${x} ${(y + 6.2).toFixed(2)}) scale(${k.toFixed(4)})">${parts.slice(1).join('')}</g>`;
}

/**
 * Compose one A3 sheet as an SVG document (mm units). With no content, `opts.scale` still sets
 * the scale bar and title block (the live paper view draws the drawing itself).
 */
export function composeSheet(content: SheetContent | null, info: SheetInfo, opts: { scale?: number; footerBar?: boolean; asShown?: boolean } = {}): { svg: string; scale: number | null } {
  const parts: string[] = [];
  const area = DRAWING_AREA;

  // Frame, drawing area rules.
  parts.push(`<rect x="0" y="0" width="${PAPER.w}" height="${PAPER.h}" fill="#FFFFFF"/>`);
  parts.push(`<rect x="${M}" y="${M}" width="${PAPER.w - 2 * M}" height="${PAPER.h - 2 * M}" fill="none" stroke="${INK}" stroke-width="0.5"/>`);
  parts.push(`<line x1="${SX}" y1="${M}" x2="${SX}" y2="${PAPER.h - M}" stroke="${INK}" stroke-width="0.5"/>`);
  parts.push(`<line x1="${M}" y1="${M + HEAD}" x2="${SX}" y2="${M + HEAD}" stroke="${RULE}" stroke-width="0.25"/>`);
  parts.push(`<line x1="${M}" y1="${PAPER.h - M - FOOT}" x2="${SX}" y2="${PAPER.h - M - FOOT}" stroke="${RULE}" stroke-width="0.25"/>`);

  // Title strip.
  parts.push(t(M + 5, M + 7.4, info.title.toUpperCase(), 4.2, { w: 700, ls: 0.15 }));
  if (info.subtitle) parts.push(t(M + 5 + info.title.length * 2.75 + 4, M + 7.2, info.subtitle, 2.6, { c: INK2 }));

  // The drawing.
  let scale: number | null = opts.scale ?? null;
  if (content) {
    const [vx, vy, vw, vh] = content.vb;
    let w = area.w;
    let h = area.h;
    let x: number;
    let y: number;
    if (content.metres) {
      const pl = placeDrawing({ minX: vx, minY: vy, maxX: vx + vw, maxY: vy + vh });
      scale = pl.scale;
      w = vw * pl.m;
      h = vh * pl.m;
      x = pl.x0 + vx * pl.m;
      y = pl.y0 + vy * pl.m;
    } else {
      const k = Math.min(area.w / vw, area.h / vh);
      w = vw * k;
      h = vh * k;
      x = area.x + (area.w - w) / 2;
      y = area.y + (area.h - h) / 2;
    }
    parts.push(
      `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${vx} ${vy} ${vw} ${vh}" overflow="visible" preserveAspectRatio="xMidYMid meet">${content.fixedStrokes ? '<style>.as-w * { vector-effect: non-scaling-stroke; }</style>' : ''}${content.defs ? `<defs>${content.defs}</defs>` : ''}<g class="as-w">${content.inner}</g></svg>`
    );
  }

  // Footer: scale bar + legend.
  const fy = PAPER.h - M - FOOT / 2 + 1;
  let fx = M + 5;
  if (scale && opts.footerBar === false) {
    // The drawings carry their own scale bars under their titles.
    parts.push(t(fx, fy + 0.4, `Scale 1:${scale} at ${PAPER.name}`, 2.3, { w: 600 }));
    fx += 40;
  } else if (scale) {
    const nice = [1, 2, 5, 10, 20, 50, 100].find((m) => (m * 1000) / scale! >= 30) ?? 100;
    const len = (nice * 1000) / scale;
    for (let i = 0; i < 4; i++) parts.push(`<rect x="${fx + (len / 4) * i}" y="${fy - 1}" width="${len / 4}" height="1.4" fill="${i % 2 ? '#fff' : INK}" stroke="${INK}" stroke-width="0.2"/>`);
    parts.push(t(fx, fy - 2.2, '0', 1.8, { c: INK2 }));
    parts.push(t(fx + len, fy - 2.2, `${nice} m`, 1.8, { c: INK2, a: 'end' }));
    parts.push(t(fx + len + 4, fy + 0.4, `Scale 1:${scale} at ${PAPER.name}`, 2.3, { w: 600 }));
    fx += len + 36;
  } else {
    parts.push(t(fx, fy + 0.4, opts.asShown ? 'Scales as shown' : 'Not to scale', 2.3, { w: 600 }));
    fx += 26;
  }
  parts.push(t(fx, fy + 0.4, 'Dimensions in millimetres · levels in metres above natural ground · do not scale; use figured dimensions', 2.0, { c: INK2 }));

  // ── Sidebar ─────────────────────────────────────────────────────────
  const L = SX + 4;
  const R = PAPER.w - M - 4;
  let y = M;

  // General notes
  y += 5.5;
  parts.push(label(L, y, 'General notes'));
  y += 3.6;
  info.notes.slice(0, 6).forEach((n, i) => {
    const lines = wrap(n, 58);
    parts.push(t(L, y, `${i + 1}.`, 1.95, { w: 700 }));
    lines.forEach((ln, j) => parts.push(t(L + 3.5, y + j * 2.6, ln, 1.95, { c: INK2 })));
    y += lines.length * 2.6 + 0.8;
  });
  y += 1.6;
  parts.push(hline(y));

  // Revisions
  y += 3;
  const cols = [L, L + 9, R - 18];
  parts.push(`<rect x="${L - 1}" y="${y - 0.4}" width="${R - L + 2}" height="3.8" fill="#F1F2F4" stroke="${RULE}" stroke-width="0.2"/>`);
  parts.push(label(cols[0], y + 2.5, 'Rev') + label(cols[1], y + 2.5, 'Description') + label(cols[2], y + 2.5, 'Date'));
  y += 3.4;
  const revs = [...info.revisions.slice(-3)];
  while (revs.length < 3) revs.push({ rev: '', desc: '', date: '' });
  for (const r of revs) {
    parts.push(`<rect x="${L - 1}" y="${y}" width="${R - L + 2}" height="3.8" fill="none" stroke="${RULE}" stroke-width="0.2"/>`);
    parts.push(t(cols[0], y + 2.7, r.rev, 2.0) + t(cols[1], y + 2.7, r.desc.slice(0, 40), 2.0) + t(cols[2], y + 2.7, r.date, 2.0));
    y += 3.8;
  }
  y += 2.4;
  parts.push(hline(y));

  // Studio, with the mark beside its name
  const studioTop = y;
  const logo = 11;
  parts.push(logoMark(L, y + 4, logo));
  y += 9;
  parts.push(t(L + logo + 3, y, info.studio.name || BRAND.name, 3.2, { w: 700 }));
  info.studio.lines.slice(0, 4).forEach((ln) => {
    y += 2.6;
    wrap(ln, 48).slice(0, 2).forEach((part, i) => {
      if (i) y += 2.4;
      parts.push(t(L + logo + 3, y, part, 1.85, { c: INK2 }));
    });
  });
  y = Math.max(y + 4, studioTop + 19);
  parts.push(hline(y));

  // Client
  y += 4;
  parts.push(label(L, y, 'Client'));
  y += 3.6;
  parts.push(t(L, y, info.client.name || '—', 2.8, { w: 600 }));
  info.client.lines.slice(0, 2).forEach((ln) => {
    y += 2.7;
    parts.push(t(L, y, ln, 2.0, { c: INK2 }));
  });
  y += 3.4;
  parts.push(hline(y));

  // Project
  y += 4;
  parts.push(label(L, y, 'Project'));
  y += 3.8;
  wrap(info.project.name.toUpperCase(), 34).slice(0, 2).forEach((ln, i) => parts.push(t(L, y + i * 3.4, ln, 2.9, { w: 700 })));
  y += wrap(info.project.name, 34).slice(0, 2).length * 3.4 - 0.6;
  info.project.lines.slice(0, 2).forEach((ln) => {
    y += 2.7;
    parts.push(t(L, y, ln, 2.0, { c: INK2 }));
  });
  y += 3.4;
  parts.push(hline(y));

  // Title
  y += 4;
  parts.push(label(L, y, 'Title'));
  y += 5.2;
  parts.push(t(L, y, info.title.toUpperCase(), Math.min(4.4, 100 / Math.max(1, info.title.length)), { w: 700 }));
  if (info.subtitle) {
    y += 3.2;
    parts.push(t(L, y, info.subtitle, 2.2, { c: INK2 }));
  }
  y += 3.4;
  parts.push(hline(y));

  // Design stage
  y += 4;
  parts.push(label(L, y, 'Design stage'));
  for (const s of STAGES) {
    y += 3.1;
    const on = s.id === info.stage;
    parts.push(`<circle cx="${L + 1.1}" cy="${y - 0.75}" r="1" fill="${on ? INK : '#fff'}" stroke="${INK}" stroke-width="0.25"/>`);
    parts.push(t(L + 3.2, y, s.label, 2.0, { w: on ? 700 : 400, c: on ? INK : INK2 }));
  }
  // North arrow (plans), beside the stages.
  if (info.north) {
    const cx = R - 8;
    const cy = y - 5;
    parts.push(`<circle cx="${cx}" cy="${cy}" r="5" fill="#fff" stroke="${INK}" stroke-width="0.35"/>`);
    const nd = info.northDeg ?? 0;
    const na = (nd * Math.PI) / 180;
    parts.push(`<path d="M ${cx} ${cy - 4} L ${cx + 1.8} ${cy + 2.8} L ${cx} ${cy + 1.7} L ${cx - 1.8} ${cy + 2.8} Z" fill="${INK}"${nd ? ` transform="rotate(${nd.toFixed(1)} ${cx} ${cy})"` : ''}/>`);
    parts.push(t(cx + 5.8 * Math.sin(na), cy - 5.8 * Math.cos(na) + (nd ? 0.8 * (1 - Math.cos(na)) : 0), 'N', 2.2, { w: 700, a: 'middle' }));
    if (info.qiblaDeg != null) {
      // Qibla: a thin line from the centre with a small head, and its bearing under the circle.
      const qa = ((nd + info.qiblaDeg) * Math.PI) / 180;
      const qx = cx + 4.6 * Math.sin(qa);
      const qy = cy - 4.6 * Math.cos(qa);
      parts.push(`<line x1="${cx}" y1="${cy}" x2="${qx.toFixed(2)}" y2="${qy.toFixed(2)}" stroke="${INK2}" stroke-width="0.25" stroke-dasharray="0.8 0.4"/>`);
      parts.push(`<circle cx="${qx.toFixed(2)}" cy="${qy.toFixed(2)}" r="0.45" fill="${INK2}"/>`);
      parts.push(t(cx, cy + 6.6, `QIBLA ${info.qiblaDeg.toFixed(1)}°`, 1.35, { w: 600, a: 'middle', c: INK2 }));
    }
  }
  y += info.north && info.qiblaDeg != null ? 3.8 : 2.6;
  parts.push(hline(y));

  // Reference grid (3 rows × 3 cells), then drawing number, then status.
  const bottom = PAPER.h - M;
  const status = info.stage === 'construction' ? { text: 'ISSUED FOR CONSTRUCTION', fill: '#E7F5EC', ink: '#1E7A43' } : info.stage === 'asbuilt' ? { text: 'AS-BUILT RECORD', fill: '#EEF1F6', ink: '#33415C' } : { text: 'PRELIMINARY — NOT FOR CONSTRUCTION', fill: '#FDF0E7', ink: '#C2410C' };
  const statusH = 7;
  const numberH = 13;
  const cellH = 7.2;
  const gridTop = bottom - statusH - numberH - cellH * 3;
  const engH = info.engineer ? 24 : 0;
  const keyBottom = gridTop - engH;
  if (info.legend.length && keyBottom - y > 24) parts.push(drawKey(info.legend, L, y, keyBottom - y));
  // Fill any slack above the grid (sidebar grows with long notes; it never overlaps).
  const gy = Math.max(gridTop, y + engH);
  if (info.engineer) {
    const e = info.engineer;
    const ey = gy - engH;
    const half = SIDE / 2;
    const mid = ey + 9.6;
    parts.push(`<rect x="${SX}" y="${ey}" width="${SIDE}" height="${engH}" fill="#fff" stroke="${INK}" stroke-width="0.35"/>`);
    parts.push(`<line x1="${SX}" y1="${mid}" x2="${SX + SIDE}" y2="${mid}" stroke="${INK}" stroke-width="0.25"/>`);
    parts.push(`<line x1="${SX + half}" y1="${ey}" x2="${SX + half}" y2="${mid}" stroke="${INK}" stroke-width="0.25"/>`);
    parts.push(label(SX + 2, ey + 2.9, e.role) + label(SX + half + 2, ey + 2.9, 'Licence no.'));
    // Left blank, there is a line to write on.
    const entry = (x: number, v: string) =>
      v ? t(x, ey + 7.4, v, Math.min(2.4, 52 / v.length), { w: 700 }) : `<line x1="${x}" y1="${ey + 7.8}" x2="${x + half - 4}" y2="${ey + 7.8}" stroke="${RULE}" stroke-width="0.2"/>`;
    parts.push(entry(SX + 2, e.name) + entry(SX + half + 2, e.licence));
    const dx = PAPER.w - M - 24;
    parts.push(label(SX + 2, mid + 2.9, 'Signature') + label(dx, mid + 2.9, 'Date signed'));
    parts.push(`<line x1="${SX + 2}" y1="${gy - 2.4}" x2="${dx - 4}" y2="${gy - 2.4}" stroke="${INK2}" stroke-width="0.2"/>`);
    parts.push(e.signed ? t(dx, gy - 3.4, e.signed, 2.4, { w: 700 }) : `<line x1="${dx}" y1="${gy - 2.4}" x2="${PAPER.w - M - 2}" y2="${gy - 2.4}" stroke="${INK2}" stroke-width="0.2"/>`);
  }
  const cw = (PAPER.w - M - SX) / 3;
  const cells: [string, string][] = [
    ['Drawn', info.drawn || '—'],
    ['Checked', info.checked || '—'],
    ['Date', info.date],
    ['Project ref', info.projectRef || '—'],
    ['Quotation', info.quotation || '—'],
    ['Sheet size', PAPER.name],
    ['Scale', scale ? `1:${scale}` : opts.asShown ? 'As shown' : 'NTS'],
    ['Sheet', info.sheetOf || '—'],
    ['Discipline', info.discipline],
  ];
  cells.forEach(([k, v], i) => {
    const cx = SX + (i % 3) * cw;
    const cy = gy + Math.floor(i / 3) * cellH;
    parts.push(`<rect x="${cx}" y="${cy}" width="${cw}" height="${cellH}" fill="none" stroke="${INK}" stroke-width="0.25"/>`);
    parts.push(label(cx + 2, cy + 2.6, k));
    parts.push(t(cx + 2, cy + 5.8, v.slice(0, 18), 2.4, { w: 700 }));
  });
  const ny = gy + cellH * 3;
  parts.push(`<rect x="${SX}" y="${ny}" width="${SIDE}" height="${numberH}" fill="none" stroke="${INK}" stroke-width="0.35"/>`);
  parts.push(`<line x1="${PAPER.w - M - 18}" y1="${ny}" x2="${PAPER.w - M - 18}" y2="${ny + numberH}" stroke="${INK}" stroke-width="0.25"/>`);
  parts.push(label(L, ny + 3, 'Drawing number'));
  parts.push(t(L, ny + 10.4, info.drawingNumber, info.drawingNumber.length > 16 ? 4.2 : 5.4, { w: 800 }));
  parts.push(label(PAPER.w - M - 16, ny + 3, 'Revision'));
  parts.push(t(PAPER.w - M - 9, ny + 10.4, info.revision, 5.4, { w: 800, a: 'middle' }));
  const sy = ny + numberH;
  parts.push(`<rect x="${SX}" y="${sy}" width="${SIDE}" height="${bottom - sy}" fill="${status.fill}" stroke="${INK}" stroke-width="0.35"/>`);
  parts.push(t(SX + SIDE / 2, sy + (bottom - sy) / 2 + 0.9, status.text, 2.5, { w: 800, c: status.ink, a: 'middle', ls: 0.15 }));

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PAPER.w}mm" height="${PAPER.h}mm" viewBox="0 0 ${PAPER.w} ${PAPER.h}" font-family="${FONT}">${parts.join('')}</svg>`;
  return { svg, scale };
}

function legendSymbol(e: LegendEntry, x: number, y: number) {
  const c = e.color ?? INK;
  const tag = (tx: number, size = 1.8, col = INK, w = 700) => (e.tag ? t(tx, y + size * 0.36, e.tag, size, { w, c: col, a: 'middle' }) : '');
  const mid = x + 6;
  switch (e.sym) {
    case 'wall':
      return `<rect x="${x}" y="${y - 0.9}" width="12" height="1.8" fill="${INK}"/>`;
    case 'wallGrey':
      return `<rect x="${x}" y="${y - 0.9}" width="12" height="1.8" fill="#E4E1DA" stroke="${INK2}" stroke-width="0.2"/>`;
    case 'door':
      return `<rect x="${x}" y="${y + 0.6}" width="2" height="1.2" fill="${INK}"/><rect x="${x + 10}" y="${y + 0.6}" width="2" height="1.2" fill="${INK}"/><line x1="${x + 2}" y1="${y + 1.2}" x2="${x + 2}" y2="${y - 6.8 + 6}" stroke="${INK}" stroke-width="0.35"/><path d="M${x + 2} ${y - 0.8} A8 8 0 0 1 ${x + 10} ${y + 1.2}" fill="none" stroke="${INK2}" stroke-width="0.15"/>`;
    case 'window':
      return `<rect x="${x}" y="${y - 0.9}" width="2" height="1.8" fill="${INK}"/><rect x="${x + 10}" y="${y - 0.9}" width="2" height="1.8" fill="${INK}"/><rect x="${x + 2}" y="${y - 0.9}" width="8" height="1.8" fill="#fff" stroke="${INK}" stroke-width="0.2"/><line x1="${x + 2}" y1="${y}" x2="${x + 10}" y2="${y}" stroke="${INK}" stroke-width="0.15"/>`;
    case 'room':
      return `<rect x="${x}" y="${y - 1.8}" width="12" height="3.6" fill="#F4EEE3"/>${t(mid, y - 0.1, 'Bedroom', 1.3, { w: 700, a: 'middle' })}${t(mid, y + 1.3, '12.5 m²', 1.0, { c: INK3, a: 'middle' })}`;
    case 'mark':
      return `<rect x="${mid - 2.6}" y="${y - 1.3}" width="5.2" height="2.6" rx="0.5" fill="#fff" stroke="${INK}" stroke-width="0.2"/>${tag(mid, 1.5)}`;
    case 'dim':
      return `<line x1="${x}" y1="${y + 0.6}" x2="${x + 12}" y2="${y + 0.6}" stroke="${INK2}" stroke-width="0.15"/><line x1="${x - 0.5}" y1="${y + 1.1}" x2="${x + 0.5}" y2="${y + 0.1}" stroke="${INK}" stroke-width="0.3"/><line x1="${x + 11.5}" y1="${y + 1.1}" x2="${x + 12.5}" y2="${y + 0.1}" stroke="${INK}" stroke-width="0.3"/>${t(mid, y - 0.2, e.tag ?? '3 600', 1.4, { a: 'middle' })}`;
    case 'section':
      return `<line x1="${x}" y1="${y}" x2="${x + 9}" y2="${y}" stroke="${INK}" stroke-width="0.35" stroke-dasharray="2.4 0.8 0.4 0.8"/><circle cx="${x + 10.5}" cy="${y}" r="1.6" fill="#fff" stroke="${INK}" stroke-width="0.25"/>${t(x + 10.5, y + 0.55, e.tag ?? 'A', 1.5, { w: 700, a: 'middle' })}`;
    case 'bubble':
      return `<line x1="${x}" y1="${y}" x2="${x + 8.6}" y2="${y}" stroke="${INK2}" stroke-width="0.15" stroke-dasharray="2 0.6 0.4 0.6"/><circle cx="${x + 10.4}" cy="${y}" r="1.8" fill="#fff" stroke="${INK}" stroke-width="0.25"/>${t(x + 10.4, y + 0.6, e.tag ?? 'A', 1.6, { w: 700, a: 'middle' })}`;
    case 'dashed':
      return `<rect x="${x + 1}" y="${y - 1.5}" width="10" height="3" fill="none" stroke="${c}" stroke-width="0.2" stroke-dasharray="1 0.6"/>`;
    case 'column':
      return `<rect x="${mid - 1.3}" y="${y - 1.3}" width="2.6" height="2.6" fill="${INK}"/>${e.tag ? t(mid + 2.2, y - 1.2, e.tag, 1.4, { w: 600, c: INK2 }) : ''}`;
    case 'footing':
      return `<rect x="${mid - 2.6}" y="${y - 2.2}" width="5.2" height="4.4" fill="none" stroke="${INK3}" stroke-width="0.2" stroke-dasharray="0.8 0.5"/><rect x="${mid - 0.8}" y="${y - 0.8}" width="1.6" height="1.6" fill="${INK}"/>`;
    case 'line':
      return `<line x1="${x}" y1="${y}" x2="${x + 12}" y2="${y}" stroke="${c}" stroke-width="${e.weight ?? 0.45}"${e.dash ? ` stroke-dasharray="${e.dash}"` : ''}/>`;
    case 'chip':
      return `<rect x="${mid - 2.9}" y="${y - 1.5}" width="5.8" height="3" rx="0.6" fill="${c}"/>${tag(mid, (e.tag?.length ?? 0) > 2 ? 1.25 : 1.55, '#fff')}`;
    case 'ring':
      return `<circle cx="${x + 2}" cy="${y}" r="1.1" fill="#fff" stroke="${c}" stroke-width="0.3"/>${e.tag ? t(x + 4, y + 0.55, e.tag, 1.5, { w: 700, c: INK2 }) : ''}`;
    case 'light':
      return `<circle cx="${mid}" cy="${y}" r="1.4" fill="#fff" stroke="${c}" stroke-width="0.3"/><line x1="${mid - 1}" y1="${y - 1}" x2="${mid + 1}" y2="${y + 1}" stroke="${c}" stroke-width="0.25"/><line x1="${mid + 1}" y1="${y - 1}" x2="${mid - 1}" y2="${y + 1}" stroke="${c}" stroke-width="0.25"/>`;
    case 'outlet':
      return `<path d="M${mid - 1.5} ${y + 0.7} A1.5 1.5 0 0 1 ${mid + 1.5} ${y + 0.7} Z" fill="#fff" stroke="${c}" stroke-width="0.3"/>`;
    case 'chamber':
      return `<rect x="${mid - 1.5}" y="${y - 1.5}" width="3" height="3" fill="#fff" stroke="${INK}" stroke-width="0.3"/><line x1="${mid - 1.5}" y1="${y - 1.5}" x2="${mid + 1.5}" y2="${y + 1.5}" stroke="${INK}" stroke-width="0.15"/>`;
    case 'septic':
      return `<rect x="${x + 1}" y="${y - 1.5}" width="10" height="3" fill="#F4F1EA" stroke="${INK}" stroke-width="0.35"/><line x1="${x + 7.5}" y1="${y - 1.5}" x2="${x + 7.5}" y2="${y + 1.5}" stroke="${INK}" stroke-width="0.2"/>`;
    case 'soak':
      return `<circle cx="${mid}" cy="${y}" r="2" fill="#F4F1EA" stroke="${INK}" stroke-width="0.35"/><circle cx="${mid}" cy="${y}" r="1.3" fill="none" stroke="${INK3}" stroke-width="0.15" stroke-dasharray="0.6 0.4"/>`;
    case 'tank':
      return `<circle cx="${mid}" cy="${y}" r="2" fill="none" stroke="${INK2}" stroke-width="0.25" stroke-dasharray="1 0.5"/>`;
    case 'arrow':
      return `<line x1="${x}" y1="${y}" x2="${x + 10.5}" y2="${y}" stroke="${INK}" stroke-width="0.25"/><path d="M${x + 12} ${y} l-1.8 -0.8 v1.6 Z" fill="${INK}"/>${t(x + 4, y - 0.8, e.tag ?? '22°', 1.4, { w: 600, c: INK2 })}`;
    case 'ridge':
      return `<line x1="${x}" y1="${y + 1.2}" x2="${x + 6}" y2="${y - 1.2}" stroke="${INK}" stroke-width="0.45"/><line x1="${x + 6}" y1="${y - 1.2}" x2="${x + 12}" y2="${y - 1.2}" stroke="${INK}" stroke-width="0.45"/>`;
    case 'solar':
      return `<rect x="${x + 1}" y="${y - 1.4}" width="10" height="2.8" fill="#DCE4F0" stroke="#3D5A80" stroke-width="0.25"/><line x1="${x + 4.33}" y1="${y - 1.4}" x2="${x + 4.33}" y2="${y + 1.4}" stroke="#3D5A80" stroke-width="0.12"/><line x1="${x + 7.66}" y1="${y - 1.4}" x2="${x + 7.66}" y2="${y + 1.4}" stroke="#3D5A80" stroke-width="0.12"/>`;
    case 'datum':
      return `<line x1="${x}" y1="${y + 0.9}" x2="${x + 12}" y2="${y + 0.9}" stroke="${INK3}" stroke-width="0.15" stroke-dasharray="1.2 0.6"/><path d="M${x + 3} ${y + 0.9} l-0.8 -1.2 h1.6 Z" fill="${INK}"/>${t(x + 4.4, y + 0.1, e.tag ?? '+3.000', 1.3, { w: 600, c: INK2 })}`;
    case 'note':
      return `<line x1="${x}" y1="${y + 1}" x2="${x + 4}" y2="${y - 0.6}" stroke="${INK2}" stroke-width="0.15"/><circle cx="${x}" cy="${y + 1}" r="0.35" fill="${INK2}"/><line x1="${x + 4}" y1="${y - 0.6}" x2="${x + 12}" y2="${y - 0.6}" stroke="${INK2}" stroke-width="0.15"/>${t(x + 4.3, y - 1, e.tag ?? 'Note', 1.2, { c: INK2 })}`;
    case 'block': {
      const h = [0, 2, 4, 6, 8].map((d) => `<line x1="${x + 1 + d}" y1="${y + 1.5}" x2="${x + 1 + d + 2}" y2="${y - 1.5}" stroke="${INK2}" stroke-width="0.12"/>`).join('');
      return `<rect x="${x + 1}" y="${y - 1.5}" width="10" height="3" fill="#D8D5CE" stroke="${INK}" stroke-width="0.3"/>${h}`;
    }
    case 'conc':
      return `<rect x="${x + 1}" y="${y - 1.5}" width="10" height="3" fill="#EEEDE9" stroke="${INK}" stroke-width="0.25"/>${[[2.5, -0.6], [5, 0.7], [7.5, -0.4], [9.4, 0.8], [3.8, 0.9]].map(([dx, dy]) => `<circle cx="${x + dx}" cy="${y + dy}" r="0.2" fill="${INK3}"/>`).join('')}<path d="M${x + 6} ${y - 0.9} l0.5 0.8 h-1 Z" fill="none" stroke="${INK3}" stroke-width="0.1"/>`;
    case 'hardcore':
      return `<rect x="${x + 1}" y="${y - 1.5}" width="10" height="3" fill="#fff" stroke="${INK}" stroke-width="0.25"/>${[[3, 0], [6, -0.4], [9, 0.4]].map(([dx, dy]) => `<ellipse cx="${x + dx}" cy="${y + dy}" rx="1" ry="0.6" fill="none" stroke="${INK3}" stroke-width="0.15"/>`).join('')}`;
    case 'earth':
      return `<line x1="${x + 1}" y1="${y - 1.5}" x2="${x + 11}" y2="${y - 1.5}" stroke="${INK}" stroke-width="0.3"/>${[0, 2, 4, 6, 8].map((d) => `<line x1="${x + 1 + d}" y1="${y + 1.5}" x2="${x + 3 + d}" y2="${y - 1.4}" stroke="${INK3}" stroke-width="0.15"/>`).join('')}`;
    case 'truss':
      return `<path d="M${x} ${y + 1.4} L${mid} ${y - 1.6} L${x + 12} ${y + 1.4} Z M${mid} ${y - 1.6} L${mid} ${y + 1.4} M${x + 3} ${y + 1.4} L${mid} ${y - 0.4} M${x + 9} ${y + 1.4} L${mid} ${y - 0.4}" fill="none" stroke="${INK}" stroke-width="0.22"/>`;
    case 'breaker':
    case 'rcd':
    case 'rccb':
    case 'isolator': {
      // IEC 60617, on its side: supply from the left, blade lifting off the fixed contact.
      const a = x + 2;
      const b = x + 10;
      const fc = b - 3.4; // fixed contact
      let fixed = '';
      if (e.sym === 'isolator') fixed = `<line x1="${fc}" y1="${y - 1}" x2="${fc}" y2="${y + 1}" stroke="${INK}" stroke-width="0.3"/><circle cx="${fc + 0.5}" cy="${y}" r="0.45" fill="#fff" stroke="${INK}" stroke-width="0.2"/>`;
      else if (e.sym !== 'rccb') fixed = `<path d="M${fc - 0.5} ${y - 0.5} l1 1 M${fc - 0.5} ${y + 0.5} l1 -1" stroke="${INK}" stroke-width="0.25"/>`;
      // Residual-current element: core round the conductor with its mechanical link to the blade.
      const core = e.sym === 'rcd' || e.sym === 'rccb' ? `<ellipse cx="${x + 10.6}" cy="${y}" rx="0.45" ry="1.1" fill="none" stroke="${INK}" stroke-width="0.22"/><polyline points="${x + 10.6},${y - 1.1} ${x + 10.6},${y - 2.3} ${x + 5.2},${y - 2.3} ${x + 5.2},${y - 1.1}" fill="none" stroke="${INK}" stroke-width="0.18" stroke-dasharray="0.5 0.35"/>` : '';
      return `<line x1="${x}" y1="${y}" x2="${a + 1}" y2="${y}" stroke="${INK}" stroke-width="0.3"/><line x1="${a + 1}" y1="${y}" x2="${b - 3}" y2="${y - 1.8}" stroke="${INK}" stroke-width="0.3"/><line x1="${fc}" y1="${y}" x2="${x + 12}" y2="${y}" stroke="${INK}" stroke-width="0.3"/>${fixed}${core}`;
    }
    case 'fuse':
      return `<line x1="${x}" y1="${y}" x2="${x + 12}" y2="${y}" stroke="${INK}" stroke-width="0.3"/><rect x="${x + 4}" y="${y - 0.9}" width="4" height="1.8" fill="#fff" stroke="${INK}" stroke-width="0.3"/><line x1="${x + 4}" y1="${y}" x2="${x + 8}" y2="${y}" stroke="${INK}" stroke-width="0.2"/>`;
    case 'meter':
      return `<circle cx="${mid}" cy="${y}" r="2.1" fill="#fff" stroke="${INK}" stroke-width="0.3"/>${t(mid, y + 0.5, e.tag ?? 'kWh', 1.15, { w: 700, a: 'middle' })}`;
    case 'kwh':
      return `<rect x="${mid - 3}" y="${y - 2}" width="6" height="4" fill="#fff" stroke="${INK}" stroke-width="0.3"/>${t(mid, y + 0.5, 'kWh', 1.3, { w: 700, a: 'middle' })}`;
    case 'spd':
      return `<rect x="${mid - 1.6}" y="${y - 2.1}" width="3.2" height="4.2" fill="#fff" stroke="${INK}" stroke-width="0.3"/><line x1="${mid}" y1="${y - 1.4}" x2="${mid}" y2="${y + 0.9}" stroke="${INK}" stroke-width="0.3"/><path d="M${mid - 0.7} ${y + 0.5} L${mid} ${y + 1.5} L${mid + 0.7} ${y + 0.5} Z" fill="${INK}"/>`;
    case 'ground':
      return `<circle cx="${mid}" cy="${y + 0.2}" r="2" fill="none" stroke="${INK}" stroke-width="0.25"/><line x1="${mid}" y1="${y - 1.2}" x2="${mid}" y2="${y - 0.2}" stroke="${INK}" stroke-width="0.3"/><line x1="${mid - 1.3}" y1="${y - 0.2}" x2="${mid + 1.3}" y2="${y - 0.2}" stroke="${INK}" stroke-width="0.3"/><line x1="${mid - 0.85}" y1="${y + 0.5}" x2="${mid + 0.85}" y2="${y + 0.5}" stroke="${INK}" stroke-width="0.3"/><line x1="${mid - 0.4}" y1="${y + 1.2}" x2="${mid + 0.4}" y2="${y + 1.2}" stroke="${INK}" stroke-width="0.3"/>`;
    case 'ticks':
      return `<line x1="${x}" y1="${y}" x2="${x + 12}" y2="${y}" stroke="${INK}" stroke-width="0.3"/>${[0, 1, 2, 3, 4].map((i) => `<line x1="${x + 3.2 + i * 0.8}" y1="${y + 0.9}" x2="${x + 4.2 + i * 0.8}" y2="${y - 0.9}" stroke="${INK}" stroke-width="0.2"/>`).join('')}`;
    case 'switchIEC':
      return `<line x1="${x}" y1="${y}" x2="${mid - 0.55}" y2="${y}" stroke="${c}" stroke-width="0.25"/><circle cx="${mid}" cy="${y}" r="0.55" fill="#fff" stroke="${c}" stroke-width="0.25"/><line x1="${mid + 0.4}" y1="${y - 0.4}" x2="${mid + 1.6}" y2="${y - 1.6}" stroke="${c}" stroke-width="0.25"/><line x1="${mid + 1.6}" y1="${y - 1.6}" x2="${mid + 2.05}" y2="${y - 1.15}" stroke="${c}" stroke-width="0.25"/>`;
    case 'fanM':
      return `<circle cx="${mid}" cy="${y}" r="1.4" fill="#fff" stroke="${c}" stroke-width="0.25"/>${t(mid, y + 0.5, 'M', 1.4, { w: 700, a: 'middle', c })}`;
    case 'socketIEC':
      return `<line x1="${mid}" y1="${y - 2}" x2="${mid}" y2="${y - 0.3}" stroke="${c}" stroke-width="0.25"/><path d="M${mid - 1.4} ${y + 0.5} A1.4 1.4 0 0 1 ${mid + 1.4} ${y + 0.5}" fill="none" stroke="${c}" stroke-width="0.28"/><line x1="${mid - 1.4}" y1="${y + 0.5}" x2="${mid + 1.4}" y2="${y + 0.5}" stroke="${c}" stroke-width="0.28"/><line x1="${mid - 0.8}" y1="${y + 1.1}" x2="${mid + 0.8}" y2="${y + 1.1}" stroke="${c}" stroke-width="0.22"/>`;
    case 'equip':
      return `<rect x="${mid - 2}" y="${y - 1.2}" width="4" height="2.4" fill="#fff" stroke="${c}" stroke-width="0.28"/>${t(mid, y + 0.5, e.tag ?? '', 1.25, { w: 700, a: 'middle', c })}`;
    case 'heater':
      return `<rect x="${mid - 2}" y="${y - 1.2}" width="4" height="2.4" fill="#fff" stroke="${c}" stroke-width="0.28"/><polyline points="${mid - 1.4},${y + 0.6} ${mid - 0.7},${y - 0.6} ${mid},${y + 0.6} ${mid + 0.7},${y - 0.6} ${mid + 1.4},${y + 0.6}" fill="none" stroke="${c}" stroke-width="0.22"/>`;
    case 'busbar':
      return `<line x1="${x}" y1="${y}" x2="${x + 12}" y2="${y}" stroke="${INK}" stroke-width="1"/>`;
    case 'inverter':
      return `<rect x="${mid - 3.5}" y="${y - 2.4}" width="7" height="4.8" fill="#fff" stroke="${INK}" stroke-width="0.3"/><line x1="${mid - 3.5}" y1="${y + 2.4}" x2="${mid + 3.5}" y2="${y - 2.4}" stroke="${INK}" stroke-width="0.2"/><path d="M${mid - 2.8} ${y - 1.4} h1.8 M${mid - 2.8} ${y - 0.8} h1.8" stroke="${INK}" stroke-width="0.2"/><path d="M${mid + 0.9} ${y + 1.2} q0.5 -0.8 1 0 t1 0" fill="none" stroke="${INK}" stroke-width="0.2"/>`;
    case 'battery':
      return `<line x1="${mid - 4}" y1="${y}" x2="${mid - 0.8}" y2="${y}" stroke="${INK}" stroke-width="0.3"/><line x1="${mid - 0.8}" y1="${y - 2}" x2="${mid - 0.8}" y2="${y + 2}" stroke="${INK}" stroke-width="0.35"/><line x1="${mid + 0.6}" y1="${y - 1}" x2="${mid + 0.6}" y2="${y + 1}" stroke="${INK}" stroke-width="0.6"/><line x1="${mid + 0.6}" y1="${y}" x2="${mid + 4}" y2="${y}" stroke="${INK}" stroke-width="0.3"/>`;
    case 'pvarray':
      return `<rect x="${x + 3}" y="${y - 1.4}" width="8" height="3.2" fill="#DCE4F0" stroke="#3D5A80" stroke-width="0.3"/><line x1="${x + 7}" y1="${y - 1.4}" x2="${x + 7}" y2="${y + 1.8}" stroke="#3D5A80" stroke-width="0.15"/><line x1="${x}" y1="${y - 2.6}" x2="${x + 2.4}" y2="${y - 1}" stroke="${INK}" stroke-width="0.2"/><path d="M${x + 2.8} ${y - 0.7} l-1.2 -0.2 l0.6 -0.9 Z" fill="${INK}"/>`;
    case 'valve':
      return `<line x1="${x}" y1="${y}" x2="${x + 12}" y2="${y}" stroke="${c}" stroke-width="0.35"/><path d="M${mid - 1.6} ${y - 1.2} L${mid + 1.6} ${y + 1.2} L${mid + 1.6} ${y - 1.2} L${mid - 1.6} ${y + 1.2} Z" fill="#fff" stroke="${INK}" stroke-width="0.25"/>`;
    case 'float':
      return `<line x1="${x}" y1="${y}" x2="${x + 7}" y2="${y}" stroke="${c}" stroke-width="0.35"/><path d="M${x + 7} ${y - 1} v2" stroke="${INK}" stroke-width="0.3"/><line x1="${x + 7}" y1="${y}" x2="${x + 10}" y2="${y + 1.6}" stroke="${INK}" stroke-width="0.2"/><circle cx="${x + 10.8}" cy="${y + 2}" r="0.9" fill="#fff" stroke="${INK}" stroke-width="0.25"/>`;
    case 'pump':
      return `<line x1="${x}" y1="${y}" x2="${x + 12}" y2="${y}" stroke="${c}" stroke-width="0.35"/><circle cx="${mid}" cy="${y}" r="2" fill="#fff" stroke="${INK}" stroke-width="0.3"/><path d="M${mid - 1.1} ${y - 1.4} L${mid + 1.7} ${y} L${mid - 1.1} ${y + 1.4} Z" fill="${INK}"/>`;
    case 'vessel':
      return `<rect x="${x + 2}" y="${y - 2}" width="8" height="4" fill="#EAF1FB" stroke="${INK}" stroke-width="0.3"/><line x1="${x + 2}" y1="${y - 0.6}" x2="${x + 10}" y2="${y - 0.6}" stroke="${MEPW}" stroke-width="0.2" stroke-dasharray="0.6 0.4"/>`;
    case 'cowl':
      return `<line x1="${mid}" y1="${y + 2}" x2="${mid}" y2="${y - 1}" stroke="${c}" stroke-width="0.35"/><path d="M${mid - 1.4} ${y - 1} h2.8 l-1.4 -1.2 Z" fill="none" stroke="${INK}" stroke-width="0.25"/>`;
    case 'text':
    default:
      return t(mid, y + 0.6, e.tag ?? '', 1.7, { w: 700, a: 'middle' });
  }
}

/** A print-ready HTML document of one or more sheets (A3 landscape, no margins). */
export function sheetsHTML(title: string, svgs: string[]) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
@page { size: 420mm 297mm; margin: 0; }
html, body { margin: 0; padding: 0; background: #e9eaec; }
.page { width: 420mm; height: 297mm; margin: 12px auto; background: #fff; box-shadow: 0 2px 12px rgba(0,0,0,.12); page-break-after: always; break-after: page; overflow: hidden; }
.page:last-child { page-break-after: auto; break-after: auto; }
.page svg { display: block; width: 420mm; height: 297mm; }
.bar { position: sticky; top: 0; display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 10px 16px; background: #14161a; color: #fff; font: 13px Inter, system-ui, sans-serif; z-index: 2; }
.bar button { background: #fff; color: #14161a; border: 0; border-radius: 8px; padding: 7px 14px; font-weight: 600; cursor: pointer; }
@media print { html, body { background: #fff; } .bar { display: none; } .page { margin: 0; box-shadow: none; } }
</style></head><body>
<div class="bar"><span>${esc(title)} · ${svgs.length} sheet${svgs.length === 1 ? '' : 's'} · A3 landscape</span><button onclick="window.print()">Print / Save as PDF</button></div>
${svgs.map((s) => `<div class="page">${s}</div>`).join('\n')}
<script>window.addEventListener('load', () => setTimeout(() => window.print(), 400));</script>
</body></html>`;
}
