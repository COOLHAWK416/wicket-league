import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, P } from '../api.ts';
import { InLeague, useOpenPlayer } from '../context.tsx';
import { Crest, Icon } from '../parts/art.tsx';
import { clock, day, Empty, Loading, ord, Panel, pts, Seg, Skel } from '../parts/ui.tsx';
import { SLOTS, type Slot } from '../../../shared/types.ts';

// ---- small shared pieces

const T = (l: any, id: string | null | undefined) => (id ? l.teams.find((t: any) => t.id === id) : null);
const rowOf = (l: any, id: string | null | undefined) => l.standings.find((r: any) => r.teamId === id);
/** "5-2-0, 3rd" for head-to-head leagues, else rank and points. */
export function record(l: any, id: string | null | undefined) { const r = rowOf(l, id); if (!r) return ''; return l.settings.format === 'points' ? `${ord(r.rank)}, ${pts(r.pf)} points` : `${r.won}-${r.lost}-${r.tied}, ${ord(r.rank)}`; }
const started = (p: any) => p.status !== 'upcoming';
const LIVE = ['live', 'break', 'interrupted'];
const OPEN = ['upcoming', 'delayed'];
const range = (p: any) => `${day(p.startsAt)} to ${day(p.endsAt)}`;
/** "S Samson": short enough for two lineups side by side on a phone. */
const initial = (name: string) => { const w = name.split(' '); return w.length > 1 ? `${w[0][0]} ${w.slice(1).join(' ')}` : name; };

/** Every matchup of the week in a strip, as on a sports scoreboard. */
function Strip({ l, period, list, cur }: { l: any; period: any; list: any[]; cur?: string }) {
  if (list.length < 2) return null; const on = started(period);
  return <nav className="strip" aria-label={`${period.name} matchups`}>{list.map((m) => { const a = on ? m.a.points : m.a.projected, b = on ? m.b.points : m.b.projected; const line = (id: string | null, v: number, w: boolean) => <span className="ln"><Crest c={T(l, id)?.crest} s={20} /><span className={`cut ${w ? 'b' : 'muted'}`}>{T(l, id)?.name ?? 'Bye'}</span><b className={on ? '' : 'dim'}>{id ? pts(v) : ''}</b></span>;
    return <Link key={m.id} to={`/league/${l.id}/matchup/${m.id}`} className={m.id === cur ? 'on' : ''} aria-current={m.id === cur ? 'page' : undefined}>{line(m.home, a, on && (m.final ? m.winner === m.home : a > b))}{line(m.away, b, on && (m.final ? m.winner === m.away : b > a))}</Link>; })}</nav>;
}

// ---- box score

export function Matchup() { return <InLeague>{(l) => <Box l={l} />}</InLeague>; }
const VIEWS = [['overview', 'Overview'], ['box', 'Full box score'], ['breakdown', 'Scoring breakdown']] as const;
type View = (typeof VIEWS)[number][0];

function Box({ l }: { l: any }) {
  const { mid } = useParams(); const [q, setQ] = useSearchParams(); const view = (q.get('view') as View) ?? 'overview';
  const d = useQuery({ queryKey: ['matchup', l.id, mid], queryFn: () => api(`/leagues/${l.id}/matchups/${mid}`) });
  if (d.error) return <Empty title="That matchup did not open" body={d.error.message} />; if (!d.data) return <Loading />;
  const { matchup: m, period: p, sides, week, history, box } = d.data; const [a, b] = sides; const base = `/league/${l.id}`; const ko = l.periods.some((x: any) => x.stage !== 'regular');
  return <>
    <div className="head"><div><h1>{p.name} box score</h1><p>{l.name}. {range(p)}, {p.matches} IPL {p.matches === 1 ? 'match' : 'matches'}.</p></div><div className="row tight"><Link className="btn" to={`${base}/scoreboard?period=${p.id}`}><Icon n="table" s={18} />Scoreboard</Link>{ko && <Link className="btn" to={`${base}/standings?tab=playoffs`}><Icon n="leagues" s={18} />Playoff bracket</Link>}</div></div>
    <Strip l={l} period={p} list={week} cur={m.id} />
    <Duel l={l} m={m} p={p} a={a} b={b} history={history} />
    {!a.lineup ? <div className="panel"><Empty title="Squads come first" body="This box score fills in after the auction." /></div> : <>
      <div style={{ display: 'flex', justifyContent: 'center', margin: '4px 0 16px' }}><Seg label="Box score view" v={view} set={(v) => { const n = new URLSearchParams(q); n.set('view', v); setQ(n, { replace: true }); }} opts={VIEWS} /></div>
      {view === 'overview' && <Compare l={l} p={p} a={a} b={b} box={box} />}
      {view === 'box' && <div className="stack l">{[a, b].filter(Boolean).map((s) => <Panel key={s.team.id} title={<span className="row tight"><Crest c={s.team.crest} s={24} />{s.team.name}</span>}><Lines s={s} box={box} /></Panel>)}</div>}
      {view === 'breakdown' && <div className="stack l">{[a, b].filter(Boolean).map((s) => <Panel key={s.team.id} title={<span className="row tight"><Crest c={s.team.crest} s={24} />{s.team.name}</span>} more={<span className="muted small">Tap a player to see each item</span>}><Breakdown s={s} box={box} l={l} /></Panel>)}</div>}
    </>}
  </>;
}

