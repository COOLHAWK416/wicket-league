import { ROLES, SLOTS, ROLE_NAME, type LeagueSettings, type Lineup, type Role, type Slot, type SquadPlayer } from './types.ts';
import { STANDARD } from './scoring.ts';
import { money, roundMoney } from './money.ts';

export const DEFAULTS: LeagueSettings = {
  managers: 8,
  lineup: { WK: 1, BAT: 3, AR: 2, BOWL: 3, FLEX: 2 }, bench: 4,
  currency: 'inr', purse: 12_000, minBid: 30, increment: 0, // ₹120 crore each, bids from ₹30 lakh, IPL steps
  maxPerFranchise: 4, maxOverseas: 6, maxOverseasXI: 4,
  roleLimits: { WK: { min: 1, max: 4 }, BAT: { min: 3, max: 7 }, AR: { min: 2, max: 6 }, BOWL: { min: 3, max: 7 } },
  scoring: STANDARD, captainX: 2, viceX: 1.5, impactPlayers: 'full', autoSubs: false,
  format: 'h2h', table: { win: 2, tie: 1, topHalf: 0, topScore: 0 },
  periodMode: 'week', matchesPerRound: 5,
  auction: { nomination: 'auto', order: 'marquee', bidSeconds: 20, resetSeconds: 8, nominateSeconds: 30, revealSeconds: 4, reauctionRounds: 1, valuation: 'projection' },
  trades: { enabled: true, review: 'commissioner', expiryHours: 48, deadlinePeriod: 0 },
  waivers: { type: 'faab', budget: 100, hours: 24, addsPerPeriod: 0 },
  playoffs: { teams: 4 },
};

export const startersCount = (s: LeagueSettings) => SLOTS.reduce((n, k) => n + s.lineup[k], 0);
export const rosterSize = (s: LeagueSettings) => startersCount(s) + s.bench;
export const countRole = (squad: SquadPlayer[], role: Role) => squad.filter((p) => p.role === role).length;

/** Why a set of settings cannot work, in words a commissioner can act on. */
export function settingsProblems(s: LeagueSettings, pool?: SquadPlayer[]): string[] {
  const out: string[] = []; const size = rosterSize(s);
  const min = ROLES.reduce((n, r) => n + s.roleLimits[r].min, 0); const max = ROLES.reduce((n, r) => n + s.roleLimits[r].max, 0);
  if (startersCount(s) < 1) out.push('The starting lineup needs at least one slot.');
  if (min > size) out.push(`Role minimums add up to ${min}, but a squad holds ${size}.`);
  if (max < size) out.push(`Role maximums add up to ${max}, so nobody could fill a squad of ${size}.`);
  for (const r of ROLES) {
    if (s.roleLimits[r].min > s.roleLimits[r].max) out.push(`${ROLE_NAME[r]}: the minimum is above the maximum.`);
    if (s.roleLimits[r].min < s.lineup[r]) out.push(`${ROLE_NAME[r]}: the lineup starts ${s.lineup[r]}, so the squad minimum must be at least ${s.lineup[r]}.`);
  }
  if (s.purse < size * s.minBid) out.push(`A purse of ${money(s.purse, s)} cannot buy ${size} players at the lowest bid of ${money(s.minBid, s)}.`);
  if (s.auction.resetSeconds > s.auction.bidSeconds) out.push('The late-bid reset cannot be longer than the bid timer.');
  if (s.playoffs.teams > s.managers) out.push('There are more playoff places than managers.');
  if (pool) {
    if (s.managers * size > pool.length) out.push(`${s.managers} squads of ${size} need ${s.managers * size} players, but only ${pool.length} are available.`);
    for (const r of ROLES) { const have = countRole(pool, r); if (s.managers * s.roleLimits[r].min > have) out.push(`${ROLE_NAME[r]}: ${s.managers} managers need ${s.managers * s.roleLimits[r].min}, but only ${have} are available.`); }
    if (s.maxPerFranchise * new Set(pool.map((p) => p.team)).size < size) out.push('The franchise limit is too low to fill a squad.');
  }
  return out;
}

