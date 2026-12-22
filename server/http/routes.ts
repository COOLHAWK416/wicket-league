import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z, type ZodType } from 'zod';
import { all, get, run } from '../db/index.ts';
import { config, secure } from '../config.ts';
import { AppError, bad, J, missing, nope, token } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';
import { ROLES, SLOTS, type LeagueSettings } from '../../shared/types.ts';
import { BRAND, type Brand } from '../../shared/brand.ts';
import { DEFAULTS } from '../../shared/rules.ts';
import { money } from '../../shared/money.ts';
import * as auth from '../modules/auth.ts';
import * as L from '../modules/leagues.ts';
import * as A from '../modules/auction.ts';
import * as M from '../modules/market.ts';
import * as V from './views.ts';
import { control, stopPractice } from '../modules/practice.ts';
import { feed, nudge } from '../modules/feed.ts';
import { dataset, playerById, players } from '../modules/players.ts';
import { activity, listNotifications, record } from '../modules/notify.ts';
import { matchRow, REAL, seasonMatches, brief } from '../modules/seasons.ts';
import { setLineup } from '../modules/scoring.ts';

export const COOKIE = secure ? '__Host-wl' : 'wl_session';
type Me = auth.UserRow & { session: string };
const body = <T>(s: ZodType<T>, r: FastifyRequest): T => { const p = s.safeParse(r.body ?? {}); if (!p.success) { const i = p.error.issues[0]; throw new AppError(422, i.path.length && !/[A-Z].*\./.test(i.message) ? `${i.path.join('.')}: ${i.message}` : i.message, 'invalid'); } return p.data; };
export const who = (r: FastifyRequest) => auth.sessionUser((r as any).cookies?.[COOKIE]);
const me = (r: FastifyRequest): Me => { const u = who(r); if (!u) throw new AppError(401, 'Log in to continue.', 'signed_out'); return u; };
const signIn = (res: FastifyReply, r: FastifyRequest, u: auth.UserRow) => { (res as any).setCookie(COOKIE, auth.openSession(u.id, r.headers['user-agent']), { path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: 30 * 86400 }); return { user: auth.publicUser(u) }; };
const P = <K extends string>(r: FastifyRequest, k: K) => (r.params as Record<K, string>)[k]; const Q = (r: FastifyRequest) => r.query as Record<string, string | undefined>;
const strict = (max: number, timeWindow = '1 minute') => ({ config: { rateLimit: { max, timeWindow } } });

