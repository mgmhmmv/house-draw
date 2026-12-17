/**
 * The plot on the map, in plan metres. The map picker records the plot corners and the roads
 * and buildings around it in latitude and longitude; here they are turned into the plan frame
 * (plot sides along the plan axes, plan "up" called north on the drawings, true north at
 * `northDeg`), and into what the site and location plans state: which side each road is on and
 * how wide it is, and what stands on the neighbouring plots.
 */
import type { LatLng, PlotSide, SiteConfig, SiteGeo } from './types';

export interface XY {
  x: number;
  y: number;
}
const R = 6378137;
const RAD = Math.PI / 180;

/** East/north metres of `p` from `o` (flat earth; fine over a few hundred metres). */
export function enu(o: LatLng, p: LatLng): XY {
  return { x: (p.lng - o.lng) * RAD * R * Math.cos(o.lat * RAD), y: (p.lat - o.lat) * RAD * R };
}
export function fromEnu(o: LatLng, q: XY): LatLng {
  return { lat: o.lat + q.y / R / RAD, lng: o.lng + q.x / (R * Math.cos(o.lat * RAD)) / RAD };
}

function hull(pts: XY[]): XY[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: XY[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  const up: XY[] = [];
  for (const q of [...p].reverse()) {
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

const rot = (q: XY, a: number): XY => ({ x: q.x * Math.cos(a) + q.y * Math.sin(a), y: -q.x * Math.sin(a) + q.y * Math.cos(a) });

/** Smallest rectangle round the points: its x axis at `angle` (radians, anticlockwise from east), extents in that frame. */
export function minRect(pts: XY[]): { angle: number; u0: number; u1: number; v0: number; v1: number } {
  const h = hull(pts);
  let best = { angle: 0, u0: 0, u1: 0, v0: 0, v1: 0, area: Infinity };
  for (let i = 0; i < h.length; i++) {
    const a0 = h[i];
    const a1 = h[(i + 1) % h.length];
    let angle = Math.atan2(a1.y - a0.y, a1.x - a0.x);
    // Same rectangle every quarter turn; keep the angle nearest east.
    while (angle > Math.PI / 4) angle -= Math.PI / 2;
    while (angle <= -Math.PI / 4) angle += Math.PI / 2;
    const r = h.map((q) => rot(q, angle));
    const u0 = Math.min(...r.map((q) => q.x));
    const u1 = Math.max(...r.map((q) => q.x));
    const v0 = Math.min(...r.map((q) => q.y));
    const v1 = Math.max(...r.map((q) => q.y));
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area - 1e-9) best = { angle, u0, u1, v0, v1, area };
  }
  return best;
}

export function polygonArea(p: XY[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i];
    const r = p[(i + 1) % p.length];
    a += q.x * r.y - r.x * q.y;
  }
  return Math.abs(a) / 2;
}

/** The plan frame for a site on the map: map points to plan metres. */
export interface GeoFrame {
  toPlan: (p: LatLng) => XY;
  /** Plan metres back to the map. */
  toGeo: (q: XY) => LatLng;
  northDeg: number;
}
export function geoFrame(site: Pick<SiteConfig, 'plot' | 'geo'>): GeoFrame | null {
  const g = site.geo;
  if (!g) return null;
  const P = site.plot;
  const o = g.center;
  // Plan axes turned by northDeg from east/north; plot corner (P.x, P.y) at the surveyed plot's
  // north-west corner in that frame, or the plot centred on the pin when there are no corners.
  const a = (g.northDeg * Math.PI) / 180;
  const toUV = (p: LatLng) => rot(enu(o, p), a);
  let u0 = -P.w / 2;
  let v1 = P.d / 2;
  if (g.plot && g.plot.length >= 3) {
    const r = g.plot.map(toUV);
    u0 = Math.min(...r.map((q) => q.x));
    v1 = Math.max(...r.map((q) => q.y));
  }
  return {
    northDeg: g.northDeg,
    toPlan: (p) => {
      const q = toUV(p);
      return { x: P.x + (q.x - u0), y: P.y + (v1 - q.y) };
    },
    toGeo: (q) => fromEnu(o, rot({ x: q.x - P.x + u0, y: v1 - (q.y - P.y) }, -a)),
  };
}

/**
 * Set the plot to a rectangle in plan metres. When the plot is on the map its outline is
 * redrawn to match, so the drawings, the 3D model and the map all follow the typed size.
 */
export function setPlotRect(site: SiteConfig, plot: SiteConfig['plot']): SiteConfig {
  const fr = geoFrame(site);
  if (!fr || !site.geo?.plot || site.geo.plot.length < 3) return { ...site, plot, outline: undefined };
  const { x, y, w, d } = plot;
  const corners = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + d },
    { x, y: y + d },
  ].map(fr.toGeo);
  return { ...site, plot, outline: undefined, geo: { ...site.geo, plot: corners, plotSource: 'typed' } };
}

