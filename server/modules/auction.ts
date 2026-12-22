import { all, get, run, tx } from '../db/index.ts';
import { AppError, bad, hashNum, J, log, newId, nope } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';
import { bidLimit, maxBidAny, rosterSize } from '../../shared/rules.ts';
import { grain, inRupees, money, onGrid, snap, stepAt } from '../../shared/money.ts';
import type { LeagueSettings, SquadPlayer } from '../../shared/types.ts';
import { asSquad, nameOf, playerById, players, valuesFor } from './players.ts';
import { leagueRow, rebuild, rosterRows, settingsOf, squadOf, teamsOf, periodsOf, type TeamRow } from './leagues.ts';
import { notifyLeague, notifyTeam, record } from './notify.ts';
import { rng } from '../lib/util.ts';

/**
 * Live auction. One Room per league; the server is the only clock and the only
 * judge. Every change is written before it is broadcast, so a restart resumes
 * from the last accepted bid and two bids can never both win.
 */
export interface Lot { id: string; seq: number; playerId: string; nominatedBy: string | null; bid: number; leader: string | null; value: number; bids: { teamId: string; amount: number; auto: boolean; at: number }[] }
export interface AuctionState {
  status: 'lobby' | 'live' | 'paused' | 'complete'; phase: 'nominating' | 'bidding' | 'reveal' | null; round: number; seq: number;
  queue: string[]; unsold: string[]; turn: number; lot: Lot | null; endsAt: number | null; span: number; left: number | null; pauseReason: string | null;
  outcome: { result: 'sold' | 'unsold'; playerId: string; teamId: string | null; price: number } | null; passes: number;
}
/** Made fresh for each room. A shared object would let one league's lists leak into another's. */
const lobby = (): AuctionState => ({ status: 'lobby', phase: null, round: 1, seq: 0, queue: [], unsold: [], turn: 0, lot: null, endsAt: null, span: 0, left: null, pauseReason: null, outcome: null, passes: 0 });
export interface AutoPrefs { enabled: boolean; maxSpend: number | null; starred: boolean; starredPct: number; autopilot: boolean }
export const AUTO_DEFAULT: AutoPrefs = { enabled: true, maxSpend: null, starred: false, starredPct: 100, autopilot: false };
interface Side { row: TeamRow; squad: SquadPlayer[]; budget: number }

export class Room {
  private quiet = false;
  readonly id: string; s: LeagueSettings; st: AuctionState; sides = new Map<string, Side>(); values: Map<string, number>;
  private timer: NodeJS.Timeout | null = null; private think: NodeJS.Timeout | null = null; private appetite = new Map<string, number>();
  constructor(id: string) {
    this.id = id; this.s = settingsOf(leagueRow(id)); this.values = valuesFor(this.s); this.st = { ...lobby(), ...JSON.parse(get<{ state: string }>('SELECT state FROM auctions WHERE league_id = ?', id)!.state) }; this.load();
  }
  load() { this.sides = new Map(teamsOf(this.id).map((row) => [row.id, { row, squad: squadOf(row.id), budget: row.budget }])); }
  private save() { run('UPDATE auctions SET state = ? WHERE league_id = ?', J(this.st), this.id); }
  private arm() { if (this.timer) clearTimeout(this.timer); this.timer = null; if (this.st.status === 'live' && this.st.endsAt) { this.timer = setTimeout(() => this.tick(), Math.max(0, this.st.endsAt - Date.now())); this.timer.unref?.(); } }
  private phase(p: AuctionState['phase'], seconds: number) { this.st.phase = p; this.st.span = seconds * 1000; this.st.endsAt = Date.now() + seconds * 1000; }
  private commit(event: string, extra: object = {}) { this.save(); this.arm(); publish(`auction:${this.id}`, event, { ...this.view(), ...extra }); this.plan(); }
  dispose() { if (this.timer) clearTimeout(this.timer); if (this.think) clearTimeout(this.think); }