/** The header: both teams, the score, who is still to play, and earlier meetings. */
function Duel({ l, m, p, a, b, history }: { l: any; m: any; p: any; a: any; b: any; history: any[] }) {
  const on = started(p); const live = p.status === 'live'; const tot = (s: any) => (s?.lineup ? { points: s.lineup.total, projected: s.lineup.projected } : s ? (s.team.id === m.home ? m.a : m.b) : { points: 0, projected: 0 });
  const x = tot(a), y = tot(b); const lead = !b ? a.team.id : m.final ? m.winner : on ? (x.points === y.points ? null : x.points > y.points ? a.team.id : b.team.id) : null;
  const side = (s: any, v: any, r?: boolean) => { if (!s) return <div className={`side ${r ? 'r' : ''}`}><div /><div className="muted">No opponent this round. A bye counts as a win.</div><div /></div>; const t = s.team; const win = lead === t.id;
    const name = <div style={{ minWidth: 0 }}><Link to={`/league/${l.id}/team/${t.id}`}><h2 className="cut">{t.name}</h2></Link><div className="b small">{record(l, t.id)}</div><div className="muted small cut">{t.manager}</div></div>;
    const score = <div className="score"><div className="big" style={{ color: win && on ? 'var(--lime)' : on ? undefined : 'var(--dim)' }}>{pts(on ? v.points : v.projected)}</div><div className="tiny muted">{m.final ? (win ? 'Won' : lead ? 'Lost' : 'Tied') : on ? `Projected ${pts(v.projected)}` : 'Projected total'}</div></div>;
    return <div className={`side ${r ? 'r' : ''}`}>{r ? <>{score}{name}<Crest c={t.crest} s={64} /></> : <><Crest c={t.crest} s={64} />{name}{score}</>}</div>; };
  const facts = (s: any) => { const st = s?.lineup?.starters ?? []; const playing = st.filter((x: any) => x.matches.some((g: any) => LIVE.includes(g.status))).length; const toPlay = st.filter((x: any) => x.matches.some((g: any) => OPEN.includes(g.status))).length; const left = st.reduce((n: number, x: any) => n + x.matches.filter((g: any) => OPEN.includes(g.status)).length, 0);
    return <><span>Playing now <b>{playing}</b></span><span>Yet to play <b>{toPlay}</b></span><span>Projected <b>{pts(s?.lineup?.projected ?? 0)}</b></span><span>Player-matches left <b>{left}</b></span></>; };
  return <section className="panel duel">
    <div className="top">{side(a, x)}<div className="mid">{live ? <span className="tag lime"><span className="live-dot" style={{ width: 6, height: 6 }} />Live</span> : m.final ? <span className="tag">Final</span> : <span className="tiny muted center">Starts<br />{day(p.startsAt)}</span>}</div>{side(b, y, true)}</div>
    {b && on && <div className="share" style={{ margin: '0 26px 6px' }}><i style={{ flexGrow: Math.max(1, x.points), background: lead === a.team.id ? 'var(--lime)' : 'var(--line-2)' }} /><i style={{ flexGrow: Math.max(1, y.points), background: lead === b.team.id ? 'var(--lime)' : 'var(--line-2)' }} /></div>}
    {a.lineup && <div className="dfacts"><div>{facts(a)}</div><div>{b && facts(b)}</div></div>}
    {b && <div className="meet"><h4>{history.length ? 'Previous meetings' : 'First meeting this season'}</h4>{history.map((h) => { const hx = h.home === a.team.id ? h.a.points : h.b.points, hy = h.home === a.team.id ? h.b.points : h.a.points; const aw = h.winner === a.team.id, bw = h.winner === b.team.id;
      return <Link key={h.id} to={`/league/${l.id}/matchup/${h.id}`} className="row3"><span className="row tight"><span className={`cut hide-m ${aw ? 'w' : 'l'}`}>{a.team.name}</span><Crest c={a.team.crest} s={22} /><b className={`num ${aw ? 'w' : 'l'}`}>{pts(hx)}</b>{aw && <span className="lime" aria-label="won">◀</span>}</span><span className="wk">{h.period}</span><span className="row tight">{bw && <span className="lime" aria-label="won">▶</span>}<b className={`num ${bw ? 'w' : 'l'}`}>{pts(hy)}</b><Crest c={b.team.crest} s={22} /><span className={`cut hide-m ${bw ? 'w' : 'l'}`}>{b.team.name}</span></span></Link>; })}</div>}
  </section>;
}

