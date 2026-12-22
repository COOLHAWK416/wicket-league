import type { LeagueSettings } from './types.ts';

/**
 * Auction money. A league in rupees keeps every amount in whole lakhs (₹1 crore is 100 lakh),
 * so the arithmetic stays in integers. Leagues made before rupees keep plain credits.
 */
type M = Pick<LeagueSettings, 'currency' | 'increment'>;
export const inRupees = (s: Pick<LeagueSettings, 'currency'>) => s.currency !== 'credits';

const trim = (n: number) => String(Math.round(n * 100) / 100);
/** 35 → ₹35 L, 1075 → ₹10.75 Cr. */
export function rupees(lakh: number): string {
  const sign = lakh < 0 ? '−' : ''; const v = Math.abs(lakh);
  return `${sign}₹${v >= 100 ? `${trim(v / 100)} Cr` : `${trim(v)} L`}`;
}
export const money = (v: number, s: Pick<LeagueSettings, 'currency'>) => (inRupees(s) ? rupees(v) : String(v));

/** IPL-style steps: ₹5 lakh up to ₹1 crore, ₹10 lakh up to ₹2 crore, ₹20 lakh up to ₹5 crore, then ₹25 lakh. A fixed step when one is set. */
export const LADDER = [[100, 5], [200, 10], [500, 20], [Infinity, 25]] as const;
export const stepAt = (bid: number, s: M) => (s.increment > 0 ? s.increment : LADDER.find(([below]) => bid < below)![1]);
/** The smallest amount a bid may move by, whatever the price. */
export const grain = (s: M) => (s.increment > 0 ? s.increment : LADDER[0][1]);
/** The highest legal bid at or below `amount`, never under `min`. */
export const snap = (amount: number, min: number, s: M) => Math.max(min, min + Math.floor((amount - min) / grain(s)) * grain(s));
/** Is this a legal amount, given the lowest allowed next bid? */
export const onGrid = (amount: number, min: number, s: M) => amount >= min && (amount - min) % grain(s) === 0;
/** Suggested values and other estimates, rounded the way an auctioneer would say them. */
export const roundMoney = (v: number, s: M) => (inRupees(s) && s.increment === 0 ? Math.round(v / 5) * 5 : Math.round(v));

/** Quick raises offered next to the main bid button, as amounts the manager can afford. */
export function jumps(bid: number, next: number, max: number, s: M): { amount: number; label: string }[] {
  const adds = !inRupees(s) || s.increment > 0 ? [5, 10, 25].map((k) => k * grain(s)) : bid < 200 ? [50, 100] : bid < 1000 ? [100, 200] : [200, 500];
  const out: { amount: number; label: string }[] = [];
  for (const d of adds) { const amount = snap(bid + d, next, s); if (amount > next && amount <= max && !out.some((x) => x.amount === amount)) out.push({ amount, label: inRupees(s) ? `+${rupees(d)}` : `+${d}` }); }
  return out.slice(0, 2);
}
