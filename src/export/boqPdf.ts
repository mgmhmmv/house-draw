/**
 * The bill of quantities as a PDF, set out the way Maldivian contract BOQs are: a cover, a summary
 * by bill and floor with material and labour apart, then each bill on ruled pages with floor
 * headings, totals carried over, and an addition / omission page at the end.
 */
import type { jsPDF as Doc } from 'jspdf';
import type { BuildingProject } from '../model/types';
import { contractBoq, type ContractBoq, type ContractLine } from '../engine/contractBoq';

type RGB = [number, number, number];
const NAVY: RGB = [47, 80, 119];
const BLUE: RGB = [68, 120, 181];
const PALE: RGB = [223, 233, 245];
const GREEN: RGB = [203, 223, 184];
const TINT: RGB = [247, 252, 255];
const BLACK: RGB = [0, 0, 0];
const GREY: RGB = [120, 120, 120];

const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r2 = (n: number) => Math.round(n * 100) / 100;
/** The built-in Times font has Western European letters only. */
const safe = (s: string) =>
  s
    .replace(/[–—−]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/Ø/g, 'dia ')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/[^\x20-\xFF]/g, '');

/** Bill titles as they are headed. */
const TITLE: Record<string, string> = {
  '1.0': 'GENERAL & PRELIMINARIES',
  '2.1': 'EARTHWORKS',
  '2.2': 'CONCRETE WORKS',
  '2.3': 'WATERPROOFING',
  '2.4': 'MASONRY & PLASTERING',
  '2.5': 'DOORS & WINDOWS',
  '2.6': 'SCREEDING & TILING WORKS',
  '2.7': 'PUTTY & PAINTING WORKS',
  '2.8': 'WOOD, GLASS, METAL & ROOF WORKS',
  '2.9': 'EXTERNAL DEVELOPMENT',
  '3.1': 'ELECTRICAL INSTALLATION',
  '3.2': 'SANITARY & PLUMBING',
  '3.3': 'AC & EXHAUST SYSTEM',
  '3.4': 'LIFT INSTALLATION',
  '3.5': 'SOLAR PV SYSTEM',
};
const billTitle = (b: ContractBoq, bill: string) => TITLE[bill] ?? (b.bills.find((x) => x.bill === bill)?.title ?? '').toUpperCase();

