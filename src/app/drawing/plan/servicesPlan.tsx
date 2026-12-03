/**
 * The water and electrical plan: each fitting drawn with its own symbol at its real place, turned to
 * the wall it is on; switches joined to the lights they work; pipes along the walls. Names are set
 * beside the symbols where nothing is under them. Final wiring back to the board is concealed and is
 * given on the electrical diagram, so it is not drawn here.
 */
import { useMemo } from 'react';
import type { FloorLevel, MEPNode, Point2D, Room } from '../../../model/types';
import { waterRoutes } from '../../../engine/waterRoutes';
import { ACCENT, INK, INK_2, INK_3, MEP_COLOR, PAPER, WEIGHT } from '../style';

export type ServiceFilter = 'all' | 'electrical' | 'water';
const NS = 'non-scaling-stroke' as const;
type Box = { x0: number; y0: number; x1: number; y1: number };
const hits = (a: Box, b: Box, m = 0) => a.x0 < b.x1 - m && a.x1 > b.x0 + m && a.y0 < b.y1 - m && a.y1 > b.y0 + m;

const inside = (poly: Point2D[], p: Point2D) => {
  let v = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i].y > p.y !== poly[j].y > p.y && p.x < ((poly[j].x - poly[i].x) * (p.y - poly[i].y)) / (poly[j].y - poly[i].y) + poly[i].x) v = !v;
  return v;
};
const roomAt = (lvl: FloorLevel, p: Point2D): Room | null => lvl.rooms.find((r) => inside(r.polygon, p)) ?? null;

/** Unit vector out of the wall the fitting is on, into its room. */
function facing(lvl: FloorLevel, n: MEPNode): { x: number; y: number; d: number } {
  let best: { x: number; y: number; d: number } | null = null;
  for (const w of lvl.walls) {
    const L = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1;
    const dx = (w.end.x - w.start.x) / L;
    const dy = (w.end.y - w.start.y) / L;
    const t = (n.position.x - w.start.x) * dx + (n.position.y - w.start.y) * dy;
    if (t < -0.1 || t > L + 0.1) continue;
    const off = (n.position.x - w.start.x) * -dy + (n.position.y - w.start.y) * dx;
    const d = Math.abs(off) - w.thickness / 2;
    if (best && d >= best.d) continue;
    const s = off >= 0 ? 1 : -1;
    best = { x: -dy * s, y: dx * s, d };
  }
  return best && best.d < 0.6 ? best : { x: 0, y: 1, d: 9 };
}

interface Item {
  n: MEPNode;
  group: 'electrical' | 'water';
  color: string;
  /** Half size of the symbol along and across its wall (m). */
  hw: number;
  hd: number;
  /** Degrees; 0 faces south (away from a wall to the north). */
  rot: number;
  at: Point2D;
  tag?: string;
  shape: 'light' | 'smoke' | 'fan' | 'switch' | 'socket' | 'ac' | 'extract' | 'unit' | 'heater' | 'board' | 'inverter' | 'battery' | 'meter' | 'tap' | 'main';
}

