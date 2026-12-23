import test, { after } from 'node:test'; import assert from 'node:assert/strict'; import { fileURLToPath } from 'node:url';
import { createServer } from 'vite'; import { createElement as h } from 'react'; import { renderToStaticMarkup } from 'react-dom/server';

// Draws pieces of the site without a browser, to catch a screen that breaks on data it did not expect.
const web = fileURLToPath(new URL('../web', import.meta.url)); const vite = await createServer({ root: web, configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)), server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } } as any); after(() => vite.close());

// The few browser things these files touch while loading. The socket never connects.
const none = () => {}; const G = globalThis as any; Object.assign(G, { window: G, location: new URL('http://localhost/'), addEventListener: none, removeEventListener: none, document: { addEventListener: none, removeEventListener: none, documentElement: {}, hidden: false }, matchMedia: () => ({ matches: false, addEventListener: none }), WebSocket: class { send() {} close() {} } });

test('every kind of league event can be shown', async () => {
  const { Story } = await vite.ssrLoadModule('/src/parts/game.tsx'); const teams = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }]; const show = (type: string, data: object = {}, teamId: string | null = null) => renderToStaticMarkup(h(Story, { a: { type, data, teamId }, teams }));
  for (const type of ['created', 'settings', 'auction_start', 'auction_end', 'joined', 'champion']) assert.ok(show(type, {}, 'a').length > 5, type);
  assert.match(show('reauction', { round: 2, count: 7 }), /7 unsold/); assert.match(show('sold', { playerId: 'virat-kohli', price: 100, value: 80 }, 'a'), /Alpha.*bought/); assert.match(show('period_start', { period: 'Week 1' }), /Week 1 started/);
  assert.match(show('result', { period: 'Week 1', home: 'a', away: 'b', a: 120, b: 90 }, 'a'), /Alpha.*beat.*Beta/); assert.match(show('result', { home: 'a', away: 'b', a: 90, b: 90 }), /tied/); assert.match(show('result_changed', { period: 'Week 1' }, 'a'), /Week 1/); assert.ok(show('playoffs', { stage: 'Semi-finals', pairs: [] }));
  assert.ok(show('trade', { to: 'b', give: ['virat-kohli'], get: ['rohit-sharma'] }, 'a')); assert.ok(show('add', { playerId: 'virat-kohli', drop: null, bid: 0 }, 'a')); assert.ok(show('drop', { playerId: 'virat-kohli' }, 'a'));
});
test('a player the feed names but we do not list is shown by name', async () => {
  const { P, stranger } = await vite.ssrLoadModule('/src/api.ts'); assert.equal(P('?Someone New').name, 'Someone New'); assert.equal(stranger('virat-kohli'), false); for (const none of [undefined, null]) { assert.equal(stranger(none), false); assert.doesNotThrow(() => P(none)); }
});
