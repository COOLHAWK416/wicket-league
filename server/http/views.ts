import { all, get } from '../db/index.ts';
import { r1 } from '../../shared/scoring.ts';
import { rosterSize } from '../../shared/rules.ts';
import type { UserRow } from '../modules/auth.ts';
import { access, currentPeriod, leagueRow, myTeam, periodsOf, rosterRows, settingsOf, teamsOf, type LeagueRow, type MatchupRow, type PeriodRow, type TeamRow } from '../modules/leagues.ts';
import { brief, matchRow, metaOf, cardOf, now, REAL, season, seasonMatches, type MatchRow } from '../modules/seasons.ts';
import { lineupFor, matchPoints, periodMatches, playerLog, playerPeriod, seasonTotals, standings, teamPeriod } from '../modules/scoring.ts';
import { playerById, players, valuesFor } from '../modules/players.ts';
import { practiceView } from '../modules/practice.ts';
import { activity } from '../modules/notify.ts';
import { waiverState } from '../modules/market.ts';
import { deliveries, sheetOf } from '../modules/ingest.ts';

export const teamView = (t: TeamRow & { username?: string | null; avatar?: string | null }) => ({ id: t.id, name: t.name, crest: JSON.parse(t.crest), budget: t.budget, faab: t.faab, waiverRank: t.waiver_rank, seat: t.seat, userId: t.user_id, manager: t.user_id ? (t.username ?? 'Manager') : 'Computer', avatar: t.avatar ? JSON.parse(t.avatar) : null, bot: !t.user_id });
export const teamViews = (leagueId: string) => all<any>('SELECT t.*, u.username, u.avatar FROM teams t LEFT JOIN users u ON u.id = t.user_id WHERE t.league_id = ? ORDER BY t.seat', leagueId).map(teamView);
const seasonView = (id: string) => { const s = season(id); return { id: s.id, name: s.name, kind: s.kind, startsAt: s.starts_at, endsAt: s.ends_at, now: now(s), fixtures: get<{ n: number }>('SELECT count(*) n FROM matches WHERE season_id = ?', id)!.n }; };
export const periodView = (p: PeriodRow) => ({ id: p.id, idx: p.idx, name: p.name, stage: p.stage, startsAt: p.starts_at, endsAt: p.ends_at, status: p.status, matches: get<{ n: number }>('SELECT count(*) n FROM period_matches WHERE period_id = ?', p.id)!.n });
const pts = (teamId: string | null, periodId: string) => (teamId ? get<{ points: number; projected: number }>('SELECT points, projected FROM period_scores WHERE team_id = ? AND period_id = ?', teamId, periodId) : undefined) ?? { points: 0, projected: 0 };
export const matchupView = (m: MatchupRow) => ({ id: m.id, periodId: m.period_id, stage: m.stage, slot: m.slot, home: m.home, away: m.away, a: pts(m.home, m.period_id), b: pts(m.away, m.period_id), winner: m.winner, final: !!m.final });
export const matchups = (leagueId: string, periodId?: string) => all<MatchupRow>(`SELECT x.* FROM matchups x JOIN periods p ON p.id = x.period_id WHERE x.league_id = ? ${periodId ? 'AND x.period_id = ?' : ''} ORDER BY p.idx, x.slot`, ...(periodId ? [leagueId, periodId] : [leagueId])).map(matchupView);