const POWER = MEP_COLOR.power;
const KIND: Partial<Record<MEPNode['kind'], { shape: Item['shape']; tag?: string; color: string; group: Item['group']; hw: number; hd: number }>> = {
  light_ceiling: { shape: 'light', color: MEP_COLOR.lighting, group: 'electrical', hw: 0.13, hd: 0.13 },
  ceiling_fan: { shape: 'fan', color: MEP_COLOR.hvac, group: 'electrical', hw: 0.22, hd: 0.22 },
  switch_1g: { shape: 'switch', color: MEP_COLOR.lighting, group: 'electrical', hw: 0.09, hd: 0.13 },
  outlet_duplex: { shape: 'socket', color: POWER, group: 'electrical', hw: 0.12, hd: 0.1 },
  ac_split: { shape: 'ac', tag: 'AC', color: MEP_COLOR.hvac, group: 'electrical', hw: 0.43, hd: 0.11 },
  ac_condenser: { shape: 'unit', tag: 'CU', color: MEP_COLOR.hvac, group: 'electrical', hw: 0.4, hd: 0.16 },
  mdb: { shape: 'board', tag: 'DB', color: POWER, group: 'electrical', hw: 0.22, hd: 0.07 },
  sub_db: { shape: 'board', tag: 'SDB', color: POWER, group: 'electrical', hw: 0.16, hd: 0.06 },
  utility_meter: { shape: 'meter', tag: 'M', color: POWER, group: 'electrical', hw: 0.15, hd: 0.1 },
  solar_inv: { shape: 'inverter', tag: 'INV', color: MEP_COLOR.solar, group: 'electrical', hw: 0.22, hd: 0.1 },
  solar_bess: { shape: 'battery', tag: 'BAT', color: MEP_COLOR.solar, group: 'electrical', hw: 0.3, hd: 0.12 },
  water_heater: { shape: 'heater', tag: 'WH', color: MEP_COLOR.plumbingHot, group: 'water', hw: 0.18, hd: 0.18 },
  water_main: { shape: 'main', tag: 'WM', color: MEP_COLOR.plumbingCold, group: 'water', hw: 0.13, hd: 0.13 },
  plumb_wc: { shape: 'tap', tag: 'WC', color: MEP_COLOR.plumbingCold, group: 'water', hw: 0.06, hd: 0.06 },
  plumb_basin: { shape: 'tap', tag: 'WHB', color: MEP_COLOR.plumbingCold, group: 'water', hw: 0.06, hd: 0.06 },
  plumb_shower: { shape: 'tap', tag: 'SH', color: MEP_COLOR.plumbingCold, group: 'water', hw: 0.06, hd: 0.06 },
  plumb_sink: { shape: 'tap', tag: 'KS', color: MEP_COLOR.plumbingCold, group: 'water', hw: 0.06, hd: 0.06 },
};
/** Set against their wall; the rest stand where they are. */
const WALL = new Set<Item['shape']>(['switch', 'socket', 'ac', 'extract', 'heater', 'board', 'inverter', 'battery', 'meter']);

function layout(lvl: FloorLevel): Item[] {
  return lvl.mepNodes.flatMap((n): Item[] => {
    const ef = n.label === 'EF' || n.model === 'exhaust_fan';
    const smoke = n.kind === 'light_ceiling' && n.label === 'SD';
    const k = KIND[n.kind];
    // The array is on the roof and has its own plan.
    if (!k || n.kind === 'solar_pv') return [];
    const spec = ef ? { ...k, shape: 'extract' as const, tag: 'EF', hw: 0.13, hd: 0.1 } : smoke ? { ...k, shape: 'smoke' as const, tag: undefined, color: INK_2, hw: 0.11, hd: 0.11 } : k;
    const f = facing(lvl, n);
    const hw = n.kind === 'ac_condenser' && n.size ? n.size.w / 2 : spec.hw;
    const hd = n.kind === 'ac_condenser' && n.size ? n.size.d / 2 : spec.hd;
    const onWall = WALL.has(spec.shape) && f.d < 0.6;
    // Back against the wall face.
    const at = onWall ? { x: n.position.x - f.x * (f.d - hd), y: n.position.y - f.y * (f.d - hd) } : n.position;
    const rot = onWall || n.kind === 'ac_condenser' ? (Math.atan2(-f.x, f.y) * 180) / Math.PI : 0;
    return [{ n, group: spec.group, color: spec.color, hw, hd, rot, at: f.d < 0 && onWall ? { x: n.position.x + f.x * (hd - f.d), y: n.position.y + f.y * (hd - f.d) } : at, tag: n.kind === 'water_main' && lvl.index > 0 ? 'RISER' : spec.tag, shape: spec.shape }];
  });
}

/** Two fittings on one spot of wall: the second moves along. */
function spread(items: Item[]): Item[] {
  const out: Item[] = [];
  for (const it of items) {
    let at = it.at;
    if (WALL.has(it.shape)) {
      const a = (it.rot * Math.PI) / 180;
      const u = { x: Math.cos(a), y: Math.sin(a) };
      const clash = (p: Point2D) => out.some((o) => WALL.has(o.shape) && Math.abs(o.rot - it.rot) < 1 && Math.hypot(o.at.x - p.x, o.at.y - p.y) < o.hw + it.hw + 0.03 && Math.abs((o.at.x - p.x) * u.y - (o.at.y - p.y) * u.x) < 0.2);
      for (let k = 1; clash(at) && k < 14; k++) {
        const d = Math.ceil(k / 2) * 0.1 * (k % 2 ? 1 : -1);
        at = { x: it.at.x + u.x * d, y: it.at.y + u.y * d };
      }
      if (clash(at)) at = it.at;
    }
    out.push({ ...it, at });
  }
  return out;
}

