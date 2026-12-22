import test from 'node:test'; import assert from 'node:assert/strict';
process.env.WL_TEST = '1'; const { DEFAULTS, bidLimit, rosterSize, settingsProblems, autoLineup, lineupProblems, countRole, squadBlock, swapPlaces } = await import('../shared/rules.ts'); const { pool, players, valuesFor, playerById } = await import('../server/modules/players.ts'); const { rng } = await import('../server/lib/util.ts'); const { ROLES } = await import('../shared/types.ts');
// Exact amounts below are in plain credits; rupees are checked in money.test.ts.
const s = { ...DEFAULTS, currency: 'credits' as const, purse: 1000, minBid: 1, increment: 1 };
test('the maximum bid always leaves enough to fill the squad', () => { const p = pool.find((x) => x.role === 'BAT')!; assert.equal(bidLimit([], 1000, p, s).max, 1000 - 14); assert.equal(bidLimit([], 15, p, s).max, 1); assert.equal(bidLimit([], 14, p, s).max, 0); });
test('places are reserved for roles still missing', () => {
  const squad = pool.filter((p) => p.role === 'BAT' && !p.overseas).slice(0, 7); for (const r of ['AR', 'BOWL'] as const) squad.push(...pool.filter((p) => p.role === r && !p.overseas).slice(0, r === 'AR' ? 4 : 3)); assert.equal(squad.length, 14); const loose = { ...s, maxPerFranchise: 25 };
  assert.match(squadBlock(squad, pool.find((p) => p.role === 'BOWL' && !squad.includes(p) && !p.overseas)!, loose)!, /reserved: 1 wicketkeeper/); assert.equal(squadBlock(squad, pool.find((p) => p.role === 'WK' && !p.overseas)!, loose), null);
});
test('random legal buying never breaks a limit and always completes a legal squad', () => {
  for (let seed = 1; seed <= 150; seed++) { const r = rng(seed); const squad: typeof pool = []; let money = s.purse; const deck = [...pool].sort(() => r() - 0.5); for (const p of deck) { const l = bidLimit(squad, money, p, s); if (!l.max) continue; const bid = Math.min(l.max, 1 + Math.floor(r() * r() * 400)); money -= bid; squad.push(p); assert.ok(money >= rosterSize(s) - squad.length, 'enough left'); }
    assert.equal(squad.length, rosterSize(s), `seed ${seed}`); for (const role of ROLES) assert.ok(countRole(squad, role) >= s.roleLimits[role].min && countRole(squad, role) <= s.roleLimits[role].max); assert.ok(squad.filter((p) => p.overseas).length <= s.maxOverseas); const l = autoLineup(squad, s, (id) => playerById.get(id)!.projection); assert.deepEqual(lineupProblems(l, squad, s), []); }
});
test('impossible settings are explained', () => { assert.ok(settingsProblems({ ...s, purse: 10 }, pool)[0].includes('cannot buy')); assert.ok(settingsProblems({ ...s, managers: 16, bench: 8 }, pool).some((x) => x.includes('available'))); assert.deepEqual(settingsProblems(s, pool), []); });
test('suggested values spend close to all the money in the room', () => { for (const valuation of ['projection', 'record', 'market'] as const) { const v = valuesFor({ ...s, auction: { ...s.auction, valuation } }); const top = [...v.values()].sort((a, b) => b - a).slice(0, 120).reduce((a, b) => a + b, 0); assert.ok(top > 7000 && top < 9000, `${valuation}: ${top}`); } });
test('every franchise has a workable squad in the dataset', () => { const teams = new Set(players.map((p) => p.team)); assert.equal(teams.size, 10); for (const t of teams) { const q = players.filter((p) => p.team === t); assert.ok(q.length >= 23 && q.length <= 26, `${t} ${q.length}`); assert.ok(q.some((p) => p.role === 'WK')); } assert.ok(players.every((p) => !('photo' in p))); });