/** Slot by slot, so a keeper faces a keeper, as positions do in other fantasy sports. */
function pairUp(l: any, a: any, b: any) {
  const order: Slot[] = SLOTS.flatMap((k) => Array.from({ length: l.settings.lineup[k] }, () => k));
  const take = (s: any) => { const left = [...(s?.lineup?.starters ?? [])]; return order.map((k) => { const i = left.findIndex((x: any) => x.slot === k); return i >= 0 ? left.splice(i, 1)[0] : null; }); };
  const A = take(a), B = take(b); return order.map((slot, i) => ({ slot, x: A[i], y: B[i] }));
}
const shown = (x: any) => (!x ? 0 : x.state === 'upcoming' || x.state === 'none' ? x.projected * x.mult : x.counted);
const isOn = (x: any) => x && x.state !== 'upcoming' && x.state !== 'none';

function Week({ x }: { x: any }) {
  if (!x.matches.length) return <span className="dim">No match</span>;
  return <span className="wk">{x.matches.map((g: any) => <span key={g.id}>{g.home ? 'v' : 'at'} {g.vs} <span className={LIVE.includes(g.status) ? 'lime' : 'dim'}>{LIVE.includes(g.status) ? 'live' : OPEN.includes(g.status) ? `${day(g.startAt).split(' ')[0]} ${clock(g.startAt)}` : g.status === 'abandoned' ? 'abandoned' : pts(g.points ?? 0)}</span></span>)}</span>;
}

