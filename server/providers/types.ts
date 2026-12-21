import type { Delivery, MatchStatus } from '../../shared/types.ts';

/**
 * The contract every cricket data source meets. Nothing outside server/providers
 * knows a vendor's field names, so switching vendors means writing one new file.
 */
export interface RawEvent { key: string; type: 'ball' | 'match'; payload: unknown }
export type Normalized =
  | { type: 'delivery'; delivery: Omit<Delivery, 'key'> }
  | { type: 'retract' }
  | { type: 'match'; patch: Partial<{ status: MatchStatus; toss: { winner: string; chose: 'bat' | 'bowl' }; lineups: Record<string, { xi: string[]; impact: string[] }>; target: number; result: string; winner: string; note: string; startAt: number; venue: string }> };

/** Turns a vendor's player reference into ours. Null means "unknown", which is recorded, never guessed. */
export type Resolve = (externalId: string, name?: string | null) => string | null;

export interface Fixture { externalId: string; number: number; stage: string; home: string; away: string; venue: string | null; startAt: number; status: MatchStatus }
export interface CricketProvider {
  name: string;
  /** Pure mapping, kept separate from fetching so recorded payloads can be replayed and tested. Throws on a payload it does not understand. */
  normalize(raw: RawEvent, resolve: Resolve): Normalized;
  fixtures?(): Promise<Fixture[]>;
  /** One match, as the full list of events known so far. The pipeline works out what is new, changed or gone. */
  snapshot?(externalId: string): Promise<{ events: RawEvent[]; complete: boolean }>;
}
export class ProviderError extends Error { retryAfter: number | null; status: number; constructor(m: string, status = 0, retryAfter: number | null = null) { super(m); this.status = status; this.retryAfter = retryAfter; } }
