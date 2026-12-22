import { all, get, run, tx } from '../db/index.ts';
import { AppError, bad, code, hashNum, J, missing, newId, nope } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';
import { DEFAULTS, rosterSize, settingsProblems } from '../../shared/rules.ts';
import type { LeagueSettings, SquadPlayer } from '../../shared/types.ts';
import { asSquad, pool } from './players.ts';
import { notify, notifyLeague, record } from './notify.ts';
import { createPractice, iplPlayoff, istDay, istWeek, now, PLAYOFF_WEEK, REAL, season, seasonMatches } from './seasons.ts';

export interface Crest { shape: 'shield' | 'round' | 'hex' | 'pennant'; a: string; b: string; mark: string }
export interface LeagueRow { id: string; name: string; crest: string; commissioner: string; privacy: 'private' | 'public'; code: string; season_id: string; status: 'forming' | 'auction' | 'active' | 'complete'; settings: string; champion: string | null; created_at: number }
export interface TeamRow { id: string; league_id: string; user_id: string | null; name: string; crest: string; budget: number; faab: number; waiver_rank: number; seat: number; created_at: number }
export interface PeriodRow { id: string; league_id: string; idx: number; name: string; stage: string; starts_at: number; ends_at: number; status: 'upcoming' | 'live' | 'final' }
export interface MatchupRow { id: string; league_id: string; period_id: string; home: string | null; away: string | null; stage: string; slot: number; winner: string | null; final: number }

export const leagueRow = (id: string) => { const l = get<LeagueRow>('SELECT * FROM leagues WHERE id = ?', id); if (!l) throw missing('That league does not exist.'); return l; };
export const settingsOf = (l: LeagueRow): LeagueSettings => merge(DEFAULTS, JSON.parse(l.settings));
export const teamsOf = (leagueId: string) => all<TeamRow>('SELECT * FROM teams WHERE league_id = ? ORDER BY seat', leagueId);
export const periodsOf = (leagueId: string) => all<PeriodRow>('SELECT * FROM periods WHERE league_id = ? ORDER BY idx', leagueId);
export const rosterRows = (teamId: string) => all<{ player_id: string; via: string; price: number; at: number }>('SELECT player_id, via, price, at FROM rosters WHERE team_id = ? ORDER BY price DESC, at', teamId);
export const squadOf = (teamId: string): SquadPlayer[] => rosterRows(teamId).map((r) => asSquad(r.player_id));
export const myTeam = (leagueId: string, userId: string) => get<TeamRow>('SELECT * FROM teams WHERE league_id = ? AND user_id = ?', leagueId, userId);

export function merge<T>(base: T, over: any): T {
  if (over === undefined || over === null) return base;
  if (Array.isArray(base) || typeof base !== 'object') return over;
  const out: any = { ...base }; for (const k of Object.keys(over)) out[k] = k in (base as any) ? merge((base as any)[k], over[k]) : over[k]; return out;
}
export function access(leagueId: string, userId: string) {
  const league = leagueRow(leagueId); const team = myTeam(leagueId, userId);
  if (!team && league.privacy !== 'public' && league.commissioner !== userId) throw nope('This league is private. Ask a member for the invite link.');
  return { league, team, settings: settingsOf(league), commissioner: league.commissioner === userId };
}
export function member(leagueId: string, userId: string) { const a = access(leagueId, userId); if (!a.team) throw nope('Join this league to do that.'); return a as typeof a & { team: TeamRow }; }
export function commish(leagueId: string, userId: string) { const a = access(leagueId, userId); if (!a.commissioner) throw nope('Only the commissioner can do that.'); return a; }