/**
 * Set the plot to a shaped outline (corners in plan metres), as edited on the plan. The plot
 * box becomes its extents; on the map the surveyed outline is redrawn to match, otherwise the
 * corners are kept with the site.
 */
export function setOutline(site: SiteConfig, pts: XY[]): SiteConfig {
  const r2 = (n: number) => Math.round(n * 1000) / 1000;
  const q = pts.map((p) => ({ x: r2(p.x), y: r2(p.y) }));
  const xs = q.map((p) => p.x);
  const ys = q.map((p) => p.y);
  const plot = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), d: Math.max(...ys) - Math.min(...ys) };
  const fr = geoFrame(site);
  if (!fr || !site.geo) return { ...site, plot, outline: q, roundedCorner: undefined };
  return { ...site, plot, outline: undefined, roundedCorner: undefined, geo: { ...site.geo, plot: q.map(fr.toGeo), plotSource: 'typed' } };
}

/**
 * Fit the surveyed corners to the plot: the plot's width and depth, and the turn of the plan
 * against true north. Of the four quarter-turn frames, the one closest to the plot as drawn
 * (and with a road on the gate side) is kept, so the design does not swing round.
 */
export function fitPlot(geo: SiteGeo, current: SiteConfig): { w: number; d: number; northDeg: number; turn: number } | null {
  if (!geo.plot || geo.plot.length < 3) return null;
  const pts = geo.plot.map((p) => enu(geo.center, p));
  const r = minRect(pts);
  const W = r.u1 - r.u0;
  const D = r.v1 - r.v0;
  const gateSide = current.gates[0]?.side;
  let best: { w: number; d: number; northDeg: number; turn: number; score: number } | null = null;
  for (let k = 0; k < 4; k++) {
    const angle = r.angle + (k * Math.PI) / 2;
    const w = k % 2 ? D : W;
    const d = k % 2 ? W : D;
    let northDeg = (angle * 180) / Math.PI;
    while (northDeg > 180) northDeg -= 360;
    while (northDeg <= -180) northDeg += 360;
    let score = Math.abs(w - current.plot.w) + Math.abs(d - current.plot.d) + Math.abs(northDeg) / 30;
    if (gateSide) {
      const sides = roadSides({ ...geo, northDeg }, { ...current, plot: { ...current.plot, w, d } });
      if (sides.length && !sides.some((s) => s.side === gateSide)) score += 6;
    }
    if (!best || score < best.score) best = { w, d, northDeg, turn: k, score };
  }
  return best && { w: best.w, d: best.d, northDeg: best.northDeg, turn: best.turn };
}

const SIDES: PlotSide[] = ['N', 'E', 'S', 'W'];
/** A plot side as a segment in plan metres, with its outward normal. */
function sideSeg(P: SiteConfig['plot'], s: PlotSide) {
  const { x, y, w, d } = P;
  return s === 'N'
    ? { a: { x, y }, b: { x: x + w, y }, n: { x: 0, y: -1 }, len: w }
    : s === 'S'
      ? { a: { x, y: y + d }, b: { x: x + w, y: y + d }, n: { x: 0, y: 1 }, len: w }
      : s === 'W'
        ? { a: { x, y }, b: { x, y: y + d }, n: { x: -1, y: 0 }, len: d }
        : { a: { x: x + w, y }, b: { x: x + w, y: y + d }, n: { x: 1, y: 0 }, len: d };
}

