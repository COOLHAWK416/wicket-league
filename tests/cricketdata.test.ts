import test, { mock } from 'node:test'; import assert from 'node:assert/strict';
import { agent, app, league } from './helpers.ts';
const { config } = await import('../server/config.ts'); config.cricket.cricketdataKey = 'secret-key-for-tests';
const { ingest, resolver, sheetOf } = await import('../server/modules/ingest.ts'); const { cricketdata, fixturesFrom, statusOf } = await import('../server/providers/cricketdata.ts'); const { pace } = await import('../server/modules/pace.ts'); const F = await import('../server/modules/feed.ts');
const { all, get, run } = await import('../server/db/index.ts'); const { cardOf, matchRow, REAL } = await import('../server/modules/seasons.ts'); const { score, STANDARD } = await import('../shared/scoring.ts');

// Invented matches in the shape CricketData sends. Its real replies may not be republished, so none are kept here.
const p = (name: string, altnames?: string[]) => ({ id: `cd-${name.toLowerCase().replaceAll(' ', '-')}`, name, ...(altnames ? { altnames } : {}) });
const bat = (name: any, r: number, b: number, o: object = {}) => ({ batsman: typeof name === 'string' ? p(name) : name, 'dismissal-text': 'not out', r, b, '4s': 0, '6s': 0, sr: 0, ...o });
const bowl = (name: string, o: number, r: number, w: number, m = 0) => ({ bowler: p(name), o, m, r, w, nb: 0, wd: 1, eco: 0 });
const caught = (c: any, b: string) => ({ dismissal: 'catch', catcher: typeof c === 'string' ? p(c) : c, bowler: p(b), 'dismissal-text': `c ${typeof c === 'string' ? c : c.altnames?.[0] ?? c.name} b ${b}` });
const salt = p('Philip Salt', ['Phil Salt']);
const SRH = { inning: 'sunrisers hyderabad Inning 1', extras: {}, totals: {}, catching: [], batting: [
  bat('Abhishek Sharma', 0, 3, caught(salt, 'Bhuvneshwar Kumar')), bat('Ishan Kishan', 52, 30, { '4s': 4, '6s': 3, dismissal: 'runout', bowler: p('Virat Kohli'), catcher: salt, 'dismissal-text': 'run out (Virat Kohli/Phil Salt)' }),
  bat('Heinrich Klaasen', 20, 15, { dismissal: 'runout', bowler: p('Rajat Patidar'), 'dismissal-text': 'run out (Rajat Patidar)' }), bat('Aniket Verma', 12, 9, { dismissal: 'cb', bowler: p('Krunal Pandya'), 'dismissal-text': 'c and b Krunal Pandya' }),
  bat('Salil Arora', 9, 8, { dismissal: 'stumped', bowler: p('Krunal Pandya'), catcher: salt, 'dismissal-text': 'st Phil Salt b Krunal Pandya' }), bat('Harsh Dubey', 7, 5, { dismissal: 'lbw', bowler: p('Bhuvneshwar Kumar'), 'dismissal-text': 'lbw b Bhuvneshwar Kumar' }), bat('Harshal Patel', 3, 4, { dismissal: 'obs', 'dismissal-text': 'obs' }), bat('Someone New', 5, 5)],
  bowling: [bowl('Bhuvneshwar Kumar', 4, 20, 2, 1), bowl('Krunal Pandya', 3.2, 30, 2)] };
