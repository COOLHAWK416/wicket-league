import { players, skill } from './players.ts';
import type { Player } from '../../shared/types.ts';

/** Twelve likely names per franchise: an XI plus an Impact Player, with a keeper, five bowling options and at most four overseas. */
export function pickTwelve(team: string, noise: (id: string) => number = () => 0): { xi: string[]; impact: string } {
  const squad = players.filter((p) => p.team === team).sort((a, b) => b.projection + noise(b.id) - a.projection - noise(a.id)); const xi: Player[] = []; let os = 0;
  const take = (ok: (p: Player) => boolean, n: number) => { for (const p of squad) { if (n <= 0) break; if (xi.includes(p) || !ok(p) || (p.overseas && os >= 4)) continue; xi.push(p); if (p.overseas) os++; n--; } };
  take((p) => p.role === 'WK', 1); take((p) => p.role === 'BOWL', 4); take((p) => p.role === 'BAT', 3); take((p) => p.role === 'AR', 2);
  take(() => xi.filter((p) => skill(p.id).bowl > 0.25).length >= 5, 1); take((p) => skill(p.id).bowl > 0, 11 - xi.length); take(() => true, 11 - xi.length);
  const rest = squad.filter((p) => !xi.includes(p) && (!p.overseas || os < 4)); const impact = rest.find((p) => p.role === 'BAT' || p.role === 'WK' || p.role === 'AR') ?? rest[0];
  return { xi: order(xi.map((p) => p.id)), impact: impact.id };
}
export const order = (ids: string[]) => [...ids].sort((a, b) => skill(b).bat - skill(a).bat);
const cache = new Map<string, string[]>();
export const likelyXI = (team: string): string[] => { let v = cache.get(team); if (!v) { const x = pickTwelve(team); cache.set(team, (v = [...x.xi, x.impact])); } return v; };
