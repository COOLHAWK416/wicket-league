import type { ScoringRules, StatLine } from './types.ts';

export const STANDARD: ScoringRules = {
  name: 'Standard', appear: 4, run: 1, four: 1, six: 2, r30: 4, r50: 8, r100: 16, duck: -2,
  wicket: 25, lbwBowled: 8, w3: 4, w4: 8, w5: 16, maiden: 12, dot: 1, catch: 8, catch3: 4, stumping: 12, runOutDirect: 12, runOutAssist: 6,
  srMinBalls: 10, sr: [{ atLeast: 170, points: 6 }, { atLeast: 150, points: 4 }, { atLeast: 130, points: 2 }], srLow: [{ below: 50, points: -6 }, { below: 60, points: -4 }, { below: 70, points: -2 }],
  econMinOvers: 2, econ: [{ atMost: 5, points: 6 }, { atMost: 6, points: 4 }, { atMost: 7, points: 2 }], econHigh: [{ above: 12, points: -6 }, { above: 11, points: -4 }, { above: 10, points: -2 }],
};
export const PRESETS: Record<string, { blurb: string; rules: ScoringRules }> = {
  standard: { blurb: 'Balanced between bat and ball. Rewards milestones and tight overs.', rules: STANDARD },
  power: { blurb: 'Boundaries count for more. Big hitters swing matchups.', rules: { ...STANDARD, name: 'Power play', four: 2, six: 4, r50: 12, r100: 25, dot: 0.5 } },
  bowlers: { blurb: 'Wickets, dots and maidens carry extra weight.', rules: { ...STANDARD, name: 'Seam and spin', wicket: 30, dot: 1.5, maiden: 18, w3: 8, w4: 14, w5: 24, six: 1 } },
};

export const emptyLine = (): StatLine => ({
  xi: false, impact: false, batted: false, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: null,
  bowled: 0, conceded: 0, wickets: 0, lbwBowled: 0, maidens: 0, dots: 0, wides: 0, noBalls: 0, catches: 0, stumpings: 0, runOutDirect: 0, runOutAssist: 0,
});

export interface PointItem { label: string; detail: string; points: number }
export const r1 = (n: number) => Math.round(n * 10) / 10;

/** Pure and total: the same stat line and rules always give the same points, so corrections are just a recompute. */
export function score(s: StatLine, r: ScoringRules, role: string, impact: 'full' | 'half' | 'none' = 'full'): { total: number; items: PointItem[] } {
  const items: PointItem[] = [];
  const add = (label: string, detail: string, points: number) => { if (points) items.push({ label, detail, points: r1(points) }); };
  if (s.xi || s.impact) add('Appearance', s.impact ? 'Impact Player' : 'In the XI', r.appear);
  add('Runs', `${s.runs}`, s.runs * r.run);
  add('Fours', `${s.fours}`, s.fours * r.four);
  add('Sixes', `${s.sixes}`, s.sixes * r.six);
  if (s.runs >= 100) add('Century', `${s.runs} runs`, r.r100); else if (s.runs >= 50) add('Half-century', `${s.runs} runs`, r.r50); else if (s.runs >= 30) add('30 or more', `${s.runs} runs`, r.r30);
  if (s.out && s.runs === 0 && role !== 'BOWL') add('Duck', '', r.duck);
  if (s.balls >= r.srMinBalls) {
    const sr = (s.runs / s.balls) * 100;
    const hi = r.sr.find((b) => sr >= b.atLeast); const lo = r.srLow.find((b) => sr < b.below);
    if (hi) add('Strike rate', sr.toFixed(0), hi.points); else if (lo && role !== 'BOWL') add('Strike rate', sr.toFixed(0), lo.points);
  }
  add('Wickets', `${s.wickets}`, s.wickets * r.wicket);
  add('Bowled or lbw', `${s.lbwBowled}`, s.lbwBowled * r.lbwBowled);
  if (s.wickets >= 5) add('Five wickets', '', r.w5); else if (s.wickets === 4) add('Four wickets', '', r.w4); else if (s.wickets === 3) add('Three wickets', '', r.w3);
  add('Dot balls', `${s.dots}`, s.dots * r.dot);
  add('Maidens', `${s.maidens}`, s.maidens * r.maiden);
  if (s.bowled >= r.econMinOvers * 6) {
    const e = s.conceded / (s.bowled / 6);
    const lo = r.econ.find((b) => e <= b.atMost); const hi = r.econHigh.find((b) => e > b.above);
    if (lo) add('Economy', e.toFixed(1), lo.points); else if (hi) add('Economy', e.toFixed(1), hi.points);
  }
  add('Catches', `${s.catches}`, s.catches * r.catch);
  if (s.catches >= 3) add('Three catches', '', r.catch3);
  add('Stumpings', `${s.stumpings}`, s.stumpings * r.stumping);
  add('Run-outs, direct', `${s.runOutDirect}`, s.runOutDirect * r.runOutDirect);
  add('Run-outs, assist', `${s.runOutAssist}`, s.runOutAssist * r.runOutAssist);
  let total = items.reduce((t, i) => t + i.points, 0);
  if (s.impact && !s.xi && impact !== 'full') {
    const cut = impact === 'none' ? -total : -total / 2;
    add('Impact Player rule', impact === 'none' ? 'Does not count here' : 'Counts for half', cut); total += cut;
  }
  return { total: r1(total), items };
}
