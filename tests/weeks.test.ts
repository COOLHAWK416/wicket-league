import test from 'node:test'; import assert from 'node:assert/strict';
import { agent, league } from './helpers.ts';
const { all, get, run } = await import('../server/db/index.ts'); const { ist, REAL } = await import('../server/modules/seasons.ts'); const { FRANCHISES } = await import('../shared/franchises.ts'); const { newId } = await import('../server/lib/util.ts');
const periods = (id: string) => all<{ idx: number; name: string; stage: string; starts_at: number; ends_at: number }>('SELECT * FROM periods WHERE league_id = ? ORDER BY idx', id);

test('before fixtures are out, the fantasy season stops a week early, leaving the last week to the IPL playoffs', async () => {
  const host = await agent(); const id = await league(host, {}, 'real'); const ps = periods(id);
  assert.equal(ps.length, 9, 'nine weeks from 22 March'); assert.deepEqual(ps.slice(-2).map((p) => p.stage), ['semi', 'final']);
  assert.ok(ps.at(-1)!.ends_at < ist(2027, 5, 24), 'the fantasy final is over before the week of the IPL playoffs');
});

test('with fixtures, IPL qualifiers, the eliminator and the final are left out, so the fantasy final ends with the league stage', async () => {
  const ids = FRANCHISES.map((f) => f.id); let n = 0; const add = (stage: string, t: number) => run('INSERT INTO matches (id,season_id,external_id,number,stage,home,away,venue,start_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', newId(), REAL, `t-${++n}`, n, stage, ids[n % 10], ids[(n + 3) % 10], null, t, Date.now());
  for (let d = 0; d < 57; d++) add('League', ist(2027, 3, 27 + d, 19, 30)); // 27 March to 22 May, one a day
  for (const [stage, day] of [['Qualifier 1', 25], ['Eliminator', 26], ['Qualifier 2', 28], ['Final', 30]] as const) add(stage, ist(2027, 5, day, 19, 30));
  const host = await agent(); const id = await league(host, {}, 'real'); const ps = periods(id);
  const counted = get<{ n: number }>("SELECT count(*) n FROM period_matches x JOIN periods p ON p.id = x.period_id JOIN matches m ON m.id = x.match_id WHERE p.league_id = ? AND m.stage <> 'League'", id)!.n;
  assert.equal(counted, 0, 'no IPL playoff match counts'); assert.equal(get<{ n: number }>('SELECT count(*) n FROM period_matches x JOIN periods p ON p.id = x.period_id WHERE p.league_id = ?', id)!.n, 57);
  assert.equal(ps.length, 9); assert.equal(ps.at(-1)!.stage, 'final'); assert.ok(ps.at(-1)!.ends_at < ist(2027, 5, 24));
});
