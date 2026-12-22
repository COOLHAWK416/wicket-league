/**
 * How much of Cloudflare's free daily allowance the game uses: rows read and written, and requests, for
 * the things a league does. Runs the built Cloudflare version on this machine (`npm run build:cloud` first).
 * Usage: node scripts/cloud-usage.ts
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 4106; const BASE = `http://localhost:${PORT}`; const store = mkdtempSync(join(tmpdir(), 'wl-usage-'));
const proc = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', String(PORT), '--persist-to', store, '--var', `PUBLIC_URL:${BASE}`, '--var', 'USAGE_REPORT:1', '--show-interactive-dev-session=false'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', NO_COLOR: '1' }, stdio: 'ignore' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
try {
  for (let i = 0; i < 150; i++) { if ((await fetch(`${BASE}/api/health`).catch(() => null))?.ok) break; await sleep(200); }
  const people = new Map<string, string>();
  const call = async (who: string, method: string, path: string, body?: unknown) => { const r = await fetch(`${BASE}/api${path}`, { method, headers: { origin: BASE, ...(people.get(who) ? { cookie: people.get(who)! } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); const c = r.headers.getSetCookie().find((x) => x.startsWith('wl_session=')); if (c) people.set(who, c.split(';')[0]); const d = await r.json().catch(() => null); if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(d)}`); return d; };
  const usage = async () => (await fetch(`${BASE}/api/_usage`)).json() as Promise<{ rowsRead: number; rowsWritten: number; requests: number }>;
  const rows: [string, number, number, number][] = [];
  const measure = async <T>(what: string, f: () => Promise<T>) => { const a = await usage(); const out = await f(); const b = await usage(); rows.push([what, b.rowsRead - a.rowsRead, b.rowsWritten - a.rowsWritten, b.requests - a.requests - 1]); return out; };

  await measure('Sign up and choose a name (one person)', async () => { await call('ana', 'POST', '/auth/register', { email: 'ana@example.test', password: 'x'.repeat(43) }); await call('ana', 'PATCH', '/me', { username: 'ana', onboarded: true }); });
  await call('ben', 'POST', '/auth/register', { email: 'ben@example.test', password: 'y'.repeat(43) }); await call('ben', 'PATCH', '/me', { username: 'ben', onboarded: true });
  const quick = { managers: 8, auction: { bidSeconds: 3, resetSeconds: 2, revealSeconds: 1 } };
  const id = await measure('Create a league, a friend joins, 6 computer managers', async () => { const { id } = await call('ana', 'POST', '/leagues', { name: 'Usage Cup', privacy: 'private', season: 'practice', settings: quick }); const { code } = await call('ana', 'GET', `/leagues/${id}`); await call('ben', 'POST', `/invite/${code}`); await call('ana', 'POST', `/leagues/${id}/bots`); return id as string; });
  // Everyone is on autopilot, so the auction runs itself at full speed with 3-second bidding.
  for (const w of ['ana', 'ben']) await call(w, 'PUT', `/leagues/${id}/auction/auto`, { prefs: { autopilot: true } });
  const lots = await measure('Live auction for 40 seconds', async () => { await call('ana', 'POST', `/leagues/${id}/auction/control`, { action: 'start' }); await sleep(40_000); const r = await call('ana', 'GET', `/leagues/${id}/auction/results`); return r.lots.length as number; });
  rows.at(-1)![0] += ` (${lots} players sold or passed)`; const last = rows.at(-1)!; const perLot = [last[1], last[2]].map((n) => Math.round(n / Math.max(1, lots)));
  await measure('Finish the rest of the auction at once', () => call('ana', 'POST', `/leagues/${id}/auction/control`, { action: 'finish' }));
  await measure('Play one practice match to the end', () => call('ana', 'POST', `/leagues/${id}/practice`, { action: 'finish_match' }));
  await measure('Play a round of practice matches', () => call('ana', 'POST', `/leagues/${id}/practice`, { action: 'finish_round' }));
  const watch = await measure('Watch practice matches ball by ball for 15 seconds', async () => { const balls = async () => ((await (await fetch(`${BASE}/api/_usage/balls`)).json()) as { balls: number }).balls; const b = await balls(); await call('ana', 'POST', `/leagues/${id}/practice`, { action: 'auto', ballMs: 150 }); await sleep(15_000); await call('ana', 'POST', `/leagues/${id}/practice`, { action: 'pause' }); const n = await balls(); return n - b; });
  rows.at(-1)![0] += ` (${watch} balls)`; const perBall = Math.round(rows.at(-1)![2] / Math.max(1, watch));
  const l = await call('ben', 'GET', `/leagues/${id}`); const m = l.recent[0]?.id;
  await measure('League home page', () => call('ben', 'GET', `/leagues/${id}`));
  await measure('Players page', () => call('ben', 'GET', `/players?league=${id}`));
  await measure('A team page', () => call('ben', 'GET', `/leagues/${id}/teams/${l.myTeamId}`));
  await measure('A finished match, ball by ball', () => call('ben', 'GET', `/matches/${m}?league=${id}`));
  await measure('Trades and waivers page', () => call('ben', 'GET', `/leagues/${id}/moves`));
  await measure('Auction results', () => call('ben', 'GET', `/leagues/${id}/auction/results`));
  // A real-season league: its background work runs every minute once its auction is done.
  const real = (await call('ana', 'POST', '/leagues', { name: 'Real Cup', privacy: 'private', season: 'real', settings: { managers: 8 } })).id; await call('ana', 'POST', `/leagues/${real}/bots`); await call('ana', 'POST', `/leagues/${real}/auction/control`, { action: 'start' }); await call('ana', 'POST', `/leagues/${real}/auction/control`, { action: 'finish' });
  await measure('Background work, one run (every minute while a real-season league is active)', () => fetch(`${BASE}/api/_usage/upkeep`, { method: 'POST' }).then((r) => r.json()));

  const pad = (s: string | number, n: number) => String(s).padStart(n);
  console.log(`\n${'What'.padEnd(80)}${pad('rows read', 11)}${pad('written', 9)}${pad('requests', 10)}`);
  for (const [w, r, wr, q] of rows) console.log(`${w.padEnd(80)}${pad(r, 11)}${pad(wr, 9)}${pad(q, 10)}`);
  console.log(`\nPer auction lot: about ${perLot[0]} rows read and ${perLot[1]} written. Per ball watched live: about ${perBall} written.`);
} finally { proc.kill('SIGINT'); await sleep(1500); if (proc.exitCode === null) proc.kill('SIGKILL'); rmSync(store, { recursive: true, force: true }); }