function Compare({ l, p, a, b, box }: { l: any; p: any; a: any; b: any; box: any }) {
  const open = useOpenPlayer(); const rows = pairUp(l, a, b); const bench = Math.max(a.lineup?.bench.length ?? 0, b?.lineup?.bench.length ?? 0);
  const who = (s: any, x: any, r?: boolean, off?: boolean) => { if (!x) return <td className={r ? 'r' : ''}><span className="dim">{off ? '' : 'Empty slot'}</span></td>; const pl = P(x.id); const band = !off && (x.id === s.lineup.captain ? 'C' : x.id === s.lineup.vice ? 'VC' : null);
    return <td className={r ? 'r' : ''}><button className="pname" onClick={() => open(x.id)} style={{ textAlign: r ? 'right' : 'left' }}><span className="b"><span className="hide-m">{pl.name}</span><span className="only-m">{initial(pl.name)}</span></span>{band && <span className={`cap mini ${band === 'C' ? 'c' : 'v'}`}>{band === 'C' ? 'C' : 'V'}</span>}{x.subFor && <span className="tag sky" style={{ marginLeft: 6 }}>Sub</span>}</button><div className="tiny muted">{pl.team}{pl.overseas ? ' ✈' : ''}{x.subFor ? `, in for ${P(x.subFor).name}` : ''}</div></td>; };
  const stats = (x: any, r?: boolean, off?: boolean) => { const k = x && box[x.id]; const v = off ? (isOn(x) ? x.points : x?.projected ?? 0) : shown(x); const cells = [<td key="w" className="hide-m">{x && <Week x={x} />}</td>, <td key="k" className="n hide-m muted">{k?.rank ?? '–'}</td>, <td key="a" className="n hide-m muted">{k?.avg != null ? pts(k.avg) : '–'}</td>, <td key="p" className="n"><span className="big pt" style={{ color: x && LIVE.some((s) => x.matches.some((g: any) => g.status === s)) ? 'var(--lime)' : isOn(x) ? undefined : 'var(--dim)' }}>{x ? pts(v) : ''}</span></td>]; return r ? cells.reverse() : cells; };
  const adv = (x: any, y: any) => { if (!x || !y) return [false, false]; const u = shown(x), w = shown(y); return [u > w, w > u]; };
  const head = (s: any) => s ? <>{s.team.name}</> : 'Bye'; const on = started(p);
  const ta = a.lineup ? (on ? a.lineup.total : a.lineup.projected) : 0, tb = b?.lineup ? (on ? b.lineup.total : b.lineup.projected) : 0;
  return <div className="panel"><div className="tablewrap"><table className="t cmp"><thead>
    <tr className="hide-m"><th colSpan={5} className="grp">{head(a)}</th><th colSpan={3} className="grp mid">Comparison</th><th colSpan={5} className="grp">{head(b)}</th></tr>
    <tr><th>Player</th><th className="hide-m">{p.name}</th><th className="n hide-m" title="Rank among players in the same role, by points this season">Rank</th><th className="n hide-m" title="Average points per match this season">Avg</th><th className="n">{on ? 'Pts' : 'Proj'}</th><th className="mid hide-m">Adv</th><th className="mid">Slot</th><th className="mid hide-m">Adv</th><th className="n">{on ? 'Pts' : 'Proj'}</th><th className="n hide-m">Avg</th><th className="n hide-m">Rank</th><th className="hide-m r">{p.name}</th><th className="r">Player</th></tr>
  </thead><tbody>
    {rows.map(({ slot, x, y }, i) => { const [u, w] = adv(x, y); return <tr key={i}>{who(a, x)}{stats(x)}<td className="mid adv hide-m">{u && <Icon n="check" s={16} />}</td><td className="mid pos"><span className="only-m lime">{u ? "‹ " : ""}</span>{slot}<span className="only-m lime">{w ? " ›" : ""}</span></td><td className="mid adv hide-m">{w && <Icon n="check" s={16} />}</td>{stats(y, true)}{who(b, y, true)}</tr>; })}
    <tr className="tot"><td>Totals</td><td className="hide-m" /><td className="hide-m" /><td className="n hide-m muted">{pts(rows.reduce((n, r) => n + (box[r.x?.id]?.avg ?? 0), 0))}</td><td className="n"><span className="big pt">{pts(ta)}</span></td><td className="mid adv hide-m">{b && ta > tb && <Icon n="check" s={16} />}</td><td className="mid pos">Team</td><td className="mid adv hide-m">{b && tb > ta && <Icon n="check" s={16} />}</td><td className="n"><span className="big pt">{b ? pts(tb) : ''}</span></td><td className="n hide-m muted">{b ? pts(rows.reduce((n, r) => n + (box[r.y?.id]?.avg ?? 0), 0)) : ''}</td><td className="hide-m" /><td className="hide-m" /><td className="r">Totals</td></tr>
    {bench > 0 && <tr className="sub"><td colSpan={13}>Bench, does not count</td></tr>}
    {Array.from({ length: bench }, (_, i) => { const x = a.lineup?.bench[i], y = b?.lineup?.bench[i]; return <tr key={`b${i}`} className="off">{who(a, x, false, true)}{stats(x, false, true)}<td className="mid hide-m" /><td className="mid pos">Bench</td><td className="mid hide-m" />{stats(y, true, true)}{who(b, y, true, true)}</tr>; })}
  </tbody></table></div><p className="tiny dim" style={{ padding: '10px 18px 14px' }}>Points include the captain and vice-captain multipliers. Before a player's match starts, the figure is a projection.</p></div>;
}

// ---- full box score

const sumLine = (games: any[]) => games.reduce((t, g) => { for (const k of ['runs', 'balls', 'fours', 'sixes', 'bowled', 'conceded', 'wickets', 'maidens', 'catches', 'stumpings', 'runOutDirect', 'runOutAssist']) t[k] = (t[k] ?? 0) + (g.line[k] ?? 0); t.batted ||= g.line.batted; return t; }, {} as Record<string, any>);
const overs = (b: number) => `${Math.floor(b / 6)}${b % 6 ? `.${b % 6}` : ''}`;