const boxOf = (it: Item, m = 0.02): Box => {
  const q = Math.abs(Math.round(it.rot / 90)) % 2 === 1;
  const w = (q ? it.hd : it.hw) + m;
  const h = (q ? it.hw : it.hd) + m;
  return { x0: it.at.x - w, x1: it.at.x + w, y0: it.at.y - h, y1: it.at.y + h };
};

interface Tag {
  id: string;
  text: string;
  color: string;
  x: number;
  y: number;
  w: number;
  lead: [Point2D, Point2D] | null;
}

/** Names beside their symbols: never over another symbol, name, door or wall, and in the same room. */
function placeTags(lvl: FloorLevel, items: Item[], names: Box[], size: number): Tag[] {
  const symbols = items.map((i) => boxOf(i));
  const walls: Box[] = lvl.walls.map((w) => {
    const t = w.thickness / 2;
    return { x0: Math.min(w.start.x, w.end.x) - t, x1: Math.max(w.start.x, w.end.x) + t, y0: Math.min(w.start.y, w.end.y) - t, y1: Math.max(w.start.y, w.end.y) + t };
  });
  const done: Box[] = [];
  const out: Tag[] = [];
  items.forEach((it, i) => {
    if (!it.tag) return;
    // Units stacked one over another share a name.
    const same = items.filter((o) => o.tag === it.tag && Math.hypot(o.at.x - it.at.x, o.at.y - it.at.y) < 0.05);
    if (same[0] !== it) return;
    const text = same.length > 1 ? `${it.tag} ×${same.length}` : it.tag;
    const w = text.length * size * 0.64 + size * 0.2;
    const h = size * 1.05;
    const own = roomAt(lvl, { x: it.at.x, y: it.at.y })?.id ?? null;
    const b = boxOf(it, 0);
    const hx = (b.x1 - b.x0) / 2;
    const hy = (b.y1 - b.y0) / 2;
    let best: { c: number; x: number; y: number; r: number } | null = null;
    for (const r of [0.05, 0.16, 0.3, 0.48, 0.7])
      for (let a = 0; a < 16; a++) {
        const t = (a * Math.PI) / 8;
        const x = it.at.x + Math.cos(t) * (hx + w / 2 + r);
        const y = it.at.y + Math.sin(t) * (hy + h / 2 + r);
        const q: Box = { x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2 };
        let c = r * 4 + (a % 4 === 0 ? 0 : 0.3);
        c += symbols.filter((s, k) => k !== i && hits(q, s)).length * 30;
        if (hits(q, b, 0.005)) c += 30;
        c += done.filter((s) => hits(q, s)).length * 60;
        c += names.filter((s) => hits(q, s)).length * 30;
        c += walls.filter((s) => hits(q, s, 0.01)).length * 6;
        const corners: Point2D[] = [{ x: q.x0, y: q.y0 }, { x: q.x1, y: q.y0 }, { x: q.x1, y: q.y1 }, { x: q.x0, y: q.y1 }];
        if (corners.some((p) => (roomAt(lvl, p)?.id ?? null) !== own)) c += 5;
        if (!best || c < best.c) best = { c, x, y, r };
      }
    const p = best!;
    done.push({ x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - h / 2, y1: p.y + h / 2 });
    out.push({ id: it.n.id, text, color: it.color, x: p.x, y: p.y, w, lead: p.r >= 0.3 ? [it.at, { x: p.x, y: p.y }] : null });
  });
  return out;
}

const CHAIN = (p: Point2D[]) => p.map((q, i) => `${i ? 'L' : 'M'}${q.x} ${q.y}`).join('');

/** A light's line to its switch, bowed so it is not taken for a wall or a pipe. */
function bow(a: Point2D, b: Point2D) {
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const k = Math.min(0.35, L * 0.14);
  return `M${a.x} ${a.y}Q${(a.x + b.x) / 2 - ((b.y - a.y) / L) * k} ${(a.y + b.y) / 2 + ((b.x - a.x) / L) * k} ${b.x} ${b.y}`;
}