/** Points every ~0.5 m along a polyline. */
function resample(p: XY[]): { q: XY; dir: XY }[] {
  const out: { q: XY; dir: XY }[] = [];
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i];
    const b = p[i + 1];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1e-6) continue;
    const dir = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const n = Math.max(1, Math.ceil(L / 0.5));
    for (let k = 0; k < n; k++) out.push({ q: { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }, dir });
  }
  return out;
}

/** Usual widths where OpenStreetMap gives none (island roads; metres). */
export const KIND_WIDTH: Record<string, number> = { primary: 10, secondary: 8, tertiary: 7, residential: 6, unclassified: 6, living_street: 5, service: 4, track: 4, pedestrian: 3, footway: 2, path: 2 };

export interface RoadSide {
  side: PlotSide;
  width: number;
  name?: string;
  basis: 'map' | 'tagged' | 'drawn';
  /** Distance from the plot line to the centreline, m. */
  offset: number;
}

/** Roads running along the plot sides, with their widths. */
export function roadSides(geo: SiteGeo, site: Pick<SiteConfig, 'plot' | 'geo'>): RoadSide[] {
  const f = geoFrame({ plot: site.plot, geo });
  if (!f) return [];
  const P = site.plot;
  const out: RoadSide[] = [];
  for (const s of SIDES) {
    const seg = sideSeg(P, s);
    const t = { x: (seg.b.x - seg.a.x) / seg.len, y: (seg.b.y - seg.a.y) / seg.len };
    let best: { cover: number; offset: number; road: SiteGeo['roads'][number] } | null = null;
    for (const r of geo.roads) {
      if (r.kind && /^(footway|path|steps|cycleway|construction|proposed)$/.test(r.kind)) continue;
      const hits: number[] = [];
      for (const { q, dir } of resample(r.pts.map(f.toPlan))) {
        const along = (q.x - seg.a.x) * t.x + (q.y - seg.a.y) * t.y;
        const out = (q.x - seg.a.x) * seg.n.x + (q.y - seg.a.y) * seg.n.y;
        const parallel = Math.abs(dir.x * t.x + dir.y * t.y) > 0.8;
        if (parallel && along > -1 && along < seg.len + 1 && out > -1 && out < 16) hits.push(out);
      }
      const cover = (hits.length * 0.5) / seg.len;
      if (cover < 0.35) continue;
      hits.sort((a, b) => a - b);
      const offset = Math.max(0, hits[Math.floor(hits.length / 2)]);
      if (!best || offset < best.offset - 2 || (Math.abs(offset - best.offset) <= 2 && cover > best.cover)) best = { cover, offset, road: r };
    }
    if (!best) continue;
    const r = best.road;
    let width: number;
    let basis: RoadSide['basis'];
    if (r.width) {
      width = r.width;
      basis = r.source === 'drawn' ? 'drawn' : 'tagged';
    } else {
      // The plot usually runs to the road edge: twice the centreline offset, kept to what the kind of road allows.
      // A goalhi is a lane, narrower than a magu.
      const typical = /goalhi/i.test(r.name ?? '') ? 4 : (KIND_WIDTH[r.kind ?? ''] ?? 6);
      const measured = 2 * best.offset;
      width = measured >= Math.max(2.5, typical * 0.6) && measured <= typical * 1.3 ? measured : typical;
      basis = 'map';
    }
    out.push({ side: s, width: Math.round(width * 10) / 10, name: r.name, basis, offset: best.offset });
  }
  return out;
}

export interface NeighbourSide {
  side: PlotSide;
  storeys: number;
  height: number;
  /** Levels or height were tagged on the map (not assumed). */
  tagged: boolean;
}

