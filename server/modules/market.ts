import { all, get, run, tx } from '../db/index.ts';
import { AppError, bad, J, log, missing, newId, nope } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';
import { rosterSize, squadProblems } from '../../shared/rules.ts';
import type { LeagueSettings } from '../../shared/types.ts';
import { asSquad, nameOf, playerById, valuesFor } from './players.ts';
import { currentPeriod, leagueRow, settingsOf, squadOf, teamsOf, type LeagueRow, type TeamRow } from './leagues.ts';
import { now } from './seasons.ts';
import { isLocked, rescore } from './scoring.ts';
import { notifyLeague, notifyTeam, record } from './notify.ts';

const names = (ids: string[]) => ids.map(nameOf).join(', ');
const owner = (leagueId: string, playerId: string) => get<{ team_id: string }>('SELECT team_id FROM rosters WHERE league_id = ? AND player_id = ?', leagueId, playerId)?.team_id ?? null;
const open = (l: LeagueRow) => { if (l.status !== 'active') throw bad(l.status === 'complete' ? 'This season is over.' : 'Squads open for changes once the auction is finished.'); };
const changed = (leagueId: string, what = 'rosters') => { publish(`league:${leagueId}`, 'changed', { what }); const p = currentPeriod(leagueId); if (p && p.status !== 'final') rescore(leagueId, p.id); };

// ============ trades
interface TradeRow { id: string; league_id: string; from_team: string; to_team: string; give: string; get: string; note: string | null; status: string; votes: string; reason: string | null; created_at: number; expires_at: number; decided_at: number | null }
const trade = (id: string, leagueId: string) => { const t = get<TradeRow>('SELECT * FROM trades WHERE id = ? AND league_id = ?', id, leagueId); if (!t) throw missing('That trade no longer exists.'); return t; };
const parts = (t: TradeRow) => ({ give: JSON.parse(t.give) as string[], get: JSON.parse(t.get) as string[] });
const teamName = (id: string) => get<{ name: string }>('SELECT name FROM teams WHERE id = ?', id)?.name ?? 'A team';
export const tradeOut = (t: TradeRow) => ({ id: t.id, from: t.from_team, to: t.to_team, ...parts(t), note: t.note, status: t.status, votes: JSON.parse(t.votes), reason: t.reason, createdAt: t.created_at, expiresAt: t.expires_at, decidedAt: t.decided_at });
export const listTrades = (leagueId: string) => all<TradeRow>('SELECT * FROM trades WHERE league_id = ? ORDER BY created_at DESC LIMIT 80', leagueId).map(tradeOut);

