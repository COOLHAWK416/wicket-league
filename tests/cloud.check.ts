/**
 * The Cloudflare version, run in Cloudflare's own runtime on this machine (`npm run test:cloud` builds it first).
 * Two people sign up, share a league, watch the same auction live, and find everything still there after a restart.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { stretch } from '../web/src/stretch.ts';

const PORT = 4105; const BASE = `http://localhost:${PORT}`; const store = mkdtempSync(join(tmpdir(), 'wl-cloud-')); let proc: ChildProcess | null = null; let logs = '';
async function up() {
  proc = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', String(PORT), '--persist-to', store, '--var', `PUBLIC_URL:${BASE}`, '--var', 'USAGE_REPORT:1', '--show-interactive-dev-session=false'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.on('error', (e) => (logs += String(e))); proc.stdout!.on('data', (d) => (logs += d)); proc.stderr!.on('data', (d) => (logs += d));
  for (let i = 0; i < 150; i++) { const r = await fetch(`${BASE}/api/health`).catch(() => null); if (r?.ok) return; await new Promise((r) => setTimeout(r, 200)); }
  throw new Error(`The local Cloudflare server did not start:\n${logs.slice(-2000)}`);
}
async function down() { const p = proc; proc = null; if (!p || p.exitCode !== null) return; const gone = new Promise((r) => p.once('exit', r)); p.kill('SIGINT'); await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]); if (p.exitCode === null) p.kill('SIGKILL'); }
before(up); after(async () => { await down(); rmSync(store, { recursive: true, force: true }); });

function person(name: string) {
  let jar = '';
  const call = async (method: string, path: string, body?: unknown, origin = BASE) => {
    const r = await fetch(`${BASE}/api${path}`, { method, headers: { origin, ...(jar ? { cookie: jar } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const c = r.headers.getSetCookie().find((x) => x.startsWith('wl_session=')); if (c) jar = c.split(';')[0];
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  const email = `${name}@example.test`;
  return { name, email, call, get jar() { return jar; },
    async join() { const r = await call('POST', '/auth/register', { email, password: await stretch(email, `${name} plays cricket`) }); assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal((await call('PATCH', '/me', { username: name, onboarded: true })).status, 200); return r.data.user.id as string; },
    socket(origin = BASE) {
      const got: any[] = []; const ws = new WebSocket(`ws://localhost:${PORT}/ws`, { headers: { origin, cookie: jar } }); ws.on('message', (m) => got.push(JSON.parse(String(m))));
      const opened = new Promise<void>((ok, no) => { ws.once('open', () => ok()); ws.once('unexpected-response', (_q, res) => no(new Error(`refused ${res.statusCode}`))); ws.once('error', no); });
      const wait = async (f: (m: any) => boolean, ms = 4000) => { for (let t = 0; t < ms; t += 25) { const m = got.find(f); if (m) return m; await new Promise((r) => setTimeout(r, 25)); } throw new Error(`no message matched in ${ms} ms; got ${JSON.stringify(got.slice(-5)).slice(0, 600)}`); };
      return { ws, got, opened, wait, sub: (topic: string) => ws.send(JSON.stringify({ t: 'sub', topic })) };
    } };
}
const usage = async () => (await fetch(`${BASE}/api/_usage`)).json() as Promise<{ rowsRead: number; rowsWritten: number; requests: number }>;

const ana = person('ana'), ben = person('ben'); let leagueId = ''; let ids: string[] = [];

test('the site and its settings are served the Cloudflare way', async () => {
  const page = await fetch(`${BASE}/league/x/standings`); assert.equal(page.status, 200); assert.match(await page.text(), /<div id="root">/, 'links into the app open the app');
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  const cfg = await (await fetch(`${BASE}/api/config`)).json(); assert.equal(cfg.passwords, 'browser', 'the browser does the slow part of password checks');
  assert.equal((await fetch(`${BASE}/api/nothing-here`)).status, 404);
});

test('two people sign up, share a league and see the same auction live', async () => {
  ids = [await ana.join(), await ben.join()];
  const made = await ana.call('POST', '/leagues', { name: 'Cloud Cup', privacy: 'private', season: 'practice', settings: { managers: 4, auction: { bidSeconds: 20, revealSeconds: 1 } } }); assert.equal(made.status, 200, JSON.stringify(made.data)); leagueId = made.data.id;
  const { code } = (await ana.call('GET', `/leagues/${leagueId}`)).data; assert.equal((await ben.call('POST', `/invite/${code}`)).status, 200);
  assert.equal((await ana.call('POST', `/leagues/${leagueId}/bots`)).status, 200);
  const a = ana.socket(), b = ben.socket(); await Promise.all([a.opened, b.opened]);
  for (const s of [a, b]) { s.sub(`auction:${leagueId}`); s.sub(`league:${leagueId}`); }
  await b.wait((m) => m.t === 'msg' && m.type === 'presence' && m.data.online.length === 2);
  assert.equal((await ana.call('POST', `/leagues/${leagueId}/auction/control`, { action: 'start' })).status, 200);
  await Promise.all([a, b].map((s) => s.wait((m) => m.type === 'started')));
  // Computer managers bid too, so try again at the new price if one gets in first.
  let won = false; const team = (await ben.call('GET', `/leagues/${leagueId}`)).data.myTeamId;
  for (let i = 0; i < 6 && !won; i++) { const st = (await ben.call('GET', `/leagues/${leagueId}/auction`)).data.state; if (!st.lot) { await new Promise((r) => setTimeout(r, 300)); continue; } const r = await ben.call('POST', `/leagues/${leagueId}/auction/bid`, { lotId: st.lot.id, amount: st.minNext }); won = r.status === 200; }
  assert.ok(won, 'a bid went through'); const seen = await a.wait((m) => m.t === 'msg' && m.data?.lot?.leader === team); assert.ok(seen, 'the other screen saw it at once');
  assert.equal((await ben.call('POST', `/leagues/${leagueId}/chat`, { text: 'Too rich for me' })).status, 200); await a.wait((m) => m.type === 'chat' && m.data.text === 'Too rich for me');
  a.ws.close(); b.ws.close();
});

test('other sites cannot act for a signed-in player', async () => {
  const r = await ana.call('POST', `/leagues/${leagueId}/chat`, { text: 'from elsewhere' }, 'https://evil.example'); assert.equal(r.status, 403); assert.equal(r.data.error.code, 'origin');
  await assert.rejects(ana.socket('https://evil.example').opened, /refused 403/);
  assert.equal((await person('nobody').call('GET', `/leagues/${leagueId}`)).status, 401);
});

test('the auction finishes, a match is played, and wrong passwords are refused', async () => {
  assert.equal((await ana.call('POST', `/leagues/${leagueId}/auction/control`, { action: 'finish' })).status, 200);
  const l = (await ana.call('GET', `/leagues/${leagueId}`)).data; assert.equal(l.status, 'active');
  assert.equal((await ana.call('POST', `/leagues/${leagueId}/practice`, { action: 'finish_match' })).status, 200);
  const after1 = (await ana.call('GET', `/leagues/${leagueId}`)).data; assert.ok(after1.recent.length >= 1, 'a match was completed');
  assert.equal((await person('ana').call('POST', '/auth/login', { email: ana.email, password: await stretch(ana.email, 'not my password') })).status, 401);
});

test('practice matches rest for the day before the free allowance runs out', async () => {
  assert.equal((await ana.call('POST', `/leagues/${leagueId}/practice`, { action: 'auto', ballMs: 150 })).status, 200);
  await new Promise((r) => setTimeout(r, 500)); assert.equal((await ana.call('GET', `/leagues/${leagueId}`)).data.practice.mode, 'auto', 'matches are playing on their own');
  const today = await (await fetch(`${BASE}/api/_usage/today`)).json(); assert.ok(today.written > 0, 'writes are counted');
  await fetch(`${BASE}/api/_usage/limit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ practice: today.written }) });
  await new Promise((r) => setTimeout(r, 600)); assert.equal((await ana.call('GET', `/leagues/${leagueId}`)).data.practice.mode, 'idle', 'a season playing on its own stops');
  const r = await ana.call('POST', `/leagues/${leagueId}/practice`, { action: 'finish_match' }); assert.equal(r.status, 429); assert.match(r.data.error.message, /resting until 00:00 UTC/);
  assert.equal((await ana.call('POST', `/leagues/${leagueId}/practice`, { action: 'pause' })).status, 200, 'pausing is always allowed');
  assert.equal((await ana.call('POST', `/leagues/${leagueId}/chat`, { text: 'still here' })).status, 200, 'everything else carries on');
  await fetch(`${BASE}/api/_usage/limit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ practice: 60_000 }) });
});

test('everything is still there after the server restarts', async () => {
  await down(); await up();
  const again = person('ana'); const r = await again.call('POST', '/auth/login', { email: ana.email, password: await stretch(ana.email, 'ana plays cricket') }); assert.equal(r.status, 200, 'the same password still works');
  const l = (await again.call('GET', `/leagues/${leagueId}`)).data; assert.equal(l.name, 'Cloud Cup'); assert.equal(l.status, 'active'); assert.equal(l.teams.length, 4);
  const u = await usage(); assert.ok(u.rowsRead >= 0 && typeof u.rowsWritten === 'number');
});
