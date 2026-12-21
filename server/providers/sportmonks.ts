import { z } from 'zod';
import { config } from '../config.ts';
import type { MatchStatus } from '../../shared/types.ts';
import { FRANCHISES } from '../../shared/franchises.ts';
import { ProviderError, type CricketProvider, type Fixture, type RawEvent } from './types.ts';

/**
 * Sportmonks Cricket API v2. Endpoints, includes, the score vocabulary and the
 * 2,000 calls an hour limit come from docs.sportmonks.com/v2/cricket-api.
 * The people fields on a ball (batsmanout_id and friends) are not shown in the
 * public docs; the schema below fails loudly if they differ, rather than
 * scoring a wicket wrongly. Check it against a real response before launch.
 */
const BASE = 'https://cricket.sportmonks.com/api/v2.0';
const person = z.object({ id: z.number(), fullname: z.string().nullish() }).nullish();
const scoreS = z.object({ name: z.string(), runs: z.number(), four: z.boolean(), six: z.boolean(), bye: z.number(), leg_bye: z.number(), noball: z.number(), noball_runs: z.number(), is_wicket: z.boolean(), ball: z.boolean(), out: z.boolean() });
const ballS = z.object({ id: z.number(), ball: z.number(), scoreboard: z.string(), batsman_id: z.number(), bowler_id: z.number(), batsman_one_on_creeze_id: z.number().nullish(), batsman_two_on_creeze_id: z.number().nullish(), batsmanout_id: z.number().nullish(), catchstump_id: z.number().nullish(), runout_by_id: z.number().nullish(), batsman: person, bowler: person, batsmanout: person, catchstump: person, runoutby: person, score: scoreS, updated_at: z.string().nullish(), _seq: z.number() });
const fixtureS = z.object({ id: z.number(), round: z.string().nullish(), localteam_id: z.number(), visitorteam_id: z.number(), starting_at: z.string(), status: z.string(), note: z.string().nullish(), toss_won_team_id: z.number().nullish(), winner_team_id: z.number().nullish(), elected: z.string().nullish(), localteam: z.object({ code: z.string(), name: z.string() }).nullish(), visitorteam: z.object({ code: z.string(), name: z.string() }).nullish(), venue: z.object({ name: z.string(), city: z.string().nullish() }).nullish(), lineup: z.array(z.object({ id: z.number(), fullname: z.string().nullish(), lineup: z.object({ team_id: z.number(), substitution: z.boolean().nullish() }) })).nullish(), rpc_target: z.union([z.number(), z.string()]).nullish() });

export function teamOf(t: { code: string; name: string } | null | undefined): string {
  const f = t && FRANCHISES.find((x) => x.name.toLowerCase() === t.name.toLowerCase() || x.id === t.code.toUpperCase() || x.name.split(' ')[0].toLowerCase() === t.name.split(' ')[0].toLowerCase());
  if (!f) throw new ProviderError(`Unknown team in feed: ${t?.name ?? 'missing'}`); return f.id;
}
export function statusOf(s: string): MatchStatus {
  const x = s.toLowerCase(); if (x === 'ns') return 'upcoming'; if (/finished/.test(x)) return 'completed'; if (/aban|cancl|cancel/.test(x)) return 'abandoned'; if (/postp|delayed/.test(x)) return 'delayed'; if (/int\.|interrupted|stump/.test(x)) return 'interrupted'; if (/break|lunch|tea|dinner/.test(x)) return 'break'; if (/innings|live/.test(x)) return 'live';
  throw new ProviderError(`Unknown match status in feed: ${s}`);
}

let used = 0; let windowStart = 0;
async function call(path: string, params: Record<string, string> = {}): Promise<any> {
  if (!config.cricket.sportmonksToken) throw new ProviderError('SPORTMONKS_API_TOKEN is not set.');
  if (Date.now() - windowStart > 36e5) { windowStart = Date.now(); used = 0; } if (++used > config.cricket.hourlyBudget) throw new ProviderError('Hourly call budget reached.', 429, Math.ceil((windowStart + 36e5 - Date.now()) / 1000));
  const r = await fetch(`${BASE}${path}?${new URLSearchParams({ ...params, api_token: config.cricket.sportmonksToken })}`, { signal: AbortSignal.timeout(12_000) }).catch((e) => { throw new ProviderError(`Sportmonks did not respond (${e.name}).`); });
  if (!r.ok) throw new ProviderError(`Sportmonks answered ${r.status}.`, r.status, Number(r.headers.get('retry-after')) || null); return r.json();
}