/** Can this squad take this player at all? Null means yes. */
export function squadBlock(squad: SquadPlayer[], p: SquadPlayer, s: LeagueSettings): string | null {
  const open = rosterSize(s) - squad.length;
  if (open <= 0) return 'Your squad is full';
  if (squad.some((x) => x.id === p.id)) return 'Already in your squad';
  if (countRole(squad, p.role) >= s.roleLimits[p.role].max) return `You already have ${s.roleLimits[p.role].max} ${ROLE_NAME[p.role].toLowerCase()}${s.roleLimits[p.role].max === 1 ? '' : 's'}`;
  if (p.overseas && squad.filter((x) => x.overseas).length >= s.maxOverseas) return `Overseas limit of ${s.maxOverseas} reached`;
  if (squad.filter((x) => x.team === p.team).length >= s.maxPerFranchise) return `Limit of ${s.maxPerFranchise} from ${p.team} reached`;
  const after = [...squad, p];
  const need = ROLES.map((r) => ({ r, n: Math.max(0, s.roleLimits[r].min - countRole(after, r)) })).filter((x) => x.n > 0);
  if (need.reduce((n, x) => n + x.n, 0) > open - 1) return `Remaining places are reserved: ${need.map((x) => `${x.n} ${ROLE_NAME[x.r].toLowerCase()}`).join(', ')}`;
  return null;
}

/** The most this manager can bid and still fill every remaining place at the minimum bid. */
export function bidLimit(squad: SquadPlayer[], budget: number, p: SquadPlayer, s: LeagueSettings): { max: number; reason: string | null } {
  const reason = squadBlock(squad, p, s); if (reason) return { max: 0, reason };
  const max = budget - (rosterSize(s) - squad.length - 1) * s.minBid;
  return max < s.minBid ? { max: 0, reason: 'Not enough purse left' } : { max, reason: null };
}
export const maxBidAny = (squadCount: number, budget: number, s: LeagueSettings) => { const open = rosterSize(s) - squadCount; return open <= 0 ? 0 : Math.max(0, budget - (open - 1) * s.minBid); };

/** Limits that must hold for any squad at any time after the auction (trades, pickups). */
export function squadProblems(squad: SquadPlayer[], s: LeagueSettings): string[] {
  const out: string[] = [];
  if (squad.length > rosterSize(s)) out.push(`Squad would hold ${squad.length}; the limit is ${rosterSize(s)}.`);
  for (const r of ROLES) if (countRole(squad, r) > s.roleLimits[r].max) out.push(`Too many ${ROLE_NAME[r].toLowerCase()}s (limit ${s.roleLimits[r].max}).`);
  if (squad.filter((p) => p.overseas).length > s.maxOverseas) out.push(`Too many overseas players (limit ${s.maxOverseas}).`);
  const by = new Map<string, number>(); for (const p of squad) by.set(p.team, (by.get(p.team) ?? 0) + 1);
  for (const [t, n] of by) if (n > s.maxPerFranchise) out.push(`Too many players from ${t} (limit ${s.maxPerFranchise}).`);
  return out;
}

export const slotFits = (slot: Slot, role: Role) => slot === 'FLEX' || slot === role;
export const emptyStarters = (s: LeagueSettings): Lineup['starters'] => SLOTS.flatMap((slot) => Array.from({ length: s.lineup[slot] }, () => ({ slot, id: null as string | null })));

/** Best legal lineup by a value function. With `keep`, anyone locked stays exactly where they are and the rest are arranged around them. */
export function autoLineup(squad: SquadPlayer[], s: LeagueSettings, value: (id: string) => number, keep?: { lineup: Lineup; locked: (id: string) => boolean }): Lineup {
  const fixed = (id: string | null) => !!id && !!keep?.locked(id); const starters = emptyStarters(s); const by = new Map(squad.map((p) => [p.id, p])); let os = 0;
  keep?.lineup.starters.forEach((x, i) => { if (fixed(x.id)) { starters[i].id = x.id; if (by.get(x.id!)?.overseas) os++; } });
  const left = squad.filter((p) => !fixed(p.id)).sort((a, b) => value(b.id) - value(a.id));
  for (const st of starters) {
    if (st.id) continue; const i = left.findIndex((p) => slotFits(st.slot, p.role) && (!p.overseas || os < s.maxOverseasXI));
    if (i >= 0) { const [p] = left.splice(i, 1); st.id = p.id; if (p.overseas) os++; }
  }
  const ranked = starters.map((x) => x.id).filter((x): x is string => !!x && !fixed(x)).sort((a, b) => value(b) - value(a));
  const captain = fixed(keep?.lineup.captain ?? null) ? keep!.lineup.captain : (ranked.shift() ?? null); const vice = fixed(keep?.lineup.vice ?? null) ? keep!.lineup.vice : (ranked.shift() ?? null);
  return { starters, bench: [...left.map((p) => p.id), ...(keep?.lineup.bench.filter(fixed) ?? [])], captain, vice };
}

