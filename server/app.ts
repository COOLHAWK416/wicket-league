import Fastify from 'fastify';
import cookies from '@fastify/cookie';
import limit from '@fastify/rate-limit';
import { AppError, log } from './lib/util.ts';
import { config, secure } from './config.ts';
import { routes } from './http/routes.ts';

export async function buildApp() {
  const app = Fastify({ trustProxy: !!process.env.TRUST_PROXY, bodyLimit: 400_000 });
  await app.register(cookies); await app.register(limit, { global: true, max: config.test ? 100_000 : 600, timeWindow: '1 minute', allowList: config.test ? () => true : undefined, errorResponseBuilder: () => new AppError(429, 'Too many requests. Wait a moment and try again.', 'slow_down') });
  const hosts = new Set([new URL(config.publicUrl).host, `localhost:${config.port}`, `127.0.0.1:${config.port}`]);
  app.addHook('onRequest', async (r, res) => {
    // Cookies are SameSite=Lax; checking Origin as well closes the remaining cross-site write paths.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method) && !r.url.startsWith('/api/webhooks/') && r.headers.origin) { let h = ''; try { h = new URL(r.headers.origin).host; } catch { /* refused below */ } if (!hosts.has(h)) throw new AppError(403, 'Cross-site request refused.', 'origin'); }
    res.header('x-content-type-options', 'nosniff').header('referrer-policy', 'strict-origin-when-cross-origin').header('x-frame-options', 'SAMEORIGIN'); if (secure) res.header('strict-transport-security', 'max-age=31536000'); if (!config.dev) res.header('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'self'; base-uri 'self'; form-action 'self' https://accounts.google.com"); if (r.url.startsWith('/api/')) res.header('cache-control', 'no-store');
  });
  app.setErrorHandler((e: any, r, res) => { const known = e instanceof AppError; const status = known ? e.status : (e.statusCode ?? 500); if (status >= 500) log('error', r.method, r.url, e); res.status(status).send({ error: { code: known ? e.code : 'error', message: status >= 500 ? 'Something went wrong on our side. Try again.' : e.message } }); });
  routes(app); return app;
}
