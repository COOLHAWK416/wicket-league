/**
 * Builds server/data/players.json from Wikipedia (text CC BY-SA 4.0).
 * No photographs are collected: the product has no image licences, so player
 * cards use original graphics with the player's name and franchise.
 *
 * Facts taken: 2027 squads, retention salaries / auction prices, playing role,
 * styles, date of birth and the career table printed in each infobox.
 * Nothing here is estimated. The fantasy "rating" is derived later, in code.
 *
 *   npm run data:players
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, 'storage', 'wiki-cache');
mkdirSync(cacheDir, { recursive: true });
const UA = 'WicketLeagueDataBuild/0.1 (non-commercial build script)';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api(host: string, params: Record<string, string>): Promise<any> {
  const query = new URLSearchParams({ format: 'json', formatversion: '2', ...params });
  const file = join(cacheDir, createHash('sha1').update(`${host}?${query}`).digest('hex') + '.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await fetch(`https://${host}/w/api.php?${query}`, { headers: { 'user-agent': UA } });
    if (r.status === 429 || r.status >= 500) {
      const wait = Math.max(Number(r.headers.get('retry-after')) || 0, 10 * (attempt + 1));
      console.log(`${host} said ${r.status}; waiting ${wait}s`); await sleep(wait * 1000); continue;
    }
    const j: any = await r.json(); writeFileSync(file, JSON.stringify(j)); await sleep(1200); return j;
  }
  throw new Error(`gave up on ${host}`);
}

async function pages(titles: string[]): Promise<Map<string, { title: string; text: string }>> {
  const out = new Map<string, { title: string; text: string }>();
  for (let i = 0; i < titles.length; i += 40) {
    const batch = titles.slice(i, i + 40);
    const j = await api('en.wikipedia.org', { action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', redirects: '1', titles: batch.join('|') });
    const hop = new Map<string, string>();
    for (const n of j.query.normalized ?? []) hop.set(n.from, n.to);
    for (const n of j.query.redirects ?? []) hop.set(n.from, n.to);
    const byTitle = new Map<string, string>(j.query.pages.filter((p: any) => !p.missing).map((p: any) => [p.title, p.revisions[0].slots.main.content]));
    for (const t of batch) {
      let cur = t; for (let k = 0; k < 4 && hop.has(cur); k++) cur = hop.get(cur)!;
      const text = byTitle.get(cur);
      if (text) out.set(t, { title: cur, text });
    }
    await sleep(400);
  }
  return out;
}

const TEAMS: Record<string, string> = {
  'Chennai Super Kings': 'CSK', 'Delhi Capitals': 'DC', 'Gujarat Titans': 'GT', 'Kolkata Knight Riders': 'KKR', 'Lucknow Super Giants': 'LSG',
  'Mumbai Indians': 'MI', 'Punjab Kings': 'PBKS', 'Rajasthan Royals': 'RR', 'Royal Challengers Bengaluru': 'RCB', 'Sunrisers Hyderabad': 'SRH',
};
const COUNTRY: Record<string, string> = { ENG: 'England', AUS: 'Australia', SA: 'South Africa', NZ: 'New Zealand', WIN: 'West Indies', AFG: 'Afghanistan', SL: 'Sri Lanka', BAN: 'Bangladesh', IRE: 'Ireland', ZIM: 'Zimbabwe', USA: 'United States', NED: 'Netherlands', NEP: 'Nepal' };

const strip = (s: string) => s
  .replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '')
  .replace(/\{\{(?:efn|refn|sfn|cn|citation needed)[^{}]*(?:\{\{[^{}]*\}\}[^{}]*)*\}\}/gi, '')
  .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\{\{(?:nowrap|small)\|([^{}]*)\}\}/gi, '$1')
  .replace(/\{\{[^{}]*\}\}/g, '').replace(/<br\s*\/?>/gi, ' / ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/'''?/g, '').replace(/\s+/g, ' ').trim();
const num = (s?: string) => { const m = strip(s ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };

function infobox(text: string): Record<string, string> {
  const at = text.search(/\{\{\s*Infobox (?:cricketer|cricket biography|sportsperson|person)/i);
  if (at < 0) return {};
  let depth = 0, end = at;
  for (let i = at; i < text.length - 1; i++) {
    const two = text.slice(i, i + 2);
    if (two === '{{') { depth++; i++; } else if (two === '}}') { depth--; i++; if (depth === 0) { end = i + 1; break; } }
  }
  const body = text.slice(at + 2, end - 2).replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '');
  const parts: string[] = []; let d = 0, l = 0, cur = '';
  for (let i = 0; i < body.length; i++) {
    const two = body.slice(i, i + 2);
    if (two === '{{') { d++; cur += two; i++; continue; } if (two === '}}') { d--; cur += two; i++; continue; }
    if (two === '[[') { l++; cur += two; i++; continue; } if (two === ']]') { l--; cur += two; i++; continue; }
    if (body[i] === '|' && d === 0 && l === 0) { parts.push(cur); cur = ''; } else cur += body[i];
  }
  parts.push(cur);
  const out: Record<string, string> = {};
  for (const p of parts.slice(1)) { const e = p.indexOf('='); if (e > 0) out[p.slice(0, e).trim().toLowerCase().replace(/\s+/g, '_')] = p.slice(e + 1).trim(); }
  return out;
}

type Role = 'WK' | 'BAT' | 'AR' | 'BOWL';
function roleFrom(box: Record<string, string>): Role | null {
  const r = strip(box.role ?? '').toLowerCase();
  if (/wicket|keeper/.test(r)) return 'WK';
  if (/all[- ]?round/.test(r)) return 'AR';
  if (/bowl/.test(r)) return 'BOWL';
  if (/bat/.test(r)) return 'BAT';
  return null;
}

/** Roles for players whose infobox leaves the field blank, or where the fantasy role differs from the encyclopaedic one. */
const ROLE_FIX: Record<string, Role> = existsSync(join(root, 'scripts/role-overrides.json'))
  ? JSON.parse(readFileSync(join(root, 'scripts/role-overrides.json'), 'utf8')) : {};

