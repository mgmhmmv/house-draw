/**
 * Moving solar panels by hand and laying them out again. A move is kept as an offset from where the
 * layout put the panel, so moving one never disturbs the others.
 */
import { getSolarConfig, type BuildingProject, type SolarPVConfig } from '../model/types';
import { computeSolarArrayLayout, levelBoundingBox } from './geometry';
import { onOneSlope, roofSlopes, type Slope } from './solarFit';
import { moduleOf, PV_MODULE } from '../model/pvModule';

export interface PanelRect {
  index: number;
  x: number;
  y: number;
  /** Size seen from above. */
  width: number;
  depth: number;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The slope a point lies on, seen from above. */
export function slopeAt(slopes: Slope[], x: number, y: number): Slope | null {
  return (
    slopes.find((s) => {
      const dx = x - s.o.x;
      const dy = y - s.o.y;
      const t = dx * s.up.x + dy * s.up.y;
      return t >= -0.01 && t <= s.depth + 0.01 && Math.abs(dx * s.u.x + dy * s.u.y) <= s.halfAt(t) + 0.01;
    }) ?? null
  );
}

/** Every panel as drawn on the roof plan. */
export function panelRects(m: BuildingProject): PanelRect[] {
  const slopes = roofSlopes(m);
  const cos = m.roof.type === 'flat' ? 1 : Math.cos((m.roof.pitchDeg * Math.PI) / 180);
  return computeSolarArrayLayout(m).panels.map((p) => {
    if (p.fitted || m.roof.type === 'flat') return { index: p.index, x: p.x, y: p.y, width: p.width, depth: p.depth };
    const s = slopeAt(slopes, p.x, p.y);
    const ew = s?.side === 'east' || s?.side === 'west';
    return { index: p.index, x: p.x, y: p.y, width: p.width * (ew ? cos : 1), depth: p.depth * (ew ? 1 : cos) };
  });
}

/** Offsets stay on the fitted layout once one is made from it. */
export function offsetBasis(m: BuildingProject): Partial<Pick<SolarPVConfig, 'offsetsOn'>> {
  return computeSolarArrayLayout(m).panels[0]?.fitted ? { offsetsOn: 'fit' } : {};
}

export function movePanels(m: BuildingProject, target: number | 'array', dx: number, dy: number): SolarPVConfig {
  const s = { ...getSolarConfig(m), ...offsetBasis(m) };
  if (target === 'array') return { ...s, offsetX: r3((s.offsetX ?? 0) + dx), offsetY: r3((s.offsetY ?? 0) + dy) };
  const o = s.panelOffsets?.[target];
  return { ...s, panelOffsets: { ...(s.panelOffsets ?? {}), [target]: { x: r3((o?.x ?? 0) + dx), y: r3((o?.y ?? 0) + dy) } } };
}

const overlaps = (a: PanelRect, b: PanelRect) => Math.abs(a.x - b.x) < (a.width + b.width) / 2 - 0.005 && Math.abs(a.y - b.y) < (a.depth + b.depth) / 2 - 0.005;

/** Panels that cannot stay where they are: over a hip, ridge or eave, or on another panel. */
export function badPanels(m: BuildingProject): Map<number, 'edge' | 'overlap'> {
  const rects = panelRects(m);
  const pitched = roofSlopes(m).length > 0;
  const turned = (getSolarConfig(m).rotationDeg ?? 0) % 90 !== 0;
  const out = new Map<number, 'edge' | 'overlap'>();
  for (const p of rects) {
    if (pitched && !onOneSlope(m, p, 0)) out.set(p.index, 'edge');
    else if (!turned && rects.some((q) => q.index !== p.index && overlaps(p, q))) out.set(p.index, 'overlap');
  }
  return out;
}

/** Pull a dragged panel into line with its neighbours: rows and columns align, with the clamp gap between. */
export function snapPanel(m: BuildingProject, index: number, dx: number, dy: number, tol = 0.12): { dx: number; dy: number } {
  const rects = panelRects(m);
  const me0 = rects.find((r) => r.index === index);
  if (!me0) return { dx, dy };
  const x = me0.x + dx;
  const y = me0.y + dy;
  const g = PV_MODULE.clampGap;
  const pull = (v: number, size: number, at: (r: PanelRect) => number, span: (r: PanelRect) => number, near: (r: PanelRect) => boolean) => {
    let best = v;
    let d = tol;
    for (const r of rects) {
      if (r.index === index || !near(r)) continue;
      const c = at(r);
      const k = (span(r) + size) / 2 + g;
      for (const t of [c, c - k, c + k]) if (Math.abs(t - v) < d) (d = Math.abs(t - v)), (best = t);
    }
    return best;
  };
  const nx = pull(x, me0.width, (r) => r.x, (r) => r.width, (r) => Math.abs(r.y - y) < 4);
  const ny = pull(y, me0.depth, (r) => r.y, (r) => r.depth, (r) => Math.abs(r.x - x) < 4);
  return { dx: nx - me0.x, dy: ny - me0.y };
}

/** Lay the panels out again by rule. The panel count and strings stay; `placed` is how many the roof takes. */
export function arrangePanels(m: BuildingProject): { next: BuildingProject; placed: number; wanted: number } {
  const s = getSolarConfig(m);
  const wanted = s.strings && s.panelsPerString ? s.strings * s.panelsPerString : s.panelCount;
  const clear: SolarPVConfig = { ...s, offsetX: 0, offsetY: 0, rotationDeg: 0, panelOffsets: {}, columns: 0, offsetsOn: undefined };
  if (roofSlopes(m).length) {
    const next: BuildingProject = { ...m, solar: { ...clear, offsetsOn: 'fit' } };
    const l = computeSolarArrayLayout(next).panels;
    return { next, placed: l[0]?.fitted ? l.length : 0, wanted };
  }
  // Flat or sectioned roof: the grid closest to square that stays 400 mm in from the edges.
  const top = m.levels[m.levels.length - 1];
  const b = levelBoundingBox(top);
  const mod = moduleOf(s);
  const g = PV_MODULE.clampGap;
  const W = b.width - 0.8;
  const D = b.depth - 0.8;
  const cols = Array.from({ length: wanted }, (_, i) => i + 1)
    .map((c) => ({ c, w: c * (mod.width + g) - g, d: Math.ceil(wanted / c) * (mod.length + g) - g }))
    .filter((q) => q.w <= W && q.d <= D)
    .sort((p, q) => Math.abs(p.w - p.d) - Math.abs(q.w - q.d))[0];
  const next: BuildingProject = { ...m, solar: { ...clear, columns: cols && !s.strings ? cols.c : 0, roofFace: m.roof.type === 'flat' ? 'flat_center' : clear.roofFace } };
  return { next, placed: wanted, wanted };
}
