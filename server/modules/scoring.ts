import { all, get, run, tx } from '../db/index.ts';
import { AppError, bad, J, newId } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';
import { score, r1, type PointItem } from '../../shared/scoring.ts';
import { autoLineup, emptyStarters, lineupProblems, slotFits } from '../../shared/rules.ts';
import type { LeagueSettings, Lineup, StatLine } from '../../shared/types.ts';
import { asSquad, nameOf, playerById } from './players.ts';
import { currentPeriod, leagueRow, periodsOf, settingsOf, squadOf, teamsOf, type LeagueRow, type MatchupRow, type PeriodRow, type TeamRow } from './leagues.ts';
import { cardOf, matchRow, now, season, started, type MatchRow } from './seasons.ts';
import { likelyXI } from './xi.ts';
import { notifyLeague, notifyTeam, record } from './notify.ts';

const memo = new Map<string, Map<string, { total: number; items: PointItem[]; line: StatLine }>>();
/** Fantasy points for everyone in one match under one league's rules. */
export function matchPoints(m: MatchRow, s: LeagueSettings) {
  const key = `${m.id}|${m.updated_at}|${J(s.scoring)}|${s.impactPlayers}`; let v = memo.get(key); if (v) return v;
  v = new Map(); for (const r of all<{ player_id: string; line: string }>('SELECT player_id, line FROM player_stats WHERE match_id = ?', m.id)) { const line = JSON.parse(r.line) as StatLine; v.set(r.player_id, { ...score(line, s.scoring, playerById.get(r.player_id)?.role ?? 'BAT', s.impactPlayers), line }); }
  if (memo.size > 400) for (const k of [...memo.keys()].slice(0, 200)) memo.delete(k); memo.set(key, v); return v;
}
export const periodMatches = (periodId: string) => all<MatchRow>('SELECT m.* FROM matches m JOIN period_matches p ON p.match_id = m.id WHERE p.period_id = ? ORDER BY m.start_at', periodId);

export type PlayState = 'none' | 'upcoming' | 'live' | 'done';
export interface PlayerPeriod { id: string; points: number; projected: number; state: PlayState; locked: boolean; appeared: boolean; matches: { id: string; vs: string; home: boolean; startAt: number; status: string; points: number | null }[] }
export function playerPeriod(id: string, ms: MatchRow[], s: LeagueSettings, t: number): PlayerPeriod {
  const p = playerById.get(id)!; const mine = ms.filter((m) => m.home === p.team || m.away === p.team); let points = 0, projected = 0, appeared = false; let live = false, open = 0, locked = false;
  const rows = mine.map((m) => {
    const over = m.status === 'completed' || m.status === 'abandoned'; const on = !over && started(m, t) && m.status !== 'upcoming'; if (started(m, t) || (m.status === 'abandoned' && m.start_at <= t)) locked = true;
    const got = over || on ? matchPoints(m, s).get(id) : undefined; const pts = got?.total ?? 0; points += pts; if (got && (got.line.xi || got.line.impact)) appeared = true;
    const xi = m.lineups ? (JSON.parse(m.lineups) as Record<string, { xi: string[]; impact: string[] }>)[p.team] : null; const chance = xi ? (xi.xi.includes(id) || xi.impact.includes(id) ? 1 : 0) : likelyXI(p.team).includes(id) ? 0.95 : 0.15;
    if (over) projected += pts; else if (on) { live = true; projected += pts + p.projection * chance * (1 - (cardOf(m)?.progress ?? 0)); } else { open++; projected += p.projection * chance; }
    return { id: m.id, vs: m.home === p.team ? m.away : m.home, home: m.home === p.team, startAt: m.start_at, status: m.status, points: over || on ? (got ? pts : 0) : null };
  });
  return { id, points: r1(points), projected: r1(projected), state: !mine.length ? 'none' : live ? 'live' : open ? (open === mine.length ? 'upcoming' : 'live') : 'done', locked, appeared, matches: rows };
}

// ---- lineups
const byProjection = (id: string) => (playerById.get(id)?.projection ?? 0) * (likelyXI(playerById.get(id)!.team).includes(id) ? 1 : 0.2);
const stored = (teamId: string, periodId: string) => { const r = get<{ data: string }>('SELECT data FROM lineups WHERE team_id = ? AND period_id = ?', teamId, periodId); return r ? (JSON.parse(r.data) as Lineup) : null; };
const save = (teamId: string, periodId: string, l: Lineup) => run('INSERT INTO lineups VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET data = excluded.data, at = excluded.at', teamId, periodId, J(l), Date.now());