function Lines({ s, box }: { s: any; box: any }) {
  const open = useOpenPlayer(); const st = s.lineup.starters, bn = s.lineup.bench;
  const row = (x: any, bench?: boolean) => { const g = box[x.id]?.games ?? []; const t = sumLine(g); const played = g.length > 0; const v = bench ? x.points : x.counted;
    return <tr key={x.id} className={bench ? 'off' : ''}><td><button className="pname" onClick={() => open(x.id)}><span className="b">{P(x.id).name}</span></button><div className="tiny muted">{P(x.id).team}{!bench && x.slot ? `, ${x.slot}` : ''}{x.mult > 1 && !bench ? `, ×${x.mult}` : ''}</div></td>
      <td className="hide-m">{x.matches.length ? <Week x={x} /> : <span className="dim">No match</span>}</td>
      {played ? <><td className="n">{t.batted ? t.runs : '–'}</td><td className="n hide-m muted">{t.batted ? t.balls : ''}</td><td className="n hide-m">{t.batted ? t.fours : ''}</td><td className="n">{t.batted ? t.sixes : ''}</td><td className="n hide-m muted">{t.batted && t.balls ? ((t.runs / t.balls) * 100).toFixed(0) : ''}</td>
        <td className="n">{t.bowled ? overs(t.bowled) : '–'}</td><td className="n hide-m">{t.bowled ? t.conceded : ''}</td><td className="n">{t.bowled ? t.wickets : ''}</td><td className="n hide-m muted">{t.bowled ? (t.conceded / (t.bowled / 6)).toFixed(1) : ''}</td>
        <td className="n">{t.catches || ''}</td><td className="n hide-m">{t.stumpings || ''}</td><td className="n hide-m">{t.runOutDirect + t.runOutAssist || ''}</td></> : <td colSpan={12} className="dim small">{x.matches.some((m: any) => OPEN.includes(m.status)) ? 'Yet to play' : x.matches.length ? 'Did not play' : 'No match this week'}</td>}
      <td className="n"><span className="big pt">{played ? pts(v) : ''}</span></td></tr>; };
  return <div className="tablewrap"><table className="t box"><thead><tr><th rowSpan={2}>Player</th><th rowSpan={2} className="hide-m">Matches</th><th colSpan={5} className="grp">Batting</th><th colSpan={4} className="grp">Bowling</th><th colSpan={3} className="grp">Fielding</th><th rowSpan={2} className="n">Pts</th></tr>
    <tr><th className="n">R</th><th className="n hide-m">B</th><th className="n hide-m">4s</th><th className="n">6s</th><th className="n hide-m">SR</th><th className="n">O</th><th className="n hide-m">R</th><th className="n">W</th><th className="n hide-m">Econ</th><th className="n" title="Catches">Ct</th><th className="n hide-m" title="Stumpings">St</th><th className="n hide-m" title="Run-outs">RO</th></tr></thead>
    <tbody>{st.map((x: any) => row(x))}<tr className="tot"><td colSpan={2}>Starters total</td><td colSpan={12} className="hide-m" /><td className="n"><span className="big pt">{pts(s.lineup.total)}</span></td></tr>{bn.length > 0 && <tr className="sub"><td colSpan={15}>Bench, does not count</td></tr>}{bn.map((x: any) => row(x, true))}</tbody></table></div>;
}

// ---- scoring breakdown

const KIND: Record<string, 'bat' | 'bowl' | 'field' | 'other'> = { Runs: 'bat', Fours: 'bat', Sixes: 'bat', Century: 'bat', 'Half-century': 'bat', '30 or more': 'bat', Duck: 'bat', 'Strike rate': 'bat', Wickets: 'bowl', 'Bowled or lbw': 'bowl', 'Five wickets': 'bowl', 'Four wickets': 'bowl', 'Three wickets': 'bowl', 'Dot balls': 'bowl', Maidens: 'bowl', Economy: 'bowl', Catches: 'field', 'Three catches': 'field', Stumpings: 'field', 'Run-outs, direct': 'field', 'Run-outs, assist': 'field' };

