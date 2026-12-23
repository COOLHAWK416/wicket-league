import { z } from 'zod';
import { config } from '../config.ts';
import type { InningsTotal, MatchStatus, SheetInnings, WicketKind } from '../../shared/types.ts';
import { iplPlayoff } from '../modules/stage.ts';
import { teamOf } from './sportmonks.ts';
import { ProviderError, type CricketProvider, type Fixture, type RawEvent, type Resolve } from './types.ts';

/**
 * CricketData.org (api.cricapi.com). It publishes scorecards, not every ball, so a match arrives as one
 * scorecard that grows. Field names, costs and the odd cases below (super over, no result, run-outs,
 * missing start times) were read from real replies in December 2026. The summary of a match in progress has been
 * seen; a scorecard fetched during play has not.
 * The key travels in the address and comes back in every reply, so only `data` is ever kept or shown.
 */
const BASE = 'https://api.cricapi.com/v1';
const n = z.coerce.number().min(0);
const who = z.object({ id: z.string().nullish(), name: z.string().nullish(), altnames: z.array(z.string()).nullish() });
const totalS = z.object({ r: n, w: n, o: n, inning: z.string() });
const batS = z.object({ batsman: who, bowler: who.nullish(), catcher: who.nullish(), dismissal: z.string().nullish(), 'dismissal-text': z.string().nullish(), r: n, b: n, '4s': n, '6s': n });
const bowlS = z.object({ bowler: who, o: n, m: n, r: n, w: n, nb: n.nullish(), wd: n.nullish() });
const matchS = z.object({ id: z.string(), name: z.string().nullish(), status: z.string().nullish(), venue: z.string().nullish(), date: z.string().nullish(), dateTimeGMT: z.string().nullish(), teams: z.array(z.string()).nullish(), tossWinner: z.string().nullish(), tossChoice: z.string().nullish(), matchWinner: z.string().nullish(), matchStarted: z.boolean().nullish(), matchEnded: z.boolean().nullish(), score: z.array(totalS).nullish(), scorecard: z.array(z.object({ inning: z.string(), batting: z.array(batS), bowling: z.array(bowlS) })).nullish() });
type M = z.infer<typeof matchS>;

const plain = (name: string) => name.replace(/\s+inning.*$/i, '').trim();
const team = (name: string) => { if (name.includes(',')) throw new ProviderError(`An innings names two teams: ${name}`); return teamOf({ code: '', name: plain(name) }); };
const known = (name: string | null | undefined) => { try { return name ? team(name) : null; } catch { return null; } };
/**
 * When the toss winner bats first, the second innings is labelled with both teams: "Mumbai Indians,Chennai Super Kings Inning 1".
 * It belongs to the side with no innings of its own. Failing that the toss says who bats first, and failing that it is left for `team` to refuse.
 */
function tidy(x: M): M {
  const same = (a: string, b: string | null | undefined) => a.toLowerCase() === b?.trim().toLowerCase(); const teams = x.teams ?? []; if (teams.length !== 2) return x;
  const won = teams.findIndex((t) => same(t, x.tossWinner)); const order = won < 0 || !x.tossChoice ? null : /bat/i.test(x.tossChoice) === (won === 0) ? teams : teams.toReversed();
  const fix = <T extends { inning: string }>(list: T[]) => { const left = teams.filter((t) => !list.some((i) => same(t, plain(i.inning)))); return list.map((i, k) => { const t = !i.inning.includes(',') ? null : left.length === 1 ? left[0] : order?.[k]; return t ? { ...i, inning: `${t} Inning 1` } : i; }); };
  return { ...x, score: x.score && fix(x.score), scorecard: x.scorecard && fix(x.scorecard) };
}
/** 15.4 overs is 94 balls. */
const balls = (o: number) => Math.floor(o + 1e-6) * 6 + Math.round((o - Math.floor(o + 1e-6)) * 10);
const totals = (s: M['score']): InningsTotal[] => (s ?? []).map((x) => ({ batting: team(x.inning), runs: x.r, wickets: x.w, balls: balls(x.o) }));