/** What stands next to each non-road side, from the mapped buildings. */
export function neighbourSides(geo: SiteGeo, site: Pick<SiteConfig, 'plot' | 'geo'>, roads: PlotSide[]): NeighbourSide[] {
  const f = geoFrame({ plot: site.plot, geo });
  if (!f || !geo.osm) return [];
  const P = site.plot;
  const out: NeighbourSide[] = [];
  for (const s of SIDES.filter((x) => !roads.includes(x))) {
    const seg = sideSeg(P, s);
    const t = { x: (seg.b.x - seg.a.x) / seg.len, y: (seg.b.y - seg.a.y) / seg.len };
    let found: { storeys: number; height: number; tagged: boolean } | null = null;
    for (const b of geo.buildings) {
      const pts = b.pts.map(f.toPlan);
      // Outside this side (its middle beyond the plot line), reaching to within 8 m of it, and
      // overlapping the side's length; shared walls count.
      const along = pts.map((q) => (q.x - seg.a.x) * t.x + (q.y - seg.a.y) * t.y);
      const out = pts.map((q) => (q.x - seg.a.x) * seg.n.x + (q.y - seg.a.y) * seg.n.y);
      const mid = out.reduce((a, b) => a + b, 0) / out.length;
      const overlap = Math.min(seg.len, Math.max(...along)) - Math.max(0, Math.min(...along));
      const midAlong = along.reduce((a, b) => a + b, 0) / along.length;
      if (!(mid > 0.5 && Math.min(...out) > -0.6 && Math.min(...out) < 8 && overlap > Math.min(2, seg.len * 0.25) && midAlong > -2 && midAlong < seg.len + 2)) continue;
      const tagged = !!(b.levels || b.height);
      const storeys = b.levels ?? (b.height ? Math.max(1, Math.round(b.height / 3.2)) : 1);
      const height = b.height ?? storeys * 3.2 + 1.3;
      if (!found || storeys > found.storeys) found = { storeys, height, tagged };
    }
    out.push(found ? { side: s, ...found } : { side: s, storeys: 0, height: 0, tagged: true });
  }
  return out;
}

/**
 * Apply what was picked on the map to the site: plot size and turn, the roads along the plot
 * and the neighbours. Hand-entered values are not in the model yet, so this replaces roads and
 * neighbours; the plot keeps its position relative to the building.
 */
export function applyGeo(site: SiteConfig, geo: SiteGeo): SiteConfig {
  // The drawing's own site plan: its north and plot size stand; the map only places it.
  if (site.drawnNorthDeg != null) {
    const g: SiteGeo = { ...geo, northDeg: site.drawnNorthDeg, turn: 0 };
    const next: SiteConfig = { ...site, geo: g };
    const drawnRoads = (site.roads ?? []).filter((r) => r.basis === 'drawn');
    if (!drawnRoads.length) {
      const rs = roadSides(g, next);
      next.roads = rs.length ? rs.map((r) => ({ side: r.side, width: r.width, name: r.name, assumed: r.basis === 'map', basis: r.basis })) : undefined;
    }
    return next;
  }
  const fit = fitPlot(geo, site);
  const g: SiteGeo = { ...geo, northDeg: fit ? Math.round(fit.northDeg * 10) / 10 : 0, turn: fit?.turn ?? 0 };
  const plot = fit ? { ...site.plot, w: Math.round(fit.w * 100) / 100, d: Math.round(fit.d * 100) / 100 } : site.plot;
  const next: SiteConfig = { ...site, plot, geo: g };
  const rs = roadSides(g, next);
  const ns = neighbourSides(
    g,
    next,
    rs.map((r) => r.side)
  );
  next.roads = rs.length ? rs.map((r) => ({ side: r.side, width: r.width, name: r.name, assumed: r.basis === 'map', basis: r.basis })) : undefined;
  next.neighbours = ns.length ? ns.map((n) => ({ side: n.side, storeys: n.storeys, height: Math.round(n.height * 10) / 10, assumed: !n.tagged, basis: 'map' as const })) : undefined;
  return next;
}