export interface Place { at: 'start' | 'bench'; i: number }
/** Swaps two places. If the newcomer cannot fill the exact slot, one other starter slides across to make room, so a manager can think in players and not in slots. */
export function swapPlaces(x: Lineup, squad: SquadPlayer[], a: Place, b: Place): Lineup | null {
  if (a.at === b.at && (a.i === b.i || (a.at === 'start' && x.starters[a.i].id && x.starters[b.i].id))) return null; // Two starters trading slots changes nothing.
  const role = new Map(squad.map((p) => [p.id, p.role])); const st = x.starters.map((s) => ({ ...s })), bn: (string | null)[] = [...x.bench];
  if (a.at === b.at) { if (a.at === 'start') [st[a.i].id, st[b.i].id] = [st[b.i].id, st[a.i].id]; else [bn[a.i], bn[b.i]] = [bn[b.i], bn[a.i]]; return { ...x, starters: st, bench: bn as string[] }; }
  const [s, n] = a.at === 'start' ? [a, b] : [b, a]; const off = st[s.i].id, on = bn[n.i]; if (!on) return null; bn[n.i] = off; const fits = (i: number, id: string) => slotFits(st[i].slot, role.get(id)!);
  if (fits(s.i, on)) st[s.i].id = on; else { const j = st.findIndex((o, i) => i !== s.i && o.id && fits(s.i, o.id) && fits(i, on)); if (j < 0) return null; st[s.i].id = st[j].id; st[j].id = on; }
  // An armband goes to the newcomer, so taking a captain out never leaves you without one.
  return { starters: st, bench: bn.filter(Boolean) as string[], captain: off && x.captain === off ? on : x.captain, vice: off && x.vice === off ? on : x.vice };
}
export function lineupProblems(l: Lineup, squad: SquadPlayer[], s: LeagueSettings): string[] {
  const out: string[] = []; const by = new Map(squad.map((p) => [p.id, p])); const want = emptyStarters(s);
  if (l.starters.length !== want.length || l.starters.some((x, i) => x.slot !== want[i].slot)) return ['That lineup does not match this league’s slots.'];
  const ids = [...l.starters.map((x) => x.id).filter(Boolean), ...l.bench] as string[];
  if (new Set(ids).size !== ids.length) out.push('A player appears twice.');
  if (ids.length !== squad.length || ids.some((id) => !by.has(id))) out.push('The lineup has to include exactly your squad.');
  for (const st of l.starters) if (st.id && by.has(st.id) && !slotFits(st.slot, by.get(st.id)!.role)) out.push(`That player cannot start as ${ROLE_NAME[st.slot].toLowerCase()}.`);
  const os = l.starters.filter((x) => x.id && by.get(x.id)?.overseas).length;
  if (os > s.maxOverseasXI) out.push(`Only ${s.maxOverseasXI} overseas players can start.`);
  const on = new Set(l.starters.map((x) => x.id));
  if (l.captain && !on.has(l.captain)) out.push('Your captain has to be in the starting lineup.');
  if (l.vice && !on.has(l.vice)) out.push('Your vice-captain has to be in the starting lineup.');
  if (l.captain && l.captain === l.vice) out.push('Captain and vice-captain have to be different players.');
  return out;
}

/** Suggested auction values. Money is spread over the players worth more than a freely available replacement. */
export function valuations(pool: { id: string; role: Role; projection: number; record: number; market: number }[], s: LeagueSettings): Map<string, number> {
  const model = s.auction.valuation; const metric = (p: (typeof pool)[number]) => (model === 'market' ? p.market : model === 'record' ? p.record : p.projection);
  const spots = s.managers * rosterSize(s); const cash = s.managers * s.purse - spots * s.minBid;
  // Who gets drafted: every squad's role minimums first, then the best of whoever is left. The last one drafted in a role is its replacement level.
  const ranked = [...pool].sort((x, y) => metric(y) - metric(x)); const drafted = new Set<string>();
  for (const r of ROLES) for (const p of ranked.filter((x) => x.role === r).slice(0, s.roleLimits[r].min * s.managers)) drafted.add(p.id);
  for (const p of ranked) { if (drafted.size >= spots) break; drafted.add(p.id); }
  const over = new Map<string, number>();
  for (const r of ROLES) {
    const list = ranked.filter((p) => p.role === r); const base = Math.min(...list.filter((p) => drafted.has(p.id)).map(metric), Infinity);
    for (const p of list) over.set(p.id, Math.max(0, metric(p) - base) ** 1.45);
  }
  const sum = [...over.values()].reduce((a, b) => a + b, 0) || 1;
  return new Map(pool.map((p) => [p.id, Math.max(s.minBid, roundMoney(s.minBid + ((over.get(p.id) ?? 0) / sum) * cash, s))]));
}