/** The lineup in force for a period: what was saved, else last period's, else the strongest legal one. Always reconciled with the real squad. */
export function lineupFor(team: TeamRow, period: PeriodRow, s: LeagueSettings): Lineup {
  const own = stored(team.id, period.id); if (own && period.status === 'final') return own;
  const prev = own ?? (() => { const r = get<{ data: string }>('SELECT l.data FROM lineups l JOIN periods p ON p.id = l.period_id WHERE l.team_id = ? AND p.idx < ? ORDER BY p.idx DESC LIMIT 1', team.id, period.idx); return r ? (JSON.parse(r.data) as Lineup) : null; })();
  const squad = squadOf(team.id); if (!squad.length) return { starters: emptyStarters(s), bench: [], captain: null, vice: null };
  const ms = periodMatches(period.id); const t = now(leagueRow(team.league_id).season_id);
  if (!team.user_id && period.status === 'upcoming') return autoLineup(squad, s, (id) => playerPeriod(id, ms, s, t).projected || byProjection(id) * 0.01);
  if (!prev) return autoLineup(squad, s, ms.length ? (id) => playerPeriod(id, ms, s, t).projected || byProjection(id) * 0.01 : byProjection);
  const has = new Set(squad.map((p) => p.id)); const keep = (id: string | null) => !!id && (has.has(id) || (period.status === 'live' && playerPeriod(id, ms, s, t).locked && !!own));
  const starters = prev.starters.map((x) => ({ slot: x.slot, id: keep(x.id) ? x.id : null })); const on = new Set(starters.map((x) => x.id));
  const bench = [...prev.bench.filter((id) => keep(id) && !on.has(id))]; for (const p of squad) if (!on.has(p.id) && !bench.includes(p.id)) bench.push(p.id);
  return { starters, bench, captain: on.has(prev.captain) ? prev.captain : null, vice: on.has(prev.vice) ? prev.vice : null };
}
export function setLineup(team: TeamRow, period: PeriodRow, s: LeagueSettings, next: Lineup) {
  if (period.status === 'final') throw bad(`${period.name} is finished.`);
  const prev = lineupFor(team, period, s); const ids = [...prev.starters.map((x) => x.id).filter((x): x is string => !!x), ...prev.bench]; const p = lineupProblems(next, ids.map(asSquad), s); if (p.length) throw new AppError(422, p.join(' '), 'lineup');
  const ms = periodMatches(period.id); const t = now(leagueRow(team.league_id).season_id); const locked = (id: string | null) => !!id && playerPeriod(id, ms, s, t).locked;
  const was = new Set(prev.starters.map((x) => x.id)); const is = new Set(next.starters.map((x) => x.id));
  for (const id of ids) if (was.has(id) !== is.has(id) && locked(id)) throw new AppError(409, `${nameOf(id)} is locked: their match has started.`, 'locked');
  for (const k of ['captain', 'vice'] as const) if (prev[k] !== next[k] && (locked(prev[k]) || locked(next[k]))) throw new AppError(409, `${nameOf((locked(prev[k]) ? prev[k] : next[k])!)} is locked, so your ${k === 'vice' ? 'vice-captain' : 'captain'} cannot change now.`, 'locked');
  save(team.id, period.id, next); publish(`league:${team.league_id}`, 'lineup', { teamId: team.id, periodId: period.id }); rescore(team.league_id, period.id);
}

