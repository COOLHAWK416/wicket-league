import { scrypt, timingSafeEqual, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { all, get, run, tx } from '../db/index.ts';
import { config } from '../config.ts';
import { AppError, bad, J, newId, sha, token } from '../lib/util.ts';
import { sendMail } from '../lib/mail.ts';

const kdf = promisify(scrypt) as (p: string, s: Buffer, n: number, o: object) => Promise<Buffer>;
/** Stored as s2.<cost>.<salt>.<hash>. Older s1 hashes always used a cost of 32768. */
const cost = (N: number) => ({ N, r: 8, p: 1, maxmem: 80 * 1024 * 1024 });
export async function hashPassword(p: string) { const salt = randomBytes(16), N = config.passwords.cost; return `s2.${N}.${salt.toString('base64url')}.${(await kdf(p, salt, 32, cost(N))).toString('base64url')}`; }
async function checkPassword(p: string, stored: string | null) {
  // Always do the work, so a missing account takes as long as a wrong password.
  const parts = (stored ?? `s2.${config.passwords.cost}.${Buffer.alloc(16).toString('base64url')}.${Buffer.alloc(32).toString('base64url')}`).split('.');
  const [N, salt, want] = parts[0] === 's1' ? [32768, parts[1], parts[2]] : [Number(parts[1]), parts[2], parts[3]];
  const got = await kdf(p, Buffer.from(salt, 'base64url'), 32, cost(N));
  return timingSafeEqual(got, Buffer.from(want, 'base64url')) && !!stored;
}

export const DEFAULT_PREFS = { auction: true, trades: true, waivers: true, matchups: true, scoring: true, chat: false };
export type Prefs = typeof DEFAULT_PREFS;
export interface UserRow { id: string; email: string; username: string | null; password: string | null; avatar: string; onboarded: number; prefs: string; is_admin: number; created_at: number }
export const publicUser = (u: UserRow) => ({ id: u.id, email: u.email, username: u.username, avatar: JSON.parse(u.avatar), onboarded: !!u.onboarded, prefs: { ...DEFAULT_PREFS, ...JSON.parse(u.prefs) } as Prefs, admin: !!u.is_admin, hasPassword: !!u.password });
export const userById = (id: string) => get<UserRow>('SELECT * FROM users WHERE id = ?', id);

export const randomAvatar = (seed: string) => ({ kind: 'mark', mark: ['bat', 'ball', 'stumps', 'gloves', 'helmet', 'cap'][sha(seed).charCodeAt(0) % 6], color: ['#B7F34A', '#F5C451', '#5CC8FF', '#FF8A5C', '#C99BFF', '#4FE0B5'][sha(seed).charCodeAt(1) % 6] });
export function insertUser(email: string, password: string | null, google: string | null) {
  const id = newId(); const first = !get('SELECT 1 FROM users'); const admin = config.admins.includes(email.toLowerCase()) || (first && !config.admins.length);
  run('INSERT INTO users (id,email,password,google_sub,avatar,is_admin,created_at) VALUES (?,?,?,?,?,?,?)', id, email, password, google, J(randomAvatar(email)), admin, Date.now());
  return userById(id)!;
}
export async function register(email: string, password: string) {
  if (get('SELECT 1 FROM users WHERE email = ?', email)) throw new AppError(409, 'An account with that email already exists. Log in instead.', 'email_taken');
  return insertUser(email, await hashPassword(password), null);
}
export async function login(email: string, password: string) {
  const u = get<UserRow>('SELECT * FROM users WHERE email = ?', email);
  if (!(await checkPassword(password, u?.password ?? null))) throw new AppError(401, 'That email and password do not match.', 'bad_login');
  return u!;
}

const LIFE = 30 * 864e5;
export function openSession(userId: string, agent?: string) { const t = token(); const now = Date.now(); run('INSERT INTO sessions VALUES (?,?,?,?,?,?)', sha(t), userId, (agent ?? '').slice(0, 200), now, now, now + LIFE); return t; }
export function sessionUser(t?: string): (UserRow & { session: string }) | null {
  if (!t) return null; const h = sha(t); const now = Date.now();
  const s = get<{ user_id: string; expires_at: number; seen_at: number }>('SELECT * FROM sessions WHERE token = ?', h);
  if (!s || s.expires_at < now) return null;
  if (now - s.seen_at > 36e5) run('UPDATE sessions SET seen_at = ?, expires_at = ? WHERE token = ?', now, now + LIFE, h);
  const u = userById(s.user_id); return u ? { ...u, session: h } : null;
}
export const closeSession = (hash: string) => run('DELETE FROM sessions WHERE token = ?', hash);
export const listSessions = (userId: string, current: string) => all('SELECT token, agent, created_at, seen_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY seen_at DESC', userId, Date.now()).map((s: any) => ({ id: s.token.slice(0, 16), agent: s.agent, createdAt: s.created_at, seenAt: s.seen_at, current: s.token === current }));

export async function requestReset(email: string) {
  const u = get<UserRow>('SELECT * FROM users WHERE email = ?', email); if (!u) return; // same answer either way
  const t = token(); run('INSERT INTO resets VALUES (?,?,?,NULL)', sha(t), u.id, Date.now() + 36e5);
  await sendMail(u.email, 'Reset your password', `Someone asked to reset the password for this account.\n\nChoose a new one here (the link works for one hour):\n${config.publicUrl}/reset?token=${t}\n\nIf it was not you, ignore this email.`);
}
/** The browser needs the account's email to prepare a new password. Only the holder of the emailed link can ask. */
export function resetEmail(t: string) { const r = get<{ user_id: string; expires_at: number; used_at: number | null }>('SELECT * FROM resets WHERE token = ?', sha(t)); if (!r || r.used_at || r.expires_at < Date.now()) throw bad('That reset link has expired. Ask for a new one.'); return userById(r.user_id)!.email; }
export async function finishReset(t: string, password: string) {
  const r = get<{ user_id: string; expires_at: number; used_at: number | null }>('SELECT * FROM resets WHERE token = ?', sha(t));
  if (!r || r.used_at || r.expires_at < Date.now()) throw bad('That reset link has expired. Ask for a new one.');
  const h = await hashPassword(password);
  tx(() => { run('UPDATE resets SET used_at = ? WHERE token = ?', Date.now(), sha(t)); run('UPDATE users SET password = ? WHERE id = ?', h, r.user_id); run('DELETE FROM sessions WHERE user_id = ?', r.user_id); });
  return userById(r.user_id)!;
}
export async function changePassword(u: UserRow & { session: string }, current: string, next: string) {
  if (u.password && !(await checkPassword(current, u.password))) throw bad('Your current password is not right.');
  const h = await hashPassword(next); tx(() => { run('UPDATE users SET password = ? WHERE id = ?', h, u.id); run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', u.id, u.session); });
}

export const googleUrl = (state: string) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: config.google!.id, redirect_uri: `${config.publicUrl}/api/auth/google/callback`, response_type: 'code', scope: 'openid email', state, prompt: 'select_account' })}`;
export async function googleLogin(authCode: string): Promise<UserRow> {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ code: authCode, client_id: config.google!.id, client_secret: config.google!.secret, redirect_uri: `${config.publicUrl}/api/auth/google/callback`, grant_type: 'authorization_code' }) });
  if (!r.ok) throw bad('Google sign-in did not complete. Try again.');
  // The ID token comes straight from Google over TLS in this exchange, so its claims can be read without a second signature check.
  const claims = JSON.parse(Buffer.from(((await r.json()) as any).id_token.split('.')[1], 'base64url').toString());
  if (claims.aud !== config.google!.id || !claims.email_verified) throw bad('Google could not confirm that email address.');
  const known = get<UserRow>('SELECT * FROM users WHERE google_sub = ?', claims.sub); if (known) return known;
  const same = get<UserRow>('SELECT * FROM users WHERE email = ?', claims.email);
  if (same) { run('UPDATE users SET google_sub = ? WHERE id = ?', claims.sub, same.id); return same; }
  return insertUser(claims.email, null, claims.sub);
}