export function leagueCard(l: LeagueRow, userId: string) {
  const team = myTeam(l.id, userId); const s = settingsOf(l); const rank = team && l.status !== 'forming' ? standings(l.id).find((r) => r.teamId === team.id) : null; const p = currentPeriod(l.id); const m = team && p ? get<MatchupRow>('SELECT * FROM matchups WHERE period_id = ? AND (home = ? OR away = ?)', p.id, team.id, team.id) : null; const names = new Map(teamsOf(l.id).map((t) => [t.id, t]));
  const side = (id: string | null) => (id && names.get(id) ? { id, name: names.get(id)!.name, crest: JSON.parse(names.get(id)!.crest), ...pts(id, p!.id) } : null);
  return { id: l.id, name: l.name, crest: JSON.parse(l.crest), status: l.status, privacy: l.privacy, format: s.format, managers: s.managers, joined: names.size, season: seasonView(l.season_id), commissioner: l.commissioner === userId, champion: l.champion, team: team ? { id: team.id, name: team.name, crest: JSON.parse(team.crest) } : null, rank: rank ? { rank: rank.liveRank, won: rank.won, lost: rank.lost, tied: rank.tied, pf: rank.pf } : null, period: p ? periodView(p) : null, matchup: m && p ? { id: m.id, me: side(team!.id), them: side(m.home === team!.id ? m.away : m.home) } : null, auctionAt: get<{ scheduled_at: number | null }>('SELECT scheduled_at FROM auctions WHERE league_id = ?', l.id)?.scheduled_at ?? null };
}
export function leagueFull(leagueId: string, u: UserRow) {
  const { league: l, team, settings, commissioner } = access(leagueId, u.id); const cp = currentPeriod(l.id); const ms = seasonMatches(l.season_id); const live = ms.filter((m) => ['live', 'break', 'interrupted'].includes(m.status)); const t = now(l.season_id);
  return { id: l.id, name: l.name, crest: JSON.parse(l.crest), status: l.status, privacy: l.privacy, code: team || commissioner ? l.code : null, commissioner, commissionerId: l.commissioner, champion: l.champion, settings, season: seasonView(l.season_id), teams: teamViews(l.id), myTeamId: team?.id ?? null, auctionAt: get<{ scheduled_at: number | null }>('SELECT scheduled_at FROM auctions WHERE league_id = ?', l.id)?.scheduled_at ?? null,
    periods: periodsOf(l.id).map(periodView), currentPeriodId: cp?.id ?? null, matchups: cp ? matchups(l.id, cp.id) : [], standings: standings(l.id), practice: practiceView(l.season_id), live: live.map(brief), next: ms.filter((m) => m.status === 'upcoming' && m.start_at > t - 6e4).slice(0, 5).map(brief), recent: ms.filter((m) => m.status === 'completed').slice(-4).reverse().map(brief), activity: activity(l.id, undefined, 14), leaders: leaders(l, settings).slice(0, 5) };
}
function leaders(l: LeagueRow, s = settingsOf(l)) { const own = new Map(all<{ player_id: string; team_id: string }>('SELECT player_id, team_id FROM rosters WHERE league_id = ?', l.id).map((r) => [r.player_id, r.team_id])); return [...seasonTotals(l.season_id, s)].map(([id, x]) => ({ id, teamId: own.get(id) ?? null, points: x.points, matches: x.matches, avg: r1(x.points / x.matches), last: x.last, runs: x.runs, wickets: x.wickets, catches: x.catches, sixes: x.sixes })).sort((a, b) => b.points - a.points); }

