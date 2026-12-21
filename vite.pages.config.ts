import { copyFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Builds the GitHub Pages preview: a plain static site in which the game server runs inside the visitor's browser. */
const at = (p: string) => fileURLToPath(new URL(p, import.meta.url)); const out = at('./dist-pages');
const SWAP: Record<string, string> = { [at('./web/src/link.ts')]: at('./web/solo/link.ts'), [at('./server/config.ts')]: at('./web/solo/config.ts') };
const NODE: Record<string, string> = { crypto: 'crypto', events: 'events', sqlite: 'sqlite', fs: 'misc', path: 'misc', util: 'misc' };
// Pages lets browsers keep the page for ten minutes. If an update has replaced the files a kept copy asks for, fetch the page again, once.
const STALE = "addEventListener('error',function(e){if(e.target&&e.target.tagName==='SCRIPT'&&!sessionStorage.getItem('wl_stale')){sessionStorage.setItem('wl_stale','1');location.reload()}},true)";
const swap = (): Plugin => ({ name: 'preview-swaps', enforce: 'pre', async resolveId(id, from, o) {
  if (id.startsWith('node:') && from?.includes('/wicket-league/') && !from.includes('node_modules')) return NODE[id.slice(5)] ? at(`./web/solo/node/${NODE[id.slice(5)]}.ts`) : null;
  if (!id.startsWith('.') || !from) return null; const r = await this.resolve(id, from, { ...o, skipSelf: true }); return (r && SWAP[r.id]) ?? null;
} });
const page = (): Plugin => ({ name: 'preview-page', transformIndexHtml: { order: 'pre', handler: (h) => h.replace('/src/main.tsx', '/solo/main.tsx').replace('<title>', `<meta name="robots" content="noindex" />\n    <script>${STALE}</script>\n    <title>`).replace('<div id="root"></div>', '<div id="root"></div>\n    <noscript>Wicket League is a game that runs in your browser, so it needs JavaScript.</noscript>') },
  // Pages serves 404.html for any address it has no file for, which lets links into the app open directly.
  closeBundle() { copyFileSync(`${out}/index.html`, `${out}/404.html`); writeFileSync(`${out}/.nojekyll`, ''); } });
export default defineConfig({ root: at('./web'), base: process.env.PAGES_BASE ?? '/wicket-league/', plugins: [swap(), page(), react()], worker: { format: 'es', plugins: () => [swap()] }, build: { outDir: out, emptyOutDir: true, target: 'es2022' } });
