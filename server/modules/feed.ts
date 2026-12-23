import { all, get, run, tx } from '../db/index.ts';
import { config } from '../config.ts';
import { J, log, newId } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';
import { cricketdata } from '../providers/cricketdata.ts';
import { sportmonks } from '../providers/sportmonks.ts';
import { ProviderError, type CricketProvider, type Quota } from '../providers/types.ts';
import { ingest, resolver } from './ingest.ts';
import { rebuild } from './leagues.ts';
import { housekeeping } from './market.ts';
import { cheap, dayEnd, left, pace, utcDay } from './pace.ts';
import { players } from './players.ts';
import { REAL, type MatchRow } from './seasons.ts';

/** Keeps the real season in step with the chosen provider: fixtures, live polling, back-off, and re-checks for late corrections. */
const PROVIDERS: Record<string, CricketProvider> = { sportmonks, cricketdata }; let provider: CricketProvider | null = PROVIDERS[config.cricket.provider] ?? null;
export const feed = { provider: provider?.name ?? null, state: (provider ? 'starting' : 'off') as 'off' | 'starting' | 'ok' | 'retrying' | 'down', lastOk: null as number | null, error: null as string | null, failures: 0, fixtures: 0, rejected: 0, lacks: provider?.lacks ?? [], /** Minutes between player points while a match is on, for feeds rationed by the day. Null when the next will be the final scorecard. */ every: null as number | null };
const say = () => publish('ticker', 'feed', { ...feed }); let blockedUntil = 0;
const ok = () => { const was = feed.state; feed.state = 'ok'; feed.lastOk = Date.now(); feed.error = null; feed.failures = 0; if (was !== 'ok') say(); };
function failed(e: any) {
  feed.failures++; feed.error = String(e?.message ?? e).slice(0, 200); feed.state = feed.failures >= 5 ? 'down' : 'retrying'; const back = e instanceof ProviderError && e.retryAfter ? e.retryAfter * 1000 : Math.min(300_000, 5000 * 2 ** Math.min(feed.failures, 6)) * (0.8 + Math.random() * 0.4); blockedUntil = Date.now() + back; log('feed:', feed.error, `retry in ${Math.round(back / 1000)}s`); say();
}
export async function syncFixtures() {
  const from = provider; if (!from?.fixtures) return; const list = await from.fixtures(); let moved = false;
  tx(() => { for (const f of list) { const m = get<MatchRow>('SELECT * FROM matches WHERE season_id = ? AND external_id = ?', REAL, f.externalId); if (!m) { run('INSERT INTO matches (id,season_id,external_id,number,stage,home,away,venue,start_at,status,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', newId(), REAL, f.externalId, f.number, f.stage, f.home, f.away, f.venue, f.startAt, f.status === 'completed' ? 'upcoming' : f.status, Date.now()); moved = true; } else if (m.start_at !== f.startAt || m.venue !== f.venue) { run('UPDATE matches SET start_at = ?, venue = ?, updated_at = ? WHERE id = ?', f.startAt, f.venue, Date.now(), m.id); moved = true; } }
    if (list.length) run("UPDATE seasons SET starts_at = ?, ends_at = ?, provider = ? WHERE id = ?", Math.min(...list.map((f) => f.startAt)), Math.max(...list.map((f) => f.startAt)) + 4 * 36e5, from.name, REAL); });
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
    if (provider.memory) { await rationed(provider); return; }
    if (Date.now() >= nextFixtures) { await syncFixtures(); nextFixtures = Date.now() + 6 * 36e5; ok(); } const t = Date.now();
    for (const m of all<MatchRow>("SELECT * FROM matches WHERE season_id = ? AND external_id IS NOT NULL AND start_at < ? AND start_at > ? AND status NOT IN ('completed','abandoned')", REAL, t + 30 * 6e4, t - 3 * 864e5)) { if ((recheck.get(m.id) ?? 0) > t) continue; recheck.set(m.id, t + (m.status === 'live' ? config.cricket.livePollMs : 6e4)); await poll(m.id); ok(); }
    for (const [id, x] of settledAt) if (x.n < RECHECK.length && t > x.at + RECHECK[x.n]) { x.n++; await poll(id); ok(); }
  } catch (e) { failed(e); } finally { busy = false; }
}

