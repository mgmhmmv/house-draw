import { Env, HttpError, json } from './http';

/** The Google Maps browser key (restricted to this site's addresses), for the site map picker. */
export function handleMaps(env: Env, req: Request): Response {
  if (req.method !== 'GET') throw new HttpError(405, 'method_not_allowed');
  return json({ ok: true, key: env.GOOGLE_MAPS_KEY ?? null }, { headers: { 'cache-control': 'private, max-age=300' } });
}

/**
 * Island packs: every Maldivian island's shoreline, roads and buildings (OpenStreetMap plus
 * Google's and Microsoft's machine-detected building outlines, through Overture Maps), built by
 * scripts/island_packs.py into one file in R2 with an index of byte ranges.
 */
interface IslandIndex {
  release: string;
  packs: string;
  islands: { name?: string; b: [number, number, number, number]; o: number; n: number }[];
}
let index: { at: number; v: IslandIndex } | null = null;

async function islandIndex(env: Env): Promise<IslandIndex | null> {
  if (index && Date.now() - index.at < 10 * 60_000) return index.v;
  const o = await env.FILES.get('islands/index.json');
  if (!o) return null;
  index = { at: Date.now(), v: (await o.json()) as IslandIndex };
  return index.v;
}

/** GET /api/islands/at?lat=&lng= → the pack of the island at the point (the smallest that holds it). */
export async function handleIslands(env: Env, req: Request): Promise<Response> {
  if (req.method !== 'GET') throw new HttpError(405, 'method_not_allowed');
  const url = new URL(req.url);
  const lat = Number(url.searchParams.get('lat'));
  const lng = Number(url.searchParams.get('lng'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new HttpError(400, 'bad_point');
  const ix = await islandIndex(env);
  if (!ix) return json({ ok: false, error: 'no_island_data' }, { status: 404 });
  const pad = 0.0005; // about 55 m: a plot on the shore or a reclaimed edge
  const hit = ix.islands
    .filter((i) => lng >= i.b[0] - pad && lng <= i.b[2] + pad && lat >= i.b[1] - pad && lat <= i.b[3] + pad)
    .sort((a, b) => (a.b[2] - a.b[0]) * (a.b[3] - a.b[1]) - (b.b[2] - b.b[0]) * (b.b[3] - b.b[1]))[0];
  if (!hit) return json({ ok: false, error: 'no_island_here' }, { status: 404 });
  const o = await env.FILES.get(ix.packs, { range: { offset: hit.o, length: hit.n } });
  if (!o) return json({ ok: false, error: 'no_island_data' }, { status: 404 });
  return new Response(o.body, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=86400', 'x-island-release': ix.release },
  });
}