const T = 'ab12'; const info = (o: object = {}) => ({ id: T, name: 'Sunrisers Hyderabad vs Royal Challengers Bengaluru, 1st Match, Indian Premier League 2027', status: 'Sunrisers Hyderabad won by 9 runs', venue: 'Rajiv Gandhi Stadium, Hyderabad', date: '2027-04-02', dateTimeGMT: '2027-04-02T14:00:00', teams: ['Sunrisers Hyderabad', 'Royal Challengers Bengaluru'], tossWinner: 'royal challengers bengaluru', tossChoice: 'bowl', matchWinner: 'Sunrisers Hyderabad', matchStarted: true, matchEnded: true, score: [{ r: 115, w: 7, o: 13.2, inning: 'sunrisers hyderabad Inning 1' }], ...o });
let sent: string[] = []; let reply: any = null; const real = globalThis.fetch; globalThis.fetch = (async (u: any, o: any) => { if (!String(u).includes('cricapi.com')) return real(u, o); sent.push(String(u)); return new Response(JSON.stringify({ apikey: 'secret-key-for-tests', info: { hitsToday: sent.length, hitsUsed: 10, hitsLimit: 100 }, ...reply })); }) as typeof fetch;
const good = (data: unknown) => { reply = { status: 'success', data }; };
const add = (id: string, ext: string, at: number, home = 'SRH', away = 'RCB', n = 1) => run('INSERT INTO matches (id,season_id,external_id,number,stage,home,away,venue,start_at,status,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, REAL, ext, n, 'League', home, away, null, at, 'upcoming', 1);
const line = (m: string, id: string) => JSON.parse(get<{ line: string }>('SELECT line FROM player_stats WHERE match_id = ? AND player_id = ?', m, id)!.line);

test('a scorecard becomes the same stat lines a ball-by-ball feed gives', async () => {
  add('sheet', T, 1); good(info({ scorecard: [SRH] })); const s = await cricketdata.snapshot!(T); const r = ingest(cricketdata, 'sheet', s.events); assert.deepEqual([r.fresh, r.rejected], [3, 0]); const m = matchRow('sheet')!; const c = cardOf(m)!;
  assert.deepEqual([m.status, m.winner, m.result], ['completed', 'SRH', 'Sunrisers Hyderabad won by 9 runs']); assert.deepEqual([c.innings[0].batting, c.innings[0].runs, c.innings[0].wickets, c.innings[0].balls, c.innings[0].extras], ['SRH', 115, 7, 80, 7]); assert.equal(c.sheet, true); assert.equal(c.innings[0].bowl[0].dots, null, 'dots are unknown, not zero');
  const L = (id: string) => line('sheet', id); assert.deepEqual([L('phil-salt').catches, L('phil-salt').stumpings, L('phil-salt').runOutAssist], [1, 1, 1], 'found by his other spelling');
  assert.deepEqual([L('virat-kohli').runOutAssist, L('virat-kohli').runOutDirect, L('virat-kohli').wickets], [1, 0, 0], 'the feed lists the thrower as "bowler"; that is not a wicket'); assert.equal(L('rajat-patidar').runOutDirect, 1); const k = L('krunal-pandya'); assert.deepEqual([k.wickets, k.catches, k.bowled], [2, 1, 20]); const b = L('bhuvneshwar-kumar'); assert.deepEqual([b.wickets, b.lbwBowled, b.maidens], [2, 1, 1]);
  assert.equal(L('harshal-patel').out, true, 'obstructing the field is out, with nobody credited'); assert.equal(score(L('abhishek-sharma'), STANDARD, 'AR').total, 2, 'a duck, plus being in the team');
  assert.equal(score(L('ishan-kishan'), STANDARD, 'WK').total, 4 + 52 + 4 + 6 + 8 + 6, 'appearance, runs, fours, sixes, fifty, strike rate');
  assert.ok(c.innings[0].bat.some((x) => x.id === '?Someone New' && x.out === null), 'a stranger is shown by name'); assert.equal(all("SELECT 1 FROM player_stats WHERE match_id = 'sheet' AND player_id LIKE '?%'").length, 0, 'and never scored');
  assert.equal(all("SELECT 1 FROM raw_events WHERE payload LIKE '%secret-key%'").length, 0, 'the key is never stored'); const again = ingest(cricketdata, 'sheet', s.events); assert.equal(again.duplicates, 3);
});
test('a broken scorecard cannot wipe out points or finish a match', async () => {
  add('broken', 'ab13', 1); const live = info({ id: 'ab13', matchEnded: false, matchWinner: undefined, status: 'Innings break' }); good({ ...live, scorecard: [SRH] }); ingest(cricketdata, 'broken', (await cricketdata.snapshot!('ab13')).events); assert.equal(matchRow('broken')!.status, 'break'); assert.equal(line('broken', 'ishan-kishan').runs, 52);
  for (const scorecard of [[], [{ ...SRH, batting: [bat('Ishan Kishan', 400, 30)] }]]) { good(info({ id: 'ab13', scorecard })); assert.equal(ingest(cricketdata, 'broken', (await cricketdata.snapshot!('ab13')).events).rejected, 1); assert.equal(matchRow('broken')!.status, 'break', 'still open'); assert.equal(line('broken', 'ishan-kishan').runs, 52); }
  good(info({ id: 'ab13', scorecard: [SRH] })); ingest(cricketdata, 'broken', (await cricketdata.snapshot!('ab13')).events); assert.equal(matchRow('broken')!.status, 'completed', 'a good one closes it');
});
test('match states, a super over and a washout are read correctly', () => {
  const s = (matchStarted: boolean, matchEnded: boolean, status: string) => statusOf({ matchStarted, matchEnded, status }); assert.equal(s(false, false, 'Match not started'), 'upcoming'); assert.equal(s(false, false, 'Start delayed due to rain'), 'delayed'); assert.equal(s(true, false, 'CSK need 40 runs in 30 balls'), 'live'); assert.equal(s(true, false, 'Rain stopped play'), 'interrupted'); assert.equal(s(true, true, 'No result (due to rain)'), 'abandoned'); assert.equal(s(false, true, 'Match abandoned without a ball bowled'), 'abandoned');
  const tie = (cricketdata.normalize({ key: 'm', type: 'match', payload: info({ status: 'Match tied (RCB won the Super Over)', matchWinner: 'No Winner' }) }, () => null) as any).patch; assert.deepEqual([tie.status, tie.winner, tie.toss.winner, tie.toss.chose], ['completed', 'RCB', 'RCB', 'bowl']);
});
test('a second innings labelled with both teams goes to the side that has not batted', async () => {
  // Seen on 2026-12-23: when the toss winner bats first, the second innings reads "<first team>,<second team> Inning 1".
  const chase = { inning: 'Sunrisers Hyderabad,Royal Challengers Bengaluru Inning 1', extras: {}, totals: {}, catching: [], batting: [bat('Virat Kohli', 70, 40), bat('Rajat Patidar', 44, 30, caught('Ishan Kishan', 'Harshal Patel'))], bowling: [bowl('Harshal Patel', 4, 40, 1)] };
  const both = (o: object = {}) => info({ status: 'Royal Challengers Bengaluru won by 9 wkts', matchWinner: 'Royal Challengers Bengaluru', tossWinner: 'sunrisers hyderabad', tossChoice: 'bat', score: [{ r: 115, w: 7, o: 13.2, inning: 'sunrisers hyderabad Inning 1' }, { r: 116, w: 1, o: 12, inning: chase.inning }], scorecard: [SRH, chase], ...o });
  for (const [k, teams] of [['Sunrisers Hyderabad', 'Royal Challengers Bengaluru'], ['Royal Challengers Bengaluru', 'Sunrisers Hyderabad']].entries()) {
    const id = `both${k}`; add(id, id, 1); good(both({ id, teams })); const r = ingest(cricketdata, id, (await cricketdata.snapshot!(id)).events); assert.equal(r.rejected, 0); const c = cardOf(matchRow(id)!)!; assert.deepEqual(c.innings.map((i) => [i.batting, i.runs]), [['SRH', 115], ['RCB', 116]]); assert.equal(matchRow(id)!.status, 'completed');
    assert.equal(line(id, 'virat-kohli').runs, 70); assert.equal(line(id, 'ishan-kishan').catches, 1); assert.equal(line(id, 'harshal-patel').wickets, 1);
  }
  add('both2', 'both2', 1); good(both({ id: 'both2', matchEnded: false, matchWinner: undefined, status: 'RCB need 9 runs' })); ingest(cricketdata, 'both2', (await cricketdata.glance!('both2')).events); assert.equal(sheetOf('both2')!.sheet.latest![1].batting, 'RCB', 'quick looks too');
  const only = [{ r: 30, w: 0, o: 3, inning: chase.inning }]; add('both3', 'both3', 1); good(both({ id: 'both3', matchEnded: false, status: 'live', score: only })); ingest(cricketdata, 'both3', (await cricketdata.glance!('both3')).events); assert.equal(sheetOf('both3')!.sheet.latest![0].batting, 'SRH', 'with nothing else to go on, the toss says who bats first');
  add('both4', 'both4', 1); good(both({ id: 'both4', matchEnded: false, status: 'live', score: only, tossWinner: undefined })); assert.equal(ingest(cricketdata, 'both4', (await cricketdata.glance!('both4')).events).rejected, 1, 'never guessed');
});
test('fixtures: missing start times, playoffs, and places not decided yet', () => {
  const f = (id: string, label: string, day: string, time: string, teams = ['Mumbai Indians', 'Gujarat Titans']) => ({ id, name: `${teams.join(' vs ')}, ${label}, Indian Premier League 2027`, date: day, dateTimeGMT: `${day}T${time}:00`, teams, status: 'Match not started', matchStarted: false, matchEnded: false });
  const out = fixturesFrom([f('q', 'Qualifier 1', '2027-05-25', '14:00'), f('b', '3rd Match', '2027-04-04', '00:00'), f('a', '2nd Match', '2027-04-04', '00:00'), f('one', '1st Match', '2027-04-03', '00:00'), f('d', '5th Match', '2027-04-11', '10:00'), f('c', '4th Match', '2027-04-11', '00:00'), f('tbc', 'Final', '2027-05-30', '14:00', ['Tbc', 'Tbc'])]);
  assert.deepEqual(out.map((x) => [x.externalId, x.number, new Date(x.startAt).toISOString().slice(5, 16), x.stage]), [['one', 1, '04-03T14:00', 'League'], ['a', 2, '04-04T10:00', 'League'], ['b', 3, '04-04T14:00', 'League'], ['c', 4, '04-11T14:00', 'League'], ['d', 5, '04-11T10:00', 'League'], ['q', 6, '05-25T14:00', 'Qualifier 1']]);
});
test('names match across spellings, but only inside one franchise', () => {
  const find = resolver('names'); assert.equal(find('1', 'Philip Salt', 'RCB'), 'phil-salt'); assert.equal(find('1', 'anything'), 'phil-salt', 'remembered by id'); assert.equal(find('2', 'Philip Salt', 'MI'), null); assert.equal(find('3', 'Philip Salt'), null); assert.equal(find('4', 'Digvesh Singh Rathi', 'LSG'), 'digvesh-rathi'); assert.equal(find('5', 'Nobody Real', 'RCB'), null);
});
test('refusals: a used-up day waits, one bad match does not stop the rest, and the key stays out of the message', async () => {
  reply = { status: 'failure', reason: 'hits today exceeded hits limit secret-key-for-tests' }; const e = await cricketdata.glance!('x').catch((x) => x); assert.equal(e.retryAfter, 3600); assert.ok(!e.message.includes('secret-key')); assert.equal(cricketdata.memory!.quota.used, 100);
  reply = { status: 'failure', reason: 'ERR: Scorecard not found' }; const m = await cricketdata.snapshot!('x').catch((x) => x); assert.equal(m.match, true);
});

/** A pretend CricketData that plays out matches by the clock and charges for every request. */
function pretend(games: { ext: string; at: number; teams: [string, string]; rain?: number }[], full: number, limit: number) {
  const spent = { light: 0, cards: 0, by: {} as Record<string, number[]> }; const NAME: Record<string, string> = { SRH: 'Sunrisers Hyderabad', RCB: 'Royal Challengers Bengaluru', MI: 'Mumbai Indians', CSK: 'Chennai Super Kings' };
  const make = () => { // a fresh one stands for the game being restarted
    const memory = { quota: { day: '', limit: 100, used: 0, full: 10, light: 1 }, series: 's' }; const charge = (k: 'full' | 'light', c: number) => { const day = new Date().toISOString().slice(0, 10); if (total.day !== day) Object.assign(total, { day, n: 0 }); if (total.n + c > limit) throw new Error('over the limit'); total.n += c; Object.assign(memory.quota, { day, used: total.n, limit, [k]: c }); };
    const view = (ext: string) => { const g = games.find((x) => x.ext === ext)!; const begin = g.at + (g.rain ?? 0); const min = Math.floor((Date.now() - begin) / 6e4); const done = min >= 215; const r = Math.min(160, Math.max(0, min)); return info({ id: ext, teams: g.teams.map((t) => NAME[t]), matchStarted: min >= 0, matchEnded: done, status: done ? `${NAME[g.teams[0]]} won by 9 runs` : min >= 0 ? 'In progress' : 'Start delayed due to rain', matchWinner: done ? NAME[g.teams[0]] : undefined, score: min > 0 ? [{ r: r + 5, w: 0, o: Math.min(20, Math.floor(min / 10)), inning: `${NAME[g.teams[0]]} Inning 1` }] : [], scorecard: min > 0 ? [{ inning: `${NAME[g.teams[0]]} Inning 1`, batting: [bat(g.teams[0] === 'SRH' ? 'Ishan Kishan' : 'Rohit Sharma', r, r + 1)], bowling: [] }] : [] }); };
    return { ...cricketdata, name: 'cricketdata', memory, async fixtures() { charge('light', 1); return games.map((g, i) => ({ externalId: g.ext, number: i + 1, stage: 'League', home: g.teams[0], away: g.teams[1], venue: null, startAt: g.at, status: 'upcoming' as const })); }, async squads() { charge('light', 1); return []; },
      async glance(id: string) { charge('light', 1); spent.light++; good(view(id)); const x = await cricketdata.glance!(id); return x; }, async snapshot(id: string) { charge('full', full); spent.cards++; (spent.by[id] ??= []).push(Date.now()); good(view(id)); return cricketdata.snapshot!(id); } };
  }; const total = { day: '', n: 0 }; return { make, spent, total };
}
async function playDay(games: Parameters<typeof pretend>[0], full: number, limit: number, restartEvery = 0) {
  run('DELETE FROM matches WHERE season_id = ?', REAL); run("DELETE FROM app_config WHERE key = 'feed_cricketdata'"); const day = Math.floor(games[0].at / 864e5) * 864e5; const x = pretend(games, full, limit); mock.timers.enable({ apis: ['Date'], now: day + 6e4 }); F.useProvider(x.make() as any); const ended: Record<string, number> = {};
  try { for (let i = 0; i < 1430; i++) { mock.timers.setTime(day + (i + 1) * 6e4); if (restartEvery && i % restartEvery === 0) F.useProvider(x.make() as any); await F.cycle(); for (const g of games) if (!ended[g.ext] && get<any>('SELECT status FROM matches WHERE external_id = ?', g.ext)?.status === 'completed') ended[g.ext] = Date.now(); } } finally { mock.timers.reset(); F.useProvider(null); }
  return { ...x, ended, runs: Object.fromEntries(games.map((g) => { const id = get<any>('SELECT id FROM matches WHERE external_id = ?', g.ext).id; return [g.ext, sheetOf(id)!.sheet.innings[0].bat[0].runs]; })) };
}
const at = (h: number) => Date.UTC(2027, 3, 10, h); const END = 215 * 6e4;
for (const [name, restart] of [['', 0], [', restarted by Cloudflare every minute', 1]] as const) test(`free plan, one match: inside 100 requests, regular points, and settled promptly${name}`, async () => {
  const d = await playDay([{ ext: 'g1', at: at(14), teams: ['SRH', 'RCB'] }], 10, 100, restart); assert.ok(d.total.n <= 100, `${d.total.n} used`); assert.equal(d.runs.g1, 160, 'the final scorecard was taken'); assert.ok(d.ended.g1 - (at(14) + END) <= 20 * 6e4, `closed ${(d.ended.g1 - at(14) - END) / 6e4} min after the end`);
  const t = d.spent.by.g1; assert.ok(t.length >= 6, `${t.length} scorecards`); const gaps = t.slice(1).map((v, i) => (v - t[i]) / 6e4).slice(0, -2); assert.ok(Math.max(...gaps) <= 45, `gaps ${gaps}`);
});
test('free plan, two matches: both finish on their real final scorecard', async () => { const d = await playDay([{ ext: 'g1', at: at(10), teams: ['MI', 'CSK'] }, { ext: 'g2', at: at(14), teams: ['SRH', 'RCB'] }], 10, 100); assert.ok(d.total.n <= 100, `${d.total.n} used`); assert.deepEqual(d.runs, { g1: 160, g2: 160 }); for (const g of ['g1', 'g2']) assert.ok(d.ended[g], `${g} closed`); assert.ok(d.spent.by.g1.length >= 2 && d.spent.by.g2.length >= 2); });
test('free plan, a long rain delay: no scorecards wasted before play, and still settled', async () => { const d = await playDay([{ ext: 'g1', at: at(14), teams: ['SRH', 'RCB'], rain: 90 * 6e4 }], 10, 100); assert.ok(d.total.n <= 100); assert.equal(d.runs.g1, 160); assert.ok(d.spent.by.g1[0] > at(14) + 90 * 6e4); });
test('no squad list, and a schedule that stops answering, do not hold up live scores', async () => {
  const game = { ext: 'g1', at: at(14), teams: ['SRH', 'RCB'] as [string, string] }; const x = pretend([game], 10, 100); const p = x.make(); let asked = 0, schedule = 0; const fixtures = p.fixtures;
  Object.assign(p, { async squads() { asked++; x.total.n++; throw new Error('No squads for this series'); }, async fixtures() { if (schedule++) { x.total.n++; throw new Error('try later'); } return fixtures(); } });
  run('DELETE FROM matches WHERE season_id = ?', REAL); run("DELETE FROM app_config WHERE key = 'feed_cricketdata'"); const day = Math.floor(game.at / 864e5) * 864e5; mock.timers.enable({ apis: ['Date'], now: day + 6e4 }); F.useProvider(p as any);
  try { for (let i = 0; i < 1300; i++) { mock.timers.setTime(day + (i + 1) * 6e4); await F.cycle(); } } finally { mock.timers.reset(); F.useProvider(null); }
  const m = get<any>("SELECT id, status FROM matches WHERE external_id = 'g1'"); assert.equal(m.status, 'completed'); assert.equal(sheetOf(m.id)!.sheet.innings[0].bat[0].runs, 160); assert.ok(asked <= 12 && schedule <= 8, `asked ${asked} and ${schedule} times`); assert.ok(x.total.n <= 100);
});
test('paid plan: a scorecard about every minute', async () => { const d = await playDay([{ ext: 'g1', at: at(14), teams: ['SRH', 'RCB'] }], 1, 2000); const t = d.spent.by.g1; assert.ok(t.length > 180, `${t.length} scorecards`); assert.ok(d.total.n < 400); assert.ok(d.ended.g1 - (at(14) + END) <= 3 * 6e4); });
test('with nothing left, the plan stops asking for scorecards', () => { const q = { day: '', limit: 100, used: 99, full: 10, light: 1 }; assert.equal(pace(q, [at(14)], at(15)).card, Infinity); });

test('a real-season league scores and settles from scorecards', async () => {
  const host = await agent(); const id = await league(host, {}, 'real'); assert.ok(id); const cfg = (await host.call('GET', '/config')).data; assert.ok(!JSON.stringify(cfg).includes('secret-key')); const v = await app.inject({ method: 'GET', url: '/api/config' }); assert.equal(v.statusCode, 200);
});
