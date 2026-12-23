import { all, get, run, tx } from '../db/index.ts';
import { J, log, sha } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';
import { buildMatch, buildSheet } from '../../shared/match.ts';
import { emptyLine } from '../../shared/scoring.ts';
import type { Delivery, InningsTotal, Sheet } from '../../shared/types.ts';
import type { CricketProvider, RawEvent, Resolve } from '../providers/types.ts';
import { brief, cardOf, matchRow, metaOf, REAL, type MatchRow } from './seasons.ts';
import { playerById, players } from './players.ts';
import { rescoreMatch } from './scoring.ts';

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/mohd\.?|mohammad|muhammad/g, 'mohammed').replace(/[^a-z ]/g, '').trim();
/** Spellings no rule could safely join, checked by hand. */
const SAME: Record<string, string> = { 'varun chakaravarthy': 'varun chakravarthy', 'harnoor singh': 'harnoor pannu' };
/** One name is a fuller spelling of the other (Digvesh Singh Rathi, Digvesh Rathi) or a longer first name (Philip Salt, Phil Salt). Only ever used within one franchise. */
const alike = (a: string, b: string) => {
  const x = a.split(/ +/), y = b.split(/ +/); if (x.length < 2 || y.length < 2) return false; const within = (p: string[], q: string[]) => p.every((w) => q.includes(w));
  return within(x, y) || within(y, x) || (x.at(-1) === y.at(-1) && x[0].length > 2 && y[0].length > 2 && (x[0].startsWith(y[0]) || y[0].startsWith(x[0])));
};
/** Vendor id to our player: a stored link first, then an exact name, then the one player of that franchise with a fuller or shorter spelling. The link is then remembered. */
export const resolver = (provider: string): Resolve => (ext, name, team) => {
  if (provider === 'simulator') return playerById.has(ext) ? ext : null;
  const known = ext ? get<{ player_id: string }>('SELECT player_id FROM player_ids WHERE provider = ? AND external_id = ?', provider, ext) : undefined; if (known) return known.player_id; if (!name) return null;
  const want = SAME[plain(name)] ?? plain(name); let hits = players.filter((p) => plain(p.name) === want);
  if (!hits.length && team) hits = players.filter((p) => p.team === team && alike(plain(p.name), want) && !get('SELECT 1 FROM player_ids WHERE provider = ? AND player_id = ?', provider, p.id));
  if (hits.length !== 1) return null; if (ext) run('INSERT OR IGNORE INTO player_ids VALUES (?,?,?)', provider, ext, hits[0].id); return hits[0].id;
};
/** Things no real delivery can be. A bad row is kept in raw_events with the reason and never reaches the score. */
function invalid(d: Omit<Delivery, 'key'>): string | null {
  if (d.innings < 1 || d.innings > 6) return `innings ${d.innings}`; if (d.over < 0 || d.over > 19) return `over ${d.over}`; if (d.runsBat < 0 || d.runsBat > 8) return `${d.runsBat} runs off the bat`; if (d.extraRuns < 0 || d.extraRuns > 10) return `${d.extraRuns} extras`;
  if (d.batter === d.bowler) return 'batter and bowler are the same person'; if (d.extra === null && d.extraRuns) return 'extras without a kind'; return null;
}

/** The same for a whole scorecard. Feeds have been known to send an empty or half-finished one, which must not wipe out real points. */
function invalidSheet(x: Sheet, had: Sheet | null): string | null {
  if (!x.totals.length || !x.innings.length) return 'it is empty'; if (x.totals.length > 2 || x.innings.length > x.totals.length) return `${x.innings.length} innings`; if (had && x.innings.length < had.innings.length) return 'an innings has disappeared'; if (new Set(x.totals.map((t) => t.batting)).size !== x.totals.length || new Set(x.innings.map((i) => i.batting)).size !== x.innings.length) return 'one team bats twice';
  for (const t of x.totals) if (t.runs > 400 || t.wickets > 10 || t.balls > 120) return `${t.runs}/${t.wickets} from ${t.balls} balls`;
  for (const i of x.innings) {
    const t = x.totals.find((y) => y.batting === i.batting); if (!t) return `no total for ${i.batting}`; if (i.bat.reduce((n, b) => n + b.runs, 0) > t.runs) return 'the batters have more runs than the team'; if (i.bowl.reduce((n, b) => n + b.wickets, 0) > 10) return 'more than ten wickets';
    if (i.bowl.some((b) => b.balls > 24)) return 'a bowler has more than four overs'; if (new Set(i.bat.map((b) => b.id)).size !== i.bat.length || new Set(i.bowl.map((b) => b.id)).size !== i.bowl.length) return 'a player is listed twice';
  }
  return null;
}
/** The scorecard in force for a match, with the newest team score. */
export function sheetOf(matchId: string): { sheet: Sheet; at: number; scoreAt: number | null } | null {
  const r = get<{ data: string | null; at: number | null; score: string | null; score_at: number | null }>('SELECT data, at, score, score_at FROM sheets WHERE match_id = ?', matchId); if (!r) return null; const latest = r.score ? JSON.parse(r.score) as InningsTotal[] : null;
  return { sheet: { ...(r.data ? JSON.parse(r.data) as Sheet : { innings: [], totals: [] }), latest }, at: r.at ?? 0, scoreAt: r.score_at };
}

