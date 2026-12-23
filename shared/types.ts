export type Role = 'WK' | 'BAT' | 'AR' | 'BOWL';
export type Slot = Role | 'FLEX';
export const ROLES: Role[] = ['WK', 'BAT', 'AR', 'BOWL'];
export const SLOTS: Slot[] = ['WK', 'BAT', 'AR', 'BOWL', 'FLEX'];
export const ROLE_NAME: Record<Slot, string> = { WK: 'Wicketkeeper', BAT: 'Batter', AR: 'All-rounder', BOWL: 'Bowler', FLEX: 'Flex' };
export const ROLE_PLURAL: Record<Slot, string> = { WK: 'Wicketkeepers', BAT: 'Batters', AR: 'All-rounders', BOWL: 'Bowlers', FLEX: 'Flex' };

export interface CareerLine {
  format: string; matches: number | null; runs: number | null; batAvg: number | null; hundreds: number; fifties: number; top: string | null;
  balls: number | null; wickets: number | null; bowlAvg: number | null; best: string | null; catches: number; stumpings: number;
}
export interface Player {
  id: string; name: string; team: string; role: Role; country: string; overseas: boolean;
  batting: string | null; bowling: string | null; born: string | null;
  priceCrore: number | null; priceHow: 'retained' | 'auction' | null;
  season2026: { runs?: number; wickets?: number } | null;
  career: CareerLine[]; wiki: string | null;
  /** Expected fantasy points per match under Standard scoring. Our model, not a published statistic. */
  projection: number;
  /** 50 to 99, the projection rescaled for quick comparison. */
  rating: number;
}

/** What one player did in one real match. Every provider is reduced to this. */
export interface StatLine {
  xi: boolean; impact: boolean;
  batted: boolean; runs: number; balls: number; fours: number; sixes: number; out: boolean; dismissal: string | null;
  bowled: number; conceded: number; wickets: number; lbwBowled: number; maidens: number; dots: number; wides: number; noBalls: number;
  catches: number; stumpings: number; runOutDirect: number; runOutAssist: number;
}

export type MatchStatus = 'upcoming' | 'delayed' | 'live' | 'break' | 'interrupted' | 'completed' | 'abandoned';
export type ExtraKind = 'wide' | 'noball' | 'bye' | 'legbye' | 'penalty';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped' | 'hitwicket' | 'retired' | 'other';

export interface Delivery {
  key: string; innings: number; over: number; ball: number; seq: number;
  batter: string; nonStriker: string | null; bowler: string;
  runsBat: number; extra: ExtraKind | null; extraRuns: number; boundary: 4 | 6 | null;
  wicket: { kind: WicketKind; out: string; fielders: { id: string; direct?: boolean }[] } | null;
  text: string | null; at: number; shot?: { angle: number; reach: number } | null;
}

export interface MatchMeta {
  id: string; seasonId: string; number: number; stage: string; home: string; away: string; venue: string | null; startAt: number;
  status: MatchStatus; toss: { winner: string; chose: 'bat' | 'bowl' } | null; result: string | null; winner: string | null; note: string | null;
  simulated: boolean; lineups: Record<string, { xi: string[]; impact: string[] }> | null; target: number | null;
}

export interface BatRow { id: string; runs: number; balls: number; fours: number; sixes: number; out: string | null; on: boolean }
/** Dots are null when the feed does not say. */
export interface BowlRow { id: string; balls: number; maidens: number; runs: number; wickets: number; dots: number | null }
export interface InningsCard {
  n: number; batting: string; bowling: string; runs: number; wickets: number; balls: number; extras: number;
  bat: BatRow[]; bowl: BowlRow[]; fow: { runs: number; wicket: number; id: string; balls: number }[];
  overs: { over: number; bowler: string; balls: string[]; runs: number; wickets: number }[]; closed: boolean;
}
export interface MatchCard {
  innings: InningsCard[]; striker: string | null; nonStriker: string | null; bowler: string | null; runRate: number; requiredRate: number | null; target: number | null;
  ballsLeft: number | null; progress: number;
  /** Built from a published scorecard, not from every ball: no overs, fall of wickets or dot balls. */
  sheet?: true;
}

/**
 * A scorecard as a feed publishes it, for feeds that do not send every ball. A person we could not match to
 * one of our players keeps the feed's spelling as "?Name": shown on the scorecard, never scored.
 */
export interface SheetInnings {
  batting: string;
  bat: { id: string; runs: number; balls: number; fours: number; sixes: number; out: { kind: WicketKind; bowler: string | null; fielders: string[] } | null }[];
  bowl: { id: string; balls: number; maidens: number; runs: number; wickets: number; wides: number; noBalls: number }[];
}
export interface InningsTotal { batting: string; runs: number; wickets: number; balls: number }
/** `latest` is a newer team score than the player rows, from a feed's cheaper summary. */
export interface Sheet { innings: SheetInnings[]; totals: InningsTotal[]; latest?: InningsTotal[] | null }

export interface SquadPlayer { id: string; role: Role; team: string; overseas: boolean }

export type Format = 'h2h' | 'points' | 'custom';
export interface LeagueSettings {
  managers: number;
  lineup: Record<Slot, number>; bench: number;
  /** Amounts are in lakhs when the currency is rupees. An increment of 0 means IPL-style steps that grow with the price. */
  currency: 'inr' | 'credits'; purse: number; minBid: number; increment: number;
  maxPerFranchise: number; maxOverseas: number; maxOverseasXI: number;
  roleLimits: Record<Role, { min: number; max: number }>;
  scoring: ScoringRules; captainX: number; viceX: number;
  impactPlayers: 'full' | 'half' | 'none'; autoSubs: boolean;
  format: Format; table: { win: number; tie: number; topHalf: number; topScore: number };
  periodMode: 'week' | 'round' | 'matchday'; matchesPerRound: number;
  auction: { nomination: 'auto' | 'manual'; order: 'marquee' | 'sets' | 'random'; bidSeconds: number; resetSeconds: number; nominateSeconds: number; revealSeconds: number; reauctionRounds: number; valuation: 'projection' | 'record' | 'market' };
  trades: { enabled: boolean; review: 'none' | 'commissioner' | 'vote'; expiryHours: number; deadlinePeriod: number };
  waivers: { type: 'faab' | 'priority' | 'free'; budget: number; hours: number; addsPerPeriod: number };
  playoffs: { teams: 0 | 2 | 4 | 8 };
}

export interface ScoringRules {
  name: string;
  appear: number; run: number; four: number; six: number; r30: number; r50: number; r100: number; duck: number;
  wicket: number; lbwBowled: number; w3: number; w4: number; w5: number; maiden: number; dot: number;
  catch: number; catch3: number; stumping: number; runOutDirect: number; runOutAssist: number;
  /** Strike-rate bands need this many balls; economy bands need this many overs. */
  srMinBalls: number; sr: { atLeast: number; points: number }[]; srLow: { below: number; points: number }[];
  econMinOvers: number; econ: { atMost: number; points: number }[]; econHigh: { above: number; points: number }[];
}

export interface Lineup { starters: { slot: Slot; id: string | null }[]; bench: string[]; captain: string | null; vice: string | null }
