/**
 * Roads, buildings and (where mapped) plot outlines round a point, from OpenStreetMap (its API
 * for a small box, the public Overpass API as a fallback). Free and keyless; Maldivian islands are mostly well mapped for
 * buildings and roads, rarely for plots.
 */
import type { LatLng, SiteGeo } from '../../model/types';
import { enu, polygonArea } from '../../model/siteGeo';

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

export interface OsmResult {
  roads: SiteGeo['roads'];
  buildings: SiteGeo['buildings'];
  /** The smallest mapped plot (or walled yard) holding the point, if any. */
  plot: LatLng[] | null;
  /** The island's shoreline, joined into as few lines as it will go. */
  coast: LatLng[][];
}

const same = (a: LatLng, b: LatLng) => a.lat === b.lat && a.lng === b.lng;
/** Join coastline pieces that share ends. */
function join(lines: LatLng[][]): LatLng[][] {
  const out = lines.map((l) => [...l]);
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i++)
      for (let j = 0; j < out.length && !merged; j++) {
        if (i === j) continue;
        const a = out[i];
        const b = out[j];
        if (same(a[a.length - 1], b[0])) out[i] = [...a, ...b.slice(1)];
        else if (same(a[a.length - 1], b[b.length - 1])) out[i] = [...a, ...b.slice(0, -1).reverse()];
        else continue;
        out.splice(j, 1);
        merged = true;
      }
  }
  return out;
}
/** Drop points that bend the line by less than tol metres (Douglas–Peucker). */
function simplify(l: LatLng[], tol: number): LatLng[] {
  if (l.length < 3) return l;
  const o = l[0];
  const q = l.map((p) => enu(o, p));
  const keep = new Uint8Array(l.length);
  keep[0] = keep[l.length - 1] = 1;
  const stack: [number, number][] = [[0, l.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = q[i];
    const b = q[j];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    let best = -1;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const d = L < 1e-9 ? Math.hypot(q[k].x - a.x, q[k].y - a.y) : Math.abs((b.x - a.x) * (a.y - q[k].y) - (a.x - q[k].x) * (b.y - a.y)) / L;
      if (d > best) [best, at] = [d, k];
    }
    if (best > tol) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return l.filter((_, k) => keep[k]);
}
const round7 = (p: LatLng): LatLng => ({ lat: Math.round(p.lat * 1e7) / 1e7, lng: Math.round(p.lng * 1e7) / 1e7 });

const num = (s?: string) => {
  const v = s ? parseFloat(s.replace(',', '.')) : NaN;
  return Number.isFinite(v) && v > 0 ? v : undefined;
};

function inside(p: LatLng, poly: LatLng[]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.lat > p.lat !== b.lat > p.lat && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) c = !c;
  }
  return c;
}