  view() {
    const st = this.st; const lotP = st.lot ? asSquad(st.lot.playerId) : null;
    return { status: st.status, phase: st.phase, round: st.round, endsAt: st.status === 'live' ? st.endsAt : null, span: st.span, left: st.left, pauseReason: st.pauseReason, now: Date.now(), lot: st.lot, outcome: st.outcome, upNext: this.s.auction.nomination === 'auto' ? st.queue.slice(0, 6) : [], remaining: st.queue.length, unsold: st.unsold.length,
      nominator: st.phase === 'nominating' && this.s.auction.nomination === 'manual' ? this.nominator() : null, minNext: st.lot ? this.minNext() : null,
      teams: [...this.sides.values()].map((x) => ({ id: x.row.id, budget: x.budget, count: x.squad.length, maxBid: maxBidAny(x.squad.length, x.budget, this.s), limit: lotP ? bidLimit(x.squad, x.budget, lotP, this.s) : null, squad: x.squad.map((p) => p.id) })) };
  }
  minNext() { const l = this.st.lot!; return l.leader ? l.bid + stepAt(l.bid, this.s) : Math.max(this.s.minBid, l.bid); }
  private $(v: number) { return money(v, this.s); }
  private need() { return [...this.sides.values()].some((x) => x.squad.length < rosterSize(this.s)); }
  private buyers(playerId: string) { const p = asSquad(playerId); return [...this.sides.values()].filter((x) => bidLimit(x.squad, x.budget, p, this.s).max >= this.s.minBid); }

  // ---- commissioner controls
  start() {
    const l = leagueRow(this.id); if (this.st.status !== 'lobby') throw bad('This auction has already started.'); this.load(); this.s = settingsOf(l); this.values = valuesFor(this.s);
    if (this.sides.size < 2) throw bad('An auction needs at least two teams. Invite friends or add computer managers.');
    this.st = { ...lobby(), status: 'live', queue: this.order() };
    tx(() => { run("UPDATE leagues SET status = 'auction' WHERE id = ?", this.id); run('UPDATE auctions SET started_at = ? WHERE league_id = ?', Date.now(), this.id); rebuild(this.id); record(this.id, 'auction_start', null, {}); this.next(); });
    notifyLeague(this.id, { kind: 'auction', title: 'The auction is live', body: `${l.name}: bidding has started.`, link: `/league/${this.id}/auction` }); publish(`league:${this.id}`, 'changed', { what: 'league' }); this.commit('started');
  }
  pause(reason = 'Paused by the commissioner') { if (this.st.status !== 'live') throw bad('The auction is not running.'); this.st.left = Math.max(0, (this.st.endsAt ?? 0) - Date.now()); this.st.status = 'paused'; this.st.pauseReason = reason; this.st.endsAt = null; this.commit('paused'); }
  resume() { if (this.st.status !== 'paused') throw bad('The auction is not paused.'); this.st.status = 'live'; this.st.endsAt = Date.now() + Math.max(this.st.left ?? 0, 5000); this.st.left = null; this.st.pauseReason = null; this.commit('resumed'); }
  skip() { if (this.st.phase !== 'bidding' || !this.st.lot) throw bad('There is no player on the block.'); if (this.st.lot.leader) throw bad('This player already has a bid.'); this.close(); this.commit('lot_closed'); }
  settings() { this.s = settingsOf(leagueRow(this.id)); }

