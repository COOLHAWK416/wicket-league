import type { Delivery, InningsTotal, MatchStatus, Sheet } from '../../shared/types.ts';

/**
 * The contract every cricket data source meets. Nothing outside server/providers
 * knows a vendor's field names, so switching vendors means writing one new file.
 */
export interface RawEvent { key: string; type: 'ball' | 'match' | 'card' | 'score'; payload: unknown }
export type Normalized =
  | { type: 'delivery'; delivery: Omit<Delivery, 'key'> }
  | { type: 'retract' }
  /** A whole scorecard, from feeds that do not send every ball, and a newer team score between two of them. */
  | { type: 'card'; sheet: Sheet }
  | { type: 'score'; totals: InningsTotal[] }
  | { type: 'match'; patch: Partial<{ status: MatchStatus; toss: { winner: string; chose: 'bat' | 'bowl' }; lineups: Record<string, { xi: string[]; impact: string[] }>; target: number; result: string; winner: string; note: string; startAt: number; venue: string }> };

/** Turns a vendor's player reference into ours. Null means "unknown", which is recorded, never guessed. Knowing the franchise lets a fuller or shorter spelling of the same name match. */
export type Resolve = (externalId: string, name?: string | null, team?: string | null) => string | null;

export interface Fixture { externalId: string; number: number; stage: string; home: string; away: string; venue: string | null; startAt: number; status: MatchStatus }
/** What a plan with a daily allowance has left, and what each kind of request costs. Read from the vendor's own replies. */
export interface Quota { day: string; limit: number; used: number; full: number; light: number }
export interface Glance { events: RawEvent[]; started: boolean; complete: boolean }
export interface CricketProvider {
  name: string;
  /** Scoring facts this source never sends, so the screens can say so. */
  lacks?: string[];
  /** Present when requests are rationed by the day. The feed then paces itself (server/modules/pace.ts) and keeps this between restarts. */
  memory?: { quota: Quota; series: string | null };
  /** A cheap look at a match: is it on, is it over, what is the team score. */
  glance?(externalId: string): Promise<Glance>;
  squads?(): Promise<{ externalId: string; names: string[]; team: string }[]>;
  /** Pure mapping, kept separate from fetching so recorded payloads can be replayed and tested. Throws on a payload it does not understand. */
  normalize(raw: RawEvent, resolve: Resolve): Normalized;
  fixtures?(): Promise<Fixture[]>;
  /** One match, as the full list of events known so far. The pipeline works out what is new, changed or gone. */
  snapshot?(externalId: string): Promise<{ events: RawEvent[]; complete: boolean }>;
}
/** `match` marks trouble with one match only, which should not hold up the others. */
export class ProviderError extends Error { retryAfter: number | null; status: number; match = false; constructor(m: string, status = 0, retryAfter: number | null = null) { super(m); this.status = status; this.retryAfter = retryAfter; } }