/** What each bill's rates cover. */
const GENERAL: Record<string, string[]> = {
  '2.1': ['Excavate in any material to the lines and levels shown; no blasting.', 'Measured to the faces of concrete members; rates include working space, trimming, compacting, and removing surplus.', 'Dewatering to authority requirements, with permits.', 'Protect adjoining buildings; any damage is made good by the contractor.'],
  '2.2': ['Rates include mixing, placing, compacting, curing and cube tests.', 'Waterproofing admixture in all concrete below ground and exposed concrete.', 'River sand and granite aggregate only; water free of salt.', 'Formwork includes supports, ties, striking and making good.', 'Reinforcement includes cutting, bending, laps, spacers and tying wire.'],
  '2.3': ['Rates include surface preparation, laps, upstands and a water test.'],
  '2.4': ['Rates include cutting, bonding, chases, openings and building in frames and pipes.', 'Plaster includes reveals, corner beads and curing.'],
  '2.5': ['Rates include frames, ironmongery, glass, sealant, fixing and finishing.', 'Confirm all sizes on site before making.'],
  '2.6': ['Rates include adhesive, grout, cutting, skirting where shown, and protection.'],
  '2.7': ['Rates include preparation, primer, putty and finish coats to a uniform colour.'],
  '2.8': ['Rates include fabrication, fixings, corrosion protection and finishing.'],
  '2.9': ['Rates include excavation, concrete, blockwork, plaster and paint to the boundary wall.'],
  '3.1': ['To utility and Maldives Energy Authority requirements.', 'Rates include conduit, boxes, chasing, testing and as-built drawings.'],
  '3.2': ['To water and sewerage company requirements.', 'Rates include fittings, brackets, chasing, trenches, testing and commissioning.'],
  '3.3': ['Rates include pipework, insulation, drains, brackets, power connection and commissioning.'],
  '3.5': ['To utility net-metering requirements.', 'Rates include fixings, cable, protection, labels, testing and handover documents.'],
};
const PRELIM: Record<string, string> = {
  mobilization: 'Bring to site and remove the contractor\'s staff, plant, equipment and facilities.',
  management: 'Site management on and off site: project manager, site engineer, foremen, site office, internet, telephone and office running costs.',
  safety: 'Safety equipment, fire fighting, watching, lighting and protection of the works, materials and the public.',
  plant: 'Hire, running, maintenance, fuel and lubricants for all plant and machinery.',
  services: 'Temporary water, power, lighting and fuel for the works.',
  temporary: 'Fencing, hoarding, scaffolding, safety nets, guard rails and other temporary structures; remove and make good on completion.',
  signboard: 'Project sign board to authority requirements.',
  cleanup: 'Clean up on completion and hand over.',
};
/** Fuller wording for items whose short name is not enough in a contract. */
const DESC: Record<string, string> = {
  excavation: 'Excavation to receive foundations and other concrete below ground level',
  backfill: 'Backfilling with approved material in compacted layers up to floor level',
  dewatering: 'Allow for dewatering for all work below ground, including authority approvals',
  lean: 'Lean concrete blinding under foundations',
  dpm: 'Polythene damp-proof membrane under concrete, lapped and taped',
  wp_below: 'Bituminous waterproofing to concrete faces below ground',
  wp_wet: 'Approved waterproofing to toilets and balconies, with upstands',
  lintels: 'RC lintels, sill beams and stiffener columns, complete',
  screed: '35mm thk 1:4 cement and sand screed to receive floor finish',
};

