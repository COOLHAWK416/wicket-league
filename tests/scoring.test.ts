import test from 'node:test'; import assert from 'node:assert/strict';
process.env.WL_TEST = '1'; const { buildMatch } = await import('../shared/match.ts'); const { score, STANDARD, emptyLine } = await import('../shared/scoring.ts'); const { simulateMatch, simulator } = await import('../server/providers/simulator.ts'); const { playerById } = await import('../server/modules/players.ts');
import type { Delivery, MatchMeta } from '../shared/types.ts';
const meta: MatchMeta = { id: 'm', seasonId: 's', number: 1, stage: 'League', home: 'MI', away: 'CSK', venue: null, startAt: 0, status: 'live', toss: { winner: 'MI', chose: 'bat' }, result: null, winner: null, note: null, simulated: true, lineups: null, target: null };
let q = 0; const d = (o: Partial<Delivery>): Delivery => ({ key: `k${++q}`, innings: 1, over: 0, ball: q, seq: q, batter: 'a', nonStriker: 'b', bowler: 'z', runsBat: 0, extra: null, extraRuns: 0, boundary: null, wicket: null, text: null, at: 0, ...o });
test('extras go to the right column', () => {
  const { card, stats } = buildMatch(meta, [d({ extra: 'wide', extraRuns: 1 }), d({ extra: 'noball', extraRuns: 1, runsBat: 4, boundary: 4 }), d({ extra: 'bye', extraRuns: 4 }), d({ extra: 'legbye', extraRuns: 1 }), d({ runsBat: 2, batter: 'b', nonStriker: 'a' })]); const i = card.innings[0];
  assert.equal(i.runs, 13); assert.equal(i.balls, 3); assert.equal(i.extras, 7); assert.equal(stats.get('z')!.conceded, 8); assert.equal(stats.get('a')!.runs, 4); assert.equal(stats.get('a')!.balls, 3); assert.equal(stats.get('z')!.dots, 2);
});
test('a maiden needs six legal balls and nothing charged; byes do not spoil it', () => { const over = (x: Partial<Delivery>[]) => buildMatch(meta, x.map((o, i) => d({ ball: i + 1, ...o }))).stats.get('z')!.maidens; assert.equal(over(Array(6).fill({})), 1); assert.equal(over([{}, {}, {}, {}, {}, { extra: 'legbye', extraRuns: 1 }]), 1); assert.equal(over([{}, {}, {}, {}, {}]), 0); assert.equal(over([{}, {}, {}, {}, {}, { runsBat: 1 }]), 0); assert.equal(over([{ extra: 'wide', extraRuns: 1 }, {}, {}, {}, {}, {}, {}]), 0); });
test('wickets credit the right people', () => {
  const w = (kind: any, fielders: any[], out = 'a') => buildMatch(meta, [d({ wicket: { kind, out, fielders } })]).stats; assert.equal(w('caught', [{ id: 'f' }]).get('f')!.catches, 1); assert.equal(w('bowled', []).get('z')!.lbwBowled, 1); assert.equal(w('stumped', [{ id: 'k' }]).get('k')!.stumpings, 1);
  const ro = w('runout', [{ id: 'f', direct: true }], 'b'); assert.equal(ro.get('z')!.wickets, 0); assert.equal(ro.get('f')!.runOutDirect, 1); assert.equal(ro.get('b')!.out, true); assert.equal(ro.get('a')!.out, false); const two = w('runout', [{ id: 'f' }, { id: 'g' }]); assert.equal(two.get('f')!.runOutAssist + two.get('g')!.runOutAssist, 2);
});
test('points follow the published table', () => {
  assert.equal(score({ ...emptyLine(), xi: true, runs: 54, balls: 30, fours: 5, sixes: 3 }, STANDARD, 'BAT').total, 4 + 54 + 5 + 6 + 8 + 6); assert.equal(score({ ...emptyLine(), xi: true, out: true }, STANDARD, 'BAT').total, 2); assert.equal(score({ ...emptyLine(), xi: true, out: true }, STANDARD, 'BOWL').total, 4);
  assert.equal(score({ ...emptyLine(), xi: true, bowled: 24, conceded: 18, wickets: 3, lbwBowled: 1, dots: 12 }, STANDARD, 'BOWL').total, 4 + 75 + 8 + 4 + 12 + 6); assert.equal(score({ ...emptyLine(), impact: true, runs: 20, balls: 5 }, STANDARD, 'BAT', 'half').total, 12); assert.equal(score({ ...emptyLine(), impact: true, runs: 20, balls: 5 }, STANDARD, 'BAT', 'none').total, 0);
});
test('200 simulated matches obey the laws and look like T20', () => {
  let runs = 0, wk = 0, inn = 0; const S = [];
  for (let seed = 0; seed < 200; seed++) {
    const x = simulateMatch({ key: `t${seed}`, home: 'MI', away: 'RCB', startAt: 0, seed }); const o = x.opening.payload as any; const ds = x.balls.map((e) => ({ key: e.key, ...(simulator.normalize(e, (i) => i) as any).delivery })) as Delivery[]; const { card, stats } = buildMatch({ ...meta, home: 'MI', away: 'RCB', toss: o.toss, lineups: o.lineups, status: 'completed' }, ds); assert.equal(card.innings.length, 2);
    for (const i of card.innings) { inn++; runs += i.runs; wk += i.wickets; S.push(i.runs); assert.ok(i.balls <= 120 && i.wickets <= 10); assert.ok(i.bowl.every((b) => b.balls <= 24), 'nobody bowls more than four overs'); assert.equal(i.runs, i.bat.reduce((t, b) => t + b.runs, 0) + i.extras); assert.equal(i.balls, i.bowl.reduce((t, b) => t + b.balls, 0)); assert.equal(i.batting === 'MI' ? 'RCB' : 'MI', i.bowling); for (const b of i.bat) assert.equal(playerById.get(b.id)!.team, i.batting); for (const b of i.bowl) assert.equal(playerById.get(b.id)!.team, i.bowling); }
    assert.ok(card.innings[1].runs <= card.innings[0].runs + 6); const xi = o.lineups.MI.xi; assert.equal(new Set(xi).size, 11); assert.ok(xi.filter((id: string) => playerById.get(id)!.overseas).length <= 4); assert.ok([...stats.values()].reduce((t, s) => t + s.wickets, 0) <= 20);
  }
  const avg = runs / inn; S.sort((a, b) => a - b); console.log(`  average ${avg.toFixed(0)}, wickets ${(wk / inn).toFixed(1)}, range ${S[4]}-${S.at(-5)}`); assert.ok(avg > 145 && avg < 200, `average innings ${avg}`); assert.ok(wk / inn > 4.5 && wk / inn < 8.5);
});
