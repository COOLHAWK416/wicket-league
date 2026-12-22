import { all, get, run, tx } from '../db/index.ts';
import { config } from '../config.ts';
import { log, newId } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';
import { sportmonks } from '../providers/sportmonks.ts';
import { ProviderError, type CricketProvider } from '../providers/types.ts';
import { ingest } from './ingest.ts';
import { rebuild } from './leagues.ts';
import { housekeeping } from './market.ts';
import { REAL, type MatchRow } from './seasons.ts';

/** Keeps the real season in step with the chosen provider: fixtures, live polling, back-off, and re-checks for late corrections. */
const PROVIDERS: Record<string, CricketProvider> = { sportmonks }; const provider = PROVIDERS[config.cricket.provider] ?? null;
export const feed = { provider: provider?.name ?? null, state: (provider ? 'starting' : 'off') as 'off' | 'starting' | 'ok' | 'retrying' | 'down', lastOk: null as number | null, error: null as string | null, failures: 0, fixtures: 0, rejected: 0 };
const say = () => publish('ticker', 'feed', { ...feed }); let blockedUntil = 0;
const ok = () => { const was = feed.state; feed.state = 'ok'; feed.lastOk = Date.now(); feed.error = null; feed.failures = 0; if (was !== 'ok') say(); };
function failed(e: any) {
  feed.failures++; feed.error = String(e?.message ?? e).slice(0, 200); feed.state = feed.failures >= 5 ? 'down' : 'retrying'; const back = e instanceof ProviderError && e.retryAfter ? e.retryAfter * 1000 : Math.min(300_000, 5000 * 2 ** Math.min(feed.failures, 6)) * (0.8 + Math.random() * 0.4); blockedUntil = Date.now() + back; log('feed:', feed.error, `retry in ${Math.round(back / 1000)}s`); say();
}
export async function syncFixtures() {
  if (!provider?.fixtures) return; const list = await provider.fixtures(); let moved = false;
  tx(() => { for (const f of list) { const m = get<MatchRow>('SELECT * FROM matches WHERE season_id = ? AND external_id = ?', REAL, f.externalId); if (!m) { run('INSERT INTO matches (id,season_id,external_id,number,stage,home,away,venue,start_at,status,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', newId(), REAL, f.externalId, f.number, f.stage, f.home, f.away, f.venue, f.startAt, f.status === 'completed' ? 'upcoming' : f.status, Date.now()); moved = true; } else if (m.start_at !== f.startAt || m.venue !== f.venue) { run('UPDATE matches SET start_at = ?, venue = ?, updated_at = ? WHERE id = ?', f.startAt, f.venue, Date.now(), m.id); moved = true; } }
    if (list.length) run("UPDATE seasons SET starts_at = ?, ends_at = ?, provider = ? WHERE id = ?", Math.min(...list.map((f) => f.startAt)), Math.max(...list.map((f) => f.startAt)) + 4 * 36e5, provider.name, REAL); });
  feed.fixtures = list.length; if (moved) for (const l of all<{ id: string }>('SELECT id FROM leagues WHERE season_id = ?', REAL)) rebuild(l.id);
}
const recheck = new Map<string, number>(); const RECHECK = [10 * 6e4, 36e5, 6 * 36e5, 24 * 36e5]; const settledAt = new Map<string, { at: number; n: number }>();
export async function poll(matchId: string) {
  const m = get<MatchRow>('SELECT * FROM matches WHERE id = ?', matchId); if (!provider?.snapshot || !m?.external_id) return; const s = await provider.snapshot(m.external_id); const r = ingest(provider, m.id, s.events, { full: true }); feed.rejected += r.rejected; if (s.complete && !settledAt.has(m.id)) settledAt.set(m.id, { at: Date.now(), n: 0 });
}
let busy = false; let nextFixtures = 0;
export async function cycle() {
  if (busy || !provider || Date.now() < blockedUntil) return; busy = true;
  try {
    if (Date.now() >= nextFixtures) { await syncFixtures(); nextFixtures = Date.now() + 6 * 36e5; ok(); } const t = Date.now();
    for (const m of all<MatchRow>("SELECT * FROM matches WHERE season_id = ? AND external_id IS NOT NULL AND start_at < ? AND start_at > ? AND status NOT IN ('completed','abandoned')", REAL, t + 30 * 6e4, t - 3 * 864e5)) { if ((recheck.get(m.id) ?? 0) > t) continue; recheck.set(m.id, t + (m.status === 'live' ? config.cricket.livePollMs : 6e4)); await poll(m.id); ok(); }
    for (const [id, x] of settledAt) if (x.n < RECHECK.length && t > x.at + RECHECK[x.n]) { x.n++; await poll(id); ok(); }
  } catch (e) { failed(e); } finally { busy = false; }
}
/** Trade deadlines, waiver runs and the start of each scoring period, for real-season leagues. */
export const upkeepAll = () => { for (const l of all<{ id: string }>("SELECT l.id FROM leagues l JOIN seasons s ON s.id = l.season_id WHERE l.status = 'active' AND s.kind = 'real'")) try { housekeeping(l.id); } catch (e) { log('housekeeping', l.id, e); } };
export function startFeed() { if (provider) { setInterval(cycle, 2000).unref(); void cycle(); } setInterval(upkeepAll, 30_000).unref(); }
export const nudge = (externalId: string) => { const m = get<{ id: string }>('SELECT id FROM matches WHERE season_id = ? AND external_id = ?', REAL, externalId); if (m) { recheck.delete(m.id); void cycle(); } return !!m; };