// ---- team totals
export interface TeamPeriod { total: number; projected: number; captain: string | null; vice: string | null; starters: (PlayerPeriod & { slot: string; mult: number; counted: number; subFor?: string })[]; bench: PlayerPeriod[]; empty: string[] }
export function teamPeriod(team: TeamRow, period: PeriodRow, s: LeagueSettings, ms = periodMatches(period.id)): TeamPeriod {
  const l = lineupFor(team, period, s); const t = now(leagueRow(team.league_id).season_id); const pp = (id: string) => playerPeriod(id, ms, s, t);
  const bench = l.bench.map(pp); let vice = l.vice; let captain = l.captain;
  const starters = l.starters.filter((x) => x.id).map((x) => ({ ...pp(x.id!), slot: x.slot as string, mult: 1, counted: 0, subFor: undefined as string | undefined }));
  if (s.autoSubs) {
    const absent = (x: PlayerPeriod) => x.state === 'done' && !x.appeared;
    if (captain && vice && starters.some((x) => x.id === captain && absent(x))) { captain = vice; vice = null; }
    for (const [i, x] of starters.entries()) {
      if (!absent(x)) continue; const os = starters.filter((y, k) => k !== i && playerById.get(y.id)!.overseas).length;
      const b = bench.findIndex((y) => y.appeared && slotFits(x.slot as any, playerById.get(y.id)!.role) && (!playerById.get(y.id)!.overseas || os < s.maxOverseasXI));
      if (b >= 0) { const [sub] = bench.splice(b, 1); starters[i] = { ...sub, slot: x.slot, mult: 1, counted: 0, subFor: x.id }; bench.push(x); }
    }
  }
  let total = 0, projected = 0;
  for (const x of starters) { x.mult = x.id === captain ? s.captainX : x.id === vice ? s.viceX : 1; x.counted = r1(x.points * x.mult); total += x.points * x.mult; projected += x.projected * x.mult; }
  return { total: r1(total), projected: r1(projected), captain, vice, starters, bench, empty: l.starters.filter((x) => !x.id).map((x) => x.slot) };
}

/** Recompute every team in a period, push the change, and close the period when its last match is done. */
export function rescore(leagueId: string, periodId: string) {
  const l = leagueRow(leagueId); if (l.status !== 'active' && l.status !== 'complete') return; const period = get<PeriodRow>('SELECT * FROM periods WHERE id = ?', periodId); if (!period) return;
  const s = settingsOf(l); const ms = periodMatches(periodId); const t = now(l.season_id); const teams = teamsOf(leagueId); const out: Record<string, { points: number; projected: number }> = {};
  tx(() => {
    if (period.status === 'upcoming' && ms.some((m) => started(m, t))) { for (const tm of teams) save(tm.id, periodId, lineupFor(tm, period, s)); run("UPDATE periods SET status = 'live' WHERE id = ?", periodId); period.status = 'live'; record(leagueId, 'period_start', null, { period: period.name }); }
    for (const tm of teams) { const r = teamPeriod(tm, period, s, ms); out[tm.id] = { points: r.total, projected: r.projected }; const had = get<{ points: number; projected: number }>('SELECT points, projected FROM period_scores WHERE team_id = ? AND period_id = ?', tm.id, periodId); if (had?.points !== r.total || had?.projected !== r.projected) run('INSERT INTO period_scores VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET points = excluded.points, projected = excluded.projected', tm.id, periodId, r.total, r.projected); }
    if (period.status === 'live' && ms.length && ms.every((m) => m.status === 'completed' || m.status === 'abandoned')) { for (const tm of teams) save(tm.id, periodId, lineupFor(tm, period, s)); run("UPDATE periods SET status = 'final' WHERE id = ?", periodId); period.status = 'final'; settle(l, s, period, out, true); }
    else if (period.status === 'final') settle(l, s, period, out, false);
  });
  publish(`league:${leagueId}`, 'scores', { periodId, status: period.status, teams: out });
}
export function rescoreMatch(matchId: string) { for (const r of all<{ league_id: string; id: string }>("SELECT p.id, p.league_id FROM period_matches x JOIN periods p ON p.id = x.period_id JOIN leagues l ON l.id = p.league_id WHERE x.match_id = ? AND l.status IN ('active','complete')", matchId)) rescore(r.league_id, r.id); }