/** Everything a player table needs, for one league (or with default rules when there is no league). */
export function playerList(l: LeagueRow | null, s: ReturnType<typeof settingsOf>) {
  const own = new Map(l ? all<{ player_id: string; team_id: string; price: number }>('SELECT player_id, team_id, price FROM rosters WHERE league_id = ?', l.id).map((r) => [r.player_id, r]) : []); const v = valuesFor(s); const tot = seasonTotals(l?.season_id ?? REAL, s); const cp = l ? currentPeriod(l.id) : null; const ms = cp ? periodMatches(cp.id) : []; const t = l ? now(l.season_id) : Date.now();
  return players.map((p) => { const x = tot.get(p.id); const o = own.get(p.id); const pp = ms.length ? playerPeriod(p.id, ms, s, t) : null; return { id: p.id, value: v.get(p.id)!, teamId: o?.team_id ?? null, price: o?.price ?? null, points: x?.points ?? 0, matches: x?.matches ?? 0, avg: x ? r1(x.points / x.matches) : 0, last: x?.last ?? [], runs: x?.runs ?? 0, wickets: x?.wickets ?? 0, catches: x?.catches ?? 0, sixes: x?.sixes ?? 0, now: pp ? { points: pp.points, projected: pp.projected, state: pp.state, locked: pp.locked, next: pp.matches.find((m) => m.status === 'upcoming') ?? pp.matches.at(-1) ?? null, count: pp.matches.length } : null, waiver: l && l.status === 'active' && !o ? waiverState(l, s, p.id) : null }; });
}
export function playerDetail(id: string, l: LeagueRow | null, s: ReturnType<typeof settingsOf>) {
  const p = playerById.get(id)!; const seasonId = l?.season_id ?? REAL; const log = playerLog(id, seasonId, s); const t = now(seasonId); const own = l ? get<{ team_id: string; price: number; via: string }>('SELECT team_id, price, via FROM rosters WHERE league_id = ? AND player_id = ?', l.id, id) : null; const lot = l ? get<any>("SELECT * FROM lots WHERE league_id = ? AND player_id = ? AND status = 'sold'", l.id, id) : null;
  return { player: p, value: valuesFor(s).get(id), log, upcoming: seasonMatches(seasonId).filter((m) => m.status === 'upcoming' && m.start_at > t && (m.home === p.team || m.away === p.team)).slice(0, 5).map(brief), owner: own ? { teamId: own.team_id, price: own.price, via: own.via } : null, sold: lot ? { teamId: lot.team_id, price: lot.price } : null, locked: false, waiver: l && l.status === 'active' && !own ? waiverState(l, s, id) : null };
}
export function teamDetail(leagueId: string, teamId: string, u: UserRow, periodId?: string) {
  const { league: l, settings: s } = access(leagueId, u.id); const team = teamsOf(leagueId).find((t) => t.id === teamId)!; const ps = periodsOf(leagueId); const p = ps.find((x) => x.id === periodId) ?? currentPeriod(leagueId); const v = valuesFor(s); const rows = rosterRows(teamId);
  return { team: teamViews(leagueId).find((t) => t.id === teamId), period: p ? periodView(p) : null, lineup: p && l.status !== 'forming' && l.status !== 'auction' ? teamPeriod(team, p, s) : null, saved: p && l.status !== 'forming' && l.status !== 'auction' ? lineupFor(team, p, s) : null, roster: rows.map((r) => ({ id: r.player_id, via: r.via, price: r.price, value: v.get(r.player_id)! })), size: rosterSize(s), points: standings(leagueId).find((r) => r.teamId === teamId), scores: ps.map((x) => ({ idx: x.idx, name: x.name, status: x.status, ...pts(teamId, x.id) })) };
}
export function matchView(id: string, l: LeagueRow | null, s: ReturnType<typeof settingsOf>) {
  const m = matchRow(id)!; const card = cardOf(m); const p = matchPoints(m, s); const own = new Map(l ? all<{ player_id: string; team_id: string }>('SELECT player_id, team_id FROM rosters WHERE league_id = ?', l.id).map((r) => [r.player_id, r.team_id]) : []); const ds = deliveries(id); const sheet = card?.sheet ? sheetOf(id) : null;
  return { match: metaOf(m), card, points: [...p].map(([pid, x]) => ({ id: pid, points: x.total, items: x.items, teamId: own.get(pid) ?? null })).sort((a, b) => b.points - a.points), balls: ds.slice(-60).reverse(), shots: ds.filter((d) => d.shot && d.runsBat > 0).map((d) => ({ i: d.innings, a: d.shot!.angle, r: d.shot!.reach, v: d.runsBat, b: d.batter })), worm: [1, 2].map((n) => { let t = 0; const out: number[] = [0]; let ov = 0; for (const d of ds.filter((x) => x.innings === n)) { while (d.over > ov) { out.push(t); ov++; } t += d.runsBat + d.extraRuns; } if (ds.some((x) => x.innings === n)) out.push(t); return out; }), corrections: get<{ n: number }>('SELECT count(*) n FROM corrections WHERE match_id = ?', id)!.n, updated: sheet ? { points: sheet.at || null, score: sheet.scoreAt } : null };
}
/** Season form for the players in a matchup: average, rank within their role, and what each did in this period's matches. */
function boxFor(ids: string[], l: LeagueRow, s: ReturnType<typeof settingsOf>, ms: MatchRow[]) {
  const tot = seasonTotals(l.season_id, s); const rank = new Map<string, number>();
  for (const role of ['WK', 'BAT', 'AR', 'BOWL']) players.filter((x) => x.role === role).map((x) => ({ id: x.id, v: tot.get(x.id)?.points ?? -1, pr: x.projection })).sort((a, b) => b.v - a.v || b.pr - a.pr).forEach((x, i) => rank.set(x.id, i + 1));
  const played = ms.filter((m) => m.status !== 'upcoming' && m.status !== 'delayed');
  return Object.fromEntries(ids.map((id) => { const x = tot.get(id); const team = playerById.get(id)?.team; const games = played.filter((m) => m.home === team || m.away === team).flatMap((m) => { const g = matchPoints(m, s).get(id); return g && (g.line.xi || g.line.impact) ? [{ matchId: m.id, vs: m.home === team ? m.away : m.home, points: g.total, items: g.items, line: g.line }] : []; });
    return [id, { rank: rank.get(id) ?? null, avg: x ? r1(x.points / x.matches) : null, matches: x?.matches ?? 0, games }]; }));
}
/** A head-to-head box score: both sides, every other matchup that week, and earlier meetings. */
export function matchupDetail(leagueId: string, mid: string, u: UserRow) {
  const { league: l, settings: s } = access(leagueId, u.id); const m = get<MatchupRow>('SELECT * FROM matchups WHERE id = ? AND league_id = ?', mid, leagueId); if (!m) return null;
  const ps = periodsOf(leagueId); const p = ps.find((x) => x.id === m.period_id)!; const sides = [m.home, m.away].map((id) => (id ? teamDetail(leagueId, id, u, p.id) : null));
  const ids = sides.flatMap((x) => (x?.lineup ? [...x.lineup.starters.map((y) => y.id), ...x.lineup.bench.map((y) => y.id)] : []));
  const names = new Map(ps.map((x) => [x.id, x.name]));
  const history = m.home && m.away ? all<MatchupRow>('SELECT x.* FROM matchups x JOIN periods p ON p.id = x.period_id WHERE x.league_id = ? AND x.id <> ? AND x.final = 1 AND ((x.home = ? AND x.away = ?) OR (x.home = ? AND x.away = ?)) ORDER BY p.idx', leagueId, m.id, m.home, m.away, m.away, m.home).map((x) => ({ ...matchupView(x), period: names.get(x.period_id) })) : [];
  return { matchup: matchupView(m), period: periodView(p), captainX: s.captainX, viceX: s.viceX, sides, week: matchups(leagueId, p.id), history, box: boxFor(ids, l, s, periodMatches(p.id)) };
}
/** Every matchup in one period, with who is still to play and each side's best scorer so far. */
export function scoreboard(leagueId: string, u: UserRow, periodId?: string) {
  const { league: l, settings: s } = access(leagueId, u.id); const ps = periodsOf(leagueId); const p = ps.find((x) => x.id === periodId) ?? currentPeriod(leagueId); if (!p) return { period: null, matchups: [], sides: {} };
  const ms = periodMatches(p.id); const on = l.status === 'active' || l.status === 'complete'; const sides: Record<string, { playing: number; toPlay: number; left: number; top: { id: string; points: number } | null }> = {};
  if (on) for (const t of teamsOf(leagueId)) { const r = teamPeriod(t, p, s, ms); const top = r.starters.filter((x) => x.state !== 'upcoming' && x.state !== 'none').toSorted((a, b) => b.counted - a.counted)[0];
    sides[t.id] = { playing: r.starters.filter((x) => x.state === 'live').length, toPlay: r.starters.filter((x) => x.state === 'upcoming').length, left: r.starters.reduce((n, x) => n + x.matches.filter((g) => g.status === 'upcoming' || g.status === 'delayed').length, 0), top: top ? { id: top.id, points: top.counted } : null }; }
  return { period: periodView(p), matchups: matchups(leagueId, p.id), sides };
}
export { leaders, leagueRow, type MatchRow };