export function ServicesPlan({ level, filter, selectedId, k, names }: { level: FloorLevel; filter: ServiceFilter; selectedId: string | null; k: number; names: { text: string; x: number; y: number; size: number }[] }) {
  const all = useMemo(() => spread(layout(level)), [level]);
  const items = all.filter((i) => filter === 'all' || filter === i.group || (filter === 'electrical' && i.n.kind === 'water_heater'));
  const size = Math.max(0.17, 9 / k);
  const nameBoxes: Box[] = names.map((n) => ({ x0: n.x - n.text.length * n.size * 0.3, x1: n.x + n.text.length * n.size * 0.3, y0: n.y - n.size * 0.8, y1: n.y + n.size * 0.3 }));
  const tags = useMemo(() => placeTags(level, items, nameBoxes, size), [level, filter, size, names.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const pipes = useMemo(() => waterRoutes(level), [level]);
  const water = filter !== 'electrical';
  const power = filter !== 'water';
  const switches = items.filter((i) => i.shape === 'switch');
  const links = !power
    ? []
    : items
        .filter((i) => i.shape === 'light' || i.shape === 'fan')
        .flatMap((l) => {
          const room = l.n.roomId ?? roomAt(level, l.at)?.id;
          const s = switches.filter((q) => (q.n.roomId ?? roomAt(level, q.at)?.id) === room).sort((a, b) => Math.hypot(a.at.x - l.at.x, a.at.y - l.at.y) - Math.hypot(b.at.x - l.at.x, b.at.y - l.at.y))[0];
          return s ? [{ a: s.at, b: l.at }] : [];
        });
  return (
    <g>
      <g fill="none" strokeLinejoin="round" strokeLinecap="round" pointerEvents="none">
        {water && pipes.filter((p) => !p.hot).map((p, i) => <path key={`c${i}`} d={CHAIN(p.points)} stroke={MEP_COLOR.plumbingCold} strokeWidth={1.5} vectorEffect={NS} />)}
        {water && pipes.filter((p) => p.hot).map((p, i) => <path key={`h${i}`} d={CHAIN(p.points)} transform="translate(0.06 0.06)" stroke={MEP_COLOR.plumbingHot} strokeWidth={1.5} strokeDasharray="6 3" vectorEffect={NS} />)}
        {links.map((l, i) => (
          <path key={`l${i}`} d={bow(l.a, l.b)} stroke={MEP_COLOR.lighting} strokeWidth={1.1} strokeDasharray="5 3" vectorEffect={NS} />
        ))}
        {tags.map((t) => t.lead && <line key={`d${t.id}`} x1={t.lead[0].x} y1={t.lead[0].y} x2={t.lead[1].x} y2={t.lead[1].y} stroke={INK_3} strokeWidth={0.7} vectorEffect={NS} />)}
      </g>
      {items.map((it) => (
        <g key={it.n.id} data-kind="mep_node" data-id={it.n.id} transform={`translate(${it.at.x} ${it.at.y})${it.rot ? ` rotate(${it.rot})` : ''}`}>
          {/* Easy to pick: a little larger than the symbol. */}
          <rect x={-it.hw - 0.05} y={-it.hd - 0.05} width={it.hw * 2 + 0.1} height={it.hd * 2 + 0.1} fill="transparent" />
          <Symbol it={it} />
          {it.n.id === selectedId && <rect x={-it.hw - 0.08} y={-it.hd - 0.08} width={it.hw * 2 + 0.16} height={it.hd * 2 + 0.16} rx={0.04} fill="none" stroke={ACCENT} strokeWidth={2} vectorEffect={NS} />}
        </g>
      ))}
      <g pointerEvents="none">
        {tags.map((t) => (
          <text key={t.id} x={t.x} y={t.y + size * 0.35} textAnchor="middle" fontSize={size} fontWeight={700} fill={t.color} stroke={PAPER} strokeWidth={size * 0.3} style={{ paintOrder: 'stroke' }}>
            {t.text}
          </text>
        ))}
      </g>
    </g>
  );
}

/** Drawn with the wall behind it at the top (−y), facing +y. */
function Symbol({ it }: { it: Item }) {
  const { hw, hd, color: c } = it;
  const s = { stroke: c, strokeWidth: WEIGHT.medium, vectorEffect: NS, fill: '#fff' } as const;
  const t = { ...s, fill: 'none' } as const;
  switch (it.shape) {
    case 'light':
      return (
        <>
          <circle r={hw} {...s} />
          <path d={`M${-hw * 0.7} ${-hw * 0.7}L${hw * 0.7} ${hw * 0.7}M${hw * 0.7} ${-hw * 0.7}L${-hw * 0.7} ${hw * 0.7}`} {...t} />
        </>
      );
    case 'smoke':
      return (
        <>
          <circle r={hw} {...s} strokeDasharray="3 2" />
          <circle r={hw * 0.3} fill={c} />
        </>
      );
    case 'fan':
      return (
        <>
          <circle r={hw} {...s} />
          {[0, 120, 240].map((a) => (
            <ellipse key={a} cx={0} cy={-hw * 0.5} rx={hw * 0.17} ry={hw * 0.42} transform={`rotate(${a})`} {...t} />
          ))}
        </>
      );
    case 'switch':
      return (
        <>
          <circle cy={-hd + 0.055} r={0.055} fill={c} />
          <path d={`M0 ${-hd + 0.055}L${hw * 0.9} ${hd}L${hw * 0.9 - 0.07} ${hd + 0.02}`} {...t} />
        </>
      );
    case 'socket':
      return (
        <>
          <path d={`M${-hw} ${-hd}A${hw} ${hw} 0 0 0 ${hw} ${-hd}Z`} {...s} />
          <path d={`M${-hw * 0.35} ${-hd + hw}V${-hd + hw + 0.06}M${hw * 0.35} ${-hd + hw}V${-hd + hw + 0.06}`} {...t} />
        </>
      );
    case 'ac':
      return (
        <>
          <rect x={-hw} y={-hd} width={hw * 2} height={hd * 2} rx={0.03} {...s} />
          <path d={`M${-hw * 0.85} ${hd * 0.35}H${hw * 0.85}`} {...t} strokeWidth={WEIGHT.light} />
        </>
      );
    case 'extract':
      return (
        <>
          <rect x={-hw} y={-hd} width={hw * 2} height={hd * 2} {...s} />
          <path d={`M${-hw} ${-hd}L${hw} ${hd}M${hw} ${-hd}L${-hw} ${hd}`} {...t} strokeWidth={WEIGHT.light} />
        </>
      );
    case 'unit':
      return (
        <>
          <rect x={-hw} y={-hd} width={hw * 2} height={hd * 2} {...s} />
          <circle r={Math.min(hw, hd) * 0.7} {...t} strokeWidth={WEIGHT.light} />
        </>
      );
    case 'heater':
      return (
        <>
          <circle r={hw} {...s} />
          <path d={`M${-hw * 0.5} 0Q${-hw * 0.25} ${-hw * 0.5} 0 0T${hw * 0.5} 0`} {...t} />
        </>
      );
    case 'board':
      return (
        <>
          <rect x={-hw} y={-hd} width={hw * 2} height={hd * 2} {...s} />
          <path d={`M${-hw} ${-hd}H${hw}L${-hw} ${hd}Z`} fill={c} stroke="none" />
        </>
      );
    case 'inverter':
      return (
        <>
          <rect x={-hw} y={-hd} width={hw * 2} height={hd * 2} {...s} />
          <path d={`M${-hw} ${hd}L${hw} ${-hd}`} {...t} strokeWidth={WEIGHT.light} />
        </>
      );
    case 'battery':
      return (
        <>
          <rect x={-hw} y={-hd} width={hw * 2} height={hd * 2} {...s} />
          <path d={`M${-hw * 0.5} ${-hd * 0.5}V${hd * 0.5}M${hw * 0.5} ${-hd * 0.5}V${hd * 0.5}M0 ${-hd * 0.8}V${hd * 0.8}`} {...t} strokeWidth={WEIGHT.light} />
        </>
      );
    case 'meter':
      return (
        <>
          <rect x={-hw} y={-hd} width={hw * 2} height={hd * 2} {...s} />
          <path d={`M${-hw} 0H${hw}`} {...t} strokeWidth={WEIGHT.light} />
        </>
      );
    case 'main':
      return (
        <>
          <circle r={hw} {...s} />
          <path d={`M0 ${-hw}V${hw}M${-hw} 0H${hw}`} {...t} />
        </>
      );
    default:
      return <circle r={hw} fill={c} stroke={INK} strokeWidth={0.4} vectorEffect={NS} />;
  }
}
