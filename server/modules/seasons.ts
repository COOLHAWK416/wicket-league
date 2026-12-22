import { all, get, run, tx } from '../db/index.ts';
import { J, newId, rng } from '../lib/util.ts';
import { FRANCHISES, FR } from '../../shared/franchises.ts';
import type { MatchCard, MatchMeta } from '../../shared/types.ts';

export const REAL = 'ipl-2027';
const IST = 5.5 * 36e5;
/** A time on the Indian clock, as a UTC timestamp. */
export const ist = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min) - IST;
export const istDay = (t: number) => Math.floor((t + IST) / 864e5);
/** Monday that starts the Indian calendar week containing t. */
export const istWeek = (t: number) => { const day = istDay(t); const monday = day - ((day + 3) % 7); return monday * 864e5 - IST; };

export interface Season { id: string; name: string; kind: 'real' | 'practice'; provider: string; starts_at: number; ends_at: number; status: string; clock: number | null; sim: string | null; seed: number | null }
export const season = (id: string) => get<Season>('SELECT * FROM seasons WHERE id = ?', id)!;
/** Practice seasons run on their own calendar, so every deadline must ask the season what time it is. */
export const now = (s: Season | string) => { const x = typeof s === 'string' ? season(s) : s; return x.kind === 'practice' ? (x.clock ?? x.starts_at) : Date.now(); };

// Published dates conflict (27 Mar to 30 May, and 10 Mar to 15 May). These are provisional until the provider supplies fixtures.
const start = process.env.SEASON_START ? Date.parse(process.env.SEASON_START) : ist(2027, 3, 27, 19, 30);
const end = process.env.SEASON_END ? Date.parse(process.env.SEASON_END) : ist(2027, 5, 30, 23, 59);
if (!get('SELECT 1 FROM seasons WHERE id = ?', REAL)) run('INSERT INTO seasons (id,name,kind,provider,starts_at,ends_at) VALUES (?,?,?,?,?,?)', REAL, 'IPL 2027', 'real', 'none', start, end);

/** Nine rounds; each franchise plays every other once. One round per calendar week, Friday to Sunday. */
export function createPractice(seed = Math.floor(Math.random() * 2 ** 31)): string {
  const id = `practice-${newId(10)}`; const r = rng(seed); const ids = FRANCHISES.map((f) => f.id); for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  const first = ist(2027, 4, 2, 19, 30); const slots = [0, 20, 24, 44, 48];
  tx(() => {
    run('INSERT INTO seasons (id,name,kind,provider,starts_at,ends_at,clock,sim,seed) VALUES (?,?,?,?,?,?,?,?,?)', id, 'Practice season', 'practice', 'simulator', first, first + 8 * 7 * 864e5 + 52 * 36e5, first - 864e5, J({ mode: 'idle', ballMs: 1800, matchId: null }), seed);
    let n = 0; const half = ids.length / 2; let ring = [...ids];
    for (let round = 0; round < ids.length - 1; round++) {
      for (let k = 0; k < half; k++) {
        const a = ring[k], b = ring[ids.length - 1 - k]; const [home, away] = (round + k) % 2 ? [a, b] : [b, a];
        run('INSERT INTO matches (id,season_id,external_id,number,stage,home,away,venue,start_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', newId(), id, `sim-${n + 1}`, n + 1, 'League', home, away, FR[home].ground, first + round * 7 * 864e5 + slots[k] * 36e5, Date.now()); n++;
      }
      ring = [ring[0], ring.at(-1)!, ...ring.slice(1, -1)];
    }
  });
  return id;
}

/**
 * IPL playoff matches: qualifiers, the eliminator and the final. Fantasy seasons end with the league stage,
 * because in the playoffs only four franchises play and a fantasy final would turn on whose players were knocked out.
 */
export const iplPlayoff = (stage: string) => /qualif|elimin|final|play-?off|semi/i.test(stage);
/** Before fixtures are published, the IPL playoffs are taken to fill the season's last week, as they did in 2023 and 2024. */
export const PLAYOFF_WEEK = 7 * 864e5;

export interface MatchRow { id: string; season_id: string; external_id: string | null; number: number; stage: string; home: string; away: string; venue: string | null; start_at: number; status: MatchMeta['status']; toss: string | null; lineups: string | null; target: number | null; result: string | null; winner: string | null; note: string | null; card: string | null; updated_at: number }
export const matchRow = (id: string) => get<MatchRow>('SELECT * FROM matches WHERE id = ?', id);
export const seasonMatches = (id: string) => all<MatchRow>('SELECT * FROM matches WHERE season_id = ? ORDER BY start_at, number', id);
export const metaOf = (m: MatchRow): MatchMeta => ({ id: m.id, seasonId: m.season_id, number: m.number, stage: m.stage, home: m.home, away: m.away, venue: m.venue, startAt: m.start_at, status: m.status, toss: m.toss ? JSON.parse(m.toss) : null, result: m.result, winner: m.winner, note: m.note, simulated: m.season_id !== REAL, lineups: m.lineups ? JSON.parse(m.lineups) : null, target: m.target });
export const cardOf = (m: MatchRow): MatchCard | null => (m.card ? JSON.parse(m.card) : null);
/** Small shape used in lists and tickers. */
export const brief = (m: MatchRow) => { const c = cardOf(m); return { ...metaOf(m), lineups: undefined, innings: c?.innings.map((i) => ({ batting: i.batting, runs: i.runs, wickets: i.wickets, balls: i.balls })) ?? [], progress: c?.progress ?? 0 }; };
export const started = (m: MatchRow, t: number) => m.status !== 'upcoming' && m.status !== 'delayed' && m.status !== 'abandoned' ? true : m.status === 'upcoming' && m.start_at <= t;
