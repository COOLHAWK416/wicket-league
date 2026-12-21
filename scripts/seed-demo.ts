/**
 * Fills a separate database (storage/demo) with a league halfway through a
 * practice season, so every screen has something to show. It never touches the
 * real database. Run: npm run seed:demo, then npm run demo (port 4101).
 *
 * Log in as demo@wicket.test. The password for every demo account is below.
 */
import { existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEMO_PASSWORD = 'practice-ground-11';
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'storage', 'demo');
if (!process.argv.includes('--storage=demo')) { console.error('Run this with: npm run seed:demo'); process.exit(1); }
if (existsSync(join(dir, 'wicket.db'))) { if (!process.argv.includes('--reset')) { console.error('The demo database already exists. Add --reset to rebuild it: npm run seed:demo -- --reset'); process.exit(1); } rmSync(dir, { recursive: true }); }

const { buildApp } = await import('../server/app.ts'); const { COOKIE } = await import('../server/http/routes.ts'); const { get, sql } = await import('../server/db/index.ts');
const app = await buildApp();
async function person(name: string, avatar: object) {
  let cookie = ''; const call = async (method: string, url: string, body?: unknown) => { const r = await app.inject({ method: method as any, url: `/api${url}`, payload: body as any, headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) } }); const c = r.cookies.find((x) => x.name === COOKIE); if (c) cookie = `${COOKIE}=${c.value}`; const d = r.body ? JSON.parse(r.body) : null; if (r.statusCode >= 400) throw new Error(`${method} ${url}: ${d?.error?.message}`); return d; };
  await call('POST', '/auth/register', { email: `${name.toLowerCase()}@wicket.test`, password: DEMO_PASSWORD }); await call('PATCH', '/me', { username: name, onboarded: true, avatar: { kind: 'mark', ...avatar } }); return call;
}
const demo = await person('demo', { mark: 'bat', color: '#B7F34A' }), asha = await person('Asha', { mark: 'crown', color: '#C99BFF' }), rohan = await person('Rohan', { mark: 'bolt', color: '#FF8A5C' });
const code = (id: string) => get<{ code: string }>('SELECT code FROM leagues WHERE id = ?', id)!.code; const crest = (shape: string, a: string, b: string, mark: string) => ({ shape, a, b, mark });

// A league in the middle of its season
const { id } = await demo('POST', '/leagues', { name: 'Sunday Night Cricket', privacy: 'private', season: 'practice', settings: {}, teamName: 'Cover Drive Co', crest: crest('shield', '#B7F34A', '#17301A', 'stumps') });
await asha('POST', `/invite/${code(id)}`); await rohan('POST', `/invite/${code(id)}`); await demo('PATCH', `/leagues/${id}/team`, { name: 'Cover Drive Co', crest: crest('hex', '#5CC8FF', '#0C2A44', 'bat') }); await asha('PATCH', `/leagues/${id}/team`, { name: 'Yorker Street', crest: crest('round', '#C99BFF', '#25123F', 'ball') }); await rohan('PATCH', `/leagues/${id}/team`, { name: 'Third Man Rovers', crest: crest('pennant', '#FF8A5C', '#3D140C', 'wing') });
await demo('POST', `/leagues/${id}/bots`); await demo('POST', `/leagues/${id}/auction/control`, { action: 'finish' });
for (let i = 0; i < 4; i++) await demo('POST', `/leagues/${id}/practice`, { action: 'finish_round' }); for (let i = 0; i < 3; i++) await demo('POST', `/leagues/${id}/practice`, { action: 'finish_match' });
const say = [[asha, 'Who let Rohan have both Mumbai openers'], [rohan, 'Money well spent, ask me again in May'], [demo, 'My bench outscored my starters again'], [asha, 'Captain choice of the year']] as const; for (const [who, text] of say) await who('POST', `/leagues/${id}/chat`, { text });
// An offer waiting for an answer: the first even swap the rules allow
const l = await asha('GET', `/leagues/${id}`); const moves = await asha('GET', `/leagues/${id}/moves`); const me = l.teams.find((t: any) => t.name === 'Cover Drive Co').id, them = l.myTeamId; const values = new Map((await asha('GET', `/players?league=${id}`)).rows.map((r: any) => [r.id, r.value])) as Map<string, number>;
const pairs = (moves.rosters[them] as string[]).flatMap((g) => (moves.rosters[me] as string[]).map((w) => ({ g, w, d: Math.abs(values.get(g)! - values.get(w)!), v: values.get(g)! }))).filter((x) => x.v > 20).sort((a, b) => a.d - b.d); for (const p of pairs.slice(0, 40)) try { await asha('POST', `/leagues/${id}/trades`, { to: me, give: [p.g], get: [p.w], note: 'Straight swap? Suits both of us.' }); break; } catch { /* not legal for both squads, try the next */ }

// A real-season league waiting for its auction
const b = await demo('POST', '/leagues', { name: 'IPL 2027 Office League', privacy: 'public', season: 'real', settings: { managers: 8 }, teamName: 'Desk Dismissals', crest: crest('hex', '#F5C451', '#3A2408', 'crown') }); await asha('POST', `/invite/${code(b.id)}`);
console.log('Demo data is ready. Start it with: npm run demo'); await app.close(); sql.close(); process.exit(0);