function checkTrade(leagueId: string, s: LeagueSettings, from: string, to: string, give: string[], want: string[]) {
  if (give.some((id) => owner(leagueId, id) !== from) || want.some((id) => owner(leagueId, id) !== to)) return 'One of those players has moved to another team.';
  for (const [team, out, inn] of [[from, give, want], [to, want, give]] as const) { const squad = [...squadOf(team).filter((p) => !out.includes(p.id)), ...inn.map(asSquad)]; const p = squadProblems(squad, s); if (p.length) return `${teamName(team)}: ${p.join(' ')}`; }
  return null;
}
export function propose(l: LeagueRow, team: TeamRow, input: { to: string; give: string[]; get: string[]; note?: string }) {
  open(l); const s = settingsOf(l); if (!s.trades.enabled) throw bad('Trades are turned off in this league.'); const p = currentPeriod(l.id); if (s.trades.deadlinePeriod && p && p.idx + 1 > s.trades.deadlinePeriod) throw bad('The trade deadline has passed.');
  if (input.to === team.id) throw bad('Pick another team.'); const other = get<TeamRow>('SELECT * FROM teams WHERE id = ? AND league_id = ?', input.to, l.id); if (!other) throw missing('That team is not in this league.'); if (!input.give.length || !input.get.length) throw bad('Choose at least one player on each side.'); if (new Set([...input.give, ...input.get]).size !== input.give.length + input.get.length) throw bad('A player is listed twice.');
  const why = checkTrade(l.id, s, team.id, input.to, input.give, input.get); if (why) throw new AppError(422, why, 'trade'); const id = newId(); const t = now(l.season_id);
  run("INSERT INTO trades (id,league_id,from_team,to_team,give,get,note,status,created_at,expires_at) VALUES (?,?,?,?,?,?,?,'pending',?,?)", id, l.id, team.id, input.to, J(input.give), J(input.get), input.note ?? null, t, t + s.trades.expiryHours * 36e5);
  notifyTeam(input.to, { league: l.id, kind: 'trades', title: `${team.name} offered you a trade`, body: `You get ${names(input.give)}. They get ${names(input.get)}.`, link: `/league/${l.id}/moves` }); publish(`league:${l.id}`, 'changed', { what: 'trades' });
  if (!other.user_id) setTimeout(() => { try { botReply(l.id, id); } catch (e) { log('bot trade', e); } }, 1500 + Math.random() * 2000).unref?.(); return id;
}
function botReply(leagueId: string, id: string) {
  const t = trade(id, leagueId); if (t.status !== 'pending') return; const v = valuesFor(settingsOf(leagueRow(leagueId))); const { give, get: want } = parts(t); const worth = (ids: string[]) => ids.reduce((n, x) => n + (v.get(x) ?? 1) ** 1.12 + playerById.get(x)!.projection / 6, 0);
  if (worth(give) >= worth(want) * 1.03) accept(leagueRow(leagueId), get<TeamRow>('SELECT * FROM teams WHERE id = ?', t.to_team)!, id); else decide(t, 'rejected', 'They want more value coming back.');
}
function decide(t: TradeRow, status: string, reason: string | null = null) {
  run('UPDATE trades SET status = ?, reason = ?, decided_at = ? WHERE id = ?', status, reason, now(leagueRow(t.league_id).season_id), t.id); const msg: Record<string, string> = { rejected: `${teamName(t.to_team)} turned down your trade`, vetoed: 'Your trade was vetoed', expired: 'Your trade offer expired', cancelled: 'A trade was called off' };
  if (msg[status]) notifyTeam(t.from_team, { league: t.league_id, kind: 'trades', title: msg[status], body: reason ?? 'No players moved.', link: `/league/${t.league_id}/moves` }); if (status === 'vetoed') notifyTeam(t.to_team, { league: t.league_id, kind: 'trades', title: msg.vetoed, body: reason ?? 'No players moved.', link: `/league/${t.league_id}/moves` }); publish(`league:${t.league_id}`, 'changed', { what: 'trades' });
}
const voters = (t: TradeRow) => all<{ user_id: string }>('SELECT user_id FROM teams WHERE league_id = ? AND user_id IS NOT NULL AND id NOT IN (?,?)', t.league_id, t.from_team, t.to_team).map((x) => x.user_id);
export function accept(l: LeagueRow, team: TeamRow, id: string) {
  open(l); const t = trade(id, l.id); if (t.status !== 'pending') throw bad('That offer is no longer open.'); if (t.to_team !== team.id) throw nope('Only the team that received the offer can accept it.'); const s = settingsOf(l); const x = parts(t); const why = checkTrade(l.id, s, t.from_team, t.to_team, x.give, x.get); if (why) { decide(t, 'cancelled', why); throw new AppError(409, why, 'trade'); }
  const parties = [t.from_team, t.to_team].map((id) => get<{ user_id: string | null }>('SELECT user_id FROM teams WHERE id = ?', id)!.user_id); let review = s.trades.review; if (review === 'commissioner' && parties.includes(l.commissioner)) review = 'vote'; // nobody approves their own trade
  if (review === 'none' || (review === 'vote' && !voters(t).length)) return execute(t);
  run("UPDATE trades SET status = 'review', expires_at = ? WHERE id = ?", now(l.season_id) + 24 * 36e5, id); notifyLeague(l.id, { kind: 'trades', title: review === 'vote' ? 'A trade is up for a vote' : 'A trade needs approval', body: `${teamName(t.from_team)} and ${teamName(t.to_team)} have agreed a trade.`, link: `/league/${l.id}/moves` }); publish(`league:${l.id}`, 'changed', { what: 'trades' });
}
/** Swap the players, unless one is mid-round; then the trade waits for the round to finish. */
function execute(t: TradeRow) {
  const { give, get: want } = parts(t); const l = leagueRow(t.league_id); const s = settingsOf(l); if ([...give, ...want].some((id) => isLocked(id, l.id))) { run("UPDATE trades SET status = 'scheduled', reason = ? WHERE id = ?", 'Goes through when this round ends: a player involved has already started a match.', t.id); publish(`league:${l.id}`, 'changed', { what: 'trades' }); return; }
  const why = checkTrade(l.id, s, t.from_team, t.to_team, give, want); if (why) return decide(t, 'cancelled', why); const at = Date.now();
  tx(() => { for (const id of give) run("UPDATE rosters SET team_id = ?, via = 'trade', at = ? WHERE league_id = ? AND player_id = ?", t.to_team, at, l.id, id); for (const id of want) run("UPDATE rosters SET team_id = ?, via = 'trade', at = ? WHERE league_id = ? AND player_id = ?", t.from_team, at, l.id, id); run("UPDATE trades SET status = 'complete', reason = NULL, decided_at = ? WHERE id = ?", now(l.season_id), t.id); record(l.id, 'trade', t.from_team, { to: t.to_team, give, get: want }); voidStale(l.id); });
  for (const [team, g] of [[t.from_team, want], [t.to_team, give]] as const) notifyTeam(team, { league: l.id, kind: 'trades', title: 'Trade complete', body: `${names(g)} joined your squad.`, link: `/league/${l.id}/team` }); changed(l.id);
}
/** Offers that mention a player who has since moved can never happen, so close them. */
function voidStale(leagueId: string) { for (const t of all<TradeRow>("SELECT * FROM trades WHERE league_id = ? AND status IN ('pending','review','scheduled')", leagueId)) { const x = parts(t); if (x.give.some((id) => owner(leagueId, id) !== t.from_team) || x.get.some((id) => owner(leagueId, id) !== t.to_team)) decide(t, 'cancelled', 'A player in this trade has moved.'); } }
export function tradeAction(l: LeagueRow, userId: string, team: TeamRow, id: string, action: 'accept' | 'reject' | 'cancel' | 'approve' | 'veto' | 'vote_yes' | 'vote_no') {
  if (action === 'accept') return accept(l, team, id); const t = trade(id, l.id);
  if (action === 'reject') { if (t.to_team !== team.id || t.status !== 'pending') throw nope(); return decide(t, 'rejected'); } if (action === 'cancel') { if (t.from_team !== team.id || t.status !== 'pending') throw nope('Only an unanswered offer can be withdrawn.'); return decide(t, 'withdrawn'); }
  if (t.status !== 'review') throw bad('That trade is not under review.'); const party = [t.from_team, t.to_team].includes(team.id);
  if (action === 'approve' || action === 'veto') { if (l.commissioner !== userId) throw nope(); if (party) throw nope('You are part of this trade, so the other managers decide.'); return action === 'approve' ? execute(t) : decide(t, 'vetoed', 'The commissioner vetoed it.'); }
  if (party) throw nope('Teams in the trade cannot vote on it.'); const votes = { ...JSON.parse(t.votes), [userId]: action === 'vote_yes' }; run('UPDATE trades SET votes = ? WHERE id = ?', J(votes), id); const all_ = voters(t); const no = Object.values(votes).filter((v) => !v).length, yes = Object.values(votes).filter(Boolean).length;
  if (no > all_.length / 2) return decide(t, 'vetoed', 'The league voted it down.'); if (yes >= all_.length / 2) return execute(t); publish(`league:${l.id}`, 'changed', { what: 'trades' });
}

