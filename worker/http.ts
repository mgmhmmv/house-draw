export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  ANTHROPIC_API_KEY?: string;
  /** Encrypts merchants' IslePOS keys at rest. */
  ISLEPOS_KEY_SECRET?: string;
  /** Google OAuth client (Web application) for sign-in. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Comma-separated emails allowed to sign in. Nobody else can, and there is no sign-up. */
  ALLOWED_EMAILS?: string;
  /** Public origin, if it differs from the request URL (behind a proxy). */
  APP_ORIGIN?: string;
  /** Development only (.dev.vars): sign in as this allowed email on localhost without Google. */
  LOCAL_LOGIN_EMAIL?: string;
  /** Google Maps JavaScript API browser key (referrer-restricted), for the site map picker. */
  GOOGLE_MAPS_KEY?: string;
}

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(data), { ...init, headers });
}

export async function readJson<T>(req: Request, maxBytes = 512 * 1024): Promise<T> {
  const len = Number(req.headers.get('content-length') || 0);
  if (len > maxBytes) throw new HttpError(413, 'payload_too_large');
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'payload_too_large');
  try {
    return JSON.parse(text || '{}') as T;
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

export const now = () => Date.now();
export const newId = () => crypto.randomUUID();

export function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** This site's origin for links handed to other apps: always https outside local development. */
export function publicOrigin(req: Request): string {
  const u = new URL(req.url);
  return /^(localhost|127\.0\.0\.1)$/.test(u.hostname) ? u.origin : `https://${u.host}`;
}
