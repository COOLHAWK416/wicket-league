import type { Quota } from '../providers/types.ts';

/**
 * Spreads a daily allowance of requests over the day's matches. A full scorecard can cost ten times a quick
 * look, so quick looks watch for the start, the score and the end, and scorecards are spaced to last the day.
 * Held back for every match: one scorecard for its end, because that is the one matchups are settled on, and
 * enough quick looks to notice that end even when a match runs late.
 */
export const MATCH = 230 * 6e4;
const MIN = 6e4; const SPARE = 3; const CLOSING = 6; // for the schedule and squad checks, and for quick looks near a match's end
export const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);
export const dayEnd = (t: number) => (Math.floor(t / 864e5) + 1) * 864e5;
export const left = (q: Quota) => Math.max(0, q.limit - q.used);
/** Whether scorecards cost no more than a quick look, as on a paid plan. */
export const cheap = (q: Quota) => q.full <= q.light;

/** How long to wait between quick looks and between scorecards, given when play began, or should begin, in today's unfinished matches. */
export function pace(q: Quota, starts: number[], t: number, floor = MIN): { look: number; card: number } {
  const play = starts.reduce((n, s) => n + Math.max(30 * MIN, s + MATCH - Math.max(t, s)), 0); const each = cheap(q) ? 0 : q.light * CLOSING;
  const spare = left(q) - SPARE - starts.length * (q.full + each); if (spare <= 0) return { look: 15 * MIN, card: Infinity };
  if (cheap(q)) return { look: 5 * MIN, card: Math.max(floor, play / (spare / q.full)) };
  const look = Math.max(5 * MIN, play / ((spare * 0.15) / q.light)); return { look, card: Math.max(look, play / ((spare * 0.85) / (q.full + q.light))) };
}