// ============ free agents and waivers
type Waiver = { until: number | null; reason: string } | null;
/** Not up for grabs until its claims are settled. A claim can outlast the waiver clock when its bidder is waiting for a locked player to be free to drop. */
export const waiverState = (l: LeagueRow, s: LeagueSettings, playerId: string): Waiver => onWaivers(l, s, playerId) ?? (get("SELECT 1 FROM claims WHERE league_id = ? AND add_id = ? AND status = 'pending'", l.id, playerId) ? { until: null, reason: 'Waiting on a claim' } : null);
function onWaivers(l: LeagueRow, s: LeagueSettings, playerId: string): Waiver {
  if (s.waivers.type === 'free') return null; const t = now(l.season_id); const w = get<{ until: number }>('SELECT until FROM waiver_wire WHERE league_id = ? AND player_id = ? AND until > ?', l.id, playerId, t); if (w) return { until: w.until, reason: 'Recently dropped' };
  return isLocked(playerId, l.id) ? { until: null, reason: 'In play this round' } : null;
}
function checkAdd(l: LeagueRow, s: LeagueSettings, team: TeamRow, add: string, drop: string | null): string | null {
  if (!playerById.has(add)) return 'Unknown player.'; if (owner(l.id, add)) return `${nameOf(add)} already has a team.`; if (drop && owner(l.id, drop) !== team.id) return `${nameOf(drop)} is not in your squad.`; if (drop && isLocked(drop, l.id)) return `${nameOf(drop)} is locked until this round ends.`;
  const squad = [...squadOf(team.id).filter((p) => p.id !== drop), asSquad(add)]; if (squad.length > rosterSize(s)) return 'Your squad is full. Choose someone to drop.'; const p = squadProblems(squad, s); if (p.length) return p.join(' ');
  if (s.waivers.addsPerPeriod) { const cp = currentPeriod(l.id); const n = get<{ n: number }>("SELECT count(*) n FROM activity WHERE league_id = ? AND team_id = ? AND type = 'add' AND json_extract(data,'$.period') = ?", l.id, team.id, cp?.name ?? '')!.n; if (n >= s.waivers.addsPerPeriod) return `You have used all ${s.waivers.addsPerPeriod} pickups for ${cp?.name}.`; } return null;
}
function doAdd(l: LeagueRow, s: LeagueSettings, team: TeamRow, add: string, drop: string | null, bid: number) {
  if (drop) doDrop(l, s, team, drop, true); run('INSERT INTO rosters (league_id,player_id,team_id,via,price,at) VALUES (?,?,?,?,?,?)', l.id, add, team.id, bid ? 'waiver' : 'free agent', bid, Date.now()); run('DELETE FROM waiver_wire WHERE league_id = ? AND player_id = ?', l.id, add); record(l.id, 'add', team.id, { playerId: add, drop, bid, period: currentPeriod(l.id)?.name ?? '' }); voidStale(l.id);
}
function doDrop(l: LeagueRow, s: LeagueSettings, team: TeamRow, id: string, silent = false) { run('DELETE FROM rosters WHERE league_id = ? AND player_id = ? AND team_id = ?', l.id, id, team.id); if (s.waivers.type !== 'free' && s.waivers.hours) run('INSERT INTO waiver_wire VALUES (?,?,?) ON CONFLICT DO UPDATE SET until = excluded.until', l.id, id, now(l.season_id) + s.waivers.hours * 36e5); if (!silent) record(l.id, 'drop', team.id, { playerId: id }); }
export function drop(l: LeagueRow, team: TeamRow, id: string) { open(l); if (owner(l.id, id) !== team.id) throw bad('That player is not in your squad.'); if (isLocked(id, l.id)) throw new AppError(409, `${nameOf(id)} is locked until this round ends.`, 'locked'); tx(() => { doDrop(l, settingsOf(l), team, id); voidStale(l.id); }); changed(l.id); }
/** Free agents join at once. Anyone on waivers becomes a claim that is settled later. */
export function pickup(l: LeagueRow, team: TeamRow, input: { add: string; drop: string | null; bid: number }): 'added' | 'claimed' {
  open(l); const s = settingsOf(l); const w = waiverState(l, s, input.add); const why = checkAdd(l, s, team, input.add, input.drop); if (why && !(w && /locked until/.test(why))) throw new AppError(422, why, 'pickup');
  if (!w) { tx(() => doAdd(l, s, team, input.add, input.drop, 0)); changed(l.id); return 'added'; }
  if (s.waivers.type === 'faab' && input.bid > team.faab) throw bad(`You have ${team.faab} left in your waiver budget.`); if (get("SELECT 1 FROM claims WHERE team_id = ? AND add_id = ? AND status = 'pending'", team.id, input.add)) throw bad('You already have a claim in for that player.');
  run("INSERT INTO claims (id,league_id,team_id,add_id,drop_id,bid,rank,status,created_at) VALUES (?,?,?,?,?,?,?,'pending',?)", newId(), l.id, team.id, input.add, input.drop, s.waivers.type === 'faab' ? input.bid : 0, get<{ n: number }>("SELECT count(*) n FROM claims WHERE team_id = ? AND status = 'pending'", team.id)!.n, now(l.season_id)); publish(`user:${team.user_id}`, 'claims', {}); return 'claimed';
}
export function cancelClaim(team: TeamRow, id: string) { if (!run("UPDATE claims SET status = 'cancelled' WHERE id = ? AND team_id = ? AND status = 'pending'", id, team.id).changes) throw missing('That claim is already settled.'); }
export const myClaims = (teamId: string) => all<any>('SELECT * FROM claims WHERE team_id = ? ORDER BY created_at DESC LIMIT 40', teamId).map((c) => ({ id: c.id, add: c.add_id, drop: c.drop_id, bid: c.bid, status: c.status, reason: c.reason, createdAt: c.created_at }));