// ---- feeds with a daily allowance
/** What the paced feed remembers about one match: when play was first seen, when it last looked, last took the scorecard, the score at that moment, when it ended, and when to stop waiting after trouble. */
interface Track { began?: number; look?: number; card?: number; sum?: string; over?: number; again?: number; wait?: number }
interface Kept { quota: Quota; series: string | null; fixturesAt: number; squadsAt: number; until: number; okAt: number | null; error: string | null; track: Record<string, Track>; names: { theirs: string[]; ours: string[] } }
let kept: Kept | null = null; let wrote = '';
const store = 'feed_cricketdata';
/** Kept in the database, because Cloudflare may restart the game every minute, and starting afresh each time would spend the day's requests on the schedule alone. */
const recall = (p: CricketProvider): Kept => {
  if (kept) return kept; const x = JSON.parse(get<{ value: string }>('SELECT value FROM app_config WHERE key = ?', store)?.value ?? '{}') as Partial<Kept>; const m = p.memory!;
  Object.assign(m.quota, x.quota); m.series ??= x.series ?? null; feed.fixtures = get<{ n: number }>('SELECT count(*) n FROM matches WHERE season_id = ? AND external_id IS NOT NULL', REAL)!.n;
  if (x.okAt) Object.assign(feed, { lastOk: x.okAt, state: (x.until ?? 0) > Date.now() ? 'retrying' : 'ok', error: x.error ?? null });
  return (kept = { fixturesAt: 0, squadsAt: 0, until: 0, okAt: null, error: null, track: {}, names: { theirs: [], ours: [] }, ...x, quota: m.quota, series: m.series });
};
const remember = (p: CricketProvider) => { if (!kept) return; Object.assign(kept, { series: p.memory!.series, okAt: feed.lastOk, error: feed.error }); const v = J(kept); if (v === wrote) return; wrote = v; run('INSERT INTO app_config VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', store, v); };

