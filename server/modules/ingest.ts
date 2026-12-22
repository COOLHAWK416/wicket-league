import { all, get, run, tx } from '../db/index.ts';
import { J, log, sha } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';
import { buildMatch } from '../../shared/match.ts';
import { emptyLine } from '../../shared/scoring.ts';
import type { Delivery } from '../../shared/types.ts';
import type { CricketProvider, RawEvent, Resolve } from '../providers/types.ts';
import { brief, cardOf, matchRow, metaOf, REAL, type MatchRow } from './seasons.ts';
import { playerById, players } from './players.ts';
import { rescoreMatch } from './scoring.ts';

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/mohd\.?|mohammad|muhammad/g, 'mohammed').replace(/[^a-z ]/g, '').trim();
/** Vendor id to our player: a stored link first, then an exact name match, which is then remembered. */
export const resolver = (provider: string): Resolve => (ext, name) => {
  if (provider === 'simulator') return playerById.has(ext) ? ext : null;
  const known = get<{ player_id: string }>('SELECT player_id FROM player_ids WHERE provider = ? AND external_id = ?', provider, ext); if (known) return known.player_id; if (!name) return null;
  const want = plain(name); const hits = players.filter((p) => plain(p.name) === want); if (hits.length !== 1) return null; run('INSERT OR IGNORE INTO player_ids VALUES (?,?,?)', provider, ext, hits[0].id); return hits[0].id;
};
/** Things no real delivery can be. A bad row is kept in raw_events with the reason and never reaches the score. */
function invalid(d: Omit<Delivery, 'key'>): string | null {
  if (d.innings < 1 || d.innings > 6) return `innings ${d.innings}`; if (d.over < 0 || d.over > 19) return `over ${d.over}`; if (d.runsBat < 0 || d.runsBat > 8) return `${d.runsBat} runs off the bat`; if (d.extraRuns < 0 || d.extraRuns > 10) return `${d.extraRuns} extras`;
  if (d.batter === d.bowler) return 'batter and bowler are the same person'; if (d.extra === null && d.extraRuns) return 'extras without a kind'; return null;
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
  const res: IngestResult = { fresh: 0, corrected: 0, retracted: 0, duplicates: 0, rejected: 0 }; const resolve = resolver(p.name); let lastBall: (Delivery & { key: string }) | null = null; const at = Date.now();
  tx(() => {
    for (const e of events) {
      const payload = J(e.payload); const hash = sha(payload); const ins = run('INSERT OR IGNORE INTO raw_events (provider,match_id,event_key,hash,type,payload,received_at) VALUES (?,?,?,?,?,?,?)', p.name, matchId, e.key, hash, e.type, payload, at);
      // "Duplicate" means identical to what is in force now. A feed that goes A, B, A must still end on A.
      if (get<{ hash: string }>('SELECT hash FROM applied_events WHERE match_id = ? AND key = ?', matchId, e.key)?.hash === hash) { res.duplicates++; continue; }
      if (!ins.changes && get<{ state: string }>('SELECT state FROM raw_events WHERE provider = ? AND match_id = ? AND event_key = ? AND hash = ?', p.name, matchId, e.key, hash)!.state === 'rejected') { res.duplicates++; continue; }
      const mark = (state: string, error: string | null = null) => { run('UPDATE raw_events SET state = ?, error = ? WHERE provider = ? AND match_id = ? AND event_key = ? AND hash = ?', state, error, p.name, matchId, e.key, hash); if (state === 'applied') run('INSERT INTO applied_events VALUES (?,?,?) ON CONFLICT DO UPDATE SET hash = excluded.hash', matchId, e.key, hash); };
      try {
        const n = p.normalize(e, resolve);
        if (n.type === 'match') { patch(matchId, n.patch); mark('applied'); res.fresh++; continue; }
        const old = get<{ data: string }>('SELECT data FROM deliveries WHERE match_id = ? AND key = ?', matchId, e.key);
        if (n.type === 'retract') { if (old) { run('DELETE FROM deliveries WHERE match_id = ? AND key = ?', matchId, e.key); run('INSERT INTO corrections (match_id,key,before,after,at) VALUES (?,?,?,NULL,?)', matchId, e.key, old.data, at); res.retracted++; } mark('applied'); continue; }
        const why = invalid(n.delivery); if (why) { mark('rejected', `Not a valid delivery: ${why}`); res.rejected++; continue; }
        const d: Delivery = { key: e.key, ...n.delivery }; const data = J(d);
        if (old && core(old.data) !== core(data)) { run('INSERT INTO corrections (match_id,key,before,after,at) VALUES (?,?,?,?,?)', matchId, e.key, old.data, data, at); res.corrected++; } else if (!old) { res.fresh++; lastBall = d; }
        run('INSERT INTO deliveries (match_id,key,innings,seq,data) VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET data = excluded.data, innings = excluded.innings, seq = excluded.seq, revision = revision + 1', matchId, e.key, d.innings, d.seq, data); mark('applied');
      } catch (err: any) { mark('rejected', String(err?.message ?? err).slice(0, 400)); res.rejected++; }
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
/** Rebuild scorecard and stat lines from stored deliveries. */
export function refresh(matchId: string) {
  const m = matchRow(matchId)!; const ds = deliveries(matchId); const { card, stats } = buildMatch(metaOf(m), ds); const prior = get<{ u: number }>('SELECT updated_at u FROM matches WHERE id = ?', matchId)!.u;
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
