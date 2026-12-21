import { randomBytes, createHash } from 'node:crypto';
export class AppError extends Error { status: number; code: string; constructor(status: number, message: string, code = 'error') { super(message); this.status = status; this.code = code; } }
export const bad = (m: string, code?: string) => new AppError(400, m, code);
export const nope = (m = 'You do not have access to that.') => new AppError(403, m, 'forbidden');
export const missing = (m = 'Not found.') => new AppError(404, m, 'missing');
const ABC = 'abcdefghjkmnpqrstuvwxyz23456789';
export const newId = (n = 12) => { const b = randomBytes(n); let s = ''; for (const x of b) s += ABC[x % ABC.length]; return s; };
export const code = () => newId(6).toUpperCase();
export const token = () => randomBytes(32).toString('base64url');
export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** Small seeded generator so practice matches and computer managers are repeatable in tests. */
export function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const hashNum = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
export const J = JSON.stringify;
export const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
export const log = (...a: unknown[]) => { if (!process.env.WL_TEST) console.log(new Date().toISOString().slice(11, 19), ...a); };
