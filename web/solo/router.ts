import { AppError, log } from '../../server/lib/util.ts';

/** Just enough of Fastify for server/http/routes.ts: path parameters, query, cookies and the same error replies. */
interface Route { method: string; test: RegExp; keys: string[]; run: (r: any, res: any) => unknown }
export function router() {
  const list: Route[] = []; const cookies: Record<string, string> = {}; let changed = () => {};
  const add = (method: string) => (path: string, a: any, b?: any) => { const keys: string[] = []; list.push({ method, keys, run: b ?? a, test: new RegExp(`^${path.replace(/:(\w+)/g, (_m, k) => { keys.push(k); return '([^/]+)'; })}$`) }); };
  const app = { get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE') };
  async function handle(method: string, url: string, body?: unknown): Promise<{ status: number; body: string }> {
    const u = new URL(url, 'http://x'); let status = 200, sent: { v: unknown } | null = null;
    const res = { status: (n: number) => ((status = n), res), header: () => res, send: (v: unknown) => ((sent = { v }), res), redirect: () => res, setCookie: (k: string, v: string) => { cookies[k] = v; changed(); return res; }, clearCookie: (k: string) => { delete cookies[k]; changed(); return res; } };
    try {
      for (const x of list) {
        const m = x.method === method && x.test.exec(u.pathname); if (!m) continue;
        const out = await x.run({ method, url, body, params: Object.fromEntries(x.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])), query: Object.fromEntries(u.searchParams), cookies, headers: { 'user-agent': navigator.userAgent } }, res);
        const v = sent ? (sent as { v: unknown }).v : out; return { status, body: v === undefined || v === res ? '' : JSON.stringify(v) };
      }
      throw new AppError(404, 'Not found.', 'missing');
    } catch (e: any) {
      const known = e instanceof AppError; if (!known) log('error', method, url, e);
      return { status: known ? e.status : 500, body: JSON.stringify({ error: { code: known ? e.code : 'error', message: known ? e.message : 'Something went wrong. Try again.' } }) };
    }
  }
  return { app, handle, cookies, onCookies: (f: () => void) => { changed = f; } };
}