const password = z.string().min(8, 'Use at least 8 characters for your password.').max(200); const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.'));
const username = z.string().trim().regex(/^[A-Za-z0-9_]{3,18}$/, 'Usernames are 3 to 18 letters, numbers or underscores.'); const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const crest = z.object({ shape: z.enum(['shield', 'round', 'hex', 'pennant']), a: hex, b: hex, mark: z.string().max(12) }); const pid = z.string().max(80).refine((x) => playerById.has(x), 'Unknown player.');
const avatar = z.union([z.object({ kind: z.literal('mark'), mark: z.string().max(12), color: hex }), z.object({ kind: z.literal('image'), data: z.string().max(180_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Use a PNG, JPEG or WebP image.') })]);
const int = (a: number, b: number) => z.number().int().min(a).max(b); const num = (a: number, b: number) => z.number().min(a).max(b); const range = z.object({ min: int(0, 20), max: int(0, 25) }).partial();
const scoring = z.object({ name: z.string().max(40), ...Object.fromEntries(['appear', 'run', 'four', 'six', 'r30', 'r50', 'r100', 'duck', 'wicket', 'lbwBowled', 'w3', 'w4', 'w5', 'maiden', 'dot', 'catch', 'catch3', 'stumping', 'runOutDirect', 'runOutAssist'].map((k) => [k, num(-50, 100)])), srMinBalls: int(1, 60), econMinOvers: int(1, 4), sr: z.array(z.object({ atLeast: num(0, 600), points: num(-50, 50) })).max(6), srLow: z.array(z.object({ below: num(0, 600), points: num(-50, 50) })).max(6), econ: z.array(z.object({ atMost: num(0, 36), points: num(-50, 50) })).max(6), econHigh: z.array(z.object({ above: num(0, 36), points: num(-50, 50) })).max(6) }).partial();
const settings = z.object({ managers: int(2, 16), lineup: z.object(Object.fromEntries(SLOTS.map((k) => [k, int(0, 8)]))).partial(), bench: int(0, 12), currency: z.enum(['inr', 'credits']), purse: int(20, 1_000_000), minBid: int(1, 10_000), increment: int(0, 10_000), maxPerFranchise: int(1, 25), maxOverseas: int(0, 25), maxOverseasXI: int(0, 11), roleLimits: z.object(Object.fromEntries(ROLES.map((k) => [k, range]))).partial(), scoring, captainX: num(1, 5), viceX: num(1, 5), impactPlayers: z.enum(['full', 'half', 'none']), autoSubs: z.boolean(), format: z.enum(['h2h', 'points', 'custom']), table: z.object({ win: num(0, 10), tie: num(0, 10), topHalf: num(0, 10), topScore: num(0, 10) }).partial(), periodMode: z.enum(['week', 'round', 'matchday']), matchesPerRound: int(1, 20),
  auction: z.object({ nomination: z.enum(['auto', 'manual']), order: z.enum(['marquee', 'sets', 'random']), bidSeconds: int(3, 120), resetSeconds: int(0, 60), nominateSeconds: int(5, 300), revealSeconds: int(1, 15), reauctionRounds: int(0, 5), valuation: z.enum(['projection', 'record', 'market']) }).partial(), trades: z.object({ enabled: z.boolean(), review: z.enum(['none', 'commissioner', 'vote']), expiryHours: int(1, 336), deadlinePeriod: int(0, 80) }).partial(), waivers: z.object({ type: z.enum(['faab', 'priority', 'free']), budget: int(0, 100_000), hours: int(0, 168), addsPerPeriod: int(0, 50) }).partial(), playoffs: z.object({ teams: z.union([z.literal(0), z.literal(2), z.literal(4), z.literal(8)]) }) }).partial();
const leagueName = z.string().trim().min(3, 'League names need at least 3 characters.').max(40); const teamName = z.string().trim().min(2).max(32);

export const brand = (): Brand => ({ ...BRAND, ...JSON.parse(get<{ value: string }>("SELECT value FROM app_config WHERE key = 'brand'")?.value ?? '{}') });

export function routes(app: FastifyInstance) {
  app.get('/api/health', () => ({ ok: true, at: Date.now() }));
  app.get('/api/config', () => ({ brand: brand(), google: !!config.google, passwords: config.passwords.inBrowser ? 'browser' : 'server', dataset, feed: { ...feed }, defaults: DEFAULTS }));
  app.get('/api/players/index', (_r, res) => { res.header('cache-control', 'public, max-age=300'); return { players }; });

  // ---- account
  app.post('/api/auth/register', strict(10), async (r, res) => { const b = body(z.object({ email, password }), r); return signIn(res, r, await auth.register(b.email, b.password)); });
  app.post('/api/auth/login', strict(12), async (r, res) => { const b = body(z.object({ email, password: z.string().max(200) }), r); return signIn(res, r, await auth.login(b.email, b.password)); });
  app.post('/api/auth/logout', (r, res) => { const u = who(r); if (u) auth.closeSession(u.session); (res as any).clearCookie(COOKIE, { path: '/' }); return { ok: true }; });
  app.post('/api/auth/forgot', strict(5), async (r) => { await auth.requestReset(body(z.object({ email }), r).email); return { ok: true, delivered: !!config.mail.resendKey }; });
  app.post('/api/auth/reset/email', strict(8), (r) => ({ email: auth.resetEmail(body(z.object({ token: z.string().max(200) }), r).token) }));
  app.post('/api/auth/reset', strict(8), async (r, res) => { const b = body(z.object({ token: z.string().max(200), password }), r); return signIn(res, r, await auth.finishReset(b.token, b.password)); });
  app.get('/api/auth/google', (r, res) => { if (!config.google) throw missing('Google sign-in is not set up on this server.'); const s = token(); (res as any).setCookie('wl_oauth', s, { path: '/api/auth/google', httpOnly: true, sameSite: 'lax', secure, maxAge: 600 }); const next = Q(r).next; if (next?.startsWith('/') && !next.startsWith('//')) (res as any).setCookie('wl_next', next, { path: '/api/auth/google', httpOnly: true, sameSite: 'lax', secure, maxAge: 600 }); return res.redirect(auth.googleUrl(s)); });
  app.get('/api/auth/google/callback', async (r, res) => { const c = (r as any).cookies; if (!config.google || !Q(r).code || !c.wl_oauth || Q(r).state !== c.wl_oauth) return res.redirect('/login?error=google'); try { const u = await auth.googleLogin(Q(r).code!); signIn(res, r, u); return res.redirect(u.onboarded ? (c.wl_next ?? '/home') : '/welcome'); } catch { return res.redirect('/login?error=google'); } });
  app.get('/api/me', (r) => { const u = who(r); return { user: u ? auth.publicUser(u) : null }; });
  app.patch('/api/me', (r) => {
    const u = me(r); const b = body(z.object({ username, avatar, prefs: z.object({ auction: z.boolean(), trades: z.boolean(), waivers: z.boolean(), matchups: z.boolean(), scoring: z.boolean(), chat: z.boolean() }).partial(), onboarded: z.literal(true) }).partial(), r);
    if (b.username && get('SELECT 1 FROM users WHERE username = ? AND id <> ?', b.username, u.id)) throw new AppError(409, 'That username is taken.', 'taken'); if (b.onboarded && !b.username && !u.username) throw bad('Choose a username first.');
    if (b.username) run('UPDATE users SET username = ? WHERE id = ?', b.username, u.id); if (b.avatar) run('UPDATE users SET avatar = ? WHERE id = ?', J(b.avatar), u.id); if (b.prefs) run('UPDATE users SET prefs = ? WHERE id = ?', J({ ...JSON.parse(u.prefs), ...b.prefs }), u.id); if (b.onboarded) run('UPDATE users SET onboarded = 1 WHERE id = ?', u.id); return { user: auth.publicUser(auth.userById(u.id)!) };
  });
  app.post('/api/me/password', strict(6), async (r) => { const b = body(z.object({ current: z.string().max(200).default(''), next: password }), r); await auth.changePassword(me(r), b.current, b.next); return { ok: true }; });
  app.get('/api/me/sessions', (r) => { const u = me(r); return { sessions: auth.listSessions(u.id, u.session) }; });
  app.delete('/api/me/sessions/:sid', (r) => { const u = me(r); run('DELETE FROM sessions WHERE user_id = ? AND substr(token,1,16) = ? AND token <> ?', u.id, P(r, 'sid'), u.session); return { ok: true }; });
  app.get('/api/notifications', (r) => listNotifications(me(r).id, Q(r).before ? Number(Q(r).before) : undefined));
  app.post('/api/notifications/read', (r) => { const u = me(r); const b = body(z.object({ id: z.number().int().optional() }), r); if (b.id) run('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?', Date.now(), b.id, u.id); else run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', Date.now(), u.id); return { ok: true }; });

  // ---- leagues
  const named = (u: Me) => { if (!u.username) throw bad('Choose a username first.', 'no_username'); return u.username; };
  app.get('/api/leagues', (r) => { const u = me(r); return { leagues: all<L.LeagueRow>('SELECT l.* FROM leagues l JOIN teams t ON t.league_id = l.id WHERE t.user_id = ? ORDER BY l.created_at DESC', u.id).map((l) => V.leagueCard(l, u.id)) }; });
  app.get('/api/leagues/public', (r) => { const u = me(r); return { leagues: all<L.LeagueRow>("SELECT * FROM leagues WHERE privacy = 'public' AND status = 'forming' AND id NOT IN (SELECT league_id FROM teams WHERE user_id = ?) ORDER BY created_at DESC LIMIT 40", u.id).map((l) => V.leagueCard(l, u.id)).filter((l) => l.joined < l.managers) }; });
  app.post('/api/leagues', strict(20), (r) => { const u = me(r); const b = body(z.object({ name: leagueName, privacy: z.enum(['private', 'public']), season: z.enum(['real', 'practice']), settings: settings.default({}), teamName: teamName.optional(), crest: crest.optional() }), r); return { id: L.createLeague(u.id, named(u), b) }; });
  app.get('/api/invite/:code', strict(40), (r) => { const l = get<L.LeagueRow>('SELECT * FROM leagues WHERE code = ?', P(r, 'code').toUpperCase()); if (!l) throw missing('That invite code does not match a league.'); const s = L.settingsOf(l); const ts = L.teamsOf(l.id); return { id: l.id, name: l.name, crest: JSON.parse(l.crest), status: l.status, joined: ts.filter((t) => t.user_id).length, managers: s.managers, format: s.format, purse: s.purse, host: auth.userById(l.commissioner)?.username, practice: l.season_id !== REAL }; });
  app.post('/api/invite/:code', strict(20), (r) => { const u = me(r); const l = get<L.LeagueRow>('SELECT * FROM leagues WHERE code = ?', P(r, 'code').toUpperCase()); if (!l) throw missing('That invite code does not match a league.'); return { id: L.join(l.id, u.id, named(u)) }; });
  app.post('/api/leagues/:id/join', (r) => { const u = me(r); const l = L.leagueRow(P(r, 'id')); if (l.privacy !== 'public') throw nope('This league is private. Ask for the invite link.'); return { id: L.join(l.id, u.id, named(u)) }; });
  app.get('/api/leagues/:id', (r) => V.leagueFull(P(r, 'id'), me(r)));
  app.patch('/api/leagues/:id', (r) => { L.commish(P(r, 'id'), me(r).id); const b = body(z.object({ name: leagueName, privacy: z.enum(['private', 'public']), crest, settings, auctionAt: z.number().nullable() }).partial(), r); L.updateLeague(P(r, 'id'), b); if (b.auctionAt !== undefined) { run('UPDATE auctions SET scheduled_at = ? WHERE league_id = ?', b.auctionAt, P(r, 'id')); publish(`league:${P(r, 'id')}`, 'changed', { what: 'league' }); } A.room(P(r, 'id')).settings(); return { ok: true }; });
  app.delete('/api/leagues/:id', (r) => { const { league } = L.commish(P(r, 'id'), me(r).id); stopPractice(league.season_id); A.dropRoom(league.id); L.deleteLeague(league.id); return { ok: true }; });
  app.post('/api/leagues/:id/bots', (r) => { L.commish(P(r, 'id'), me(r).id); L.fillBots(P(r, 'id')); return { ok: true }; });
  app.delete('/api/leagues/:id/teams/:tid', (r) => { L.leave(P(r, 'id'), P(r, 'tid'), me(r).id); return { ok: true }; });
  app.patch('/api/leagues/:id/team', (r) => { const { team } = L.member(P(r, 'id'), me(r).id); const b = body(z.object({ name: teamName, crest }).partial(), r); if (b.name) run('UPDATE teams SET name = ? WHERE id = ?', b.name, team.id); if (b.crest) run('UPDATE teams SET crest = ? WHERE id = ?', J(b.crest), team.id); publish(`league:${team.league_id}`, 'changed', { what: 'teams' }); return { ok: true }; });
  app.get('/api/leagues/:id/schedule', (r) => { const { league } = L.access(P(r, 'id'), me(r).id); return { periods: L.periodsOf(league.id).map(V.periodView), matchups: V.matchups(league.id) }; });
  app.get('/api/leagues/:id/activity', (r) => { const { league } = L.access(P(r, 'id'), me(r).id); return { items: activity(league.id, Q(r).types?.split(','), 100) }; });
  app.get('/api/leagues/:id/leaders', (r) => { const { league, settings: s } = L.access(P(r, 'id'), me(r).id); return { leaders: V.leaders(league, s).slice(0, 60) }; });
  app.get('/api/leagues/:id/matchups/:mid', (r) => { const u = me(r); const { league, settings: s } = L.access(P(r, 'id'), u.id); const m = get<L.MatchupRow>('SELECT * FROM matchups WHERE id = ? AND league_id = ?', P(r, 'mid'), league.id); if (!m) throw missing(); const p = L.periodsOf(league.id).find((x) => x.id === m.period_id)!; return { matchup: V.matchupView(m), period: V.periodView(p), captainX: s.captainX, sides: [m.home, m.away].map((id) => (id ? V.teamDetail(league.id, id, u, p.id) : null)) }; });
  app.get('/api/leagues/:id/teams/:tid', (r) => { const u = me(r); if (!L.teamsOf(P(r, 'id')).some((t) => t.id === P(r, 'tid'))) throw missing(); return V.teamDetail(P(r, 'id'), P(r, 'tid'), u, Q(r).period); });
  app.put('/api/leagues/:id/lineup', (r) => { const { team, settings: s, league } = L.member(P(r, 'id'), me(r).id); const b = body(z.object({ periodId: z.string(), lineup: z.object({ starters: z.array(z.object({ slot: z.enum(SLOTS as [string, ...string[]]), id: pid.nullable() })).max(30), bench: z.array(pid).max(30), captain: pid.nullable(), vice: pid.nullable() }) }), r); if (league.status !== 'active') throw bad('Lineups open when the auction is finished.'); const p = L.periodsOf(league.id).find((x) => x.id === b.periodId); if (!p) throw missing(); setLineup(team, p, s, b.lineup as any); return { ok: true }; });

  // ---- chat
  app.get('/api/leagues/:id/chat', (r) => { const { league } = L.member(P(r, 'id'), me(r).id); return { messages: all<any>('SELECT c.*, u.username, u.avatar FROM chat c JOIN users u ON u.id = c.user_id WHERE league_id = ? ORDER BY c.id DESC LIMIT 80', league.id).map((c) => ({ id: c.id, userId: c.user_id, name: c.username, avatar: JSON.parse(c.avatar), text: c.text, at: c.at })).reverse() }; });
  app.post('/api/leagues/:id/chat', strict(40), (r) => { const u = me(r); const { league } = L.member(P(r, 'id'), u.id); const { text } = body(z.object({ text: z.string().trim().min(1).max(400) }), r); const at = Date.now(); const x = run('INSERT INTO chat (league_id,user_id,text,at) VALUES (?,?,?,?)', league.id, u.id, text, at); publish(`league:${league.id}`, 'chat', { id: Number(x.lastInsertRowid), userId: u.id, name: u.username, avatar: JSON.parse(u.avatar), text, at }); return { ok: true }; });

  // ---- auction
  const seat = (r: FastifyRequest) => { const x = L.member(P(r, 'id'), me(r).id); return { ...x, room: A.room(x.league.id) }; }; const boss = (r: FastifyRequest) => { L.commish(P(r, 'id'), me(r).id); return A.room(P(r, 'id')); };
  app.get('/api/leagues/:id/auction', (r) => { const u = me(r); const { league, team, settings: s } = L.access(P(r, 'id'), u.id); const room = A.room(league.id); const prefs = team ? room.prefs(team.id) : A.AUTO_DEFAULT; return { state: room.view(), pool: room.st.status === 'lobby' ? players.length : room.st.queue.length, values: Object.fromEntries(room.values), queue: s.auction.nomination === 'manual' ? room.st.queue : [], recent: all<any>("SELECT * FROM lots WHERE league_id = ? AND status <> 'open' ORDER BY seq DESC LIMIT 14", league.id).map((l) => ({ id: l.id, playerId: l.player_id, status: l.status, teamId: l.team_id, price: l.price, value: l.value })), auto: { prefs, players: team ? all<any>('SELECT player_id, max, starred FROM autobids WHERE team_id = ?', team.id).map((x) => ({ id: x.player_id, max: x.max, starred: !!x.starred })) : [] } }; });
  app.post('/api/leagues/:id/auction/bid', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, (r) => { const { room, team } = seat(r); const b = body(z.object({ lotId: z.string(), amount: z.number() }), r); room.bid(team.id, b.lotId, b.amount); return { ok: true }; });
  app.post('/api/leagues/:id/auction/nominate', (r) => { const { room, team } = seat(r); const b = body(z.object({ playerId: pid, bid: z.number().int() }), r); room.nominate(team.id, b.playerId, b.bid); return { ok: true }; });
  app.post('/api/leagues/:id/auction/control', (r) => { const room = boss(r); const { action } = body(z.object({ action: z.enum(['start', 'pause', 'resume', 'skip', 'finish']) }), r); if (action === 'finish') room.autocomplete(); else room[action](); return { ok: true }; });
  app.put('/api/leagues/:id/auction/auto', (r) => { const { room, team, settings: s } = seat(r); const b = body(z.object({ prefs: z.object({ enabled: z.boolean(), maxSpend: int(0, 1_000_000).nullable(), starred: z.boolean(), starredPct: int(10, 300), autopilot: z.boolean() }).partial().optional(), player: z.object({ id: pid, max: int(1, 1_000_000).nullable().optional(), starred: z.boolean().optional() }).optional() }), r); if (b.prefs) run('INSERT INTO autobid_prefs VALUES (?,?) ON CONFLICT DO UPDATE SET data = excluded.data', team.id, J({ ...room.prefs(team.id), ...b.prefs })); if (b.player) { if (b.player.max && b.player.max > s.purse) throw bad(`A limit cannot be more than the purse of ${money(s.purse, s)}.`); const old = get<any>('SELECT * FROM autobids WHERE team_id = ? AND player_id = ?', team.id, b.player.id); const max = b.player.max !== undefined ? b.player.max : (old?.max ?? null), star = b.player.starred ?? !!old?.starred; if (!max && !star) run('DELETE FROM autobids WHERE team_id = ? AND player_id = ?', team.id, b.player.id); else run('INSERT INTO autobids VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET max = excluded.max, starred = excluded.starred, at = excluded.at', team.id, b.player.id, max, star, Date.now()); } room.plan(); return { ok: true }; });
  app.get('/api/leagues/:id/auction/results', (r) => { const { league } = L.access(P(r, 'id'), me(r).id); return A.results(league.id); });
  app.get('/api/leagues/:id/auction/lots/:lot', (r) => { const { league } = L.access(P(r, 'id'), me(r).id); if (!get('SELECT 1 FROM lots WHERE id = ? AND league_id = ?', P(r, 'lot'), league.id)) throw missing(); return { bids: A.lotBids(P(r, 'lot')) }; });

  // ---- trades, waivers
  app.get('/api/leagues/:id/moves', (r) => { const u = me(r); const { league, team } = L.access(P(r, 'id'), u.id); return { trades: M.listTrades(league.id).filter((t) => !['pending', 'rejected', 'withdrawn', 'expired', 'cancelled'].includes(t.status) || (team && [t.from, t.to].includes(team.id))), claims: team ? M.myClaims(team.id) : [], history: activity(league.id, ['add', 'drop', 'trade'], 60), rosters: Object.fromEntries(L.teamsOf(league.id).map((t) => [t.id, L.rosterRows(t.id).map((x) => x.player_id)])) }; });
  app.post('/api/leagues/:id/trades', strict(20), (r) => { const { league, team } = L.member(P(r, 'id'), me(r).id); const b = body(z.object({ to: z.string(), give: z.array(pid).max(8), get: z.array(pid).max(8), note: z.string().trim().max(240).optional() }), r); return { id: M.propose(league, team, b) }; });
  app.post('/api/leagues/:id/trades/:tid', (r) => { const u = me(r); const { league, team } = L.member(P(r, 'id'), u.id); M.tradeAction(league, u.id, team, P(r, 'tid'), body(z.object({ action: z.enum(['accept', 'reject', 'cancel', 'approve', 'veto', 'vote_yes', 'vote_no']) }), r).action); return { ok: true }; });
  app.post('/api/leagues/:id/pickup', (r) => { const { league, team } = L.member(P(r, 'id'), me(r).id); return { result: M.pickup(league, team, body(z.object({ add: pid, drop: pid.nullable().default(null), bid: int(0, 100_000).default(0) }), r)) }; });
  app.post('/api/leagues/:id/drop', (r) => { const { league, team } = L.member(P(r, 'id'), me(r).id); M.drop(league, team, body(z.object({ player: pid }), r).player); return { ok: true }; });
  app.delete('/api/leagues/:id/claims/:cid', (r) => { const { team } = L.member(P(r, 'id'), me(r).id); M.cancelClaim(team, P(r, 'cid')); return { ok: true }; });

  // ---- players and matches
  const ctx = (r: FastifyRequest): { l: L.LeagueRow | null; s: LeagueSettings } => { const u = me(r); const id = Q(r).league; if (!id) return { l: null, s: DEFAULTS }; const a = L.access(id, u.id); return { l: a.league, s: a.settings }; };
  app.get('/api/players', (r) => { const { l, s } = ctx(r); return { rows: V.playerList(l, s) }; });
  app.get('/api/players/:pid', (r) => { const { l, s } = ctx(r); if (!playerById.has(P(r, 'pid'))) throw missing('That player is not in this season’s squads.'); return V.playerDetail(P(r, 'pid'), l, s); });
  app.get('/api/matches', (r) => { const { l } = ctx(r); return { matches: seasonMatches(l?.season_id ?? REAL).map(brief) }; });
  app.get('/api/matches/:mid', (r) => { const { l, s } = ctx(r); const m = matchRow(P(r, 'mid')); if (!m || (m.season_id !== REAL && m.season_id !== l?.season_id)) throw missing('That match does not exist.'); return V.matchView(m.id, l, s); });

  // ---- practice season
  app.post('/api/leagues/:id/practice', (r) => { L.commish(P(r, 'id'), me(r).id); const b = body(z.object({ action: z.enum(['play', 'auto', 'pause', 'finish_match', 'finish_round']), ballMs: int(150, 20_000).optional() }), r); control(P(r, 'id'), b.action, b.ballMs); return { ok: true }; });

  // ---- admin and provider webhook
  app.put('/api/admin/brand', (r) => { const u = me(r); if (!u.is_admin) throw nope(); const b = body(z.object({ name: z.string().trim().min(2).max(30), short: z.string().trim().min(1).max(3), headline: z.string().trim().min(3).max(60), subtitle: z.string().trim().max(90), support: z.string().trim().max(120), lime: hex, gold: hex }).partial(), r); const next = { ...brand(), ...b }; run("INSERT INTO app_config VALUES ('brand', ?) ON CONFLICT DO UPDATE SET value = excluded.value", J(next)); publish('ticker', 'brand', next); return { brand: next }; });
  app.get('/api/admin/feed', (r) => { if (!me(r).is_admin) throw nope(); return { feed: { ...feed }, rejected: all<any>("SELECT e.id, e.match_id, e.event_key, e.error, e.received_at FROM raw_events e WHERE state = 'rejected' ORDER BY id DESC LIMIT 30"), corrections: get<{ n: number }>('SELECT count(*) n FROM corrections')!.n, events: get<{ n: number }>('SELECT count(*) n FROM raw_events')!.n }; });
  app.post('/api/webhooks/cricket', strict(120), (r) => { const key = config.cricket.webhookSecret; if (!key) throw missing(); const sig = Buffer.from(String(r.headers['x-signature'] ?? ''), 'hex'); const want = createHmac('sha256', key).update(J(r.body ?? {})).digest(); if (sig.length !== want.length || !timingSafeEqual(sig, want)) throw nope('Bad signature.'); return { ok: nudge(String((r.body as any)?.match_id ?? '')) }; });
  void record;
}
