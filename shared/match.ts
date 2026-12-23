import type { BatRow, BowlRow, Delivery, InningsCard, MatchCard, MatchMeta, Sheet, StatLine } from './types.ts';
import { emptyLine } from './scoring.ts';

/** Runs charged to the bowler for one delivery. */
const charged = (d: Delivery) => d.runsBat + (d.extra === 'wide' || d.extra === 'noball' ? d.extraRuns : 0);
export const legal = (d: Delivery) => d.extra !== 'wide' && d.extra !== 'noball';
const bowlerWicket = (d: Delivery) => !!d.wicket && ['bowled', 'caught', 'lbw', 'stumped', 'hitwicket'].includes(d.wicket.kind);

export function ballSymbol(d: Delivery): string {
  if (d.wicket && d.wicket.kind !== 'retired') return 'W';
  if (d.extra === 'wide') return d.extraRuns > 1 ? `${d.extraRuns}wd` : 'wd';
  if (d.extra === 'noball') return d.runsBat ? `${d.runsBat}nb` : 'nb';
  if (d.extra === 'bye') return `${d.extraRuns}b`;
  if (d.extra === 'legbye') return `${d.extraRuns}lb`;
  return String(d.runsBat);
}

/**
 * Rebuild the whole match from its deliveries. Rebuilding (rather than adding
 * to a running total) is what makes late corrections and out-of-order events safe.
 */