export function statusOf(x: Pick<M, 'matchStarted' | 'matchEnded' | 'status'>): MatchStatus {
  const s = x.status ?? '';
  if (x.matchEnded) return /no result|abandon|cancel|called off/i.test(s) ? 'abandoned' : 'completed';
  if (!x.matchStarted) return /abandon|cancel|called off/i.test(s) ? 'abandoned' : /delay|postpone|rain|wet/i.test(s) ? 'delayed' : 'upcoming';
  return /innings break/i.test(s) ? 'break' : /rain|wet|delay|interrupt|stopped|bad light/i.test(s) ? 'interrupted' : 'live';
}
/** A tie's winner is named only in the text: "Match tied (KKR won the Super Over)". */
const winnerOf = (x: M) => { const w = known(x.matchWinner); if (w) return w; const so = x.status?.match(/([\w .]+?) won the super over/i)?.[1]; try { return so ? teamOf({ code: so.trim(), name: so.trim() }) : null; } catch { return null; } };

const KIND: Record<string, WicketKind> = { catch: 'caught', caught: 'caught', cb: 'caught', bowled: 'bowled', lbw: 'lbw', stumped: 'stumped', runout: 'runout', hitwicket: 'hitwicket', 'hit wicket': 'hitwicket', 'run out': 'runout' };
function innings(x: NonNullable<M['scorecard']>[number], other: string, resolve: Resolve): SheetInnings {
  const batting = team(x.inning); const names = (p: z.infer<typeof who>) => [p.name, ...(p.altnames ?? [])].filter((v): v is string => !!v);
  const id = (p: z.infer<typeof who> | null | undefined, t: string): string | null => { if (!p || !names(p).length) return null; for (const v of names(p)) { const hit = resolve(p.id ?? '', v, t); if (hit) return hit; } return `?${p.name!.replace(/[|/?]/g, ' ')}`; };
  const field = x.bowling.map((b) => b.bowler).concat(x.batting.flatMap((b) => [b.catcher, b.bowler]).filter((p) => !!p));
  return {
    batting,
    bat: x.batting.map((b) => {
      const me = id(b.batsman, batting); if (!me) throw new ProviderError('A batter in the scorecard has no name.'); const row = { id: me, runs: b.r, balls: b.b, fours: b['4s'], sixes: b['6s'], out: null as SheetInnings['bat'][number]['out'] };
      const text = (b['dismissal-text'] ?? '').trim(); const code = (b.dismissal ?? '').toLowerCase().trim(); if (/not out|batting/.test(code) || (!code && (!text || /^(not out|batting)/i.test(text)))) return row;
      const kind: WicketKind = KIND[code] ?? (/^retired/i.test(text) || /retire/.test(code) ? 'retired' : /^run ?out/i.test(text) ? 'runout' : /^st /i.test(text) ? 'stumped' : /^lbw/i.test(text) ? 'lbw' : /^hit ?wicket/i.test(text) ? 'hitwicket' : /^c /i.test(text) ? 'caught' : /^b /i.test(text) ? 'bowled' : 'other');
      // A run-out names one fielder or two in its text. The feed also fills in "bowler" there, with the fielder who threw, so that must not be read as the bowler.
      if (kind === 'runout') { const said = text.match(/\(([^)]*)\)/)?.[1].split('/').map((v) => v.trim()).filter(Boolean) ?? []; const by = said.length ? said.map((v) => id(field.find((p) => names(p).some((q) => q.toLowerCase() === v.toLowerCase())) ?? { name: v }, other)!) : [id(b.catcher, other)].filter((v): v is string => !!v); return { ...row, out: { kind, bowler: null, fielders: [...new Set(by)] } }; }
      const bowler = kind === 'other' || kind === 'retired' ? null : id(b.bowler, other); const f = code === 'cb' ? bowler : kind === 'caught' || kind === 'stumped' ? id(b.catcher, other) : null;
      return { ...row, out: { kind, bowler, fielders: f ? [f] : [] } };
    }),
    bowl: x.bowling.map((b) => { const me = id(b.bowler, other); if (!me) throw new ProviderError('A bowler in the scorecard has no name.'); return { id: me, balls: balls(b.o), maidens: b.m, runs: b.r, wickets: b.w, wides: b.wd ?? 0, noBalls: b.nb ?? 0 }; }),
  };
}