/**
 * A plot of the drawing's size placed at the pin: frontage `w` along the nearest road (within
 * 40 m), its front edge on the road edge, `d` deep away from the road. With no road near,
 * squared to true north round the pin. The architect then drags the corners to the image.
 */
export function autoPlot(geo: SiteGeo, w: number, d: number): { plot: LatLng[]; road?: string } {
  const o = geo.center;
  let best: { dist: number; foot: XY; t: XY; half: number; name?: string } | null = null;
  for (const r of geo.roads) {
    const q = r.pts.map((p) => enu(o, p));
    const half = (r.width ?? KIND_WIDTH[r.kind ?? ''] ?? 6) / 2;
    for (let i = 0; i + 1 < q.length; i++) {
      const a = q[i];
      const b = q[i + 1];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 0.5) continue;
      const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
      const s = Math.max(0, Math.min(L, -a.x * t.x - a.y * t.y));
      const foot = { x: a.x + t.x * s, y: a.y + t.y * s };
      const dist = Math.hypot(foot.x, foot.y);
      if (dist <= 40 && (!best || dist < best.dist)) best = { dist, foot, t, half, name: r.name };
    }
  }
  if (!best) {
    const c = [
      { x: -w / 2, y: d / 2 },
      { x: w / 2, y: d / 2 },
      { x: w / 2, y: -d / 2 },
      { x: -w / 2, y: -d / 2 },
    ];
    return { plot: c.map((q) => fromEnu(o, q)) };
  }
  // Normal from the road towards the pin (either side of a road that runs through it: the left).
  let n = { x: -best.t.y, y: best.t.x };
  if (best.dist > 0.01 && -best.foot.x * n.x - best.foot.y * n.y < 0) n = { x: -n.x, y: -n.y };
  const front = { x: best.foot.x + n.x * best.half, y: best.foot.y + n.y * best.half };
  const c = [
    { x: front.x - (best.t.x * w) / 2, y: front.y - (best.t.y * w) / 2 },
    { x: front.x + (best.t.x * w) / 2, y: front.y + (best.t.y * w) / 2 },
  ];
  c.push({ x: c[1].x + n.x * d, y: c[1].y + n.y * d }, { x: c[0].x + n.x * d, y: c[0].y + n.y * d });
  return { plot: c.map((q) => fromEnu(o, q)), road: best.name ?? 'the road' };
}

/**
 * The plot estimated from the map: the land between the road in front, the road behind (half the
 * block when the block holds two plots back to back) and the neighbouring buildings or side roads
 * either side, split into plots about the drawing's frontage wide. Maldivian plots are walled and
 * built close to their boundaries, so the neighbours' outlines mark the plot lines well enough to
 * start from; the architect drags the corners to the image and the registry plan.
 * Falls back to `autoPlot` (the drawing's size against the road) when no road is near.
 */
