import { AppError, log } from '../server/lib/util.ts';
import { config, fixed, secure } from './config.ts';
import { HEADERS } from './headers.ts';

/**
 * Just enough of Fastify for server/http/routes.ts, answering real web requests: path parameters, JSON
 * bodies, cookies, redirects, rate limits, the cross-site check and the same headers and error replies
 * as server/app.ts. There is one game object, so counting requests in memory is enough for the limits.
 */
interface Opts { config?: { rateLimit?: { max: number; timeWindow?: string } } }
interface Route { method: string; path: string; test: RegExp; keys: string[]; limit: number | null; run: (r: any, res: any) => unknown }
const LIMIT = 600; const BODY = 400_000;
/** Browsers ignore the HTTPS-only header on a plain http test address, but it is left out there anyway. */
const BASE = Object.fromEntries(Object.entries(HEADERS).filter(([k]) => secure || k !== 'strict-transport-security'));

export const cookie = (h: string | null, n: string) => { const v = h?.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${n}=`))?.slice(n.length + 1); try { return v === undefined ? undefined : decodeURIComponent(v); } catch { return v; } };
const cookies = (h: string | null) => Object.fromEntries((h ?? '').split(';').map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf('='); const v = x.slice(i + 1); try { return [x.slice(0, i), decodeURIComponent(v)]; } catch { return [x.slice(0, i), v]; } }));
interface CookieOpts { path?: string; httpOnly?: boolean; sameSite?: 'lax' | 'strict' | 'none'; secure?: boolean; maxAge?: number }
const serialize = (k: string, v: string, o: CookieOpts) => [`${k}=${encodeURIComponent(v)}`, o.maxAge !== undefined && `Max-Age=${o.maxAge}`, o.maxAge === 0 && 'Expires=Thu, 01 Jan 1970 00:00:00 GMT', `Path=${o.path ?? '/'}`, o.httpOnly && 'HttpOnly', (o.secure || k.startsWith('__Host-')) && 'Secure', o.sameSite && `SameSite=${o.sameSite[0].toUpperCase()}${o.sameSite.slice(1)}`].filter(Boolean).join('; ');

/** The page and its requests must come from this site: the address it was reached at, or PUBLIC_URL. */
export function sameSite(req: Request) {
  const o = req.headers.get('origin'); if (!o) return null; let h = ''; try { h = new URL(o).host; } catch { return false; }
  return h === new URL(req.url).host || (fixed && h === new URL(config.publicUrl).host);
}

export function router() {
  const list: Route[] = []; const hits = new Map<string, number>(); let window = 0;
  const add = (method: string) => (path: string, a: Opts | Route['run'], b?: Route['run']) => {
    const keys: string[] = []; const opts = (b ? a : {}) as Opts;
    list.push({ method, path, keys, limit: opts.config?.rateLimit?.max ?? null, run: (b ?? a) as Route['run'], test: new RegExp(`^${path.replace(/:(\w+)/g, (_m, k) => { keys.push(k); return '([^/]+)'; })}$`) });
  };
  const app = { get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE') };
  /** Counts in fixed one-minute windows, per visitor and per route. True when over. */
  const over = (key: string, max: number) => { const now = Math.floor(Date.now() / 60_000); if (now !== window) { window = now; hits.clear(); } const n = (hits.get(key) ?? 0) + 1; hits.set(key, n); return n > max; };

  async function handle(req: Request): Promise<Response> {
    const u = new URL(req.url); const method = req.method === 'HEAD' ? 'GET' : req.method; const ip = req.headers.get('cf-connecting-ip') ?? 'local';
    if (!fixed) config.publicUrl = u.origin;
    let status = 200; let sent: { v: unknown } | null = null; let to: string | null = null; const head = new Headers({ ...BASE, 'cache-control': 'no-store' }); const set: string[] = [];
    const res = {
      status: (n: number) => ((status = n), res), header: (k: string, v: string) => (head.set(k, v), res), send: (v: unknown) => ((sent = { v }), res), redirect: (url: string) => ((to = url), res),
      setCookie: (k: string, v: string, o: CookieOpts = {}) => (set.push(serialize(k, v, o)), res), clearCookie: (k: string, o: CookieOpts = {}) => (set.push(serialize(k, '', { ...o, maxAge: 0 })), res),
    };
    let body: string;
    try {
      if (over(`*|${ip}`, LIMIT)) throw new AppError(429, 'Too many requests. Wait a moment and try again.', 'slow_down');
      if (!['GET', 'OPTIONS'].includes(method) && !u.pathname.startsWith('/api/webhooks/') && sameSite(req) === false) throw new AppError(403, 'Cross-site request refused.', 'origin');
      const route = list.find((x) => x.method === method && x.test.test(u.pathname)); if (!route) throw new AppError(404, 'Not found.', 'missing');
      if (route.limit !== null && over(`${route.method} ${route.path}|${ip}`, route.limit)) throw new AppError(429, 'Too many requests. Wait a moment and try again.', 'slow_down');
      const text = method === 'GET' ? '' : await req.text(); if (text.length > BODY) throw new AppError(413, 'That is too much to send at once.', 'too_large');
      let data: unknown; if (text) { if (!req.headers.get('content-type')?.includes('application/json')) throw new AppError(415, 'Send the request as JSON.', 'media_type'); try { data = JSON.parse(text); } catch { throw new AppError(400, 'The request was not valid JSON.', 'bad_json'); } }
      const m = route.test.exec(u.pathname)!;
      const out = await route.run({ method, url: u.pathname + u.search, body: data, params: Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])), query: Object.fromEntries(u.searchParams), cookies: cookies(req.headers.get('cookie')), headers: Object.fromEntries(req.headers), ip }, res);
      const v = sent ? (sent as { v: unknown }).v : out; body = v === undefined || v === res ? '' : JSON.stringify(v);
    } catch (e: any) {
      const known = e instanceof AppError; status = known ? e.status : (e?.statusCode ?? 500); if (status >= 500) log('error', req.method, u.pathname, e);
      body = JSON.stringify({ error: { code: known ? e.code : 'error', message: status >= 500 ? 'Something went wrong on our side. Try again.' : e.message } }); sent = null; to = null;
    }
    for (const c of set) head.append('set-cookie', c);
    if (to) { head.set('location', to); return new Response(null, { status: 302, headers: head }); }
    if (body) head.set('content-type', 'application/json; charset=utf-8');
    return new Response(req.method === 'HEAD' ? null : body || null, { status, headers: head });
  }
  return { app, handle };
}