function Breakdown({ s, box, l }: { s: any; box: any; l: any }) {
  const [open, set] = useState<string | null>(null); const all = [...s.lineup.starters.map((x: any) => ({ ...x, bench: false })), ...s.lineup.bench.map((x: any) => ({ ...x, bench: true, mult: 1, counted: x.points }))];
  return <div className="tablewrap"><table className="t box"><thead><tr><th>Player</th><th className="n">Batting</th><th className="n">Bowling</th><th className="n">Fielding</th><th className="n hide-m">Other</th><th className="n hide-m">Base</th><th className="n hide-m">×</th><th className="n">Counted</th></tr></thead><tbody>
    {all.map((x: any, i: number) => { const games = box[x.id]?.games ?? []; const c = { bat: 0, bowl: 0, field: 0, other: 0 }; for (const g of games) for (const it of g.items) c[KIND[it.label] ?? 'other'] += it.points; const z = (v: number) => (games.length ? pts(v) : '–'); const mine = open === x.id;
      return <Fragment key={x.id}>{x.bench && !all[i - 1]?.bench && <tr className="sub"><td colSpan={8}>Bench, does not count</td></tr>}
        <tr className={`hit ${x.bench ? 'off' : ''}`} onClick={() => set(mine ? null : x.id)}><td><button className="pname" aria-expanded={mine} onClick={(e) => { e.stopPropagation(); set(mine ? null : x.id); }}><span className="b">{P(x.id).name}</span></button> <span className="dim" style={{ display: 'inline-block', transform: mine ? 'rotate(180deg)' : undefined, verticalAlign: 'middle' }}><Icon n="down" s={14} /></span><div className="tiny muted">{P(x.id).team}{x.bench ? '' : `, ${x.slot}`}</div></td><td className="n">{z(c.bat)}</td><td className="n">{z(c.bowl)}</td><td className="n">{z(c.field)}</td><td className="n hide-m">{z(c.other)}</td><td className="n hide-m">{z(x.points)}</td><td className="n hide-m muted">{x.mult > 1 ? `×${x.mult}` : ''}</td><td className="n"><span className="big pt">{games.length ? pts(x.bench ? x.points : x.counted) : '–'}</span></td></tr>
        {mine && <tr className="items"><td colSpan={8}>{!games.length ? <span className="muted small">No points yet this week.</span> : games.map((g: any) => <div key={g.matchId} className="small"><div className="b" style={{ marginBottom: 4 }}>{P(x.id).team} v {g.vs}: {pts(g.points)}</div><div className="chips">{g.items.map((it: any, k: number) => <span key={k} className="tag line">{it.label}{it.detail ? ` ${it.detail}` : ''} <b className={it.points < 0 ? 'red' : 'lime'}>{it.points > 0 ? '+' : ''}{pts(it.points)}</b></span>)}</div></div>)}{!x.bench && x.mult > 1 && <div className="tiny muted" style={{ marginTop: 6 }}>{x.id === s.lineup.captain ? 'Captain' : 'Vice-captain'}: points count ×{x.mult} ({l.settings.captainX}× for a captain, {l.settings.viceX}× for a vice-captain).</div>}</td></tr>}
      </Fragment>; })}
    <tr className="tot"><td>Team total</td><td colSpan={6} className="hide-m" /><td className="n only-m" /><td className="n"><span className="big pt">{pts(s.lineup.total)}</span></td></tr>
  </tbody></table></div>;
}

// ---- scoreboard