interface El {
  type: 'node' | 'way';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

/** Ways round the point with their geometry: the OpenStreetMap API (small box), else Overpass. */
async function fetchWays(at: LatLng, radius: number): Promise<{ tags: Record<string, string>; pts: LatLng[]; id: number }[]> {
  const dLat = radius / 111320;
  const dLng = radius / (111320 * Math.cos((at.lat * Math.PI) / 180));
  try {
    const bbox = [at.lng - dLng, at.lat - dLat, at.lng + dLng, at.lat + dLat].map((v) => v.toFixed(6)).join(',');
    const r = await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${bbox}`);
    if (!r.ok) throw new Error(`OpenStreetMap ${r.status}`);
    const j = (await r.json()) as { elements: El[] };
    const nodes = new Map<number, LatLng>();
    for (const e of j.elements) if (e.type === 'node' && e.lat !== undefined && e.lon !== undefined) nodes.set(e.id, { lat: e.lat, lng: e.lon });
    return j.elements
      .filter((e) => e.type === 'way' && e.nodes?.length)
      .map((e) => ({ id: e.id, tags: e.tags ?? {}, pts: e.nodes!.map((n) => nodes.get(n)).filter((p): p is LatLng => !!p) }))
      .filter((w) => w.pts.length >= 2);
  } catch (first) {
    const q = `[out:json][timeout:25];(way(around:${radius},${at.lat},${at.lng})[highway];way(around:${radius},${at.lat},${at.lng})[building];way(around:40,${at.lat},${at.lng})[landuse];way(around:40,${at.lat},${at.lng})[barrier~"^(wall|fence)$"];way(around:40,${at.lat},${at.lng})[place=plot];way(around:${radius * 3},${at.lat},${at.lng})[natural=coastline];);out tags geom;`;
    for (const url of OVERPASS) {
      try {
        const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }) });
        if (!r.ok) continue;
        const j = (await r.json()) as { elements: El[] };
        return j.elements.filter((e) => e.type === 'way' && e.geometry?.length).map((e) => ({ id: e.id, tags: e.tags ?? {}, pts: e.geometry!.map((g) => ({ lat: g.lat, lng: g.lon })) }));
      } catch {
        /* next */
      }
    }
    throw first instanceof Error ? first : new Error('OpenStreetMap lookup failed');
  }
}

/** The coastline within 3 km, from Overpass. */
async function fetchCoast(at: LatLng): Promise<LatLng[][]> {
  const q = `[out:json][timeout:20];way(around:3000,${at.lat},${at.lng})[natural=coastline];out geom;`;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }) });
      if (!r.ok) continue;
      const j = (await r.json()) as { elements: El[] };
      return j.elements.filter((e) => e.geometry?.length).map((e) => e.geometry!.map((g) => round7({ lat: g.lat, lng: g.lon })));
    } catch {
      /* next */
    }
  }
  return [];
}

/**
 * Roads within about 400 m (the island's street pattern for the location plan), buildings
 * within 200 m, the shoreline and any plot outline at the point. A crowded box (central Malé)
 * is too big for the API in one go, so it falls back to 130 m.
 */
export async function fetchOsm(at: LatLng, radius = 400): Promise<OsmResult> {
  let ways: Awaited<ReturnType<typeof fetchWays>>;
  try {
    ways = await fetchWays(at, radius);
  } catch {
    ways = await fetchWays(at, 130);
  }
  const roads: SiteGeo['roads'] = [];
  const buildings: SiteGeo['buildings'] = [];
  const plots: LatLng[][] = [];
  const coastline: LatLng[][] = [];
  const near = (pts: LatLng[], m: number) => pts.some((q) => {
    const e = enu(at, q);
    return Math.hypot(e.x, e.y) <= m;
  });
  for (const { id, tags: t, pts: raw } of ways) {
    const pts = raw.map(round7);
    if (t.natural === 'coastline' || ((t.place === 'island' || t.place === 'islet') && pts.length > 3)) {
      coastline.push(pts);
    } else if (t.highway) {
      if (/^(footway|path|steps|corridor|cycleway|bridleway|proposed|construction|platform)$/.test(t.highway)) continue;
      const lanes = num(t.lanes);
      const latin = (v?: string) => (v && /[A-Za-z]/.test(v) ? v : undefined);
      roads.push({ id: `osm${id}`, pts, width: num(t.width) ?? (lanes ? lanes * 3 : undefined), name: t['name:en'] || latin(t.name) || latin(t['name:dv-Latn']) || undefined, kind: t.highway, source: 'osm' });
    } else if (t.building) {
      if (!near(pts, 200)) continue;
      buildings.push({ pts, levels: num(t['building:levels']), height: num(t.height) });
    } else if (t.landuse || t.barrier || t.place === 'plot') {
      const closed = pts.length > 3 && pts[0].lat === pts[pts.length - 1].lat && pts[0].lng === pts[pts.length - 1].lng;
      if (closed) plots.push(pts.slice(0, -1));
    }
  }
  // A plot is a closed outline round the point between 40 and 3,000 m²; failing that, none.
  const area = (p: LatLng[]) => polygonArea(p.map((q) => enu(at, q)));
  const plot =
    plots
      .filter((p) => inside(at, p))
      .map((p) => ({ p, a: area(p) }))
      .filter((x) => x.a >= 40 && x.a <= 3000)
      .sort((x, y) => x.a - y.a)[0]?.p ?? null;
  // Inland on a big island the box may not reach the shore: ask Overpass for it alone.
  if (!coastline.length) coastline.push(...(await fetchCoast(at).catch(() => [])));
  const coast = join(coastline).map((l) => simplify(l, 0.5));
  return { roads, buildings, plot, coast };
}

/** An island pack as the Worker serves it (scripts/island_packs.py). Coordinates are [lng, lat]. */
interface IslandPack {
  name?: string | null;
  release?: string;
  coast: [number, number][][];
  roads: { c: [number, number][]; k?: string; n?: string }[];
  buildings: { c: [number, number][]; h?: number; f?: number; s?: 'osm' | 'google' | 'microsoft' | 'other' }[];
}
export interface IslandResult extends OsmResult {
  island?: string;
  release?: string;
  /** Buildings on the whole island (the geo keeps only those near the plot). */
  allBuildings: SiteGeo['buildings'];
}

const toLL = (c: [number, number][]): LatLng[] => c.map(([lng, lat]) => ({ lat, lng }));

/**
 * The whole island at the point, from the island packs (Overture Maps: OpenStreetMap roads and
 * shoreline, and OpenStreetMap, Google and Microsoft building outlines). Null where no pack
 * covers the point, for the OpenStreetMap lookup to take over.
 */
export async function fetchIsland(at: LatLng): Promise<IslandResult | null> {
  const r = await fetch(`/api/islands/at?lat=${at.lat.toFixed(6)}&lng=${at.lng.toFixed(6)}`);
  if (!r.ok) return null;
  const p = (await r.json()) as IslandPack;
  const roads: SiteGeo['roads'] = p.roads.map((x, i) => ({ id: `isl${i}`, pts: toLL(x.c), kind: x.k, name: x.n, source: 'osm' }));
  const allBuildings: SiteGeo['buildings'] = p.buildings.map((b) => ({ pts: toLL(b.c), levels: b.f, height: b.h, src: b.s }));
  const near = (pts: LatLng[]) => pts.some((q) => {
    const e = enu(at, q);
    return Math.hypot(e.x, e.y) <= 250;
  });
  return { roads, buildings: allBuildings.filter((b) => near(b.pts)), allBuildings, coast: p.coast.map(toLL), plot: null, island: p.name ?? undefined, release: p.release };
}