function tidy(s: LeagueSettings): LeagueSettings {
  const out = structuredClone(s); if (out.format === 'points') out.playoffs.teams = 0;
  // A small league keeps as many playoff places as it can fill, rather than being refused.
  while (out.playoffs.teams > out.managers) out.playoffs.teams = (out.playoffs.teams === 2 ? 0 : out.playoffs.teams / 2) as 0 | 2 | 4;
  const p = settingsProblems(out, pool); if (p.length) throw new AppError(422, p.join(' '), 'settings'); return out;
}
const defaultCrest = (seed: string): Crest => { const pal = [['#B7F34A', '#17301A'], ['#F5C451', '#3A2408'], ['#5CC8FF', '#0C2A44'], ['#FF8A5C', '#3D140C'], ['#C99BFF', '#25123F'], ['#4FE0B5', '#0A332B'], ['#FF7FA3', '#3E0D20'], ['#E2E8F0', '#1D2B44']]; const h = hashNum(seed); const [a, b] = pal[h % pal.length]; return { shape: (['shield', 'round', 'hex', 'pennant'] as const)[(h >>> 4) % 4], a, b, mark: ['bat', 'ball', 'stumps', 'helmet', 'crown', 'bolt', 'star', 'wing'][(h >>> 8) % 8] }; };

