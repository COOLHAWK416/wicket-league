import { existsSync } from 'node:fs';
import { join } from 'node:path';
import statics from '@fastify/static';
import { buildApp } from './app.ts';
import { config, ROOT } from './config.ts';
import { log } from './lib/util.ts';
import { sockets } from './http/ws.ts';
import { recoverAuctions } from './modules/auction.ts';
import { startFeed } from './modules/feed.ts';
import { resumePractice } from './modules/practice.ts';
import { sql } from './db/index.ts';

const app = await buildApp(); const dist = join(ROOT, 'dist');
if (config.dev) {
  const { createServer } = await import('vite'); const vite = await createServer({ root: join(ROOT, 'web'), configFile: join(ROOT, 'vite.config.ts'), server: { middlewareMode: true, hmr: { port: config.port + 1000 } }, appType: 'spa' });
  app.setNotFoundHandler((r, res) => { if (r.url.startsWith('/api/')) return res.status(404).send({ error: { code: 'missing', message: 'Not found.' } }); res.hijack(); vite.middlewares(r.raw, res.raw); });
} else {
  if (!existsSync(join(dist, 'index.html'))) { console.error('No build found. Run "npm run build" first, or "npm run dev" for development.'); process.exit(1); }
  await app.register(statics, { root: dist, index: false, setHeaders: (res, path) => { res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'); } }); app.get('/', (_r, res) => res.sendFile('index.html'));
  app.setNotFoundHandler((r, res) => (r.url.startsWith('/api/') || r.url.startsWith('/assets/') || r.method !== 'GET' ? res.status(404).send({ error: { code: 'missing', message: 'Not found.' } }) : res.sendFile('index.html')));
}
recoverAuctions(); await app.listen({ port: config.port, host: config.host }); const ws = sockets(app.server); startFeed(); resumePractice(); log(`Wicket League on ${config.publicUrl} ${config.dev ? '(development)' : ''} · match data: ${config.cricket.provider}`);
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, async () => { ws.close(); await app.close().catch(() => {}); sql.close(); process.exit(0); });
