/**
 * The furnished floor plan as an SVG string, in paper millimetres, for sheets that lay something
 * over it (the solar roof plan). Same walls, openings, stairs, furniture symbols and room tints as
 * the A-101 floor plan, in lighter line so what lies on top reads first.
 */
import type { BuildingProject, FloorLevel } from '../../../model/types';
import { stairGeometry } from '../../../engine/stairs';
import { assetFor } from '../../drawing/assets/catalog';
import { assetPlan, isOverhead } from '../../drawing/assets/render';
import type { Prim } from '../../drawing/assets/kit';
import { buildPlanGeometry, openingSymbol, placeRoomTag, roomTag } from '../../drawing/plan/kernel';
import { ROOM_TINT } from '../../drawing/style';
import { INK, INK2, INK3, T } from './svg';

type P = { x: number; y: number };
export interface PlanBlock {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const n = (v: number) => Math.round(v * 1000) / 1000;
const line = (a: P, b: P, c: string, w: number) => `<line x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;

/** One library symbol; coordinates and widths in metres. */
function prim(p: Prim, w: number): string {
  const st = `fill="${p.style === 'fill' && p.k !== 'path' ? '#fff' : 'none'}" stroke="${INK3}" stroke-width="${p.style === 'thin' ? w * 0.6 : w}"${p.style === 'dash' ? ' stroke-dasharray="0.08 0.05"' : ''} stroke-linejoin="round"`;
  switch (p.k) {
    case 'rect':
      return `<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}"${p.rx ? ` rx="${n(p.rx)}"` : ''}${p.rot ? ` transform="rotate(${n(p.rot)} ${n(p.cx ?? 0)} ${n(p.cy ?? 0)})"` : ''} ${st}/>`;
    case 'ellipse':
      return `<ellipse cx="${n(p.cx)}" cy="${n(p.cy)}" rx="${n(p.rx)}" ry="${n(p.ry)}" ${st}/>`;
    case 'line':
      return `<line x1="${n(p.x1)}" y1="${n(p.y1)}" x2="${n(p.x2)}" y2="${n(p.y2)}" ${st}/>`;
    case 'path':
      return `<path d="${p.d}" ${st}/>`;
  }
}

function levelPlan(level: FloorLevel, k: number): string {
  // Drawn in metres inside a scaled group: a paper width of `mm` is mm / k metres.
  const mm = (w: number) => n(w / k);
  const geo = buildPlanGeometry(level);
  const o: string[] = [];
  for (const r of level.rooms) o.push(`<polygon points="${r.polygon.map((q) => `${n(q.x)},${n(q.y)}`).join(' ')}" fill="${ROOM_TINT[r.category] ?? '#F2F1ED'}" stroke="none"/>`);
  for (const f of level.furniture) {
    const def = assetFor(f.type);
    const prims: Prim[] = def ? assetPlan(def, f.width, f.depth, f.height ?? def.h, isOverhead(def, f.elevation ?? def.elevation)) : [{ k: 'rect', x: -f.width / 2, y: -f.depth / 2, w: f.width, h: f.depth, style: 'fill' }];
    o.push(`<g transform="translate(${n(f.position.x)} ${n(f.position.y)}) rotate(${n(f.rotation)})">${prims.map((q) => prim(q, mm(0.12))).join('')}</g>`);
  }
  o.push(level.stairs.map((s) => stair(s, mm)).join(''));
  if (geo.pochePath) o.push(`<path d="${geo.pochePath}" fill="${INK2}" stroke="${INK}" stroke-width="${mm(0.16)}"/>`);
  for (const op of level.openings) {
    const fr = geo.frames.get(op.wallId);
    if (!fr) continue;
    const s = openingSymbol(fr, op);
    for (const [a, b] of s.lines) o.push(line(a, b, INK2, mm(0.12)));
    for (const [a, b] of s.leaves) o.push(line(a, b, INK, mm(0.25)));
    for (const d of s.arcs) o.push(`<path d="${d}" fill="none" stroke="${INK3}" stroke-width="${mm(0.12)}"/>`);
  }
  for (const c of level.columns) o.push(`<rect x="${n(c.position.x - c.width / 2)}" y="${n(c.position.y - c.depth / 2)}" width="${n(c.width)}" height="${n(c.depth)}" fill="${INK}"/>`);
  return o.join('');
}