const base = await pages(['2027 Indian Premier League', 'List of 2027 Indian Premier League personnel changes', '2026 Indian Premier League', ...Object.keys(TEAMS).map((t) => `2026 ${t} season`)]);
const main = base.get('2027 Indian Premier League')!.text;
const changes = base.get('List of 2027 Indian Premier League personnel changes')!.text;

// ---- squads
type Row = { name: string; link: string; team: string; country: string };
const rows: Row[] = [];
const sq = main.slice(main.indexOf('== Squads =='), main.indexOf('== Venues =='));
for (const block of sq.split(/\{\|/).slice(1)) {
  const heads = [...block.matchAll(/^!style=[^\n]*\[\[([^|\]]+)\|/gm)].map((m) => TEAMS[m[1].trim()]).filter(Boolean);
  const cells = block.split(/^\|\s*valign=top\s*\|/m).slice(1);
  cells.forEach((cell, i) => {
    for (const m of cell.matchAll(/^\*\s*(.+)$/gm)) {
      const line = m[1]; const l = line.match(/\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/);
      const flag = line.match(/\{\{cricon\|([A-Z]+)/)?.[1];
      const link = l ? l[1].trim() : strip(line);
      rows.push({ link, name: (l?.[2] ?? link).replace(/\s*\(.*?\)\s*$/, '').trim(), team: heads[i], country: flag ? (COUNTRY[flag] ?? flag) : 'India' });
    }
  });
}

// ---- prices (crore). Retention tables give crore ("c") or lakh ("l"); the auction tables give lakh.
const key = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/mohd\.?/g, 'mohammed').replace(/mohammad/g, 'mohammed').replace(/[^a-z]/g, '');
const price = new Map<string, { crore: number; how: 'retained' | 'auction'; team: string }>();
const nameOf = (row: string) => { const s = row.match(/\{\{sortname\|([^|}]*)\|([^|}]*)/i); if (s) return `${s[1]} ${s[2]}`.trim(); const l = row.match(/\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/); return l ? (l[2] ?? l[1]) : ''; };
const ret = changes.slice(changes.indexOf('=== Retained players ==='), changes.indexOf('== Auction =='));
let team = '';
for (const chunk of ret.split(/^\|-/m)) {
  const row = chunk; const p = row.match(/INRConvert\|([\d.]+)\|(c|l)/); const n = nameOf(row.replace(/\[\[(?:Chennai|Delhi|Gujarat|Kolkata|Lucknow|Mumbai|Punjab|Rajasthan|Royal|Sunrisers)[^\]]*\]\]/g, ''));
  if (p && n && team) price.set(key(n), { crore: p[2] === 'c' ? Number(p[1]) : Number(p[1]) / 100, how: 'retained', team });
  const cap = chunk.match(/\|\+[^\n]*\[\[([^|\]]+)\|/); if (cap && TEAMS[cap[1].trim()]) team = TEAMS[cap[1].trim()];
}
const sold = changes.slice(changes.indexOf('=== Sold players ==='), changes.indexOf('== Support staff changes =='));
for (const row of sold.split(/^\|-/m)) {
  const n = nameOf(row); if (!n) continue;
  const cells = row.split(/\|\|/).map((c) => c.trim());
  const ti = cells.findIndex((c, i) => i >= 2 && Object.keys(TEAMS).some((t) => c.startsWith(`[[${t}`)));
  if (ti < 0) continue;
  const amount = num(cells[ti + 1]); const t = TEAMS[Object.keys(TEAMS).find((x) => cells[ti].startsWith(`[[${x}`))!];
  if (amount) price.set(key(n), { crore: amount / 100, how: 'auction', team: t });
}

// ---- 2026 season: the leading run-scorers and wicket-takers each team page lists
const last = new Map<string, { runs?: number; wickets?: number }>();
for (const [title, pg] of base) {
  if (!/^2026/.test(title)) continue;
  for (const [caption, field] of [['Most runs', 'runs'], ['Most wickets', 'wickets']] as const) {
    const at = pg.text.indexOf(`|+ ${caption}`); if (at < 0) continue;
    let value: number | null = null;
    for (const line of pg.text.slice(at, pg.text.indexOf('|}', at)).split('\n')) {
      const v = line.match(/^!\s*scope=\"?row[^|]*\|\s*(\d+)/); if (v) value = Number(v[1]);
      const n = line.match(/^\|\s*(?:align=\S+\s*\|\s*)?\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/); if (n && value != null) { const k = key(n[2] ?? n[1]); if (!last.get(k)?.[field]) last.set(k, { ...last.get(k), [field]: value }); }
    }
  }
}
console.log('2026 leaders found for', last.size, 'players');

// ---- one row per player (a squad table can list a traded player twice; the personnel page decides)
const seen = new Map<string, Row>();
for (const r of rows) {
  const k = key(r.name); const other = seen.get(k);
  if (!other) seen.set(k, r); else { const t = price.get(k)?.team; if (t && r.team === t) seen.set(k, r); console.log('duplicate squad entry:', r.name, other.team, r.team, '->', seen.get(k)!.team); }
}
const list = [...seen.values()];
console.log('players', list.length, 'priced', list.filter((r) => price.has(key(r.name))).length);

// ---- player pages
const bio = await pages(list.map((r) => r.link));
// A bare name can land on a disambiguation page: retry as "(cricketer)", and only accept a player of the right country and era.
const lost = list.filter((r) => { const pg = bio.get(r.link); return !pg || !Object.keys(infobox(pg.text)).length; });
const retry = await pages(lost.flatMap((r) => [`${r.name} (cricketer)`, `${r.name} (Indian cricketer)`]));
for (const r of lost) {
  bio.delete(r.link);
  for (const t of [`${r.name} (cricketer)`, `${r.name} (Indian cricketer)`]) {
    const pg = retry.get(t); if (!pg) continue; const b = infobox(pg.text);
    const year = Number((b.birth_date ?? '').match(/(19[89]\d|20[01]\d)/)?.[1] ?? 0);
    if (year >= 1985 && new RegExp(r.country, 'i').test(`${b.country ?? ''} ${b.birth_place ?? ''}`)) { bio.set(r.link, pg); console.log('resolved', r.name, '->', pg.title); break; }
  }
}
const fmt = (s: string): string => { const t = strip(s).toUpperCase(); if (/T20I|INTERNATIONAL/.test(t) && /20/.test(t)) return 'T20I'; if (/T20|TWENTY/.test(t)) return 'T20'; if (/ODI|ONE DAY INT/.test(t)) return 'ODI'; if (/TEST/.test(t)) return 'Test'; if (/FC|FIRST/.test(t)) return 'FC'; if (/LA|LIST/.test(t)) return 'LA'; return t; };

const players: any[] = [];
for (const r of list) {
  const page = bio.get(r.link); const box = page ? infobox(page.text) : {};
  const career: any[] = [];
  for (let i = 1; i <= 6; i++) {
    if (!box[`column${i}`] || !num(box[`matches${i}`])) continue;
    const hf = strip(box[`100s/50s${i}`] ?? box[`100s_50s${i}`] ?? '').match(/(\d+|[–-])\s*\/\s*(\d+|[–-])/);
    const cs = strip(box[`catches/stumpings${i}`] ?? box[`catches_stumpings${i}`] ?? '').match(/(\d+|[–-])\s*\/\s*(\d+|[–-])/);
    const n0 = (x?: string) => (x && /\d/.test(x) ? Number(x) : 0);
    career.push({ format: fmt(box[`column${i}`]), matches: num(box[`matches${i}`]), runs: num(box[`runs${i}`]), batAvg: num(box[`bat_avg${i}`]), hundreds: n0(hf?.[1]), fifties: n0(hf?.[2]), top: strip(box[`top_score${i}`] ?? '') || null,
      balls: num(box[`deliveries${i}`]), wickets: num(box[`wickets${i}`]), bowlAvg: num(box[`bowl_avg${i}`]), best: strip(box[`best_bowling${i}`] ?? '') || null, catches: n0(cs?.[1]), stumpings: n0(cs?.[2]) });
  }
  const dob = (box.birth_date ?? '').match(/\|\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})/);
  const p = price.get(key(r.name));
  const slug = r.name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const role = ROLE_FIX[r.name] ?? roleFrom(box);
  const rec: any = { id: slug, name: r.name, team: r.team, role, country: r.country, overseas: r.country !== 'India',
    batting: strip(box.batting ?? '').replace(/-handed$/i, '-hand') || null, bowling: strip(box.bowling ?? '') || null,
    born: dob ? `${dob[1]}-${dob[2].padStart(2, '0')}-${dob[3].padStart(2, '0')}` : null,
    priceCrore: p?.crore ?? null, priceHow: p?.how ?? null, season2026: last.get(key(r.name)) ?? null, career,
    careerAsOf: strip(box.date ?? '') || null, wiki: page ? `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}` : null };
  players.push(rec);
}

const save = () => writeFileSync(join(root, 'server/data/players.json'), JSON.stringify({ season: 'IPL 2027', source: 'Wikipedia (CC BY-SA 4.0)', fetchedAt: new Date().toISOString().slice(0, 10), players: players.toSorted((a, b) => a.name.localeCompare(b.name)) }, null, 1));
save();
console.log({ total: players.length, noRole: players.filter((p) => !p.role).map((p) => p.name), noCareer: players.filter((p) => !p.career.length).length, noPrice: players.filter((p) => !p.priceCrore).map((p) => p.name) });

const by: any = {}; for (const p of players) { by[p.team] ??= { n: 0, os: 0 }; by[p.team].n++; if (p.overseas) by[p.team].os++; } console.log(by);