async function rationed(p: CricketProvider) {
  const k = recall(p); const q = k.quota; const t = Date.now(); if (t < k.until) return; if (q.day !== utcDay(t)) { q.day = utcDay(t); q.used = 0; }
  try {
    // Once the schedule is known, neither of these may hold up live scores: a failure is tried again later, unless the key or the day's allowance is the trouble.
    const aside = async (later: (at: number) => void, f: () => Promise<void>) => { try { await f(); ok(); } catch (e: any) { if (e instanceof ProviderError && e.retryAfter) throw e; later(t + 2 * 36e5); feed.error = String(e?.message ?? e).slice(0, 200); log('feed:', feed.error); } };
    if (t >= k.fixturesAt && left(q) >= 2) { const f = async () => { await syncFixtures(); k.fixturesAt = t + 12 * 36e5; }; if (feed.fixtures) await aside((at) => (k.fixturesAt = at), f); else { await f(); ok(); } }
    if (feed.fixtures && t >= k.squadsAt && left(q) >= 1) await aside((at) => (k.squadsAt = at), async () => { k.names = await checkNames(p); k.squadsAt = t + 24 * 36e5; });
    const open = all<MatchRow>("SELECT * FROM matches WHERE season_id = ? AND external_id IS NOT NULL AND start_at < ? AND status NOT IN ('completed','abandoned') ORDER BY start_at", REAL, dayEnd(t));
    const today = open.filter((m) => m.start_at > t - 12 * 36e5); const old = open.filter((m) => m.start_at <= t - 12 * 36e5); const plan = pace(q, today.map((m) => k.track[m.id]?.began ?? (m.start_at < t && !begun(m) ? t : m.start_at)), t, config.cricket.livePollMs);
    const mins = plan.card / 6e4; const every = today.some((m) => m.start_at <= t) && mins <= 100 ? (mins < 10 ? Math.max(1, Math.round(mins)) : Math.round(mins / 5) * 5) : null; if (every !== feed.every) { feed.every = every; say(); }
    for (const m of today) await tend(p, k, m, plan, t);
    if (!today.length) { // nothing left to play today: use what remains to fill gaps and look again for late corrections
      for (const m of old.slice(0, 10)) if (left(q) >= q.full + 2) await tend(p, k, m, { look: 6 * 36e5, card: 0 }, t);
      const again = cheap(q) ? [10 * 6e4, 36e5, 6 * 36e5, 24 * 36e5] : [36e5];
      for (const [id, r] of Object.entries(k.track)) { if (r.over && t > r.over + 3 * 864e5) { delete k.track[id]; continue; } const n = r.again ?? 0; if (r.over && n < again.length && t > r.over + again[n] && left(q) >= q.full + 2) { r.again = n + 1; const m = get<MatchRow>('SELECT * FROM matches WHERE id = ?', id); if (m) await careful(r, t, () => take(p, k, m, r)); } }
    }
  } catch (e) { failed(e); k.until = blockedUntil; } finally { remember(p); }
}
/** Trouble with one match waits ten minutes; trouble with the feed itself stops everything and is handled by the caller. */
async function careful(r: Track, t: number, f: () => Promise<void>) { try { await f(); ok(); } catch (e) { if (!(e instanceof ProviderError && e.match)) throw e; r.wait = t + 10 * 6e4; feed.error = e.message; log('feed:', e.message); } }
async function take(p: CricketProvider, k: Kept, m: MatchRow, r: Track) {
  const s = await p.snapshot!(m.external_id!); const res = ingest(p, m.id, s.events); r.card = r.look = Date.now(); r.sum = J(s.events.find((e) => e.type === 'score')?.payload ?? null); feed.rejected += res.rejected;
  if (res.rejected) r.wait = Date.now() + 30 * 6e4; else if (s.complete) r.over ??= Date.now();
}
const begun = (m: MatchRow) => m.status !== 'upcoming' && m.status !== 'delayed';
async function tend(p: CricketProvider, k: Kept, m: MatchRow, plan: { look: number; card: number }, t: number) {
  const q = k.quota; const r = (k.track[m.id] ??= {}); if (t < Math.max(r.wait ?? 0, m.start_at)) return; const since = r.began ?? m.start_at; const due = t >= (r.card ?? since) + plan.card; const look = t > since + 195 * 6e4 ? Math.min(plan.look, 10 * 6e4) : plan.look;
  if (cheap(q) && begun(m)) { if (due && left(q) >= q.full) await careful(r, t, () => take(p, k, m, r)); return; }
  if (t < (r.look ?? 0) + look || left(q) < q.light) return;
  await careful(r, t, async () => {
    r.look = t; const g = await p.glance!(m.external_id!); if (g.started) r.began ??= t; const score = g.events.filter((e) => e.type === 'score'); const sum = J(score[0]?.payload ?? null); const fresh = score.length > 0 && sum !== r.sum;
    // Over, with some play: only the scorecard can close it, so without the requests for one it stays open until tomorrow.
    if (g.complete && score.length) { if (left(q) >= q.full) await take(p, k, m, r); else if (fresh) ingest(p, m.id, score); }
    else if (g.started && fresh && due && left(q) >= q.full) await take(p, k, m, r);
    else ingest(p, m.id, g.events);
  });
}
/** Links the feed's squads to our players ahead of time, and lists who could not be matched on either side, so a spelling is fixed before it costs anyone points. */
async function checkNames(p: CricketProvider) {
  const list = await p.squads!(); const find = resolver(p.name); const theirs: string[] = []; const got = new Set<string>();
  tx(() => { for (const x of list) { let hit: string | null = null; for (const n of x.names) if ((hit = find(x.externalId, n, x.team))) break; if (hit) got.add(hit); else theirs.push(`${x.names[0]} (${x.team})`); } });
  return { theirs, ours: list.length ? players.filter((x) => !got.has(x.id)).map((x) => `${x.name} (${x.team})`) : [] };
}
/** For the site owner: requests used today and names that need a look. */
export const feedDetail = () => (kept ? { used: kept.quota.used, limit: kept.quota.limit, cost: kept.quota.full, names: kept.names } : null);
/** Tests drive the feed with a pretend provider. */
export const useProvider = (p: CricketProvider | null) => { provider = p; kept = null; wrote = ''; blockedUntil = 0; nextFixtures = 0; Object.assign(feed, { provider: p?.name ?? null, state: p ? 'starting' : 'off', lacks: p?.lacks ?? [], every: null, failures: 0, error: null }); };

/** Trade deadlines, waiver runs and the start of each scoring period, for real-season leagues. */
export const upkeepAll = () => { for (const l of all<{ id: string }>("SELECT l.id FROM leagues l JOIN seasons s ON s.id = l.season_id WHERE l.status = 'active' AND s.kind = 'real'")) try { housekeeping(l.id); } catch (e) { log('housekeeping', l.id, e); } };
export function startFeed() { if (provider) { setInterval(cycle, 2000).unref(); void cycle(); } setInterval(upkeepAll, 30_000).unref(); }
export const nudge = (externalId: string) => { const m = get<{ id: string }>('SELECT id FROM matches WHERE season_id = ? AND external_id = ?', REAL, externalId); if (m) { recheck.delete(m.id); void cycle(); } return !!m; };