test('best lineup leaves locked players and armbands alone', () => {
  const pool = players.map((p) => ({ id: p.id, role: p.role, team: p.team, overseas: p.overseas })); const squad = (['WK', 'BAT', 'AR', 'BOWL'] as const).flatMap((r, i) => pool.filter((p) => p.role === r && !p.overseas).slice(0, [2, 5, 3, 5][i])); const first = autoLineup(squad, DEFAULTS, (id) => id.length);
  const held = new Set([first.starters[1].id!, first.starters[5].id!, first.captain!, first.bench[0]]); const next = autoLineup(squad, DEFAULTS, (id) => 100 - id.length, { lineup: first, locked: (id) => held.has(id) });
  assert.deepEqual(lineupProblems(next, squad, DEFAULTS), []); for (const [i, x] of first.starters.entries()) if (held.has(x.id!)) assert.equal(next.starters[i].id, x.id); assert.ok(next.bench.includes(first.bench[0])); assert.equal(next.captain, first.captain); assert.notEqual(next.vice, next.captain);
});
test('swapping thinks in players: another starter slides across when the slot does not fit', () => {
  const squad = (['WK', 'BAT', 'AR', 'BOWL'] as const).flatMap((r, i) => pool.filter((p) => p.role === r && !p.overseas).slice(0, [2, 5, 3, 5][i])); const role = new Map(squad.map((p) => [p.id, p.role])); const l = autoLineup(squad, s, (id) => ({ BOWL: 9, BAT: 5, AR: 1, WK: 1 })[role.get(id)!]);
  const out = l.starters.findIndex((x) => x.slot === 'BOWL'), flex = l.starters.find((x) => x.slot === 'FLEX' && role.get(x.id!) === 'BOWL')!; const ar = l.bench.findIndex((x) => role.get(x) === 'AR'); assert.ok(out >= 0 && flex && ar >= 0, 'the setup has a flex bowler and a spare all-rounder');
  const gone = l.starters[out].id!, came = l.bench[ar]; const n = swapPlaces({ ...l, captain: gone }, squad, { at: 'start', i: out }, { at: 'bench', i: ar })!; assert.deepEqual(lineupProblems(n, squad, s), []); assert.ok(n.starters.some((x) => x.id === came) && n.bench.includes(gone)); assert.equal(n.captain, came, 'the armband goes to the newcomer'); assert.equal(new Set([...n.starters.map((x) => x.id), ...n.bench]).size, squad.length);
  assert.equal(swapPlaces(l, squad, { at: 'start', i: 0 }, { at: 'start', i: 1 }), null, 'two starters trading slots changes nothing'); const wk = l.starters.findIndex((x) => x.slot === 'WK'), bat = l.bench.findIndex((x) => role.get(x) === 'BAT'); if (bat >= 0) assert.equal(swapPlaces(l, squad, { at: 'start', i: wk }, { at: 'bench', i: bat }), null, 'the only keeper cannot make way for a batter');
});
test('no more than four overseas players can start, as in the IPL', () => {
  const pick = (r: string, os: boolean, n: number) => pool.filter((p) => p.role === r && p.overseas === os).slice(0, n);
  const squad = [...pick('WK', false, 2), ...pick('BAT', true, 2), ...pick('BAT', false, 3), ...pick('AR', true, 2), ...pick('AR', false, 1), ...pick('BOWL', true, 2), ...pick('BOWL', false, 3)]; assert.equal(squad.filter((p) => p.overseas).length, 6);
  const os = (ids: (string | null)[]) => ids.filter((id) => id && playerById.get(id)!.overseas).length;
  const best = autoLineup(squad, s, (id) => (playerById.get(id)!.overseas ? 100 : 1)); assert.equal(os(best.starters.map((x) => x.id)), 4, 'the best lineup stops at four'); assert.deepEqual(lineupProblems(best, squad, s), []);
  const flex = best.starters.findIndex((x) => x.slot === 'FLEX' && !playerById.get(x.id!)!.overseas); const extra = best.bench.findIndex((id) => playerById.get(id)!.overseas);
  const five = swapPlaces(best, squad, { at: 'start', i: flex }, { at: 'bench', i: extra })!; assert.equal(os(five.starters.map((x) => x.id)), 5); assert.ok(lineupProblems(five, squad, s).includes('Only 4 overseas players can start.'));
});