/** "Ground Floor" as GROUND FLOOR; the special levels as contracts name them. */
const levelHead = (id: number, name: string) => (id === 99 ? 'COMMON WORKS' : id === -1 ? 'WORK BELOW GROUND FLOOR LVL' : name.toUpperCase());
const levelCol = (id: number, name: string) => {
  if (id === 99) return 'Common Works';
  if (id === -1) return 'Work Below Grd Flr Lvl';
  return name.replace(/^Ground Floor( Plan)?$/i, 'Grd Floor').replace(/^First/i, '1st').replace(/^Second/i, '2nd').replace(/^Third/i, '3rd').replace(/^Fourth/i, '4th').replace(/^Fifth/i, '5th').replace(/^Sixth/i, '6th');
};
const STOREYS = ['', 'Single', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

export interface BoqPdfInfo {
  /** e.g. "December 2026" */
  date: string;
  client?: string;
}

export async function boqPdf(m: BuildingProject, info: BoqPdfInfo): Promise<Doc> {
  const { jsPDF } = await import('jspdf');
  const b = contractBoq(m);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const name = safe(m.meta.title || 'Project');
  const place = safe(m.meta.location || '');
  const storeys = m.levels.filter((l) => !l.decorative).length;
  const proposed = `Proposed ${STOREYS[storeys] ?? storeys} Storey Building${name ? ` - ${name}` : ''}`;
  doc.setProperties({ title: `BOQ - ${name}`, subject: 'Bill of quantities' });
  doc.setLineJoin('miter');

  const text = (s: string, x: number, y: number, size: number, o: { b?: boolean; a?: 'left' | 'center' | 'right'; c?: RGB } = {}) => {
    doc.setFont('times', o.b ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...(o.c ?? BLACK));
    doc.text(safe(s), x, y, { align: o.a ?? 'left' });
  };
  const fill = (x: number, y: number, w: number, h: number, c: RGB) => {
    doc.setFillColor(...c);
    doc.rect(x, y, w, h, 'F');
  };
  const line = (x0: number, y0: number, x1: number, y1: number, w = 0.2, c: RGB = BLACK) => {
    doc.setDrawColor(...c);
    doc.setLineWidth(w);
    doc.line(x0, y0, x1, y1);
  };
  const box = (x: number, y: number, w: number, h: number, lw = 0.4) => {
    doc.setDrawColor(...BLACK);
    doc.setLineWidth(lw);
    doc.rect(x, y, w, h);
  };
  const width = (s: string, size: number, bold = false) => {
    doc.setFont('times', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    return doc.getTextWidth(safe(s));
  };
  /** Largest size up to `size` at which the text fits. */
  const fit = (s: string, w: number, size: number, bold = false) => {
    const t = width(s, size, bold);
    return t > w ? Math.max(4, (size * w) / t) : size;
  };

  /* ── Cover ─────────────────────────────────────────────────────── */
  text('BILL OF QUANTITIES', 105, 114, 20, { b: true, a: 'center' });
  text('(BOQ)', 105, 127, 14, { b: true, a: 'center' });
  text(proposed, 105, 142, fit(proposed, 180, 11, true), { b: true, a: 'center' });
  text([place, 'Rep of Maldives'].filter(Boolean).join(', '), 105, 147.5, fit(place, 170, 10), { a: 'center' });
  text(info.date, 105, 217, 10, { b: true, a: 'center' });

  /* ── Summary, A3 landscape ─────────────────────────────────────── */
  doc.addPage('a3', 'landscape');
  const levels = b.levels.filter((l) => b.lines.some((q) => q.level === l.id));
  const amt = (bill: string | null, level: number | null) => {
    const ls = b.lines.filter((l) => (bill === null || l.bill === bill) && (level === null || l.level === level));
    return { m: r2(ls.reduce((t, l) => t + r2(l.qty * l.material), 0)), l: r2(ls.reduce((t, l) => t + r2(l.qty * l.labour), 0)) };
  };
  {
    const W = 400;
    text('SUMMARY', 210, 22, 14, { b: true, a: 'center' });
    text('BILL OF QUANTITIES', 210, 27, 10, { b: true, a: 'center' });
    const cB = 14;
    const cT = 28;
    const pair = Math.min(46, (W - cB - 60 - cT) / levels.length);
    const cD = Math.min(96, W - cB - cT - pair * levels.length);
    const tw = cB + cD + cT + pair * levels.length;
    const X = (420 - tw) / 2;
    ([['Project:', proposed], ['Client:', info.client || m.meta.client || ''], ['Scope:', ''], ['Duration:', ''], ['Date:', info.date]] as [string, string][]).forEach(([k, v], i) => {
      text(k, X + 16, 37 + i * 5, 9, { b: true, a: 'right' });
      text(v, X + 18, 37 + i * 5, 9);
    });
    const x1 = X + cB;
    const x2 = x1 + cD;
    const x3 = x2 + cT;
    const size = pair < 34 ? 7 : 8.5;
    let y = 64;
    const top = y;
    fill(X, y, tw, 9, NAVY);
    const W1: RGB = [255, 255, 255];
    text('Bill No', X + cB / 2, y + 5.8, 8.5, { b: true, a: 'center', c: W1 });
    text('Description', x1 + cD / 2, y + 5.8, 9, { b: true, a: 'center', c: W1 });
    text('TOTAL', x2 + cT / 2, y + 5.8, 9, { b: true, a: 'center', c: W1 });
    levels.forEach((l, i) => {
      const t = levelCol(l.id, l.name);
      text(t, x3 + pair * (i + 0.5), y + 5.8, fit(t, pair - 2, 9, true), { b: true, a: 'center', c: W1 });
    });
    y += 9;
    line(X, y, X + tw, y, 0.3);
    fill(X, y, tw, 9, BLUE);
    levels.forEach((_, i) => {
      for (const [k, t] of [[0.25, 'Material'], [0.75, 'Labour']] as [number, string][]) {
        text(t, x3 + pair * (i + k), y + 3.8, 8.5, { b: true, a: 'center', c: W1 });
        text('Amount', x3 + pair * (i + k), y + 7.4, 8.5, { b: true, a: 'center', c: W1 });
      }
    });
    y += 9;
    line(X, y, X + tw, y, 0.3);
    const rowH = 6.2;
    const row = (bill: string, title: string, kind: 'group' | 'bill' | 'blank') => {
      if (kind === 'group') text(title, x1 + 1.2, y + 4.2, 8.5, { b: true });
      if (kind === 'bill') {
        text(bill, X + cB / 2, y + 4.2, 8, { a: 'center' });
        text(title, x1 + 1.6, y + 4.2, 8.5);
        const all = amt(bill, null);
        text(all.m + all.l ? money(all.m + all.l) : '-', x2 + cT - (all.m + all.l ? 1.2 : 4), y + 4.2, 8.5, { b: true, a: 'right' });
        levels.forEach((l, i) => {
          const a = amt(bill, l.id);
          if (a.m) text(money(a.m), x3 + pair * (i + 0.5) - 1, y + 4.2, size, { a: 'right' });
          if (a.l) text(money(a.l), x3 + pair * (i + 1) - 1, y + 4.2, size, { a: 'right' });
        });
      }
      y += rowH;
      line(X, y, X + tw, y, 0.15, GREY);
    };
    row('', '', 'blank');
    row('', '1.0 GENERAL & PRELIMINARIES', 'group');
    row('1.0', billTitle(b, '1.0'), 'bill');
    row('', '2.0 BUILDING WORKS', 'group');
    for (const x of b.bills.filter((q) => q.bill[0] === '2')) row(x.bill, billTitle(b, x.bill), 'bill');
    row('', '3.0 MEP WORKS', 'group');
    for (const k of ['3.1', '3.2', '3.3', '3.4', '3.5']) row(k, billTitle(b, k), 'bill');
    row('', '6.0 ADDITION & OMISSION', 'group');
    row('6.0', 'ADDITION / OMISSION', 'bill');
    // Column rules down to the totals.
    const bodyEnd = y;
    line(X, y, X + tw, y, 0.5);
    line(X, y + 0.7, X + tw, y + 0.7, 0.2);
    const foot = (label: string, f: (n: number) => number, bold: boolean) => {
      text(label, x2 - 1.2, y + 4.6, 9, { b: true, a: 'right' });
      const all = amt(null, null);
      text(money(f(r2(all.m + all.l))), x2 + cT - 1.2, y + 4.6, 8.5, { b: bold, a: 'right' });
      levels.forEach((l, i) => {
        const a = amt(null, l.id);
        text(money(f(a.m)), x3 + pair * (i + 0.5) - 1, y + 4.6, size, { b: bold, a: 'right' });
        text(money(f(a.l)), x3 + pair * (i + 1) - 1, y + 4.6, size, { b: bold, a: 'right' });
      });
      y += 6.4;
      line(X, y, X + tw, y, 0.15, GREY);
    };
    const gst = (n: number) => r2((n * b.gstPct) / 100);
    y += 0.7;
    foot('SUB TOTAL', (n) => n, true);
    foot(`GST ${b.gstPct} %`, gst, false);
    foot('TOTAL (Incl GST)', (n) => r2(n + gst(n)), true);
    line(X, y, X + tw, y, 0.4);
    line(X, y + 0.7, X + tw, y + 0.7, 0.2);
    const end = y + 6;
    line(x1, top, x1, bodyEnd, 0.3);
    for (const x of [x2, x3]) line(x, top, x, y, 0.3);
    levels.forEach((_, i) => {
      line(x3 + pair * (i + 1), top, x3 + pair * (i + 1), y, 0.3);
      line(x3 + pair * (i + 0.5), top + 9, x3 + pair * (i + 0.5), y, 0.2);
    });
    box(X, top, tw, end - top, 0.7);
    // Totals box.
    const by = end + 10;
    ([['Total Material Cost', b.material], ['Total Labour Cost', b.labour], ['Total Cost', b.subtotal]] as [string, number][]).forEach(([k, v], i) => {
      box(x1 + 5, by + i * 6.2, cD - 5, 6.2, 0.3);
      box(x2, by + i * 6.2, cT, 6.2, 0.3);
      text(k, x1 + 6, by + i * 6.2 + 4.3, 9, { b: true });
      text(money(v), x2 + cT - 1.2, by + i * 6.2 + 4.3, 9, { b: true, a: 'right' });
    });
  }

  /* ── Bills ─────────────────────────────────────────────────────── */
  const firstBill = doc.getNumberOfPages() + 1;
  const L = 11;
  const COLS = [10, 60, 10, 14, 18, 17, 20, 18, 21];
  const cx = COLS.reduce<number[]>((a, c) => [...a, a[a.length - 1] + c], [L]);
  const RIGHT = cx[9];
  const TOP = 34;
  const HEADH = 11;
  const BOTTOM = 272;
  const LH = 3.75;
  const FS = 9;
  let y = 0;
  let segTop = 0;
  let head = '';

  const rules = () => {
    // Verticals for the rows drawn since the last full-width band.
    if (y - segTop < 0.1) return;
    for (let i = 1; i < 9; i++) line(cx[i], segTop, cx[i], y, 0.3);
    segTop = y;
  };
  const startPage = () => {
    doc.addPage('a4', 'portrait');
    text(head, 22, 16, 13);
    const right = `BOQ - ${name}`;
    text(right, 187, 16, fit(right, 85, 13), { a: 'right' });
    text('BILL OF QUANTITIES', 105, 27, 13, { b: true, a: 'center' });
    fill(L, TOP, RIGHT - L, HEADH, PALE);
    const heads = ['Item', 'Description', 'Unit', 'Qty', 'Material|Rate', 'Labour|Rate', 'Material|Amount', 'Labour|Amount', 'Total|Amount'];
    heads.forEach((h, i) => {
      const parts = h.split('|');
      parts.forEach((p, k) => text(p, (cx[i] + cx[i + 1]) / 2, TOP + HEADH / 2 + 1.2 + (k - (parts.length - 1) / 2) * 4.2, fit(p, COLS[i] - 1.2, 9.5, true), { b: true, a: 'center' }));
      box(cx[i], TOP, COLS[i], HEADH, 0.45);
    });
    y = TOP + HEADH;
    segTop = y;
  };
  const closePage = () => {
    rules();
    line(L, TOP, L, y, 0.5);
    line(RIGHT, TOP, RIGHT, y, 0.5);
    line(L, y, RIGHT, y, 0.3);
  };
  const need = (h: number) => {
    if (y + h <= BOTTOM) return;
    closePage();
    startPage();
    blank(3);
  };
  const blank = (h = LH + 0.6) => {
    y += h;
    line(L, y, RIGHT, y, 0.12, GREY);
  };
  interface RowIn {
    item?: string;
    text: string;
    bold?: boolean;
    under?: boolean;
    unit?: string;
    qty?: number;
    mat?: number;
    lab?: number;
  }
  const row = (r: RowIn) => {
    doc.setFont('times', r.bold ? 'bold' : 'normal');
    doc.setFontSize(FS);
    const lines: string[] = r.text ? doc.splitTextToSize(safe(r.text), COLS[1] - 2.4) : [''];
    const h = Math.max(1, lines.length) * LH + 0.8;
    need(h);
    const priced = r.mat !== undefined;
    if (priced) fill(cx[4] + 0.1, y + 0.1, RIGHT - cx[4] - 0.2, h - 0.2, TINT);
    const mid = y + h / 2 + 1.1;
    if (r.item) text(r.item, cx[1] - 1.2, r.bold ? y + LH - 0.5 : mid, FS, { b: r.bold, a: 'right' });
    lines.forEach((ln, i) => {
      const ty = y + LH - 0.5 + i * LH;
      text(ln, cx[1] + 1.2, ty, FS, { b: r.bold });
      if (r.under && ln) line(cx[1] + 1.2, ty + 0.5, cx[1] + 1.2 + width(ln, FS, true), ty + 0.5, 0.15);
    });
    if (r.unit) text(r.unit, (cx[2] + cx[3]) / 2, mid, fit(r.unit, COLS[2] - 1, FS), { a: 'center' });
    const num = (v: number | undefined, i: number) => {
      if (v === undefined) return;
      const s = money(v);
      text(s, cx[i + 1] - 0.8, mid, fit(s, COLS[i] - 1.2, FS), { a: 'right' });
    };
    if (priced) {
      num(r.qty, 3);
      num(r.mat, 4);
      num(r.lab, 5);
      const a = r2(r.qty! * r.mat!);
      const c = r2(r.qty! * r.lab!);
      num(a, 6);
      num(c, 7);
      num(r2(a + c), 8);
    }
    y += h;
    line(L, y, RIGHT, y, 0.12, GREY);
  };
  const band = (t: string) => {
    need(26);
    rules();
    fill(L, y, RIGHT - L, 5.4, GREEN);
    line(L, y, RIGHT, y, 0.35);
    text(t, L + 1.4, y + 3.9, 9.5, { b: true });
    y += 5.4;
    line(L, y, RIGHT, y, 0.35);
    segTop = y;
    blank(3);
  };
  const total = (t: string, a: number, c: number, color: RGB, h: number, left: boolean) => {
    need(h + 1);
    rules();
    fill(L, y, RIGHT - L, h, color);
    line(L, y, RIGHT, y, 0.45);
    const ty = y + h / 2 + 1.3;
    const size = fit(t, cx[4] - L - 3, 9.5, true);
    if (left) text(t, L + 1.4, ty, size, { b: true });
    else text(t, cx[4] - 1.2, ty, size, { b: true, a: 'right' });
    [a, c, r2(a + c)].forEach((v, i) => {
      const s = v ? money(v) : '-';
      text(s, cx[7 + i] - 0.8, ty, fit(s, COLS[6 + i] - 1.2, 9, true), { b: true, a: 'right' });
    });
    for (let i = 4; i < 9; i++) line(cx[i], y, cx[i], y + h, 0.3);
    y += h;
    line(L, y, RIGHT, y, 0.45);
    segTop = y;
  };
  const letter = (i: number) => (i < 26 ? `${String.fromCharCode(97 + i)})` : `${String.fromCharCode(96 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))})`);
  const startBill = (bill: string, title: string) => {
    head = `${bill} ${bill === '1.0' ? 'PRELIMINARIES' : title}`;
    startPage();
    y += 12;
    text(`BILL - ${bill}`, L + 1.6, y - 7.4, 10.5, { b: true });
    text(title, L + 1.6, y - 2.8, 10, { b: true });
    line(L, y, RIGHT, y, 0.3);
    segTop = y;
    blank(3);
  };
  const endBill = (label: string, a: number, c: number) => {
    // Ruled to the foot of the page, the total at the bottom.
    need(11);
    while (y + LH + 0.6 + 10.5 < BOTTOM) blank();
    rules();
    line(L, y + 0.5, RIGHT, y + 0.5, 0.2);
    y += 1;
    total(label, a, c, PALE, 7, true);
    line(L, y + 0.6, RIGHT, y + 0.6, 0.2);
    closePage();
  };
  const printLines = (ls: ContractLine[]) => {
    let sec = 0;
    let last = '\u0000';
    let k = 0;
    for (const l of ls) {
      if (l.section !== last) {
        if (l.section) {
          sec++;
          need(LH * 2 + 2);
          row({ item: String(sec), text: l.section, bold: true });
          k = 0;
        } else if (last !== '\u0000' && last) {
          sec++;
          row({ item: String(sec), text: 'Other', bold: true });
          k = 0;
        }
        last = l.section;
      }
      const own = DESC[l.key];
      row({ item: letter(k++), text: own && !l.section ? own : l.text, unit: l.unit, qty: l.qty, mat: l.material, lab: l.labour });
    }
  };

  for (const bill of b.bills) {
    const ls = b.lines.filter((l) => l.bill === bill.bill);
    if (!ls.length) continue;
    const title = billTitle(b, bill.bill);
    startBill(bill.bill, title);
    if (bill.bill === '1.0') {
      row({ item: '1.0', text: 'GENERAL', bold: true, under: true });
      row({ item: '1.1', text: 'ABBREVIATIONS', bold: true });
      ['m - metre', 'nos - numbers', 'm³ - cubic metre', 'm² - square metre', 'kg - kilogram', 'incl - including', 'mm - millimetre', 'dia - diameter', 'L - litre', 'L/S - lump sum'].forEach((t, i) => row({ item: letter(i), text: t }));
      blank();
      row({ item: '1.2', text: 'PRELIMINARIES', bold: true, under: true });
      blank();
      ls.forEach((l, i) => {
        need(14);
        row({ item: `1.2.${i + 1}`, text: l.text, bold: true, under: true });
        row({ item: 'a)', text: PRELIM[l.key] ?? l.text, unit: l.unit, qty: l.qty, mat: l.material, lab: l.labour });
      });
    } else {
      const g = GENERAL[bill.bill];
      if (g) {
        row({ text: 'GENERAL', bold: true, under: true });
        g.forEach((t, i) => row({ item: letter(i), text: t }));
        blank();
      }
      const here = b.levels.filter((l) => ls.some((q) => q.level === l.id));
      for (const l of here) {
        const part = ls.filter((q) => q.level === l.id);
        // One level only: no floor heading, as for earthworks.
        if (here.length > 1) band(levelHead(l.id, l.name));
        printLines(part);
        if (here.length > 1) {
          const a = amt(bill.bill, l.id);
          blank();
          total(`TOTAL ${levelHead(l.id, l.name)} (Carried Over to Total)`, a.m, a.l, GREEN, 5.6, false);
          if (y + 8 < BOTTOM) blank();
        }
      }
    }
    const all = amt(bill.bill, null);
    endBill(`TOTAL BILL NO ${bill.bill} - ${title}  (Carried Over to Summary)`, all.m, all.l);
  }

  /* Addition / omission */
  startBill('6.0', 'ADDITION / OMISSION');
  row({ text: 'Note:', bold: true });
  row({ text: 'Any adjustment the contractor considers necessary is to be written below, and on similar sheets if required. The net amount is carried to the summary.' });
  endBill('TOTAL BILL NO 6.0 - ADDITION / OMISSION  (Carried Over to Summary)', 0, 0);

  const n = doc.getNumberOfPages();
  for (let p = firstBill; p <= n; p++) {
    doc.setPage(p);
    text(`Page ${p - firstBill + 1} of ${n - firstBill + 1}`, 105, 285, 12, { a: 'center' });
    text(info.date, 187, 285, 12, { a: 'right' });
  }
  return doc;
}

/** The PDF as a file name and its contents, base64. */
export async function contractBoqPdf(m: BuildingProject, info?: Partial<BoqPdfInfo>): Promise<{ base64: string }> {
  const date = info?.date ?? new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const doc = await boqPdf(m, { ...info, date });
  return { base64: doc.output('datauristring').split(',')[1] };
}