export const sportmonks: CricketProvider = {
  name: 'sportmonks',
  async fixtures() {
    const season = config.cricket.sportmonksSeason; if (!season) throw new ProviderError('SPORTMONKS_SEASON_ID is not set.'); const out: Fixture[] = [];
    for (let page = 1; page <= 10; page++) {
      const j = await call('/fixtures', { 'filter[season_id]': String(season), include: 'localteam,visitorteam,venue', sort: 'starting_at', page: String(page) });
      for (const x of z.array(fixtureS).parse(j.data)) out.push({ externalId: String(x.id), number: out.length + 1, stage: /match/i.test(x.round ?? '') ? 'League' : (x.round ?? 'League'), home: teamOf(x.localteam), away: teamOf(x.visitorteam), venue: x.venue ? [x.venue.name, x.venue.city].filter(Boolean).join(', ') : null, startAt: Date.parse(x.starting_at), status: statusOf(x.status) });
      if (!j.links?.next) break;
    }
    return out;
  },
  async snapshot(id) {
    const { data } = await call(`/fixtures/${encodeURIComponent(id)}`, { include: 'localteam,visitorteam,venue,lineup,balls' }); const { balls = [], ...fixture } = data; const list = (Array.isArray(balls) ? balls : balls.data ?? []) as any[];
    const sorted = list.toSorted((a, b) => String(a.scoreboard).localeCompare(String(b.scoreboard)) || a.ball - b.ball || a.id - b.id);
    return { events: [{ key: `fixture:${id}`, type: 'match', payload: fixture }, ...sorted.map((b, i): RawEvent => ({ key: `ball:${b.id}`, type: 'ball', payload: { ...b, _seq: i + 1 } }))], complete: /finished|aban/i.test(String(fixture.status)) };
  },
  normalize(raw, resolve) {
    if (raw.type === 'match') {
      const x = fixtureS.parse(raw.payload); const home = teamOf(x.localteam), away = teamOf(x.visitorteam); const t = (id?: number | null) => (id === x.localteam_id ? home : id === x.visitorteam_id ? away : undefined); const winner = t(x.winner_team_id); const status = statusOf(x.status); const toss = t(x.toss_won_team_id);
      const lineups: Record<string, { xi: string[]; impact: string[] }> = { [home]: { xi: [], impact: [] }, [away]: { xi: [], impact: [] } };
      for (const p of x.lineup ?? []) { const team = t(p.lineup.team_id); const pid = resolve(String(p.id), p.fullname); if (team && pid) lineups[team][p.lineup.substitution ? 'impact' : 'xi'].push(pid); }
      return { type: 'match', patch: { status, startAt: Date.parse(x.starting_at), ...(toss && x.elected ? { toss: { winner: toss, chose: /bat/i.test(x.elected) ? 'bat' : 'bowl' } } : {}), ...(x.lineup?.length ? { lineups } : {}), ...(x.rpc_target ? { target: Number(x.rpc_target) } : {}), ...(status === 'completed' && x.note ? { result: x.note } : {}), ...(status === 'completed' && winner ? { winner } : {}), ...(status !== 'completed' && x.note ? { note: x.note } : {}) } };
    }
    const b = ballS.parse(raw.payload); const need = (id: number | null | undefined, n: string | null | undefined, what: string) => { const p = id == null ? null : resolve(String(id), n); if (!p) throw new ProviderError(`No player match for ${what} ${id ?? ''} ${n ?? ''}`.trim()); return p; };
    const s = b.score; const over = Math.floor(b.ball + 1e-6); const batter = need(b.batsman_id, b.batsman?.fullname, 'batter'); const wide = /wide/i.test(s.name); const nb = s.noball > 0; const legbye = !wide && !nb && s.leg_bye > 0, bye = !wide && !nb && !legbye && s.bye > 0;
    const runsBat = wide || legbye || bye ? 0 : nb ? Math.max(0, s.runs - s.noball_runs) : s.runs; const extraRuns = wide ? Math.max(1, s.runs) : nb ? Math.max(1, s.noball) : legbye ? s.leg_bye : bye ? s.bye : 0; const other = [b.batsman_one_on_creeze_id, b.batsman_two_on_creeze_id].find((x) => x && x !== b.batsman_id);
    let wicket: any = null;
    if (s.out || s.is_wicket) {
      const outId = b.batsmanout_id ? need(b.batsmanout_id, b.batsmanout?.fullname, 'dismissed batter') : batter; const cs = b.catchstump_id ? resolve(String(b.catchstump_id), b.catchstump?.fullname) : null, ro = b.runout_by_id ? resolve(String(b.runout_by_id), b.runoutby?.fullname) : null; const n = s.name.toLowerCase();
      const kind = /run ?out/.test(n) || b.runout_by_id ? 'runout' : /stump/.test(n) ? 'stumped' : /lbw/.test(n) ? 'lbw' : /hit/.test(n) ? 'hitwicket' : /retire/.test(n) ? 'retired' : /catch|caught/.test(n) || b.catchstump_id ? 'caught' : /bowled|clean/.test(n) ? 'bowled' : 'other';
      wicket = { kind, out: outId, fielders: kind === 'runout' ? [ro, cs].filter(Boolean).map((id, _i, a) => ({ id, direct: a.length === 1 })) : cs ? [{ id: cs }] : [] };
    }
    return { type: 'delivery', delivery: { innings: Number(b.scoreboard.replace(/\D/g, '')) || 1, over, ball: Math.max(1, Math.round((b.ball - over) * 10)), seq: b._seq, batter, nonStriker: other ? resolve(String(other)) : null, bowler: need(b.bowler_id, b.bowler?.fullname, 'bowler'), runsBat, extra: wide ? 'wide' : nb ? 'noball' : legbye ? 'legbye' : bye ? 'bye' : null, extraRuns, boundary: s.six ? 6 : s.four && !legbye && !bye && !wide ? 4 : null, wicket, text: null, at: b.updated_at ? Date.parse(b.updated_at) || Date.now() : Date.now(), shot: null } };
  },
};
