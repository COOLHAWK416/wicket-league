import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../config.ts';
import { clamp } from '../lib/util.ts';
import { valuations } from '../../shared/rules.ts';
import type { CareerLine, LeagueSettings, Player, SquadPlayer } from '../../shared/types.ts';

const file = JSON.parse(readFileSync(join(ROOT, 'server/data/players.json'), 'utf8')) as { season: string; source: string; fetchedAt: string; players: Player[] };
export const dataset = { season: file.season, source: file.source, fetchedAt: file.fetchedAt };

/**
 * Two independent signals of how many fantasy points a player is worth per match:
 *  record: T20 career rates, pulled towards average when there are few matches, with 2026 season totals mixed in
 *  market: what an IPL franchise actually paid for 2027
 */
const T20 = (p: Player): CareerLine | null => {
  const f = (n: string) => p.career.find((c) => c.format === n && (c.matches ?? 0) > 0) ?? null;
  const a = f('T20'), b = f('T20I'); if (a && b) return (a.matches ?? 0) >= (b.matches ?? 0) ? a : b; return a ?? b ?? f('LA');
};
function record(p: Player): number {
  const c = T20(p); const avg = p.role === 'BOWL' ? 22 : p.role === 'AR' ? 24 : 23; if (!c && !p.season2026) return avg - 6;
  let base = avg - 4;
  if (c) { const m = c.matches!; const k = c.format === 'LA' ? 0.7 : 1; const stat = 4 + k * (((c.runs ?? 0) / m) * 1.42 + ((c.wickets ?? 0) / m) * 30 + ((c.balls ?? 0) / m) * 0.36) + (c.catches / m) * 8 + (c.stumpings / m) * 12; const rel = m / (m + 25); base = rel * stat + (1 - rel) * (avg - 4); }
  const s = p.season2026; if (!s) return base;
  const season = 5 + ((s.runs ?? 0) / 14) * 1.45 + ((s.wickets ?? 0) / 14) * 30 + (s.wickets ? 8 : 0) + (s.runs == null && p.role === 'AR' ? 9 : 0) + (s.wickets == null && p.role === 'AR' ? 9 : 0);
  return base * 0.55 + Math.max(season, base * 0.8) * 0.45;
}
const market = (p: Player) => 13 + 12.5 * Math.log(1 + (p.priceCrore ?? 0.3));

const extra = new Map<string, { record: number; market: number; bat: number; bowl: number }>();
export const players: Player[] = file.players.map((p) => ({ ...p }));
for (const p of players) {
  const r = record(p), m = market(p); p.projection = Math.round((r * 0.62 + m * 0.38) * 10) / 10;
  const c = T20(p); const n = c?.matches ?? 0; const rel = n / (n + 15); const q = clamp((p.projection - 14) / 50, 0, 1);
  const roleBat = p.role === 'BOWL' ? 0.12 : p.role === 'AR' ? 0.42 : 0.55, roleBowl = p.role === 'BOWL' ? 0.55 : p.role === 'AR' ? 0.45 : 0;
  const bat = clamp(rel * ((c?.runs ?? 0) / Math.max(1, n) / 36) + (1 - rel) * roleBat, 0.03, 1);
  const bowlRate = c ? (c.wickets ?? 0) / Math.max(1, n) : 0; const bowls = p.role === 'BOWL' || p.role === 'AR' || (c?.balls ?? 0) / Math.max(1, n) > 8;
  extra.set(p.id, { record: r, market: m, bat: clamp(bat * 0.75 + (p.role === 'BOWL' ? 0 : q * 0.3), 0.03, 1), bowl: bowls ? clamp(rel * (bowlRate / 1.35) * 0.75 + (1 - rel) * roleBowl * 0.75 + q * 0.3, 0.1, 1) : 0 });
}
const top = Math.max(...players.map((p) => p.projection)), low = Math.min(...players.map((p) => p.projection));
for (const p of players) p.rating = Math.round(50 + 49 * ((p.projection - low) / (top - low)) ** 0.85);
export const playerById = new Map(players.map((p) => [p.id, p]));
export const skill = (id: string) => extra.get(id)!;
export const asSquad = (id: string): SquadPlayer => { const p = playerById.get(id)!; return { id, role: p.role, team: p.team, overseas: p.overseas }; };
export const pool: SquadPlayer[] = players.map((p) => asSquad(p.id));
export const nameOf = (id: string) => playerById.get(id)?.name ?? id;

const valueCache = new Map<string, Map<string, number>>();
export function valuesFor(s: LeagueSettings): Map<string, number> {
  const k = JSON.stringify([s.managers, s.lineup, s.bench, s.purse, s.minBid, s.roleLimits, s.auction.valuation]);
  let v = valueCache.get(k); if (!v) { if (valueCache.size > 200) valueCache.clear(); valueCache.set(k, (v = valuations(players.map((p) => ({ id: p.id, role: p.role, projection: p.projection, record: extra.get(p.id)!.record, market: extra.get(p.id)!.market })), s))); } return v;
}