export function buildMatch(meta: MatchMeta, deliveries: Delivery[]): { card: MatchCard; stats: Map<string, StatLine> } {
  const stats = new Map<string, StatLine>();
  const st = (id: string) => { let s = stats.get(id); if (!s) stats.set(id, (s = emptyLine())); return s; };
  for (const team of Object.values(meta.lineups ?? {})) { for (const id of team.xi) st(id).xi = true; for (const id of team.impact) st(id).impact = true; }
  const list = [...deliveries].sort((a, b) => a.innings - b.innings || a.seq - b.seq);
  const innings: InningsCard[] = [];
  const firstBat = meta.toss ? (meta.toss.chose === 'bat' ? meta.toss.winner : meta.toss.winner === meta.home ? meta.away : meta.home) : meta.home;
  const other = (t: string) => (t === meta.home ? meta.away : meta.home);
  let striker: string | null = null, nonStriker: string | null = null, bowler: string | null = null;

  for (const n of [...new Set(list.map((d) => d.innings))]) {
    const balls = list.filter((d) => d.innings === n); const batting = n % 2 === 1 ? firstBat : other(firstBat);
    const bat = new Map<string, BatRow>(); const bowl = new Map<string, BowlRow>();
    const b = (id: string) => { let r = bat.get(id); if (!r) { bat.set(id, (r = { id, runs: 0, balls: 0, fours: 0, sixes: 0, out: null, on: false })); st(id).batted = true; } return r; };
    const w = (id: string) => { let r = bowl.get(id); if (!r) bowl.set(id, (r = { id, balls: 0, maidens: 0, runs: 0, wickets: 0, dots: 0 })); return r as BowlRow & { dots: number }; };
    const card: InningsCard = { n, batting, bowling: other(batting), runs: 0, wickets: 0, balls: 0, extras: 0, bat: [], bowl: [], fow: [], overs: [], closed: false };
    for (const d of balls) {
      const bt = b(d.batter); if (d.nonStriker) b(d.nonStriker); const bw = w(d.bowler); const sb = st(d.batter), sw = st(d.bowler);
      const ok = legal(d); const total = d.runsBat + d.extraRuns;
      card.runs += total; card.extras += d.extraRuns; if (ok) card.balls++;
      bt.runs += d.runsBat; sb.runs += d.runsBat; if (d.extra !== 'wide') { bt.balls++; sb.balls++; }
      if (d.boundary === 4) { bt.fours++; sb.fours++; } if (d.boundary === 6) { bt.sixes++; sb.sixes++; }
      bw.runs += charged(d); sw.conceded += charged(d); if (ok) { bw.balls++; sw.bowled++; }
      if (d.extra === 'wide') sw.wides++; if (d.extra === 'noball') sw.noBalls++;
      if (ok && charged(d) === 0) { bw.dots++; sw.dots++; }
      if (d.wicket) {
        const o = b(d.wicket.out); const so = st(d.wicket.out); const f = d.wicket.fielders;
        if (d.wicket.kind !== 'retired') { card.wickets++; card.fow.push({ runs: card.runs, wicket: card.wickets, id: d.wicket.out, balls: card.balls }); so.out = true; }
        o.out = describe(d); so.dismissal = d.wicket.kind;
        if (bowlerWicket(d)) { bw.wickets++; sw.wickets++; if (d.wicket.kind === 'bowled' || d.wicket.kind === 'lbw') sw.lbwBowled++; }
        if (d.wicket.kind === 'caught' && f[0]) st(f[0].id).catches++;
        if (d.wicket.kind === 'stumped' && f[0]) st(f[0].id).stumpings++;
        if (d.wicket.kind === 'runout') { if (f.length === 1) { if (f[0].direct === false) st(f[0].id).runOutAssist++; else st(f[0].id).runOutDirect++; } else for (const x of f) st(x.id).runOutAssist++; }
      }
      let ov = card.overs.at(-1); if (!ov || ov.over !== d.over) card.overs.push((ov = { over: d.over, bowler: d.bowler, balls: [], runs: 0, wickets: 0 }));
      ov.balls.push(ballSymbol(d)); ov.runs += total; if (d.wicket && d.wicket.kind !== 'retired') ov.wickets++;
    }
    for (const ov of card.overs) {
      const ds = balls.filter((d) => d.over === ov.over);
      if (ds.filter(legal).length === 6 && ds.every((d) => d.bowler === ds[0].bowler) && ds.reduce((t, d) => t + charged(d), 0) === 0) { w(ds[0].bowler).maidens++; st(ds[0].bowler).maidens++; }
    }
    const last = balls.at(-1)!; striker = last.batter; nonStriker = last.nonStriker; bowler = last.bowler;
    if (last.wicket) { if (last.wicket.out === striker) striker = null; else nonStriker = null; }
    const ran = last.runsBat + (last.extra === 'bye' || last.extra === 'legbye' ? last.extraRuns : last.extra === 'wide' ? last.extraRuns - 1 : 0);
    const overDone = balls.filter((d) => d.over === last.over && legal(d)).length === 6;
    if ((ran % 2 === 1) !== overDone) [striker, nonStriker] = [nonStriker, striker];
    card.bat = [...bat.values()]; card.bowl = [...bowl.values()];
    card.closed = card.wickets >= 10 || card.balls >= 120 || (n === 2 && !!innings[0] && card.runs > innings[0].runs) || meta.status === 'completed';
    if (!card.closed) for (const r of card.bat) r.on = !r.out && (r.id === striker || r.id === nonStriker);
    innings.push(card);
  }
  for (const c of innings) if (innings.some((x) => x.n > c.n)) { c.closed = true; for (const r of c.bat) r.on = false; }
  return { card: { innings, striker, nonStriker, bowler, ...chase(meta, innings) }, stats };
}

/** Rates, target and how far through the match is, from the innings so far. */
function chase(meta: MatchMeta, innings: InningsCard[]): Pick<MatchCard, 'runRate' | 'requiredRate' | 'target' | 'ballsLeft' | 'progress'> {
  const cur = innings.at(-1); const target = innings.length ? (meta.target ?? innings[0].runs + 1) : null; const chasing = !!cur && cur.n === 2;
  const left = cur ? Math.max(0, 120 - cur.balls) : null;
  const done = meta.status === 'completed' || meta.status === 'abandoned';
  return {
    runRate: cur && cur.balls ? (cur.runs / cur.balls) * 6 : 0,
    requiredRate: chasing && target && left ? Math.max(0, ((target - cur!.runs) / left) * 6) : null, target: chasing || (cur?.closed && cur.n === 1) ? target : null, ballsLeft: left,
    progress: done ? 1 : !cur ? 0 : Math.min(0.99, ((cur.n - 1) * 120 + (cur.closed ? 120 : Math.max(cur.balls, cur.wickets * 12))) / 240),
  };
}

