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
}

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
    const q = `[out:json][timeout:25];(way(around:${radius},${at.lat},${at.lng})[highway];way(around:${radius},${at.lat},${at.lng})[building];way(around:40,${at.lat},${at.lng})[landuse];way(around:40,${at.lat},${at.lng})[barrier~"^(wall|fence)$"];way(around:40,${at.lat},${at.lng})[place=plot];);out tags geom;`;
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

export async function fetchOsm(at: LatLng, radius = 130): Promise<OsmResult> {
  const ways = await fetchWays(at, radius);
  const roads: SiteGeo['roads'] = [];
  const buildings: SiteGeo['buildings'] = [];
  const plots: LatLng[][] = [];
  for (const { id, tags: t, pts } of ways) {
    if (t.highway) {
      const lanes = num(t.lanes);
      const latin = (v?: string) => (v && /[A-Za-z]/.test(v) ? v : undefined);
      roads.push({ id: `osm${id}`, pts, width: num(t.width) ?? (lanes ? lanes * 3 : undefined), name: t['name:en'] || latin(t.name) || latin(t['name:dv-Latn']) || undefined, kind: t.highway, source: 'osm' });
    } else if (t.building) {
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
  return { roads, buildings, plot };
}