function settle(l: LeagueRow, s: LeagueSettings, period: PeriodRow, pts: Record<string, { points: number }>, first: boolean) {
  const names = new Map(teamsOf(l.id).map((t) => [t.id, t]));
  for (const m of all<MatchupRow>('SELECT * FROM matchups WHERE period_id = ?', period.id)) {
    if (!m.home) continue; const a = pts[m.home].points, b = m.away ? pts[m.away].points : null;
    let w = b === null ? m.home : a > b ? m.home : b > a ? m.away : null; if (!w && m.stage !== 'regular') w = m.home; // the higher seed goes through on a tie
    if (first || w !== m.winner) run('UPDATE matchups SET winner = ?, final = 1 WHERE id = ?', w, m.id);
    if (!first && w !== m.winner) record(l.id, 'result_changed', w, { period: period.name });
    if (!first || !m.away) continue; record(l.id, 'result', w, { period: period.name, home: m.home, away: m.away, a, b });
    for (const [me, them, x, y] of [[m.home, m.away, a, b!], [m.away, m.home, b!, a]] as const) notifyTeam(me, { league: l.id, kind: 'matchups', title: w === me ? `You beat ${names.get(them)!.name}` : w ? `${names.get(them)!.name} beat you` : `Tied with ${names.get(them)!.name}`, body: `${period.name}: ${x} to ${y}.`, link: `/league/${l.id}/matchup/${m.id}` });
  }
  if (!first) return;
  const ps = periodsOf(l.id); const next = ps.find((p) => p.idx === period.idx + 1);
  if (next && next.stage !== 'regular' && !get('SELECT 1 FROM matchups WHERE period_id = ?', next.id)) {
    const pairs = period.stage === 'regular' ? (() => { const seeds = standings(l.id).slice(0, s.playoffs.teams).map((r) => r.teamId); const n = seeds.length; const order = n >= 8 ? [0, 3, 1, 2] : n >= 4 ? [0, 1] : [0]; return order.map((i) => [seeds[i], seeds[(n >= 8 ? 8 : n >= 4 ? 4 : 2) - 1 - i]]); })()
      : (() => { const w = all<MatchupRow>('SELECT * FROM matchups WHERE period_id = ? ORDER BY slot', period.id).map((m) => m.winner!); const rank = standings(l.id).map((r) => r.teamId); const out: string[][] = []; for (let i = 0; i < w.length; i += 2) out.push([w[i], w[i + 1]].sort((x, y) => rank.indexOf(x) - rank.indexOf(y))); return out; })();
    pairs.forEach(([h, a], i) => { if (!h) return; run('INSERT INTO matchups (id,league_id,period_id,home,away,stage,slot) VALUES (?,?,?,?,?,?,?)', newId(), l.id, next.id, h, a ?? null, next.stage, i); for (const [me, them] of [[h, a], [a, h]]) if (me && them) notifyTeam(me, { league: l.id, kind: 'matchups', title: `You are in the ${next.name.toLowerCase()}`, body: `You face ${names.get(them)!.name}.`, link: `/league/${l.id}` }); });
    record(l.id, 'playoffs', null, { stage: next.name, pairs });
  }
  if (!next) {
    const champ = period.stage === 'final' ? get<MatchupRow>("SELECT * FROM matchups WHERE period_id = ? AND stage = 'final'", period.id)?.winner : standings(l.id)[0]?.teamId;
    run("UPDATE leagues SET status = 'complete', champion = ? WHERE id = ?", champ, l.id); record(l.id, 'champion', champ ?? null, {}); if (champ) notifyLeague(l.id, { kind: 'matchups', title: `${names.get(champ)!.name} are champions`, body: `The ${l.name} season is complete.`, link: `/league/${l.id}` });
    publish(`league:${l.id}`, 'changed', { what: 'league' });
  }
}