export function createLeague(userId: string, username: string, input: { name: string; privacy: 'private' | 'public'; season: 'real' | 'practice'; settings: unknown; teamName?: string; crest?: Crest }) {
  const settings = tidy(merge(DEFAULTS, input.settings)); const id = newId();
  return tx(() => {
    const seasonId = input.season === 'practice' ? createPractice() : REAL;
    run('INSERT INTO leagues (id,name,crest,commissioner,privacy,code,season_id,settings,created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, input.name, J(input.crest ?? defaultCrest(id)), userId, input.privacy, code(), seasonId, J(settings), Date.now());
    run('INSERT INTO auctions (league_id, state) VALUES (?, ?)', id, J({ status: 'lobby' }));
    seat(id, settings, userId, input.teamName || `${username}’s XI`); record(id, 'created', null, { name: input.name }); rebuild(id); return id;
  });
}
function seat(leagueId: string, s: LeagueSettings, userId: string | null, name: string) {
  const taken = teamsOf(leagueId).map((t) => t.seat); let n = 0; while (taken.includes(n)) n++; const id = newId();
  run('INSERT INTO teams (id,league_id,user_id,name,crest,budget,faab,waiver_rank,seat,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, leagueId, userId, name.slice(0, 32), J(defaultCrest(id)), s.purse, s.waivers.budget, taken.length, n, Date.now()); return id;
}
export function join(leagueId: string, userId: string, username: string) {
  const l = leagueRow(leagueId); const s = settingsOf(l); if (myTeam(leagueId, userId)) return leagueId;
  if (l.status !== 'forming') throw new AppError(409, 'This league has already started its auction.', 'started');
  tx(() => {
    const teams = teamsOf(leagueId);
    if (teams.length >= s.managers) { const bot = teams.findLast((t) => !t.user_id); if (!bot) throw new AppError(409, 'This league is full.', 'full'); run('DELETE FROM teams WHERE id = ?', bot.id); }
    const id = seat(leagueId, s, userId, `${username}’s XI`); record(leagueId, 'joined', id, {}); rebuild(leagueId);
    if (l.commissioner !== userId) notify(l.commissioner, { league: leagueId, kind: 'matchups', title: `${username} joined ${l.name}`, body: `${teamsOf(leagueId).length} of ${s.managers} places filled.`, link: `/league/${leagueId}` });
  });
  publish(`league:${leagueId}`, 'changed', { what: 'teams' }); return leagueId;
}
export function leave(leagueId: string, teamId: string, by: string) {
  const l = leagueRow(leagueId); const t = get<TeamRow>('SELECT * FROM teams WHERE id = ? AND league_id = ?', teamId, leagueId); if (!t) throw missing();
  if (l.commissioner !== by && t.user_id !== by) throw nope(); if (l.status !== 'forming') throw bad('Teams are fixed once the auction starts.');
  if (t.user_id === l.commissioner) throw bad('The commissioner cannot leave. Delete the league instead.');
  tx(() => { run('DELETE FROM teams WHERE id = ?', teamId); rebuild(leagueId); }); publish(`league:${leagueId}`, 'changed', { what: 'teams' });
}
const BOTS = ['Slip Cordon', 'Yorker Street', 'Third Man Rovers', 'The Doosra Club', 'Cover Drive Co', 'Powerplay Pilots', 'Reverse Sweepers', 'Deep Fine Legends', 'Silly Point Society', 'Golden Arms', 'Midwicket Union', 'The Nightwatchmen', 'Long On Lounge', 'Carrom Ball Crew', 'Free Hit Heroes'];
export function fillBots(leagueId: string) {
  const l = leagueRow(leagueId); const s = settingsOf(l); if (l.status !== 'forming') throw bad('Teams are fixed once the auction starts.');
  tx(() => { const used = new Set(teamsOf(leagueId).map((t) => t.name)); const names = BOTS.filter((n) => !used.has(n)).sort((a, b) => hashNum(a + leagueId) - hashNum(b + leagueId)); while (teamsOf(leagueId).length < s.managers) seat(leagueId, s, null, names.pop() ?? `Computer ${newId(3)}`); rebuild(leagueId); });
  publish(`league:${leagueId}`, 'changed', { what: 'teams' });
}
export function updateLeague(leagueId: string, patch: { name?: string; privacy?: string; crest?: Crest; settings?: unknown }) {
  const l = leagueRow(leagueId); const old = settingsOf(l);
  tx(() => {
    if (patch.name) run('UPDATE leagues SET name = ? WHERE id = ?', patch.name, leagueId);
    if (patch.privacy) run('UPDATE leagues SET privacy = ? WHERE id = ?', patch.privacy, leagueId);
    if (patch.crest) run('UPDATE leagues SET crest = ? WHERE id = ?', J(patch.crest), leagueId);
    if (!patch.settings) return;
    const next = tidy(merge(old, patch.settings)); const teams = teamsOf(leagueId);
    if (l.status !== 'forming') {
      // After the auction starts, only settings that cannot rewrite a past result may change.
      const frozen = (s: LeagueSettings) => J({ ...s, trades: 0, waivers: 0, autoSubs: 0, auction: l.status === 'auction' ? { ...s.auction, bidSeconds: 0, resetSeconds: 0, nominateSeconds: 0, revealSeconds: 0 } : s.auction });
      if (frozen(old) !== frozen(next)) throw bad('Squad, scoring and format settings are locked once the auction starts. Trades, waivers and timers can still change.');
      if (periodsOf(leagueId).some((p) => p.status !== 'upcoming') && old.autoSubs !== next.autoSubs) throw bad('Auto-substitution cannot change once scoring has started.');
    }
    if (next.managers < teams.length) throw bad(`There are already ${teams.length} teams. Remove some before lowering the limit.`);
    run('UPDATE leagues SET settings = ? WHERE id = ?', J(next), leagueId);
    if (l.status === 'forming') { run('UPDATE teams SET budget = ?, faab = ? WHERE league_id = ?', next.purse, next.waivers.budget, leagueId); rebuild(leagueId); }
    record(leagueId, 'settings', null, {});
  });
  publish(`league:${leagueId}`, 'changed', { what: 'league' });
}

/** Scoring periods and the fixture list. Safe to call again and again until the first ball. */
export function rebuild(leagueId: string) {
  const l = leagueRow(leagueId); const s = settingsOf(l); if (periodsOf(leagueId).some((p) => p.status !== 'upcoming')) return;
  const se = season(l.season_id); const ms = seasonMatches(l.season_id).filter((m) => m.status !== 'abandoned' && !iplPlayoff(m.stage));
  type P = { name: string; from: number; to: number; ids: string[] }; const ps: P[] = [];
  if (!ms.length || s.periodMode === 'week') {
    const label = 'Week'; const last = se.ends_at - (!ms.length && se.kind === 'real' ? PLAYOFF_WEEK : 0); for (let w = istWeek(se.starts_at); w <= last; w += 7 * 864e5) { const ids = ms.filter((m) => m.start_at >= w && m.start_at < w + 7 * 864e5).map((m) => m.id); if (!ms.length || ids.length) ps.push({ name: `${label} ${ps.length + 1}`, from: w, to: w + 7 * 864e5 - 1, ids }); }
  } else if (s.periodMode === 'matchday') {
    for (const m of ms) { const d = istDay(m.start_at); const last = ps.at(-1); if (last && istDay(last.from) === d) { last.ids.push(m.id); last.to = m.start_at + 4 * 36e5; } else ps.push({ name: `Matchday ${ps.length + 1}`, from: m.start_at, to: m.start_at + 4 * 36e5, ids: [m.id] }); }
  } else for (let i = 0; i < ms.length; i += s.matchesPerRound) { const part = ms.slice(i, i + s.matchesPerRound); ps.push({ name: `Round ${ps.length + 1}`, from: part[0].start_at, to: part.at(-1)!.start_at + 4 * 36e5, ids: part.map((m) => m.id) }); }

  const teams = teamsOf(leagueId); const ko = s.playoffs.teams ? Math.log2(s.playoffs.teams) : 0; const regular = Math.max(1, ps.length - ko);
  tx(() => {
    run('DELETE FROM periods WHERE league_id = ?', leagueId);
    ps.forEach((p, i) => {
      const left = ps.length - i; const stage = i < regular || !ko ? 'regular' : left === 1 ? 'final' : left === 2 ? 'semi' : 'quarter'; const pid = newId();
      const name = stage === 'regular' ? p.name : stage === 'final' ? 'Final' : stage === 'semi' ? 'Semi-finals' : 'Quarter-finals';
      run('INSERT INTO periods (id,league_id,idx,name,stage,starts_at,ends_at) VALUES (?,?,?,?,?,?,?)', pid, leagueId, i, name, stage, p.from, p.to); for (const m of p.ids) run('INSERT INTO period_matches VALUES (?,?)', pid, m);
      if (stage !== 'regular' || s.format === 'points' || teams.length < 2) return;
      const ring: (string | null)[] = teams.map((t) => t.id); if (ring.length % 2) ring.push(null); const n = ring.length; const r = i % (n - 1); const rot = [ring[0], ...ring.slice(1).map((_, k) => ring[1 + ((k + r) % (n - 1))])];
      for (let k = 0; k < n / 2; k++) { const a = rot[k], b = rot[n - 1 - k]; const [home, away] = (i + k) % 2 ? [a, b] : [b, a]; run('INSERT INTO matchups (id,league_id,period_id,home,away,stage,slot) VALUES (?,?,?,?,?,?,?)', newId(), leagueId, pid, home ?? away, home ? away : null, 'regular', k); }
    });
  });
}
export const currentPeriod = (leagueId: string) => { const ps = periodsOf(leagueId); return ps.find((p) => p.status === 'live') ?? ps.find((p) => p.status === 'upcoming') ?? ps.at(-1) ?? null; };
export const leagueNow = (leagueId: string) => now(leagueRow(leagueId).season_id);
export function deleteLeague(leagueId: string) {
  const l = leagueRow(leagueId); notifyLeague(leagueId, { kind: 'matchups', title: `${l.name} was deleted`, body: 'The commissioner closed this league.' }, l.commissioner);
  tx(() => { run('UPDATE notifications SET league_id = NULL, link = NULL WHERE league_id = ?', leagueId); run('DELETE FROM leagues WHERE id = ?', leagueId); if (l.season_id !== REAL) run('DELETE FROM seasons WHERE id = ?', l.season_id); });
  publish(`league:${leagueId}`, 'deleted', {});
}
export const rosterTarget = (s: LeagueSettings) => rosterSize(s);

// Once: fantasy weeks used to run on into the IPL playoffs. Real-season leagues that have not started get the new calendar.
if (!get("SELECT 1 FROM app_config WHERE key = 'weeks_before_ipl_playoffs'")) { for (const r of all<{ id: string }>("SELECT id FROM leagues WHERE season_id = ? AND status <> 'complete'", REAL)) rebuild(r.id); run("INSERT INTO app_config VALUES ('weeks_before_ipl_playoffs', '1')"); }