export function estimatePlot(geo: SiteGeo, w0: number, d0: number): { plot: LatLng[]; note: string; auto: boolean } {
  const o = geo.center;
  const segs: { a: XY; b: XY; half: number; name?: string }[] = [];
  for (const r of geo.roads) {
    const q = r.pts.map((p) => enu(o, p));
    const half = (r.width ?? KIND_WIDTH[r.kind ?? ''] ?? 6) / 2;
    for (let i = 0; i + 1 < q.length; i++) if (Math.hypot(q[i + 1].x - q[i].x, q[i + 1].y - q[i].y) > 0.3) segs.push({ a: q[i], b: q[i + 1], half, name: r.name });
  }
  // The road in front: the nearest within 40 m.
  let front: { s: (typeof segs)[number]; foot: XY; t: XY; dist: number; score: number } | null = null;
  for (const s of segs) {
    const L = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    const t = { x: (s.b.x - s.a.x) / L, y: (s.b.y - s.a.y) / L };
    const k = Math.max(0, Math.min(L, -s.a.x * t.x - s.a.y * t.y));
    const foot = { x: s.a.x + t.x * k, y: s.a.y + t.y * k };
    const dist = Math.hypot(foot.x, foot.y);
    // Nearest wins, a named road by 2 m (a road drawn over a mapped one gives way to it).
    const score = dist - (s.name ? 2 : 0);
    if (dist <= 40 && (!front || score < front.score)) front = { s, foot, t, dist, score };
  }
  if (!front) {
    const a = autoPlot(geo, w0, d0);
    return { plot: a.plot, note: `No road within 40 m: a plot of the drawing's ${w0} × ${d0} m, square to north.`, auto: false };
  }
  const { foot, t } = front;
  let n = { x: -t.y, y: t.x };
  if (-foot.x * n.x - foot.y * n.y < 0) n = { x: -n.x, y: -n.y };
  const U = (p: XY) => (p.x - foot.x) * t.x + (p.y - foot.y) * t.y;
  const V = (p: XY) => (p.x - foot.x) * n.x + (p.y - foot.y) * n.y;
  const pu = U({ x: 0, y: 0 });
  const v0 = front.s.half;
  const uv = segs.map((s) => ({ ...s, A: { x: U(s.a), y: V(s.a) }, B: { x: U(s.b), y: V(s.b) } }));
  /** Where each road crosses the line V = v (u, half width), for roads at more than 45° to the front. */
  const crossV = (v: number) =>
    uv.flatMap((s) => {
      if ((s.A.y - v) * (s.B.y - v) > 0 || s.A.y === s.B.y) return [];
      const dx = s.B.x - s.A.x;
      const dy = s.B.y - s.A.y;
      if (Math.abs(dy) < Math.abs(dx)) return [];
      return [{ u: s.A.x + ((v - s.A.y) / dy) * dx, half: s.half }];
    });
  /** Where each road crosses the line U = u (v, half width), for roads at less than 45° to the front. */
  const crossU = (u: number) =>
    uv.flatMap((s) => {
      if ((s.A.x - u) * (s.B.x - u) > 0 || s.A.x === s.B.x) return [];
      const dx = s.B.x - s.A.x;
      const dy = s.B.y - s.A.y;
      if (Math.abs(dx) < Math.abs(dy)) return [];
      return [{ v: s.A.y + ((u - s.A.x) / dx) * dy, half: s.half }];
    });
  // Depth: to the road behind, or half of it for plots back to back; else the drawing's.
  const backs = [pu - 3, pu, pu + 3]
    .map((u) => Math.min(...crossU(u).filter((c) => c.v > v0 + 4).map((c) => c.v - c.half)))
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => a - b);
  const block = backs.length ? backs[Math.floor(backs.length / 2)] - v0 : null;
  let depth = d0;
  let depthNote = `the drawing's depth of ${d0} m`;
  if (block && block <= 90) {
    const half = block / 2;
    const useHalf = Math.abs(Math.log(half / d0)) < Math.abs(Math.log(block / d0)) && half >= 8;
    depth = useHalf ? half : block;
    depthNote = useHalf ? `half the block to the road behind (${block.toFixed(1)} m: plots back to back)` : `the road behind (${block.toFixed(1)} m)`;
  }
  const vm = v0 + depth / 2;
  // Side roads.
  const sides = crossV(vm);
  let left = Math.max(-Infinity, ...sides.filter((c) => c.u < pu).map((c) => c.u + c.half));
  let right = Math.min(Infinity, ...sides.filter((c) => c.u > pu).map((c) => c.u - c.half));
  const roadL = Number.isFinite(left);
  const roadR = Number.isFinite(right);
  // Buildings in the strip, as spans along the road.
  const spans = geo.buildings
    .map((b) => {
      const q = b.pts.map((p) => enu(o, p));
      const us = q.map(U);
      const vs = q.map(V);
      return { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
    })
    .filter((s) => {
      const ov = Math.min(s.v1, v0 + depth) - Math.max(s.v0, v0);
      return ov > 0.4 * Math.min(depth, s.v1 - s.v0) && s.u1 > pu - 60 && s.u0 < pu + 60;
    });
  const own = spans.find((s) => s.u0 <= pu && s.u1 >= pu);
  const lo = own ? own.u0 + 0.5 : pu;
  const hi = own ? own.u1 - 0.5 : pu;
  const uL = Math.max(-Infinity, ...spans.filter((s) => s !== own && s.u1 <= lo).map((s) => s.u1));
  const uR = Math.min(Infinity, ...spans.filter((s) => s !== own && s.u0 >= hi).map((s) => s.u0));
  left = Math.max(left, uL);
  right = Math.min(right, uR);
  // Only a neighbour or side road near the pin bounds the plot; across open land, the drawing's frontage.
  const reach = 2.5 * w0;
  if (pu - left > reach) left = -Infinity;
  if (right - pu > reach) right = Infinity;
  let a: number;
  let b: number;
  let widthNote: string;
  const what = (_road: boolean, bld: number, l: number) => (Number.isFinite(bld) && bld === l ? 'the neighbouring building' : 'the side road');
  if (Number.isFinite(left) && Number.isFinite(right)) {
    const gap = right - left;
    const k = Math.max(1, Math.round(gap / w0));
    const slot = gap / k;
    const i = Math.min(k - 1, Math.max(0, Math.floor((pu - left) / slot)));
    [a, b] = [left + i * slot, left + (i + 1) * slot];
    widthNote = `${k > 1 ? `one of ${k} plots in the ${gap.toFixed(1)} m` : 'the land'} between ${what(roadL, uL, left)} and ${what(roadR, uR, right)}`;
  } else if (Number.isFinite(left)) {
    const i = Math.max(0, Math.floor((pu - left) / w0));
    [a, b] = [left + i * w0, left + (i + 1) * w0];
    widthNote = `the drawing's frontage from ${what(roadL, uL, left)}`;
  } else if (Number.isFinite(right)) {
    const i = Math.max(0, Math.floor((right - pu) / w0));
    [a, b] = [right - (i + 1) * w0, right - i * w0];
    widthNote = `the drawing's frontage from ${what(roadR, uR, right)}`;
  } else {
    [a, b] = [pu - w0 / 2, pu + w0 / 2];
    widthNote = "the drawing's frontage, centred on the pin";
  }
  // The building at the pin stays whole inside its plot.
  if (own) {
    a = Math.max(Number.isFinite(left) ? left : -Infinity, Math.min(a, own.u0 - 0.3));
    b = Math.min(Number.isFinite(right) ? right : Infinity, Math.max(b, own.u1 + 0.3));
    if (own.v1 > v0 + depth && own.v1 - v0 < 1.6 * depth) depth = own.v1 - v0 + 0.3;
  }
  const at = (u: number, v: number) => fromEnu(o, { x: foot.x + t.x * u + n.x * v, y: foot.y + t.y * u + n.y * v });
  const plot = [at(a, v0), at(b, v0), at(b, v0 + depth), at(a, v0 + depth)];
  const road = front.s.name ?? 'the road';
  return {
    plot,
    note: `Plot estimated ${(b - a).toFixed(1)} × ${depth.toFixed(1)} m facing ${road}: ${widthNote}, ${depthNote}.`,
    auto: true,
  };
}

