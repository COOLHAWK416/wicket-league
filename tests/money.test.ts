import test from 'node:test'; import assert from 'node:assert/strict';
process.env.WL_TEST = '1'; const { rupees, money, stepAt, snap, onGrid, jumps } = await import('../shared/money.ts'); const { DEFAULTS, settingsProblems } = await import('../shared/rules.ts'); const { pool, valuesFor } = await import('../server/modules/players.ts');
const s = DEFAULTS; const credits = { ...DEFAULTS, currency: 'credits' as const, purse: 1000, minBid: 1, increment: 1 };

test('amounts read the way commentators say them', () => {
  assert.deepEqual([35, 100, 105, 1075, 1250, 12_000, -50].map(rupees), ['₹35 L', '₹1 Cr', '₹1.05 Cr', '₹10.75 Cr', '₹12.5 Cr', '₹120 Cr', '−₹50 L']);
  assert.equal(money(167, credits), '167'); assert.equal(money(167, s), '₹1.67 Cr');
});
test('a new league looks like the IPL: ₹120 crore each, bids from ₹30 lakh', () => { assert.equal(rupees(s.purse), '₹120 Cr'); assert.equal(rupees(s.minBid), '₹30 L'); assert.deepEqual(settingsProblems(s, pool), []); });
test('bid steps grow with the price', () => {
  assert.deepEqual([30, 95, 100, 195, 200, 495, 500, 2500].map((b) => stepAt(b, s)), [5, 5, 10, 10, 20, 20, 25, 25]);
  assert.equal(stepAt(500, credits), 1); assert.equal(stepAt(500, { ...s, increment: 10 }), 10, 'a fixed step when the commissioner sets one');
  assert.equal(snap(447, 110, s), 445); assert.equal(snap(90, 110, s), 110); assert.ok(onGrid(115, 110, s)); assert.ok(!onGrid(112, 110, s)); assert.ok(!onGrid(105, 110, s));
});
test('quick raises fit the price and the purse', () => {
  assert.deepEqual(jumps(60, 65, 5000, s).map((x) => [x.amount, x.label]), [[110, '+₹50 L'], [160, '+₹1 Cr']]);
  assert.deepEqual(jumps(1200, 1225, 5000, s).map((x) => x.label), ['+₹2 Cr', '+₹5 Cr']); assert.deepEqual(jumps(1200, 1225, 1300, s), [], 'nothing beyond what they can pay');
  assert.deepEqual(jumps(10, 11, 1000, credits).map((x) => x.amount), [15, 20]);
});
test('suggested values spend the room’s money in round amounts', () => {
  const v = valuesFor(s); const all = [...v.values()]; assert.ok(all.every((x) => x % 5 === 0 && x >= s.minBid)); const top = all.sort((a, b) => b - a).slice(0, 120).reduce((a, b) => a + b, 0);
  assert.ok(top > 84_000 && top < 108_000, `top 120 add up to ${rupees(top)}`); assert.ok(all[0] > 1500 && all[0] < 6000, `the most valuable player is worth ${rupees(all[0])}`);
});
