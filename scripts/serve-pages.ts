import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
/** Serves dist-pages the way GitHub Pages does: under the repository's path, 404.html for anything unknown, and no special headers. */
const root = fileURLToPath(new URL('../dist-pages', import.meta.url)); const base = process.env.PAGES_BASE ?? '/wicket-league/'; const port = Number(process.env.PORT ?? 4102);
const TYPE: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
createServer(async (r, res) => {
  const path = decodeURIComponent(new URL(r.url!, 'http://x').pathname); if (!path.startsWith(base)) { res.writeHead(404).end('Outside the site'); return; }
  const file = normalize(join(root, path.slice(base.length) || 'index.html')); let status = 200, name = file, data = file.startsWith(root) ? await readFile(file).catch(() => null) : null;
  if (!data) { status = 404; name = '404.html'; data = await readFile(join(root, name)); }
  res.writeHead(status, { 'content-type': TYPE[extname(name)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' }).end(data);
}).listen(port, '127.0.0.1', () => console.log(`Preview site on http://localhost:${port}${base}`));
