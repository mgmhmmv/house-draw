import { Env, HttpError, json } from './http';

/** The Google Maps browser key (restricted to this site's addresses), for the site map picker. */
export function handleMaps(env: Env, req: Request): Response {
  if (req.method !== 'GET') throw new HttpError(405, 'method_not_allowed');
  return json({ ok: true, key: env.GOOGLE_MAPS_KEY ?? null }, { headers: { 'cache-control': 'private, max-age=300' } });
}