/** The Kaaba, Makkah (WGS84). */
const KAABA = { lat: 21.422487, lng: 39.826206 };
/**
 * Qibla: initial great-circle bearing from the site to the Kaaba, degrees clockwise from true
 * north. Maldivian sets print it on the north point ("GIBLA BEARING 301.011").
 */
export function qiblaBearing(at: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const f1 = at.lat * rad;
  const f2 = KAABA.lat * rad;
  const dl = (KAABA.lng - at.lng) * rad;
  const y = Math.sin(dl) * Math.cos(f2);
  const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return ((Math.atan2(y, x) / rad) % 360 + 360) % 360;
}

/** Two road names the same but for spelling ("Mudhimbeyya Magu", "Mudhinbeyya Magu"). */
export function sameRoadName(a?: string, b?: string): boolean {
  const k = (s?: string) => (s ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const x = k(a);
  const y = k(b);
  if (x.length < 4 || y.length < 4) return false;
  if (x === y) return true;
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) => [i, ...Array(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) d[0][j] = j;
  for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
  return d[x.length][y.length] <= Math.max(1, Math.floor(Math.min(x.length, y.length) / 7));
}

/**
 * The drawing's own plot placed on the map: turned to the drawing's north, its size as drawn,
 * against the road the site plan names on that side (found on the map by name), centred on the
 * pin along it. With no named road found, the plot is centred on the pin.
 */
export function placeDrawnPlot(site: SiteConfig, geo: SiteGeo): { geo: SiteGeo; note: string } {
  const north = site.drawnNorthDeg ?? geo.northDeg ?? 0;
  const a = (north * Math.PI) / 180;
  const { w, d } = site.plot;
  const o = geo.center;
  const uvOf = (p: LatLng) => rot(enu(o, p), a);
  let box = { u0: -w / 2, u1: w / 2, v0: -d / 2, v1: d / 2 };
  let note = `The drawing's ${w} × ${d} m plot, turned to its north arrow, centred on the pin.`;
  for (const r of site.roads ?? []) {
    if (!r.name) continue;
    const along = r.side === 'N' || r.side === 'S';
    let best: { at: number; half: number; dist: number } | null = null;
    for (const g of geo.roads) {
      if (!sameRoadName(g.name, r.name)) continue;
      const q = g.pts.map(uvOf);
      const half = (g.width ?? r.width ?? KIND_WIDTH[g.kind ?? ''] ?? 6) / 2;
      for (let i = 0; i + 1 < q.length; i++) {
        const [A, B] = [q[i], q[i + 1]];
        // Running along that side of the plot (u for north and south, v for east and west).
        const du = B.x - A.x;
        const dv = B.y - A.y;
        if (along ? Math.abs(dv) > Math.abs(du) : Math.abs(du) > Math.abs(dv)) continue;
        const t = along ? (du ? -A.x / du : 0.5) : dv ? -A.y / dv : 0.5;
        const tc = Math.max(0, Math.min(1, t));
        const at = along ? A.y + dv * tc : A.x + du * tc;
        const off = along ? A.x + du * tc : A.y + dv * tc;
        // On that side of the pin (south of it for a south road), within 60 m.
        const sideOk = r.side === 'S' ? at < 0 : r.side === 'N' ? at > 0 : r.side === 'W' ? at < 0 : at > 0;
        const dist = Math.hypot(at, off);
        if (sideOk && dist < 60 && (!best || dist < best.dist)) best = { at, half, dist };
      }
    }
    if (!best) continue;
    const e = best.at + (r.side === 'S' || r.side === 'W' ? best.half : -best.half);
    if (r.side === 'S') box = { ...box, v0: e, v1: e + d };
    if (r.side === 'N') box = { ...box, v0: e - d, v1: e };
    if (r.side === 'W') box = { ...box, u0: e, u1: e + w };
    if (r.side === 'E') box = { ...box, u0: e - w, u1: e };
    note = `The drawing's ${w} × ${d} m plot, turned to its north arrow, against ${r.name} on the ${r.side} side as the site plan shows; slide it along the road to the right place.`;
    break;
  }
  const toGeo = (u: number, v: number) => fromEnu(o, rot({ x: u, y: v }, -a));
  const plot = [toGeo(box.u0, box.v1), toGeo(box.u1, box.v1), toGeo(box.u1, box.v0), toGeo(box.u0, box.v0)];
  return { geo: { ...geo, northDeg: north, turn: 0, plot, plotSource: 'typed' }, note };
}