function stair(s: FloorLevel['stairs'][number], mm: (w: number) => number): string {
  const g = stairGeometry(s);
  const Q = g.toPlan;
  const half = g.U / 2;
  const w = mm(0.12);
  const o = [`<rect x="${n(g.x0)}" y="${n(g.y0)}" width="${n(g.x1 - g.x0)}" height="${n(g.y1 - g.y0)}" fill="#fff" stroke="${INK2}" stroke-width="${mm(0.18)}"/>`];
  if (g.u) {
    const g2 = g.run / Math.max(1, g.n2);
    for (let i = 0; i <= g.n1; i++) o.push(line(Q(0, i * g.going), Q(half - 0.04, i * g.going), INK3, w));
    for (let i = 0; i <= g.n2; i++) o.push(line(Q(half + 0.04, i * g2), Q(g.U, i * g2), INK3, w));
    o.push(line(Q(half, 0), Q(half, g.run), INK2, mm(0.18)));
  } else for (let i = 0; i <= g.n; i++) o.push(line(Q(0, i * g.going), Q(g.U, i * g.going), INK3, w));
  return o.join('');
}

/**
 * Every floor as seen from above with the roof lifted off: each floor covers the one below it.
 * `X`/`Y` map metres to paper, `k` is mm per metre, `blocks` (metres) are kept clear of room names.
 */
export function planUnder(model: BuildingProject, X: (x: number) => number, Y: (y: number) => number, k: number, blocks: PlanBlock[]): { plan: string; names: string } {
  const plan = `<g transform="translate(${n(X(0))} ${n(Y(0))}) scale(${n(k)})">${model.levels.map((l) => levelPlan(l, k)).join('')}</g>`;
  const names: string[] = [];
  model.levels.forEach((l, li) => {
    // Floors above hide what is under them.
    const above = model.levels.slice(li + 1).flatMap((u) => u.rooms.map((r) => box(r.polygon)));
    const inside = l.furniture.map((f) => {
      const a = (f.rotation * Math.PI) / 180;
      const w = (Math.abs(f.width * Math.cos(a)) + Math.abs(f.depth * Math.sin(a))) / 2;
      const d = (Math.abs(f.width * Math.sin(a)) + Math.abs(f.depth * Math.cos(a))) / 2;
      return { x0: f.position.x - w, x1: f.position.x + w, y0: f.position.y - d, y1: f.position.y + d };
    });
    const stairs = l.stairs.map((s) => stairGeometry(s)).map((g) => ({ x0: g.x0, x1: g.x1, y0: g.y0, y1: g.y1 }));
    const hard = [...blocks, ...above];
    for (const r of l.rooms) {
      if (r.polygon.length < 3) continue;
      const size = 1.7;
      const b = box(r.polygon);
      // One line, or two where the room is narrow; left out where nothing fits in the open.
      const words = r.name.split(' ');
      const cut = Math.ceil(words.length / 2);
      for (const rows of words.length > 1 ? [[r.name], [words.slice(0, cut).join(' '), words.slice(cut).join(' ')]] : [[r.name]]) {
        const w = (Math.max(...rows.map((t) => t.length)) * size * 0.56) / k;
        const h = (rows.length * size * 1.25) / k;
        if (w > b.x1 - b.x0 - 0.3 || h > b.y1 - b.y0 - 0.3) continue;
        const at = placeRoomTag(roomTag(r), [...hard, ...hard, ...inside, ...stairs], w, h);
        const tag = { x0: at.x - w / 2, x1: at.x + w / 2, y0: at.y - h / 2, y1: at.y + h / 2 };
        if (hard.some((q) => overlap(q, tag))) continue;
        names.push(`<g stroke="#fff" stroke-width="0.7" stroke-linejoin="round" paint-order="stroke">${rows.map((t, i) => T(X(at.x), Y(at.y) + size * (0.35 + (i - (rows.length - 1) / 2) * 1.25), t, size, { w: 600, a: 'middle', c: INK2 })).join('')}</g>`);
        break;
      }
    }
  });
  return { plan, names: names.join('') };
}

const box = (poly: P[]): PlanBlock => ({ x0: Math.min(...poly.map((q) => q.x)), x1: Math.max(...poly.map((q) => q.x)), y0: Math.min(...poly.map((q) => q.y)), y1: Math.max(...poly.map((q) => q.y)) });
const overlap = (a: PlanBlock, b: PlanBlock) => a.x0 < b.x1 - 0.02 && a.x1 > b.x0 + 0.02 && a.y0 < b.y1 - 0.02 && a.y1 > b.y0 + 0.02;