/**
 * The same card and stat lines from a published scorecard, for feeds that do not send every ball. What the
 * scorecard leaves out stays out: no dot balls, and a player counts as having played once they bat, bowl
 * or have a hand in a wicket.
 */
export function buildSheet(meta: MatchMeta, sheet: Sheet): { card: MatchCard; stats: Map<string, StatLine> } {
  const stats = new Map<string, StatLine>();
  const st = (id: string) => { let s = stats.get(id); if (!s) stats.set(id, (s = emptyLine())); if (!s.impact) s.xi = true; return s; };
  for (const team of Object.values(meta.lineups ?? {})) { for (const id of team.xi) st(id); for (const id of team.impact) Object.assign(st(id), { xi: false, impact: true }); }
  const other = (t: string) => (t === meta.home ? meta.away : meta.home); const now = sheet.latest ?? sheet.totals;
  const innings = now.map((tot, k): InningsCard => {
    const x = sheet.innings.find((i) => i.batting === tot.batting); const was = sheet.totals.find((i) => i.batting === tot.batting); const later = k < now.length - 1;
    const closed = later || tot.wickets >= 10 || tot.balls >= 120 || (k === 1 && tot.runs > now[0].runs) || meta.status === 'completed' || meta.status === 'abandoned';
    for (const b of x?.bat ?? []) {
      const s = st(b.id); s.batted = true; s.runs += b.runs; s.balls += b.balls; s.fours += b.fours; s.sixes += b.sixes; if (!b.out) continue;
      s.dismissal = b.out.kind; if (b.out.kind !== 'retired') s.out = true; const f = b.out.fielders;
      if (b.out.bowler && (b.out.kind === 'bowled' || b.out.kind === 'lbw')) st(b.out.bowler).lbwBowled++;
      if (b.out.kind === 'caught' && f[0]) st(f[0]).catches++;
      if (b.out.kind === 'stumped' && f[0]) st(f[0]).stumpings++;
      if (b.out.kind === 'runout') { if (f.length === 1) st(f[0]).runOutDirect++; else for (const id of f) st(id).runOutAssist++; }
    }
    for (const b of x?.bowl ?? []) { const s = st(b.id); s.bowled += b.balls; s.conceded += b.runs; s.wickets += b.wickets; s.maidens += b.maidens; s.wides += b.wides; s.noBalls += b.noBalls; }
    return {
      n: k + 1, batting: tot.batting, bowling: other(tot.batting), runs: tot.runs, wickets: tot.wickets, balls: tot.balls, extras: Math.max(0, (was?.runs ?? 0) - (x?.bat ?? []).reduce((n, b) => n + b.runs, 0)),
      bat: (x?.bat ?? []).map((b) => ({ id: b.id, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes, on: !b.out && !closed, out: b.out ? line(b.out.kind, b.out.fielders, b.out.bowler) : null })),
      bowl: (x?.bowl ?? []).map((b) => ({ id: b.id, balls: b.balls, maidens: b.maidens, runs: b.runs, wickets: b.wickets, dots: null })), fow: [], overs: [], closed,
    };
  });
  return { card: { innings, striker: null, nonStriker: null, bowler: null, ...chase(meta, innings), sheet: true }, stats };
}
const line = (kind: string, fielders: string[], bowler: string | null) => `${kind}|${fielders.join('/')}|${['runout', 'retired', 'other'].includes(kind) ? '' : bowler ?? ''}`;
const describe = (d: Delivery): string => line(d.wicket!.kind, d.wicket!.fielders.map((x) => x.id), d.bowler);
export const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
/** 173/6, or just 173 when all out, as scoreboards show it. */
export const total = (i: { runs: number; wickets: number }) => (i.wickets >= 10 ? `${i.runs}` : `${i.runs}/${i.wickets}`);