/** What a delivery means, ignoring bookkeeping that feeds renumber freely. */
const core = (data: string) => J({ ...JSON.parse(data), seq: 0, at: 0 });

export interface IngestResult { fresh: number; corrected: number; retracted: number; duplicates: number; rejected: number }
/**
 * The only way match data enters the system. Raw payloads are stored first, then
 * mapped, checked and applied; the match is rebuilt from its deliveries. Sending
 * the same events twice changes nothing.
 */
export function ingest(p: CricketProvider, matchId: string, events: RawEvent[], opts: { full?: boolean; quiet?: boolean } = {}): IngestResult {
  let held = false; const res: IngestResult = { fresh: 0, corrected: 0, retracted: 0, duplicates: 0, rejected: 0 }; const resolve = resolver(p.name); let lastBall: (Delivery & { key: string }) | null = null; const at = Date.now();
  tx(() => {
    for (const e of events) {
      const payload = J(e.payload); const hash = sha(payload); const ins = run('INSERT OR IGNORE INTO raw_events (provider,match_id,event_key,hash,type,payload,received_at) VALUES (?,?,?,?,?,?,?)', p.name, matchId, e.key, hash, e.type, payload, at);
      // "Duplicate" means identical to what is in force now. A feed that goes A, B, A must still end on A.
      if (get<{ hash: string }>('SELECT hash FROM applied_events WHERE match_id = ? AND key = ?', matchId, e.key)?.hash === hash) { res.duplicates++; continue; }
      if (!ins.changes && get<{ state: string }>('SELECT state FROM raw_events WHERE provider = ? AND match_id = ? AND event_key = ? AND hash = ?', p.name, matchId, e.key, hash)!.state === 'rejected') { res.duplicates++; held ||= e.type === 'card'; continue; }
      const mark = (state: string, error: string | null = null) => { run('UPDATE raw_events SET state = ?, error = ? WHERE provider = ? AND match_id = ? AND event_key = ? AND hash = ?', state, error, p.name, matchId, e.key, hash); if (state === 'applied') run('INSERT INTO applied_events VALUES (?,?,?) ON CONFLICT DO UPDATE SET hash = excluded.hash', matchId, e.key, hash); };
      try {
        const n = p.normalize(e, resolve);
        // A match is not over until its scorecard is in: finishing it on an old one would settle matchups on the wrong points.
        if (n.type === 'match') { if (held && n.patch.status === 'completed') continue; patch(matchId, n.patch); mark('applied'); res.fresh++; continue; }
        if (n.type === 'score') { run('INSERT INTO sheets (match_id, score, score_at) VALUES (?,?,?) ON CONFLICT DO UPDATE SET score = excluded.score, score_at = excluded.score_at', matchId, J(n.totals), at); mark('applied'); res.fresh++; continue; }
        if (n.type === 'card') {
          const why = invalidSheet(n.sheet, sheetOf(matchId)?.sheet ?? null); if (why) { mark('rejected', `Not a usable scorecard: ${why}`); res.rejected++; held = true; continue; }
          run('INSERT INTO sheets (match_id, data, at) VALUES (?,?,?) ON CONFLICT DO UPDATE SET data = excluded.data, at = excluded.at', matchId, J(n.sheet), at); mark('applied'); res.fresh++; continue;
        }
        const old = get<{ data: string }>('SELECT data FROM deliveries WHERE match_id = ? AND key = ?', matchId, e.key);
        if (n.type === 'retract') { if (old) { run('DELETE FROM deliveries WHERE match_id = ? AND key = ?', matchId, e.key); run('INSERT INTO corrections (match_id,key,before,after,at) VALUES (?,?,?,NULL,?)', matchId, e.key, old.data, at); res.retracted++; } mark('applied'); continue; }
        const why = invalid(n.delivery); if (why) { mark('rejected', `Not a valid delivery: ${why}`); res.rejected++; continue; }
        const d: Delivery = { key: e.key, ...n.delivery }; const data = J(d);
        if (old && core(old.data) !== core(data)) { run('INSERT INTO corrections (match_id,key,before,after,at) VALUES (?,?,?,?,?)', matchId, e.key, old.data, data, at); res.corrected++; } else if (!old) { res.fresh++; lastBall = d; }
        run('INSERT INTO deliveries (match_id,key,innings,seq,data) VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET data = excluded.data, innings = excluded.innings, seq = excluded.seq, revision = revision + 1', matchId, e.key, d.innings, d.seq, data); mark('applied');
      } catch (err: any) { mark('rejected', String(err?.message ?? err).slice(0, 400)); res.rejected++; held ||= e.type === 'card'; }
    }
    if (opts.full) { // a full snapshot that no longer contains a ball means the scorers removed it
      const seen = new Set(events.map((e) => e.key)); if ([...seen].some((k) => k.startsWith('ball:'))) for (const d of all<{ key: string; data: string }>('SELECT key, data FROM deliveries WHERE match_id = ?', matchId)) if (!seen.has(d.key)) { run('DELETE FROM deliveries WHERE match_id = ? AND key = ?', matchId, d.key); run('DELETE FROM applied_events WHERE match_id = ? AND key = ?', matchId, d.key); run('INSERT INTO corrections (match_id,key,before,after,at) VALUES (?,?,?,NULL,?)', matchId, d.key, d.data, at); res.retracted++; }
    }
    if (res.fresh + res.corrected + res.retracted) refresh(matchId);
  });
  if (res.rejected) log(`ingest: ${res.rejected} rejected for match ${matchId}`);
  if (res.fresh + res.corrected + res.retracted && !opts.quiet) { const m = matchRow(matchId)!; publish(`match:${matchId}`, 'update', { match: brief(m), card: cardOf(m), ball: lastBall, corrected: res.corrected + res.retracted > 0 }); announce(m); rescoreMatch(matchId); }
  return res;
}
/** Real matches go to everyone; a practice match only to the league playing it. */
const announce = (m: MatchRow) => { if (m.season_id === REAL) publish('ticker', 'match', brief(m)); else for (const l of all<{ id: string }>('SELECT id FROM leagues WHERE season_id = ?', m.season_id)) publish(`league:${l.id}`, 'match', brief(m)); };
function patch(matchId: string, x: Record<string, any>) {
  const cols: Record<string, string> = { status: 'status', toss: 'toss', lineups: 'lineups', target: 'target', result: 'result', winner: 'winner', note: 'note', startAt: 'start_at', venue: 'venue' };
  for (const [k, v] of Object.entries(x)) if (cols[k] && v !== undefined) run(`UPDATE matches SET ${cols[k]} = ? WHERE id = ?`, typeof v === 'object' ? J(v) : v, matchId);
}
/** Rebuild scorecard and stat lines from stored deliveries, or from the feed's own scorecard when it sends no deliveries. */
export function refresh(matchId: string) {
  const m = matchRow(matchId)!; const ds = deliveries(matchId); const sheet = ds.length ? null : sheetOf(matchId); const { card, stats } = sheet ? buildSheet(metaOf(m), sheet.sheet) : buildMatch(metaOf(m), ds); const prior = get<{ u: number }>('SELECT updated_at u FROM matches WHERE id = ?', matchId)!.u;
  run('UPDATE matches SET card = ?, updated_at = ? WHERE id = ?', J(card), Math.max(Date.now(), prior + 1), matchId);
  // Only the few lines a ball changes are written. Rewriting all of them on every ball was most of the database's work during a live match.
  const had = new Map(all<{ player_id: string; team: string; line: string }>('SELECT player_id, team, line FROM player_stats WHERE match_id = ?', matchId).map((r) => [r.player_id, r]));
  for (const [id, line] of stats) {
    const p = playerById.get(id); if (!p) continue; const j = J({ ...emptyLine(), ...line }); const old = had.get(id); had.delete(id);
    if (!old) run('INSERT INTO player_stats VALUES (?,?,?,?)', matchId, id, p.team, j); else if (old.line !== j || old.team !== p.team) run('UPDATE player_stats SET team = ?, line = ? WHERE match_id = ? AND player_id = ?', p.team, j, matchId, id);
  }
  for (const id of had.keys()) run('DELETE FROM player_stats WHERE match_id = ? AND player_id = ?', matchId, id);
}
export const deliveries = (matchId: string) => all<{ data: string }>('SELECT data FROM deliveries WHERE match_id = ? ORDER BY innings, seq', matchId).map((d) => JSON.parse(d.data) as Delivery);