export interface Standing { teamId: string; rank: number; played: number; won: number; lost: number; tied: number; table: number; pf: number; pa: number; form: ('W' | 'L' | 'T')[]; history: number[]; liveRank: number }
/** Regular-season table. `live` folds in the period being played right now. */
export function standings(leagueId: string): Standing[] {
  const l = leagueRow(leagueId); const s = settingsOf(l); const ps = periodsOf(leagueId); const teams = teamsOf(leagueId);
  const pts = new Map<string, number>(); for (const r of all<any>('SELECT s.* FROM period_scores s JOIN periods p ON p.id = s.period_id WHERE p.league_id = ?', leagueId)) pts.set(`${r.team_id}|${r.period_id}`, r.points);
  const rows = new Map<string, Standing>(teams.map((t) => [t.id, { teamId: t.id, rank: 0, played: 0, won: 0, lost: 0, tied: 0, table: 0, pf: 0, pa: 0, form: [], history: [], liveRank: 0 }]));
  const ms = all<MatchupRow>("SELECT * FROM matchups WHERE league_id = ? AND stage = 'regular'", leagueId);
  const livePts = new Map<string, { table: number; pf: number }>();
  for (const p of ps) {
    if (p.status === 'upcoming' || (p.stage !== 'regular' && s.format !== 'points')) continue; const fin = p.status === 'final'; const ranked = teams.map((t) => ({ id: t.id, v: pts.get(`${t.id}|${p.id}`) ?? 0 })).sort((a, b) => b.v - a.v); const bonus = new Map<string, number>();
    if (s.format === 'custom') ranked.forEach((x, i) => bonus.set(x.id, (i < teams.length / 2 ? s.table.topHalf : 0) + (i === 0 ? s.table.topScore : 0)));
    const gain = new Map<string, number>();
    if (s.format !== 'points') for (const m of ms.filter((x) => x.period_id === p.id)) {
      if (!m.home || !m.away) continue; const a = pts.get(`${m.home}|${p.id}`) ?? 0, b = pts.get(`${m.away}|${p.id}`) ?? 0; const h = rows.get(m.home)!, w = rows.get(m.away)!;
      gain.set(m.home, a > b ? s.table.win : a === b ? s.table.tie : 0); gain.set(m.away, b > a ? s.table.win : a === b ? s.table.tie : 0); if (!fin) continue;
      h.played++; w.played++; h.pa += b; w.pa += a; if (a > b) { h.won++; w.lost++; h.form.push('W'); w.form.push('L'); } else if (b > a) { w.won++; h.lost++; w.form.push('W'); h.form.push('L'); } else { h.tied++; w.tied++; h.form.push('T'); w.form.push('T'); }
    }
    for (const t of teams) { const r = rows.get(t.id)!; const v = pts.get(`${t.id}|${p.id}`) ?? 0; const g = (gain.get(t.id) ?? 0) + (bonus.get(t.id) ?? 0); if (fin) { r.pf += v; r.table += g; r.history.push(v); if (s.format === 'points') r.played++; } else { const x = livePts.get(t.id) ?? { table: 0, pf: 0 }; livePts.set(t.id, { table: x.table + g, pf: x.pf + v }); } }
  }
  const cmp = (a: { table: number; pf: number }, b: { table: number; pf: number }) => (s.format === 'points' ? 0 : b.table - a.table) || b.pf - a.pf;
  const list = [...rows.values()].sort((a, b) => cmp(a, b)); list.forEach((r, i) => { r.rank = i + 1; r.pf = r1(r.pf); r.pa = r1(r.pa); });
  const live = list.map((r) => ({ id: r.teamId, table: r.table + (livePts.get(r.teamId)?.table ?? 0), pf: r.pf + (livePts.get(r.teamId)?.pf ?? 0) })).sort(cmp); live.forEach((x, i) => { rows.get(x.id)!.liveRank = i + 1; });
  return list;
}

/** Points by match for one player inside a league's season. */
export function playerLog(playerId: string, seasonId: string, s: LeagueSettings) {
  return all<MatchRow>('SELECT m.* FROM matches m JOIN player_stats p ON p.match_id = m.id WHERE p.player_id = ? AND m.season_id = ? ORDER BY m.start_at', playerId, seasonId).map((m) => { const p = playerById.get(playerId)!; const x = matchPoints(m, s).get(playerId)!; return { matchId: m.id, number: m.number, vs: m.home === p.team ? m.away : m.home, startAt: m.start_at, status: m.status, points: x.total, items: x.items, line: x.line }; }).filter((x) => x.line.xi || x.line.impact);
}
export function seasonTotals(seasonId: string, s: LeagueSettings) {
  const out = new Map<string, { points: number; matches: number; last: number[]; runs: number; wickets: number; catches: number; sixes: number }>(); if (season(seasonId).status === 'upcoming' && !get("SELECT 1 FROM matches WHERE season_id = ? AND status <> 'upcoming' LIMIT 1", seasonId)) return out;
  for (const m of all<MatchRow>("SELECT * FROM matches WHERE season_id = ? AND status NOT IN ('upcoming','delayed') ORDER BY start_at", seasonId)) for (const [id, x] of matchPoints(m, s)) { if (!x.line.xi && !x.line.impact) continue; const o = out.get(id) ?? { points: 0, matches: 0, last: [], runs: 0, wickets: 0, catches: 0, sixes: 0 }; o.points = r1(o.points + x.total); o.matches++; o.last.push(x.total); if (o.last.length > 6) o.last.shift(); o.runs += x.line.runs; o.wickets += x.line.wickets; o.catches += x.line.catches; o.sixes += x.line.sixes; out.set(id, o); }
  return out;
}
export const isLocked = (playerId: string, leagueId: string) => { const l = leagueRow(leagueId); const p = currentPeriod(leagueId); return !!p && p.status !== 'final' && playerPeriod(playerId, periodMatches(p.id), settingsOf(l), now(l.season_id)).locked; };
export { matchRow };
