import { all, get, run } from '../db/index.ts';
import { AppError, bad, J, log } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';
import { simulateMatch, simulator, type SimMatch } from '../providers/simulator.ts';
import { ingest } from './ingest.ts';
import { housekeeping } from './market.ts';
import { currentPeriod, leagueRow } from './leagues.ts';
import { matchRow, season, seasonMatches, type MatchRow } from './seasons.ts';

/** Drives simulated matches for practice leagues. Same ingest path as a real feed; only the source differs. */
export interface SimState { mode: 'idle' | 'match' | 'auto'; ballMs: number; matchId: string | null }
const timers = new Map<string, NodeJS.Timeout>(); const cache = new Map<string, SimMatch>();
const state = (id: string): SimState => ({ mode: 'idle', ballMs: 1800, matchId: null, ...JSON.parse(season(id).sim ?? '{}') });
const save = (id: string, s: SimState) => { run('UPDATE seasons SET sim = ? WHERE id = ?', J(s), id); for (const l of all<{ id: string }>('SELECT id FROM leagues WHERE season_id = ?', id)) publish(`league:${l.id}`, 'practice', { ...s, clock: season(id).clock }); };
const clock = (id: string, t: number) => run('UPDATE seasons SET clock = max(coalesce(clock,0), ?) WHERE id = ?', t, id);
const script = (m: MatchRow) => { let s = cache.get(m.id); if (!s) { if (cache.size > 40) cache.clear(); cache.set(m.id, (s = simulateMatch({ key: `m${m.number}`, home: m.home, away: m.away, startAt: m.start_at, seed: season(m.season_id).seed ?? 1 }))); } return s; };
const nextMatch = (id: string) => seasonMatches(id).find((m) => m.status !== 'completed' && m.status !== 'abandoned');
const upkeep = (id: string) => { for (const l of all<{ id: string }>('SELECT id FROM leagues WHERE season_id = ?', id)) housekeeping(l.id); };
const stop = (id: string) => { const t = timers.get(id); if (t) clearTimeout(t); timers.delete(id); };

/** A host can rest simulated matches for a while, for example when a free plan's daily allowance is nearly used. Returns the reason, or null to carry on. */
export const practiceLimit = { check: (): string | null => null };
export const practiceView = (seasonId: string) => { const s = season(seasonId); return s.kind === 'practice' ? { ...state(seasonId), clock: s.clock, next: nextMatch(seasonId)?.id ?? null } : null; };
export function control(leagueId: string, action: 'play' | 'auto' | 'pause' | 'finish_match' | 'finish_round', ballMs?: number) {
  const l = leagueRow(leagueId); const s = season(l.season_id); if (s.kind !== 'practice') throw bad('Only practice seasons can be controlled. Real matches run on their own clock.'); if (l.status === 'complete') throw bad('This practice season is finished.'); if (l.status !== 'active') throw bad('Finish the auction first, then the matches can begin.');
  if (action !== 'pause') { const why = practiceLimit.check(); if (why) throw new AppError(429, why, 'resting'); }
  const st = state(s.id); if (ballMs) st.ballMs = ballMs; stop(s.id);
  if (action === 'pause') { st.mode = 'idle'; return save(s.id, st); }
  if (action === 'finish_match') { const m = nextMatch(s.id); st.mode = 'idle'; if (m) { finish(m); st.matchId = m.id; } return save(s.id, st); }
  if (action === 'finish_round') { st.mode = 'idle'; const p = currentPeriod(l.id); if (p) for (const { match_id } of all<{ match_id: string }>('SELECT x.match_id FROM period_matches x JOIN matches m ON m.id = x.match_id WHERE x.period_id = ? ORDER BY m.start_at', p.id)) { const m = matchRow(match_id)!; if (m.status !== 'completed') finish(m); } return save(s.id, st); }
  const m = nextMatch(s.id); if (!m) throw bad('Every match has been played.'); st.mode = action === 'auto' ? 'auto' : 'match'; st.matchId = m.id; save(s.id, st); step(s.id);
}
function finish(m: MatchRow) {
  const x = script(m); clock(m.season_id, m.start_at); upkeep(m.season_id); ingest(simulator, m.id, [x.opening], { quiet: true }); ingest(simulator, m.id, [...x.balls, ...x.corrections.map((c) => c.event)], { quiet: true }); clock(m.season_id, (x.balls.at(-1)!.payload as any).ts + 5 * 6e4); ingest(simulator, m.id, [x.closing]); upkeep(m.season_id);
}
/** Reveal the next event of the live match, then schedule the one after. */
function step(id: string) {
  stop(id); const st = state(id); if (st.mode === 'idle' || !st.matchId) return; if (practiceLimit.check()) { st.mode = 'idle'; return save(id, st); } const m = matchRow(st.matchId); if (!m) return;
  try {
    const x = script(m); let wait = st.ballMs;
    if (m.status === 'upcoming') { clock(id, m.start_at); upkeep(id); ingest(simulator, m.id, [x.opening]); }
    else if (m.status === 'live') {
      const done = get<{ n: number }>("SELECT count(DISTINCT event_key) n FROM raw_events WHERE match_id = ? AND type = 'ball'", m.id)!.n; const fix = x.corrections.filter((c) => c.after === done).map((c) => c.event); if (fix.length) ingest(simulator, m.id, fix);
      const e = x.balls[done]; if (e) { clock(id, (e.payload as any).ts); ingest(simulator, m.id, [e]); if ((x.balls[done + 1]?.payload as any)?.inn > (e.payload as any).inn) wait *= 4; else if ((e.payload as any).w) wait *= 1.8; }
      else { ingest(simulator, m.id, x.corrections.map((c) => c.event)); clock(id, (x.balls.at(-1)!.payload as any).ts + 5 * 6e4); ingest(simulator, m.id, [x.closing]); upkeep(id); const n = st.mode === 'auto' ? nextMatch(id) : null; if (!n) { st.mode = 'idle'; return save(id, st); } st.matchId = n.id; save(id, st); wait = Math.max(4000, st.ballMs * 3); }
    }
    const t = setTimeout(() => step(id), wait); t.unref?.(); timers.set(id, t);
  } catch (e) { log('practice step failed', id, e); st.mode = 'idle'; save(id, st); }
}
export const resumePractice = () => { for (const s of all<{ id: string }>("SELECT id FROM seasons WHERE kind = 'practice'")) if (state(s.id).mode !== 'idle') step(s.id); };
export const stopPractice = (id: string) => stop(id);
/** Clear every timer and cached match, for a fresh start of the server in the same process. resumePractice picks them up again. */
export const forgetPractice = () => { for (const t of timers.values()) clearTimeout(t); timers.clear(); cache.clear(); };
