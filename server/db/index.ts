import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { config } from '../config.ts';
import { MIGRATIONS } from './migrations.ts';

export const sql = new DatabaseSync(config.test ? ':memory:' : config.db);
sql.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 4000;');
sql.exec('CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY, at INTEGER NOT NULL)');
const done = new Set((sql.prepare('SELECT id FROM migrations').all() as { id: number }[]).map((r) => r.id));
/** Cloudflare's database refuses BEGIN and COMMIT and runs transactions itself, so use its way when it offers one. */
const own = (sql as unknown as { transactionSync?: <T>(fn: () => T) => T }).transactionSync?.bind(sql);
function atomic<T>(fn: () => T, begin = 'BEGIN'): T {
  if (own) return own(fn);
  sql.exec(begin); try { const r = fn(); sql.exec('COMMIT'); return r; } catch (e) { sql.exec('ROLLBACK'); throw e; }
}
MIGRATIONS.forEach((m, i) => {
  if (done.has(i + 1)) return;
  atomic(() => { sql.exec(m); sql.prepare('INSERT INTO migrations VALUES (?,?)').run(i + 1, Date.now()); });
});

const cache = new Map<string, ReturnType<typeof sql.prepare>>();
const prep = (q: string) => { let s = cache.get(q); if (!s) cache.set(q, (s = sql.prepare(q))); return s; };
type V = SQLInputValue | boolean | undefined;
const fix = (a: V[]) => a.map((x) => (x === undefined ? null : typeof x === 'boolean' ? Number(x) : x)) as SQLInputValue[];

export const all = <T = any>(q: string, ...a: V[]): T[] => prep(q).all(...fix(a)) as T[];
export const get = <T = any>(q: string, ...a: V[]): T | undefined => prep(q).get(...fix(a)) as T | undefined;
export const run = (q: string, ...a: V[]) => prep(q).run(...fix(a));
let depth = 0;
/** Nested calls join the outer transaction, so services can compose without half-applied writes. */
export function tx<T>(fn: () => T): T {
  if (depth > 0) return fn();
  depth++; try { return atomic(fn, 'BEGIN IMMEDIATE'); } finally { depth--; }
}
