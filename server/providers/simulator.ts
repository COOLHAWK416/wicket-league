import type { ExtraKind, WicketKind } from '../../shared/types.ts';
import { FR } from '../../shared/franchises.ts';
import { clamp, hashNum, rng } from '../lib/util.ts';
import { nameOf, playerById, skill } from '../modules/players.ts';
import { order, pickTwelve } from '../modules/xi.ts';
import type { CricketProvider, RawEvent } from './types.ts';

/** The simulator's own wire format, deliberately different from ours so practice matches exercise the same mapping, storage and correction path as a real feed. */
interface SimBall { ev: string; inn: number; ov: number; b: number; sq: number; st: string; ns: string; bw: string; r: number; x: { t: ExtraKind; r: number } | null; bd: 4 | 6 | null; w: { k: WicketKind; p: string; f: { p: string; d?: boolean }[] } | null; cm: string; ts: number; sh: [number, number] | null }
export interface SimMatch { opening: RawEvent; balls: RawEvent[]; corrections: { after: number; event: RawEvent }[]; closing: RawEvent }

export const simulator: CricketProvider = {
  name: 'simulator',
  normalize(raw) {
    if (raw.type === 'match') return { type: 'match', patch: raw.payload as any };
    const p = raw.payload as SimBall & { void?: boolean }; if (p.void) return { type: 'retract' };
    return { type: 'delivery', delivery: { innings: p.inn, over: p.ov, ball: p.b, seq: p.sq, batter: p.st, nonStriker: p.ns, bowler: p.bw, runsBat: p.r, extra: p.x?.t ?? null, extraRuns: p.x?.r ?? 0, boundary: p.bd, wicket: p.w ? { kind: p.w.k, out: p.w.p, fielders: p.w.f.map((f) => ({ id: f.p, direct: f.d })) } : null, text: p.cm, at: p.ts, shot: p.sh ? { angle: p.sh[0], reach: p.sh[1] } : null } };
  },
};

const REGIONS: [number, string][] = [[15, 'long-on'], [50, 'midwicket'], [85, 'square leg'], [125, 'fine leg'], [180, 'behind the keeper'], [220, 'third man'], [268, 'point'], [305, 'cover'], [342, 'long-off']];
const where = (a: number) => REGIONS.reduce((x, y) => (Math.abs(y[0] - a) < Math.abs(x[0] - a) ? y : x))[1];
const last = (id: string) => nameOf(id).split(' ').at(-1)!;

