import { useMemo } from 'react';
import type { BuildingProject, FloorLevel, Point2D } from '../../model/types';
import { stairGeometry } from '../../engine/stairs';

const sub = (a: Point2D, b: Point2D) => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Point2D, b: Point2D) => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Point2D, k: number) => ({ x: a.x * k, y: a.y * k });
const pts = (p: Point2D[]) => p.map((q) => `${q.x.toFixed(3)},${q.y.toFixed(3)}`).join(' ');

/** One floor as a small architectural plan: cut walls, door leaves and swings, windows, stair, room names. */
function FloorPlan({ level }: { level: FloorLevel }) {
  const walls = level.walls;
  const byId = new Map(walls.map((w) => [w.id, w]));
  const parts: JSX.Element[] = [];
  // Walls, solid, as a cut plan shows them.
  for (const w of walls) {
    const d = sub(w.end, w.start);
    const len = Math.hypot(d.x, d.y) || 1;
    const u = mul(d, 1 / len);
    const n = { x: -u.y, y: u.x };
    const h = w.thickness / 2;
    const ext = mul(u, h);
    const a = sub(w.start, ext);
    const b = add(w.end, ext);
    parts.push(<polygon key={`w${w.id}`} points={pts([add(a, mul(n, h)), add(b, mul(n, h)), sub(b, mul(n, h)), sub(a, mul(n, h))])} className="fill-ink" />);
  }
  // Openings: clear the wall, then draw the leaf and swing, or the glazing lines.
  for (const o of level.openings) {
    const w = byId.get(o.wallId);
    if (!w) continue;
    const d = sub(w.end, w.start);
    const len = Math.hypot(d.x, d.y) || 1;
    const u = mul(d, 1 / len);
    const n = { x: -u.y, y: u.x };
    const t = w.thickness / 2 + 0.01;
    const c = add(w.start, mul(u, o.offset * len));
    const j0 = sub(c, mul(u, o.width / 2));
    const j1 = add(c, mul(u, o.width / 2));
    parts.push(<polygon key={`o${o.id}`} points={pts([add(j0, mul(n, t)), add(j1, mul(n, t)), sub(j1, mul(n, t)), sub(j0, mul(n, t))])} className="fill-raised" />);
    if (o.kind === 'window') {
      for (const k of [-0.6, 0, 0.6]) parts.push(<line key={`g${o.id}${k}`} x1={j0.x + n.x * t * k} y1={j0.y + n.y * t * k} x2={j1.x + n.x * t * k} y2={j1.y + n.y * t * k} className="stroke-sky-400" strokeWidth={k ? 0.025 : 0.04} />);
      continue;
    }
    if (o.open) continue;
    const side = o.swingDirection ?? 1;
    const face = (p: Point2D) => add(p, mul(n, side * t));
    if (o.style === 'sliding' || o.style === 'garage') {
      parts.push(<line key={`s${o.id}`} x1={j0.x} y1={j0.y} x2={j1.x} y2={j1.y} className="stroke-ink-2" strokeWidth={0.05} />);
      continue;
    }
    const leaves: [Point2D, Point2D, number][] = o.style === 'double' ? [[j0, c, 1], [j1, c, -1]] : o.hinge === 'end' ? [[j1, j0, -1]] : [[j0, j1, 1]];
    leaves.forEach(([hinge, shut], i) => {
      const hp = face(hinge);
      const r = Math.hypot(shut.x - hinge.x, shut.y - hinge.y);
      const open = add(hp, mul(n, side * r));
      const close = face(shut);
      // Sweep from the open leaf to the closed position.
      const cross = (open.x - hp.x) * (close.y - hp.y) - (open.y - hp.y) * (close.x - hp.x);
      parts.push(<line key={`l${o.id}${i}`} x1={hp.x} y1={hp.y} x2={open.x} y2={open.y} className="stroke-ink" strokeWidth={0.04} />);
      parts.push(<path key={`a${o.id}${i}`} d={`M${open.x.toFixed(3)} ${open.y.toFixed(3)} A${r.toFixed(3)} ${r.toFixed(3)} 0 0 ${cross > 0 ? 1 : 0} ${close.x.toFixed(3)} ${close.y.toFixed(3)}`} className="fill-none stroke-ink-3" strokeWidth={0.02} />);
    });
  }
  // Stairs: treads across the flight.
  for (const s of level.stairs) {
    const g = stairGeometry(s);
    const lines: [number, number, number, number][] = [];
    if (g.u) {
      const half = g.U / 2;
      for (let j = 0; j <= g.n1; j++) lines.push([0, j * g.going, half, j * g.going]);
      const g2 = g.run / Math.max(1, g.n2);
      for (let j = 0; j <= g.n2; j++) lines.push([half, j * g2, g.U, j * g2]);
      lines.push([half, 0, half, g.run]);
    } else for (let j = 0; j <= g.n; j++) lines.push([0, j * g.going, g.U, j * g.going]);
    lines.forEach(([a0, t0, a1, t1], i) => {
      const p = g.toPlan(a0, t0);
      const q = g.toPlan(a1, t1);
      parts.push(<line key={`t${s.id}${i}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} className="stroke-ink-3" strokeWidth={0.02} />);
    });
  }
  // Room names at the middle of each room, sized to fit.
  for (const r of level.rooms) {
    const xs = r.polygon.map((p) => p.x);
    const ys = r.polygon.map((p) => p.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const name = r.name.replace(/ room$/i, '');
    const fs = Math.min(0.42, (w / Math.max(4, name.length)) * 1.6, h * 0.28);
    if (fs < 0.2 || /stair/i.test(r.name)) continue;
    parts.push(
      <text key={`r${r.id}`} x={Math.min(...xs) + w / 2} y={Math.min(...ys) + h / 2} fontSize={fs} textAnchor="middle" dominantBaseline="middle" className="fill-ink-2" style={{ fontWeight: 500 }}>
        {name}
      </text>
    );
  }
  return <>{parts}</>;
}

/** A template's floor plans side by side, ground floor first, as drawn by the engine. */
export function TemplatePlan({ create }: { create: () => BuildingProject }) {
  const model = useMemo(create, [create]);
  const levels = model.levels.filter((l) => !l.decorative && l.walls.length);
  const boxes = levels.map((l) => {
    const xs = l.walls.flatMap((w) => [w.start.x, w.end.x]);
    const ys = l.walls.flatMap((w) => [w.start.y, w.end.y]);
    return { x0: Math.min(...xs) - 0.3, y0: Math.min(...ys) - 0.3, x1: Math.max(...xs) + 0.3, y1: Math.max(...ys) + 0.3 };
  });
  const H = Math.max(...boxes.map((b) => b.y1 - b.y0));
  const gap = 1.0;
  let x = 0;
  const placed = boxes.map((b) => {
    const at = x;
    x += b.x1 - b.x0 + gap;
    return at;
  });
  const W = x - gap;
  return (
    <svg viewBox={`0 0 ${W.toFixed(2)} ${(H + (levels.length > 1 ? 0.9 : 0)).toFixed(2)}`} className="h-full w-full" aria-hidden="true">
      {levels.map((l, i) => (
        <g key={l.id} transform={`translate(${(placed[i] - boxes[i].x0).toFixed(3)} ${(-boxes[i].y0).toFixed(3)})`}>
          <FloorPlan level={l} />
          {levels.length > 1 && (
            <text x={(boxes[i].x0 + boxes[i].x1) / 2} y={boxes[i].y0 + H + 0.65} fontSize={0.5} textAnchor="middle" className="fill-ink-3">
              {l.name.replace(/ \(.*\)$/, '')}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}
