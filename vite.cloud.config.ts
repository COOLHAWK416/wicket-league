import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { HEADERS } from './cloud/headers.ts';

/**
 * Builds the Cloudflare version: the game server as a Worker (dist-cloud/worker) next to the web app
 * from `npm run build` (dist-cloud/site). Like the Pages preview, it swaps a few files for Cloudflare's own.
 */
const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const SWAP: Record<string, string> = { [at('./server/config.ts')]: at('./cloud/config.ts') };
const NODE: Record<string, string> = { sqlite: at('./cloud/sqlite.ts'), fs: at('./web/solo/node/misc.ts'), path: at('./web/solo/node/misc.ts') };
const swap = (): Plugin => ({ name: 'cloud-swaps', enforce: 'pre', async resolveId(id, from, o) {
  if (id.startsWith('node:') && NODE[id.slice(5)] && from && !from.includes('node_modules')) return NODE[id.slice(5)];
  if (!id.startsWith('.') || !from) return null; const r = await this.resolve(id, from, { ...o, skipSelf: true }); return (r && SWAP[r.id]) ?? null;
} });
/** Cloudflare serves the pages itself, with the same safety headers the Node server sends. */
const site = (): Plugin => ({ name: 'cloud-site', closeBundle() {
  const out = at('./dist-cloud/site'); if (!existsSync(at('./dist/index.html'))) throw new Error('Run "npm run build" first.');
  rmSync(out, { recursive: true, force: true }); cpSync(at('./dist'), out, { recursive: true });
  writeFileSync(`${out}/_headers`, `/*\n${Object.entries(HEADERS).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n/assets/*\n  cache-control: public, max-age=31536000, immutable\n`);
} });
export default defineConfig({
  plugins: [swap(), site()], publicDir: false,
  ssr: { noExternal: true, target: 'webworker' },
  build: { ssr: at('./cloud/worker.ts'), outDir: at('./dist-cloud/worker'), emptyOutDir: true, target: 'es2024', minify: true,
    rollupOptions: { external: (id) => id.startsWith('cloudflare:') || (id.startsWith('node:') && !NODE[id.slice(5)]), output: { format: 'es', entryFileNames: 'index.js', chunkFileNames: '[name]-[hash].js' } } },
});