export function Scoreboard() { return <InLeague>{(l) => <Board l={l} />}</InLeague>; }
function Board({ l }: { l: any }) {
  const [q, setQ] = useSearchParams(); const pid = q.get('period') ?? undefined; const d = useQuery({ queryKey: ['scoreboard', l.id, pid ?? ''], queryFn: () => api(`/leagues/${l.id}/scoreboard${pid ? `?period=${pid}` : ''}`) }); const chip = useRef<HTMLAnchorElement>(null);
  useEffect(() => { chip.current?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, [d.data?.period?.id]);
  const base = `/league/${l.id}`; const ko = l.periods.some((x: any) => x.stage !== 'regular'); const p = d.data?.period;
  const head = <div className="head"><div><h1>Scoreboard</h1><p>{l.name}{p ? `. ${p.name}: ${range(p)}, ${p.matches} IPL ${p.matches === 1 ? 'match' : 'matches'}.` : ''}</p></div>{ko && <Link className="btn" to={`${base}/standings?tab=playoffs`}><Icon n="leagues" s={18} />Playoff bracket</Link>}</div>;
  if (l.settings.format === 'points') return <>{head}<div className="panel"><Empty title="No head-to-head matchups here" body="This league ranks everyone on total points, so the table is the scoreboard." action={<Link className="btn" to={`${base}/standings`}>See the table</Link>} /></div></>;
  if (l.status === 'forming' || l.status === 'auction') return <>{head}<div className="panel"><Empty title="The scoreboard starts after the auction" body="Matchups for every week appear once squads are set." action={<Link className="btn" to={`${base}/standings?tab=schedule`}>See the schedule</Link>} /></div></>;
  return <>{head}
    <nav className="weeks" aria-label="Weeks">{l.periods.map((x: any) => { const cur = x.id === (p?.id ?? l.currentPeriodId); return <Link key={x.id} ref={cur ? chip : undefined} to={`?period=${x.id}`} replace className={cur ? 'on' : ''} aria-current={cur ? 'page' : undefined} onClick={(e) => { e.preventDefault(); setQ({ period: x.id }, { replace: true }); }}><span className="b">{x.name}</span><span className="tiny">{day(x.startsAt).replace(/^\w+ /, '')}{x.status === 'live' ? ', live' : ''}</span></Link>; })}</nav>
    {!d.data ? <Skel h={150} n={2} /> : !d.data.matchups.length ? <div className="panel"><Empty title={p?.stage === 'regular' ? 'No matchups this week' : 'Decided by the round before'} body={p?.stage === 'regular' ? 'Nothing is scheduled here.' : `${p?.name} matchups are set when the previous round ends.`} /></div>
      : <div className="grid g2">{d.data.matchups.map((m: any) => <Card key={m.id} l={l} m={m} p={p} sides={d.data.sides} />)}</div>}
  </>;
}

function Card({ l, m, p, sides }: { l: any; m: any; p: any; sides: any }) {
  const on = started(p); const live = p.status === 'live'; const seed = (id: string) => (p.stage !== 'regular' ? rowOf(l, id)?.rank : null);
  const lead = m.final ? m.winner : on && m.away ? (m.a.points === m.b.points ? null : m.a.points > m.b.points ? m.home : m.away) : null;
  const side = (id: string | null, v: any): ReactNode => { if (!id) return <div className="sb-row"><span /><span className="muted">Bye</span><span /></div>; const t = T(l, id); const x = sides[id]; const top = x?.top;
    return <div className={`sb-row ${lead === id ? 'ahead' : ''}`}><Crest c={t?.crest} s={40} /><span style={{ minWidth: 0 }}><span className="b cut" style={{ display: 'block' }}>{seed(id) ? <span className="muted">({seed(id)}) </span> : null}{t?.name}{id === l.myTeamId && <span className="tag lime" style={{ marginLeft: 8 }}>You</span>}</span><span className="small muted cut" style={{ display: 'block' }}>{record(l, id)}, {t?.manager}</span>{on && <span className="tiny dim cut" style={{ display: 'block' }}>{top ? `Top: ${P(top.id).name} ${pts(top.points)}` : 'No points yet'}{x && (x.playing || x.toPlay) ? `. ${x.playing ? `${x.playing} playing, ` : ''}${x.toPlay} to play` : ''}</span>}</span>
      <span className="right"><span className="big" style={{ fontSize: 30, display: 'block', color: lead === id ? 'var(--lime)' : on ? undefined : 'var(--dim)' }}>{pts(on ? v.points : v.projected)}</span><span className="tiny muted">{on && !m.final ? `Proj ${pts(v.projected)}` : on ? '' : 'Projected'}</span></span></div>; };
  return <Link to={`/league/${l.id}/matchup/${m.id}`} className={`panel sb ${m.home === l.myTeamId || m.away === l.myTeamId ? 'mine' : ''}`}>
    <div className="sb-top small muted"><span>{p.stage === 'regular' ? p.name : `${p.name}${m.slot != null && p.stage !== 'final' ? `, match ${m.slot + 1}` : ''}`}</span>{live ? <span className="tag lime"><span className="live-dot" style={{ width: 6, height: 6 }} />Live</span> : m.final ? <span className="tag">Final</span> : <span>Starts {day(p.startsAt)}</span>}</div>
    {side(m.home, m.a)}{side(m.away, m.b)}
    <div className="sb-foot small"><span className="lime b">Box score</span><Icon n="right" s={16} /></div>
  </Link>;
}

// ---- playoff bracket

/** Seeds come from the regular-season table; the higher seed goes through on a tie. */
export function Bracket({ l, sc }: { l: any; sc: any }) {
  const ko = sc.periods.filter((p: any) => p.stage !== 'regular'); const n = l.settings.playoffs.teams; if (!ko.length || !n) return <div className="panel"><Empty title="No playoffs in this league" body="The team on top of the table at the end of the season wins." /></div>;
  const seedOf = (id: string) => rowOf(l, id)?.rank; const seeds = l.standings.slice(0, n).map((r: any) => r.teamId); const order = n >= 8 ? [0, 3, 1, 2] : n >= 4 ? [0, 1] : [0]; const first = ko[0]; const settled = sc.matchups.some((m: any) => m.periodId === first.id);
  const final = ko.at(-1); const fm = sc.matchups.find((m: any) => m.periodId === final.id); const champ = l.champion ?? (fm?.final ? fm.winner : null);
  const box = (p: any, i: number, r: number) => { const m = sc.matchups.find((x: any) => x.periodId === p.id && x.slot === i); const guess = r === 0 && !m ? [seeds[order[i]], seeds[n - 1 - order[i]]] : null; const ids: (string | null)[] = m ? [m.home, m.away] : guess ?? [null, null]; const on = !!m && p.status !== 'upcoming';
    const line = (id: string | null, v: any, k: number) => { const w = !!m?.final && m.winner === id; const out = !!m?.final && !w; const label = r > 0 ? `Winner of ${ko[r - 1].name.replace(/s$/, '').toLowerCase()} ${i * 2 + k + 1}` : 'To be decided';
      return <div className={`bk-line ${w ? 'w' : ''} ${out ? 'out' : ''}`}><span className="seed">{id ? seedOf(id) : ''}</span><Crest c={T(l, id)?.crest} s={24} /><span className="grow cut">{id ? <><span className="b">{T(l, id)?.name}</span><span className="tiny muted" style={{ display: 'block' }}>{record(l, id)}</span></> : <span className="dim small">{label}</span>}</span>{on && id && <b className="num">{pts(v.points)}</b>}</div>; };
    const inner = <>{line(ids[0], m?.a, 0)}{line(ids[1], m?.b, 1)}{guess && !settled && <div className="tiny dim bk-note">If the season ended today</div>}</>;
    return <div className="bk-slot" key={i}>{m ? <Link to={`/league/${l.id}/matchup/${m.id}`} className={`bk-box ${ids.includes(l.myTeamId) ? 'mine' : ''}`}>{inner}</Link> : <div className={`bk-box ${ids.includes(l.myTeamId) ? 'mine' : ''}`}>{inner}</div>}</div>; };
  return <div className="panel" style={{ padding: '20px 22px' }}>
    <p className="muted small" style={{ marginBottom: 16 }}>The top {n} of {l.teams.length} teams reach the playoffs, seeded by the regular-season table. Each round lasts one week, and the higher seed goes through on a tie.{l.season.kind === 'real' ? ' The final is played before the IPL playoffs begin, so every franchise is still playing.' : ''}</p>
    <div className="tablewrap"><div className="bracket" style={{ gridTemplateColumns: `repeat(${ko.length}, minmax(230px, 1fr)) minmax(190px, .8fr)` }}>
      {ko.map((p: any, r: number) => { const count = n / 2 ** (r + 1); const slots = Array.from({ length: count }, (_, i) => box(p, i, r)); const groups = count > 1 ? Array.from({ length: count / 2 }, (_, k) => <div className="bk-pair" key={k}>{slots[k * 2]}{slots[k * 2 + 1]}</div>) : [<div className="bk-single" key={0}>{slots[0]}</div>];
        return <div className="bk-round" key={p.id}><div className="bk-head"><span className="b">{p.name}</span><span className="tiny muted">{range(p)}{p.status === 'live' ? ', live' : p.status === 'final' ? ', final' : ''}</span></div><div className="bk-col">{groups}</div></div>; })}
      <div className="bk-round"><div className="bk-head"><span className="b">Champion</span><span className="tiny muted">{champ ? 'Season complete' : `Decided ${day(final.endsAt)}`}</span></div><div className="bk-col"><div className="bk-single"><div className="bk-slot"><div className={`bk-champ ${champ ? 'on' : ''}`}>{champ ? <><Crest c={T(l, champ)?.crest} s={64} /><div className="gold b" style={{ marginTop: 10 }}>Champions</div><div className="b" style={{ fontSize: 18 }}>{T(l, champ)?.name}</div><div className="tiny muted">{T(l, champ)?.manager}</div></> : <><span className="dim"><Icon n="leagues" s={52} /></span><div className="muted small" style={{ marginTop: 8 }}>To be decided</div></>}</div></div></div></div></div>
    </div></div>
  </div>;
}
