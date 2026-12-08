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
  };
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