export function processClaims(leagueId: string) {
  const l = leagueRow(leagueId); if (l.status !== 'active') return; const s = settingsOf(l); let moved = false; const waiting = new Set<string>(); const fail = (c: any, reason: string) => { run("UPDATE claims SET status = 'failed', reason = ?, decided_at = ? WHERE id = ?", reason, now(l.season_id), c.id); notifyTeam(c.team_id, { league: l.id, kind: 'waivers', title: `No luck with ${nameOf(c.add_id)}`, body: reason, link: `/league/${l.id}/moves` }); };
  tx(() => {
    for (let guard = 0; guard < 300; guard++) {
      const ready = all<any>("SELECT c.*, t.waiver_rank FROM claims c JOIN teams t ON t.id = c.team_id WHERE c.league_id = ? AND c.status = 'pending' ORDER BY c.bid DESC, t.waiver_rank, c.rank", l.id).filter((c) => !waiting.has(c.add_id) && !onWaivers(l, s, c.add_id)); const c = ready[0]; if (!c) break;
      const team = get<TeamRow>('SELECT * FROM teams WHERE id = ?', c.team_id)!;
      // The best bid must not lose just because the player going out has already started. Hold every claim on this player until the round is over.
      if (!owner(l.id, c.add_id) && c.bid <= team.faab && c.drop_id && owner(l.id, c.drop_id) === team.id && isLocked(c.drop_id, l.id)) { waiting.add(c.add_id); continue; }
      const why = owner(l.id, c.add_id) ? 'Another team’s claim won.' : c.bid > team.faab ? 'Not enough waiver budget left.' : checkAdd(l, s, team, c.add_id, c.drop_id); if (why) { fail(c, why); continue; }
      doAdd(l, s, team, c.add_id, c.drop_id, c.bid); if (c.bid) run('UPDATE teams SET faab = faab - ? WHERE id = ?', c.bid, team.id); run('UPDATE teams SET waiver_rank = waiver_rank - 1 WHERE league_id = ? AND waiver_rank > ?', l.id, team.waiver_rank); run('UPDATE teams SET waiver_rank = ? WHERE id = ?', teamsOf(l.id).length, team.id);
      run("UPDATE claims SET status = 'won', decided_at = ? WHERE id = ?", now(l.season_id), c.id); moved = true; notifyTeam(team.id, { league: l.id, kind: 'waivers', title: `You got ${nameOf(c.add_id)}`, body: c.bid ? `Won for ${c.bid} of your waiver budget.` : 'Your waiver claim went through.', link: `/league/${l.id}/team` });
      for (const o of all<any>("SELECT * FROM claims WHERE league_id = ? AND add_id = ? AND status = 'pending'", l.id, c.add_id)) fail(o, c.bid > o.bid ? `${team.name} bid more.` : `${team.name} had priority.`);
    }
  }); if (moved) changed(l.id);
}
/** Runs on a timer, and whenever a practice clock jumps. Everything here is safe to repeat. */
export function housekeeping(leagueId: string) {
  const l = leagueRow(leagueId); if (l.status !== 'active') return; const t = now(l.season_id);
  for (const x of all<TradeRow>("SELECT * FROM trades WHERE league_id = ? AND status = 'pending' AND expires_at <= ?", l.id, t)) decide(x, 'expired'); for (const x of all<TradeRow>("SELECT * FROM trades WHERE league_id = ? AND status = 'review' AND expires_at <= ?", l.id, t)) { const reviewVote = settingsOf(l).trades.review === 'vote' || [x.from_team, x.to_team].some((id) => get<{ user_id: string | null }>('SELECT user_id FROM teams WHERE id = ?', id)?.user_id === l.commissioner); if (reviewVote) execute(x); }
  for (const x of all<TradeRow>("SELECT * FROM trades WHERE league_id = ? AND status = 'scheduled'", l.id)) if (![...parts(x).give, ...parts(x).get].some((id) => isLocked(id, l.id))) execute(x);
  processClaims(l.id); const p = currentPeriod(l.id); if (p && p.status === 'upcoming' && p.starts_at <= t) rescore(l.id, p.id);
}