/** A complete T20, generated in one go from a seed. The runner then reveals it one event at a time. */
export function simulateMatch(o: { key: string; home: string; away: string; startAt: number; seed: number }): SimMatch {
  const r = rng(o.seed ^ hashNum(o.key)); const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)]; const gauss = () => (r() + r() + r() - 1.5) / 1.5;
  const form = new Map<string, number>(); const f = (id: string) => { let v = form.get(id); if (v === undefined) form.set(id, (v = gauss() * 0.28)); return v; };
  const sides = Object.fromEntries([o.home, o.away].map((t) => [t, pickTwelve(t, () => gauss() * 7)])); const toss = { winner: r() < 0.5 ? o.home : o.away, chose: (r() < 0.62 ? 'bowl' : 'bat') as 'bat' | 'bowl' };
  const first = toss.chose === 'bat' ? toss.winner : toss.winner === o.home ? o.away : o.home; const second = first === o.home ? o.away : o.home; const lineups = Object.fromEntries(Object.entries(sides).map(([t, x]) => [t, { xi: x.xi, impact: [x.impact] }]));
  const pitch = gauss() * 0.16; const balls: RawEvent[] = []; const corrections: SimMatch['corrections'] = []; const totals: { runs: number; wkts: number; balls: number }[] = []; let clock = o.startAt; let seq = 0;

  for (const inn of [1, 2]) {
    const bat = inn === 1 ? first : second, bowl = inn === 1 ? second : first; const target = inn === 2 ? totals[0].runs + 1 : null; if (inn === 2) clock += 15 * 6e4;
    // The Impact Player comes in for whichever discipline the side needs next.
    const bx = [...sides[bat].xi]; if (skill(sides[bat].impact).bat > 0.2) { bx.splice(bx.length - 1, 1, sides[bat].impact); } const lineup = order(bx).slice(0, 11);
    const fielders = [...sides[bowl].xi]; if (skill(sides[bowl].impact).bowl > 0.3) fielders.splice(0, 1, sides[bowl].impact); const keeper = fielders.find((id) => playerById.get(id)!.role === 'WK') ?? fielders[0];
    const attack = fielders.filter((id) => skill(id).bowl > 0.05).sort((a, b) => skill(b).bowl - skill(a).bowl).slice(0, 7); const spell = new Map<string, number>(); let prev = '';
    let on = lineup[0], off = lineup[1], nextIn = 2, runs = 0, wkts = 0, legalBalls = 0; const faced = new Map<string, number>();
    over: for (let ov = 0; ov < 20; ov++) {
      const leftOvers = 20 - ov; const can = attack.filter((b) => b !== prev && (spell.get(b) ?? 0) < 4); const death = ov >= 15 || ov < 3; const bw = (can.length ? can : attack.filter((b) => b !== prev)).map((b) => ({ b, k: (4 - (spell.get(b) ?? 0)) * 0.5 + skill(b).bowl * (death ? 4 : 1.6) + r() * 2.4 - (leftOvers > 12 && skill(b).bowl > 0.7 && (spell.get(b) ?? 0) >= 2 ? 3 : 0) })).sort((x, y) => y.k - x.k)[0].b; prev = bw; spell.set(bw, (spell.get(bw) ?? 0) + 1);
      let good = 0; let nb = 0; let free = false;
      while (good < 6) {
        nb++; clock += 34e3 + r() * 9e3; const n = faced.get(on) ?? 0; const set = clamp(n / 18, 0, 1); const B = clamp(skill(on).bat * (0.72 + set * 0.38) + f(on), 0.02, 1.15), W = clamp(skill(bw).bowl * 0.9 + f(bw) * 0.7, 0, 1.1); const phase = ov < 6 ? 0.16 : ov < 15 ? -0.05 : 0.34;
        let push = phase + pitch; if (target) { const need = ((target - runs) / Math.max(1, 120 - legalBalls)) * 6; push += clamp((need - 8.6) / 16, -0.16, 0.45); } if (wkts >= 6) push -= 0.08; const edge = B - W * 0.72 + push * 0.5;
        const P = { W: clamp(0.046 - B * 0.026 + W * 0.031 + Math.max(0, push) * 0.05, 0.012, 0.17), '6': clamp(0.054 + edge * 0.07 + push * 0.05, 0.004, 0.17), '4': clamp(0.118 + edge * 0.08 + push * 0.03, 0.03, 0.22), '3': 0.003, '2': 0.062, wd: 0.036, nb: 0.005, lb: 0.016, by: 0.004, '0': clamp(0.325 - edge * 0.17 - push * 0.09, 0.14, 0.55) };
        let x = r(); let out = '1'; for (const [k, v] of Object.entries(P)) { if (x < v) { out = k; break; } x -= v; }
        const angle = Math.round(r() * 359); const spot = where(angle); let sh: [number, number] | null = [angle, 0.35]; let run = 0; let ex: SimBall['x'] = null; let bd: SimBall['bd'] = null; let w: SimBall['w'] = null; let cm = ''; const bn = last(on), wn = last(bw);
        if (out === 'W' && free) out = '1';
        if (out === 'W') {
          const y = r(); const fl = fielders.filter((p) => p !== bw && p !== keeper); const spin = /spin|break|orthodox|googly|leg/i.test(playerById.get(bw)!.bowling ?? '');
          if (y < 0.63 || (y >= 0.88 && y < 0.93 && !spin)) { const c = r() < 0.2 ? keeper : r() < 0.06 ? bw : pick(fl); w = { k: 'caught', p: on, f: [{ p: c }] }; cm = c === bw ? `Return catch! ${wn} holds on and ${bn} has to go.` : c === keeper ? `Thin edge, and ${last(c)} takes it behind the stumps. ${bn} is gone.` : pick([`In the air towards ${spot}, and ${last(c)} is underneath it. ${bn} falls.`, `Mistimed by ${bn}. ${last(c)} settles and takes a clean catch at ${spot}.`]); sh = [angle, c === keeper ? 0.08 : 0.7]; }
          else if (y < 0.8) { w = { k: 'bowled', p: on, f: [] }; cm = pick([`Bowled him! ${wn} gets through the gate.`, `Middle stump knocked back. ${bn} missed, ${wn} did not.`]); sh = null; }
          else if (y < 0.88) { w = { k: 'lbw', p: on, f: [] }; cm = `Struck on the pad in front, and the finger goes up. ${bn} lbw to ${wn}.`; sh = null; }
          else if (y < 0.93 && spin) { w = { k: 'stumped', p: on, f: [{ p: keeper }] }; cm = `Down the track, beaten by the turn, and ${last(keeper)} whips off the bails.`; sh = null; }
          else { const direct = r() < 0.45; const a = pick(fl); const victim = r() < 0.6 ? on : off; w = { k: 'runout', p: victim, f: direct ? [{ p: a, d: true }] : [{ p: a, d: false }, { p: keeper }] }; cm = direct ? `Direct hit from ${last(a)}! ${last(victim)} is short of the crease.` : `Mix-up in the middle. ${last(a)} to ${last(keeper)}, and ${last(victim)} is run out.`; }
        } else if (out === 'wd') { ex = { t: 'wide', r: r() < 0.05 ? 5 : 1 }; sh = null; cm = ex.r > 1 ? 'Wide down leg, and it runs away to the rope. Five wides.' : pick(['Wide, too far outside off.', 'Sprays it down leg. Wide.']); }
        else if (out === 'nb') { run = pick([0, 1, 1, 4]); if (run === 4) bd = 4; ex = { t: 'noball', r: 1 }; cm = `Overstepped. No-ball, free hit to come${run ? `, and ${run} off the bat` : ''}.`; }
        else if (out === 'lb' || out === 'by') { ex = { t: out === 'lb' ? 'legbye' : 'bye', r: r() < 0.85 ? 1 : 4 }; sh = [angle, 0.4]; cm = `${out === 'lb' ? 'Off the pads' : 'Past everyone'}, ${ex.r === 1 ? 'they scamper one' : 'and it reaches the rope for four'}.`; }
        else { run = Number(out); sh = run === 0 ? [angle, 0.18] : [angle, run === 6 ? 1.18 : run === 4 ? 1 : 0.42 + run * 0.1]; if (run === 4 || run === 6) bd = run;
          cm = run === 0 ? pick([`Defended back to ${wn}.`, 'Beaten outside off. Dot ball.', `Good length, no run.`, `Straight to the fielder at ${spot}.`, `Slower ball, ${bn} swings and misses.`]) : run === 1 ? pick([`Worked to ${spot} for one.`, `Single to ${spot}.`, `Pushed towards ${spot}, quick single.`]) : run === 2 ? pick([`Into the gap at ${spot}, back for the second.`, `Two more to ${spot}.`]) : run === 3 ? `Pulled in just inside the rope at ${spot}. Three.` : run === 4 ? pick([`Four! ${bn} threads it through ${spot}.`, `Cracked to the ${spot} boundary. Four.`, `Too full, and ${bn} puts it away. Four to ${spot}.`]) : pick([`Six! ${bn} launches ${wn} over ${spot}.`, `Into the stands beyond ${spot}. Six.`, `${bn} picks the length early and clears ${spot} easily. Six.`]); }
        const legal = ex?.t !== 'wide' && ex?.t !== 'noball'; if (legal) { good++; legalBalls++; } if (ex?.t !== 'wide') faced.set(on, n + 1); free = ex?.t === 'noball' || (free && !legal); runs += run + (ex?.r ?? 0); seq++;
        const ev: SimBall = { ev: `${o.key}:${inn}.${ov}.${nb}`, inn, ov, b: nb, sq: seq, st: on, ns: off, bw, r: run, x: ex, bd, w, cm, ts: Math.round(clock), sh }; balls.push({ key: ev.ev, type: 'ball', payload: ev });
        // Scorers do change their minds: now and then a leg bye becomes a run off the bat a few balls later, exactly as real feeds revise.
        if (ex?.t === 'legbye' && ex.r === 1 && r() < 0.35) corrections.push({ after: balls.length + 3, event: { key: ev.ev, type: 'ball', payload: { ...ev, r: 1, x: null, cm: `${cm} (Scorers have given this as a run to ${bn}.)` } } });
        if (w) { wkts++; if (w.p === on) on = lineup[nextIn] ?? ''; else off = lineup[nextIn] ?? ''; nextIn++; if (wkts >= 10 || !on || !off) break over; }
        const ran = run + (ex && ex.t !== 'wide' && ex.t !== 'noball' ? ex.r : ex?.t === 'wide' ? ex.r - 1 : 0); if (ran % 2 === 1) [on, off] = [off, on]; if (target && runs >= target) break over;
      }
      [on, off] = [off, on]; clock += 45e3;
    }
    totals.push({ runs, wkts, balls: legalBalls });
  }
  const [a, b] = totals; const chased = b.runs > a.runs; const tie = a.runs === b.runs; const winner = tie ? (r() < 0.5 ? first : second) : chased ? second : first; const name = FR[winner].name;
  const result = tie ? `Tied. ${name} won the Super Over` : chased ? `${name} won by ${10 - b.wkts} wicket${10 - b.wkts === 1 ? '' : 's'}` : `${name} won by ${a.runs - b.runs} run${a.runs - b.runs === 1 ? '' : 's'}`;
  return { opening: { key: `${o.key}:open`, type: 'match', payload: { status: 'live', toss, lineups } }, balls, corrections, closing: { key: `${o.key}:close`, type: 'match', payload: { status: 'completed', result, winner } } };
}