const memory = { quota: { day: '', limit: 100, used: 0, full: 10, light: 1 }, series: config.cricket.cricketdataSeries };
const FULL = new Set(['match_scorecard']);
async function call(path: string, params: Record<string, string>, about: 'match' | 'feed' = 'feed'): Promise<any> {
  const key = config.cricket.cricketdataKey; if (!key) throw new ProviderError('CRICKETDATA_API_KEY is not set.', 0, 3600); const q = memory.quota; const cost = FULL.has(path) ? 'full' : 'light';
  const r = await fetch(`${BASE}/${path}?${new URLSearchParams({ apikey: key, ...params })}`, { signal: AbortSignal.timeout(20_000) }).catch((e) => { throw new ProviderError(`CricketData did not respond (${e.name}).`); });
  const j = await r.json().catch(() => null) as any; const day = new Date().toISOString().slice(0, 10); const i = j?.info; if (q.day !== day) { q.day = day; q.used = 0; }
  if (Number.isFinite(i?.hitsToday)) { q.used = i.hitsToday; if (i.hitsLimit > 0) q.limit = i.hitsLimit; if (i.hitsUsed > 0) q[cost] = i.hitsUsed; } else q.used += q[cost];
  if (r.ok && j?.status === 'success' && j.data) return j.data;
  const why = String(j?.reason ?? `it answered ${r.status}`).replaceAll(key, 'the key').slice(0, 160);
  if (r.status === 429 || /limit|exceed|block/i.test(why)) { q.used = Math.max(q.used, q.limit); throw new ProviderError(`CricketData's daily requests are used up (${why}).`, 429, 3600); }
  if (/api ?key/i.test(why)) throw new ProviderError(`CricketData refused the key (${why}).`, 401, 3600);
  const e = new ProviderError(`CricketData: ${why}`, r.status); e.match = about === 'match' && r.ok; throw e;
}

/** Match facts only. The score and the scorecard travel as their own events, so each is stored once and only when it changes. */
const facts = ({ id, status, venue, teams, tossWinner, tossChoice, matchWinner, matchStarted, matchEnded }: M) => ({ id, status, venue, teams, tossWinner, tossChoice, matchWinner, matchStarted, matchEnded });
const match = (x: M): RawEvent => ({ key: `match:${x.id}`, type: 'match', payload: facts(x) });
const score = (x: M): RawEvent[] => (x.score?.length ? [{ key: `score:${x.id}`, type: 'score', payload: x.score }] : []);