  // ---- lots
  private order(): string[] {
    const r = rng(hashNum(this.id)); const v = (id: string) => this.values.get(id) ?? 0; const mode = this.s.auction.order; const ids = players.map((p) => p.id);
    if (mode === 'random') return ids.map((id) => ({ id, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.id);
    // Sets of ten in value order, shuffled inside each set, so the stars come early but nobody can predict the next name.
    const deal = (list: string[]) => { const out: string[] = []; const s = [...list].sort((a, b) => v(b) - v(a) || playerById.get(b)!.projection - playerById.get(a)!.projection); for (let i = 0; i < s.length; i += 10) out.push(...s.slice(i, i + 10).map((id) => ({ id, k: r() })).sort((a, b) => a.k - b.k).map((x) => x.id)); return out; };
    if (mode === 'marquee') return deal(ids);
    const byRole = (['BAT', 'AR', 'WK', 'BOWL'] as const).map((role) => deal(players.filter((p) => p.role === role).map((p) => p.id))); const out: string[] = []; while (byRole.some((x) => x.length)) for (const x of byRole) out.push(...x.splice(0, 8)); return out;
  }
  private nominator(): string | null { const ts = [...this.sides.values()]; for (let i = 0; i < ts.length; i++) { const t = ts[(this.st.turn + i) % ts.length]; if (t.squad.length < rosterSize(this.s)) return t.row.id; } return null; }
  /** Move to the next player, the next nomination, the re-auction round, or the end. */
  private next(): void {
    this.st.lot = null; this.st.outcome = null; if (!this.need()) return this.finish();
    if (this.s.auction.nomination === 'manual') { if (!this.available().some((id) => this.buyers(id).length)) return this.finish(); return this.phase('nominating', this.s.auction.nominateSeconds); }
    while (this.st.queue.length) { const id = this.st.queue.shift()!; if (this.buyers(id).length) return this.open(id, null, 0); this.st.unsold.push(id); }
    if (this.st.round <= this.s.auction.reauctionRounds && this.st.unsold.some((id) => this.buyers(id).length)) { this.st.round++; this.st.queue = this.st.unsold.sort((a, b) => (this.values.get(b) ?? 0) - (this.values.get(a) ?? 0)); this.st.unsold = []; record(this.id, 'reauction', null, { round: this.st.round, count: this.st.queue.length }); return this.next(); }
    this.finish();
  }
  available() { return this.st.queue; }
  private open(playerId: string, by: string | null, bid: number) {
    const id = newId(); const at = Date.now(); this.st.seq++; this.appetite.clear();
    this.st.lot = { id, seq: this.st.seq, playerId, nominatedBy: by, bid: bid || this.s.minBid, leader: null, value: this.values.get(playerId) ?? this.s.minBid, bids: [] };
    run("INSERT INTO lots (id,league_id,seq,round,player_id,nominated_by,status,value,opened_at) VALUES (?,?,?,?,?,?,'open',?,?)", id, this.id, this.st.seq, this.st.round, playerId, by, this.st.lot.value, at); this.phase('bidding', this.s.auction.bidSeconds);
    if (by && bid) this.place(by, bid, false);
  }
  nominate(teamId: string, playerId: string, bid: number) {
    if (this.st.status !== 'live' || this.st.phase !== 'nominating') throw bad('Nominations are not open right now.'); if (this.nominator() !== teamId) throw nope('It is another manager’s turn to nominate.');
    if (!this.st.queue.includes(playerId)) throw bad('That player is not available.'); const side = this.sides.get(teamId)!; const lim = bidLimit(side.squad, side.budget, asSquad(playerId), this.s); if (lim.reason) throw bad(lim.reason); if (bid < this.s.minBid || bid > lim.max) throw bad(`Your opening bid has to be between ${this.$(this.s.minBid)} and ${this.$(lim.max)}.`); if (!onGrid(bid, this.s.minBid, this.s)) throw bad(`Bids go up in steps of ${this.$(grain(this.s))}.`);
    tx(() => { this.st.queue = this.st.queue.filter((x) => x !== playerId); this.advance(teamId); this.open(playerId, teamId, bid); }); this.commit('lot_open');
  }
  private advance(teamId: string) { const ts = [...this.sides.keys()]; this.st.turn = (ts.indexOf(teamId) + 1) % ts.length; }

  // ---- bidding
  bid(teamId: string, lotId: string, amount: number, auto = false) {
    const l = this.st.lot; if (this.st.status !== 'live' || this.st.phase !== 'bidding' || !l) throw new AppError(409, 'Bidding is closed.', 'closed');
    if (l.id !== lotId) throw new AppError(409, 'That player is no longer on the block.', 'stale'); if (Date.now() >= this.st.endsAt!) throw new AppError(409, 'Time ran out on this player.', 'closed');
    const side = this.sides.get(teamId); if (!side) throw nope(); if (l.leader === teamId) throw bad('You already have the highest bid.');
    if (!Number.isInteger(amount)) throw bad(inRupees(this.s) ? 'Bids are in whole lakhs.' : 'Bids are whole credits.'); const min = this.minNext(); if (amount < min) throw new AppError(409, `The next bid is ${this.$(min)}.`, 'low');
    const lim = bidLimit(side.squad, side.budget, asSquad(l.playerId), this.s); if (lim.reason) throw bad(lim.reason); if (amount > lim.max) throw new AppError(422, `The most you can bid is ${this.$(lim.max)}. You need the rest to fill your squad.`, 'over_budget');
    if (!onGrid(amount, min, this.s)) throw bad(`Bids go up in steps of ${this.$(grain(this.s))}.`);
    tx(() => this.place(teamId, amount, auto)); this.commit('bid', { by: teamId, amount, auto });
  }
  private place(teamId: string, amount: number, auto: boolean) {
    const l = this.st.lot!; const at = Date.now(); run('INSERT INTO bids (lot_id,team_id,amount,auto,at) VALUES (?,?,?,?,?)', l.id, teamId, amount, auto, at);
    l.bid = amount; l.leader = teamId; l.bids.unshift({ teamId, amount, auto, at }); if (l.bids.length > 40) l.bids.pop();
    const reset = this.s.auction.resetSeconds * 1000; if (this.st.endsAt! - at < reset) { this.st.endsAt = at + reset; this.st.span = Math.max(reset, 1); }
  }
  private close() {
    const l = this.st.lot!; const at = Date.now();
    if (l.leader) {
      const side = this.sides.get(l.leader)!; const p = asSquad(l.playerId); side.squad.push(p); side.budget -= l.bid;
      run('INSERT INTO rosters (league_id,player_id,team_id,via,price,at) VALUES (?,?,?,?,?,?)', this.id, l.playerId, l.leader, 'auction', l.bid, at); run('UPDATE teams SET budget = budget - ? WHERE id = ?', l.bid, l.leader);
      run("UPDATE lots SET status = 'sold', team_id = ?, price = ?, closed_at = ? WHERE id = ?", l.leader, l.bid, at, l.id); record(this.id, 'sold', l.leader, { playerId: l.playerId, price: l.bid, value: l.value });
      if (!this.quiet) notifyTeam(l.leader, { league: this.id, kind: 'auction', title: `${nameOf(l.playerId)} is yours`, body: `Won for ${this.$(l.bid)}. ${this.$(side.budget)} left.`, link: `/league/${this.id}/auction` });
      this.st.outcome = { result: 'sold', playerId: l.playerId, teamId: l.leader, price: l.bid };
    } else { run("UPDATE lots SET status = 'unsold', closed_at = ? WHERE id = ?", at, l.id); this.st.unsold.push(l.playerId); this.st.outcome = { result: 'unsold', playerId: l.playerId, teamId: null, price: 0 }; }
    this.phase('reveal', this.s.auction.revealSeconds);
  }
  private tick() {
    if (this.st.status !== 'live') return; if (this.st.endsAt! - Date.now() > 5) return this.arm();
    try {
      if (this.st.phase === 'bidding') { tx(() => this.close()); this.commit('lot_closed'); }
      else if (this.st.phase === 'reveal') { tx(() => this.next()); this.commit((this.st.status as string) === 'complete' ? 'complete' : this.st.phase === ('nominating' as string) ? 'nominating' : 'lot_open'); }
      else if (this.st.phase === 'nominating') { tx(() => this.autoNominate(this.nominator()!)); this.commit('lot_open'); }
    } catch (e) { log('auction tick failed', this.id, e); this.load(); this.pause('Paused after an error. The commissioner can resume.'); }
  }
  private autoNominate(teamId: string) {
    const side = this.sides.get(teamId)!; const star = all<{ player_id: string }>('SELECT player_id FROM autobids WHERE team_id = ? AND starred = 1', teamId).map((x) => x.player_id);
    const can = this.st.queue.filter((id) => bidLimit(side.squad, side.budget, asSquad(id), this.s).max > 0); const pick = can.find((id) => star.includes(id)) ?? can[hashNum(teamId + this.st.seq) % Math.min(6, can.length || 1)] ?? this.st.queue.find((id) => this.buyers(id).length)!;
    this.st.queue = this.st.queue.filter((x) => x !== pick); this.advance(teamId); const ok = bidLimit(side.squad, side.budget, asSquad(pick), this.s).max > 0; this.open(pick, teamId, ok ? this.s.minBid : 0);
  }
  private finish(): void {
    this.st.status = 'complete'; this.st.phase = null; this.st.endsAt = null; this.st.lot = null; this.st.outcome = null;
    run('UPDATE auctions SET ended_at = ? WHERE league_id = ?', Date.now(), this.id); run("UPDATE leagues SET status = 'active' WHERE id = ?", this.id);
    // Worst waiver rank goes to whoever spent least time short of money: reverse seat order is simple and predictable.
    const ts = [...this.sides.keys()]; ts.forEach((id, i) => run('UPDATE teams SET waiver_rank = ? WHERE id = ?', ts.length - i, id));
    record(this.id, 'auction_end', null, {}); notifyLeague(this.id, { kind: 'auction', title: 'Auction complete', body: 'Rosters are set. See the full results and pick your lineup.', link: `/league/${this.id}/auction` });
    if (this.think) clearTimeout(this.think); publish(`league:${this.id}`, 'changed', { what: 'league' });
  }

  // ---- automatic bidders
  prefs(teamId: string): AutoPrefs { const r = get<{ data: string }>('SELECT data FROM autobid_prefs WHERE team_id = ?', teamId); return { ...AUTO_DEFAULT, ...(r ? JSON.parse(r.data) : {}) }; }
  /** What a computer manager (or a human on autopilot) will pay: value, mood, need and how much money is left in the room. */
  private worth(side: Side, playerId: string): number {
    const v = this.values.get(playerId) ?? 1; const size = rosterSize(this.s); const open = size - side.squad.length; if (!open) return 0; const mood = 0.74 + ((hashNum(side.row.id + playerId) % 1000) / 1000) * 0.42;
    const p = playerById.get(playerId)!; const have = side.squad.filter((x) => x.role === p.role).length; const { min, max } = this.s.roleLimits[p.role]; const need = have < min ? 1.06 : have >= max - 1 ? 0.62 : 0.95;
    const perSlot = side.budget / open; const fair = (this.s.purse / size); const flush = Math.min(1.7, Math.max(0.55, (perSlot / fair) ** 0.6)); const last = open <= 3 ? 1.25 : 1;
    return Math.max(this.s.minBid, Math.round(v * mood * need * flush * last + (p.projection > 28 ? this.s.purse / 500 : 0)));
  }
  private maxFor(side: Side, playerId: string): { max: number; human: boolean } {
    const lim = bidLimit(side.squad, side.budget, asSquad(playerId), this.s).max; if (!lim) return { max: 0, human: !!side.row.user_id };
    if (!side.row.user_id) { let m = this.appetite.get(side.row.id); if (m === undefined) this.appetite.set(side.row.id, (m = this.worth(side, playerId))); return { max: Math.min(lim, m), human: false }; }
    const pf = this.prefs(side.row.id); const ab = get<{ max: number | null; starred: number }>('SELECT max, starred FROM autobids WHERE team_id = ? AND player_id = ?', side.row.id, playerId); if (!pf.enabled) return { max: 0, human: true };
    let m = ab?.max ?? 0; if (!m && ab?.starred && pf.starred) m = Math.round((this.values.get(playerId) ?? 1) * pf.starredPct / 100); if (!m && pf.autopilot) m = this.worth(side, playerId);
    if (pf.maxSpend != null) m = Math.min(m, Math.max(0, pf.maxSpend - (this.s.purse - side.budget))); return { max: Math.min(lim, m), human: true };
  }
  plan() {
    if (this.think) clearTimeout(this.think); this.think = null; if (this.st.status !== 'live') return;
    if (this.st.phase === 'nominating') { const t = this.nominator(); const side = t ? this.sides.get(t) : null; if (side && (!side.row.user_id || this.prefs(t!).autopilot)) { this.think = setTimeout(() => { try { tx(() => this.autoNominate(t!)); this.commit('lot_open'); } catch (e) { log('auto nominate', e); } }, 1200 + Math.random() * 1500); this.think.unref?.(); } return; }
    if (this.st.phase !== 'bidding' || !this.st.lot) return; const l = this.st.lot; const min = this.minNext();
    const keen = [...this.sides.values()].filter((x) => x.row.id !== l.leader).map((side) => ({ side, ...this.maxFor(side, l.playerId) })).filter((x) => x.max >= min); if (!keen.length) return;
    const human = keen.filter((x) => x.human).sort((a, b) => b.max - a.max)[0]; const pick = human ?? keen[Math.floor(Math.random() * keen.length)]; const leaderProxy = l.leader ? this.maxFor(this.sides.get(l.leader)!, l.playerId) : null;
    let amount = min;
    // Two managers with standing maximums: settle it in one step at the loser's limit instead of fifty one-credit bids.
    if (pick.human && leaderProxy?.human && leaderProxy.max > l.bid) { const beat = leaderProxy.max + stepAt(leaderProxy.max, this.s); amount = Math.min(pick.max, Math.max(min, beat <= pick.max ? beat : pick.max)); }
    // Jump while the price is far below what they would pay, then slow to single steps near the limit, as people do.
    else if (!pick.human) amount = Math.min(pick.max, min + Math.floor((pick.max - min) * (0.1 + Math.random() * 0.28)));
    amount = snap(amount, min, this.s); const left = this.st.endsAt! - Date.now(); const wait = pick.human ? 350 : Math.min(450 + Math.random() * 1150, Math.max(60, left - 250));
    this.think = setTimeout(() => { try { if (this.st.lot?.id === l.id) this.bid(pick.side.row.id, l.id, amount, true); } catch (e) { if (!(e instanceof AppError)) log('auto bid', e); else this.plan(); } }, wait); this.think.unref?.();
  }

  /** Finish instantly: every remaining lot goes to the keenest legal buyer at one step above the second keenest. Humans follow their own maximums, then fair value. */
  autocomplete() {
    if (this.st.status === 'complete') throw bad('The auction is over.'); if (this.st.status === 'lobby') this.start(); if (this.timer) clearTimeout(this.timer); if (this.think) clearTimeout(this.think); this.st.status = 'live'; this.quiet = true; // One closing notice instead of one for every player bought.
    try { tx(() => {
      for (let guard = 0; guard < 2000 && this.st.status === 'live'; guard++) {
        if (this.st.phase === 'nominating') this.autoNominate(this.nominator()!);
        else if (this.st.phase === 'reveal' || !this.st.lot) { this.next(); continue; }
        const l = this.st.lot!; const rank = [...this.sides.values()].map((side) => { const m = this.maxFor(side, l.playerId); const lim = bidLimit(side.squad, side.budget, asSquad(l.playerId), this.s).max; return { id: side.row.id, max: side.row.user_id && !m.max ? Math.min(lim, this.worth(side, l.playerId)) : m.max }; }).filter((x) => x.max >= this.minNext() || (x.id === l.leader && x.max >= l.bid)).sort((a, b) => b.max - a.max);
        const [a, b] = rank; if (a) { if (b && b.id !== l.leader && b.max >= this.minNext()) this.place(b.id, snap(b.max, this.minNext(), this.s), true); if (a.id !== l.leader && a.max >= this.minNext()) this.place(a.id, this.minNext(), true); } this.close();
      }
    }); } finally { this.quiet = false; }
    this.commit('complete');
  }
}

const rooms = new Map<string, Room>();
export function room(leagueId: string): Room { let r = rooms.get(leagueId); if (!r) rooms.set(leagueId, (r = new Room(leagueId))); if (r.st.status === 'lobby') { r.settings(); r.load(); } return r; }
export const dropRoom = (id: string) => { rooms.get(id)?.dispose(); rooms.delete(id); };
/** Forget every room and its timers, for a fresh start of the server in the same process. */
export const dropAllRooms = () => { for (const id of [...rooms.keys()]) dropRoom(id); };
/** After a restart nobody could have been bidding, so a running auction comes back paused with its clock intact. */
export function recoverAuctions(why = 'The server restarted. The commissioner can resume when everyone is back.') { for (const a of all<{ league_id: string; state: string }>('SELECT league_id, state FROM auctions')) { const st = JSON.parse(a.state); if (st.status !== 'live') continue; st.status = 'paused'; st.left = Math.max(8000, st.span ?? 8000); st.endsAt = null; st.pauseReason = why; run('UPDATE auctions SET state = ? WHERE league_id = ?', J(st), a.league_id); log('auction recovered as paused', a.league_id); } }

export function results(leagueId: string) {
  const s = settingsOf(leagueRow(leagueId)); const lots = all<any>("SELECT * FROM lots WHERE league_id = ? AND status <> 'open' ORDER BY seq", leagueId).map((l) => ({ id: l.id, seq: l.seq, round: l.round, playerId: l.player_id, status: l.status, teamId: l.team_id, price: l.price, value: l.value, closedAt: l.closed_at, bids: get<{ n: number }>('SELECT count(*) n FROM bids WHERE lot_id = ?', l.id)!.n }));
  const sold = lots.filter((l) => l.status === 'sold'); const teams = teamsOf(leagueId).map((t) => { const mine = sold.filter((l) => l.teamId === t.id); const spent = mine.reduce((n, l) => n + l.price, 0); return { teamId: t.id, spent, left: s.purse - spent, count: mine.length, value: mine.reduce((n, l) => n + l.value, 0), projected: Math.round(mine.reduce((n, l) => n + playerById.get(l.playerId)!.projection, 0)), players: mine.map((l) => ({ id: l.playerId, price: l.price, value: l.value })) }; });
  return { lots, teams, top: sold.toSorted((a, b) => b.price - a.price).slice(0, 5), best: sold.toSorted((a, b) => (b.value - b.price) - (a.value - a.price)).slice(0, 5), valuation: s.auction.valuation };
}
export const lotBids = (lotId: string) => all<any>('SELECT team_id, amount, auto, at FROM bids WHERE lot_id = ? ORDER BY amount DESC', lotId).map((b) => ({ teamId: b.team_id, amount: b.amount, auto: !!b.auto, at: b.at }));
export { rosterRows, periodsOf };