export const cricketdata: CricketProvider = {
  name: 'cricketdata',
  lacks: ['dots', 'xi'],
  memory,
  async fixtures() {
    if (!memory.series) { const list = z.array(z.object({ id: z.string(), name: z.string() })).parse(await call('series', { offset: '0', search: 'Indian Premier League' })); const hit = list.find((s) => s.name.includes(String(config.cricket.season)) && /^indian premier league/i.test(s.name)); if (!hit) throw new ProviderError(`CricketData does not list IPL ${config.cricket.season} yet.`, 0, 12 * 3600); memory.series = hit.id; }
    return fixturesFrom((await call('series_info', { id: memory.series })).matchList ?? []);
  },
  async squads() {
    if (!memory.series) return []; const list = z.array(z.object({ teamName: z.string(), players: z.array(who) })).parse(await call('series_squad', { id: memory.series }));
    return list.flatMap((t) => { const f = known(t.teamName); return f ? t.players.filter((p) => p.id && p.name).map((p) => ({ externalId: p.id!, names: [p.name!, ...(p.altnames ?? [])], team: f })) : []; });
  },
  async glance(id) { const x = tidy(matchS.parse(await call('match_info', { id }, 'match'))); return { events: [...score(x), match(x)], started: !!x.matchStarted, complete: !!x.matchEnded }; },
  async snapshot(id) { const x = tidy(matchS.parse(await call('match_scorecard', { id }, 'match'))); return { events: [...score(x), { key: `card:${id}`, type: 'card', payload: { teams: x.teams, score: x.score, scorecard: x.scorecard } }, match(x)], complete: !!x.matchEnded }; },
  normalize(raw, resolve) {
    if (raw.type === 'score') return { type: 'score', totals: totals(z.array(totalS).parse(raw.payload)) };
    if (raw.type === 'card') {
      const x = matchS.pick({ teams: true, score: true, scorecard: true }).parse(raw.payload); const both = (x.teams ?? []).map(team); if (both.length !== 2) throw new ProviderError('The scorecard does not name two teams.');
      return { type: 'card', sheet: { totals: totals(x.score), innings: (x.scorecard ?? []).map((i) => innings(i, both.find((t) => t !== team(i.inning))!, resolve)) } };
    }
    const x = matchS.parse(raw.payload); const status = statusOf(x); const over = status === 'completed'; const toss = known(x.tossWinner); const winner = over ? winnerOf(x) : null; const text = x.status?.trim() || undefined;
    return { type: 'match', patch: { status, ...(toss && x.tossChoice ? { toss: { winner: toss, chose: /bat/i.test(x.tossChoice) ? 'bat' : 'bowl' } } : {}), ...(over && text ? { result: text } : {}), ...(winner ? { winner } : {}), ...(!over && text && status !== 'upcoming' ? { note: text } : {}) } };
  },
};

/** The season's schedule. Exported for tests. */
export function fixturesFrom(raw: unknown): Fixture[] {
  const list = z.array(matchS).parse(raw).flatMap((x) => {
    const [a, b] = (x.teams ?? []).map(known); if (!a || !b || !x.date) return []; // playoff places not filled yet
    const label = x.name?.split(',')[1]?.trim() ?? ''; const num = Number(label.match(/^(\d+)(st|nd|rd|th) match/i)?.[1]) || null; const at = Date.parse(`${x.dateTimeGMT ?? x.date}Z`);
    return [{ x, a, b, num, stage: num || !iplPlayoff(label) ? 'League' : label, at, day: x.date }];
  }).sort((p, q) => p.day.localeCompare(q.day) || (p.num ?? 999) - (q.num ?? 999) || p.at - q.at);
  // No IPL match starts at midnight GMT (5:30 am in India): the feed writes that when it has no time. IPL days start at 7:30 pm, and on two-match days the first is at 3:30 pm.
  const unset = (p: (typeof list)[number]) => !Number.isFinite(p.at) || p.at % 864e5 === 0; const top = Math.max(0, ...list.map((p) => p.num ?? 0)); let extra = 0;
  return list.map((p) => {
    const same = list.filter((q) => q.day === p.day); const early = Date.parse(`${p.day}T10:00:00Z`), late = Date.parse(`${p.day}T14:00:00Z`); const others = same.filter((q) => q !== p && !unset(q)).map((q) => q.at);
    const startAt = !unset(p) ? p.at : same.length === 1 ? late : others.length ? (others.some((t) => t >= late) ? early : late) : same.indexOf(p) === 0 ? early : late;
    return { externalId: p.x.id, number: p.num ?? top + ++extra, stage: p.stage, home: p.a, away: p.b, venue: p.x.venue ?? null, startAt, status: statusOf(p.x) };
  });
}
