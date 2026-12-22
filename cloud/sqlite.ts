/**
 * node:sqlite's DatabaseSync on top of a Durable Object's own SQLite database, so the game's queries run
 * unchanged on Cloudflare. Call `bind` with the object's storage before any server code is imported.
 */
let store: DurableObjectStorage | null = null;
export const bind = (s: DurableObjectStorage) => { store = s; };

/** Cloudflare's free plan allows 5 million rows read and 100,000 written a day. Counted here so the game can see how close it is. */
export const usage = { rowsRead: 0, rowsWritten: 0, queries: 0 };
/** Per query, only while measuring (scripts/cloud-usage.ts). */
export const byQuery = new Map<string, { n: number; read: number; written: number }>(); export const tracing = { on: false };
const count = (c: SqlCursor<unknown>, q: string) => { usage.rowsRead += c.rowsRead; usage.rowsWritten += c.rowsWritten; usage.queries++; if (tracing.on) { const x = byQuery.get(q) ?? { n: 0, read: 0, written: 0 }; x.n++; x.read += c.rowsRead; x.written += c.rowsWritten; byQuery.set(q, x); } };
/** Cloudflare looks after the journal and locking itself and refuses these settings. */
const SKIP = /PRAGMA\s+(journal_mode|synchronous|busy_timeout)\s*=\s*\w+\s*;?/gi;

/**
 * Cloudflare can start a fresh copy of the game object inside a process that already ran one, and the server
 * modules (with this database and its cached statements) are not loaded again. So every call looks up the
 * storage bound now, never the storage that was bound when the module first loaded.
 */
export class DatabaseSync {
  private get s(): DurableObjectStorage { if (!store) throw new Error('The database is not ready.'); return store; }
  constructor(_path: string) { void this.s; }
  exec(q: string) { const rest = q.replace(SKIP, '').trim(); if (!rest) return; const c = this.s.sql.exec(rest); c.toArray(); count(c, q); }
  /** Picked up by server/db/index.ts in place of BEGIN and COMMIT, which Cloudflare refuses. A throw undoes every write in fn. */
  transactionSync<T>(fn: () => T): T { return this.s.transactionSync(fn); }
  prepare(q: string) {
    const db = this;
    const sql = { exec: <T = Record<string, unknown>>(query: string, ...a: unknown[]) => db.s.sql.exec<T>(query, ...a) };
    return {
      all: (...a: unknown[]) => { const c = sql.exec(q, ...a); const rows = c.toArray(); count(c, q); return rows; },
      // Step once, like node:sqlite, so a query that matches many rows only reads the first.
      get: (...a: unknown[]) => { const c = sql.exec(q, ...a); const r = c.next(); count(c, q); return r.done ? undefined : r.value; },
      run: (...a: unknown[]) => { const c = sql.exec(q, ...a); c.toArray(); count(c, q); const x = sql.exec<{ c: number; r: number }>('SELECT changes() AS c, last_insert_rowid() AS r').one(); return { changes: x.c, lastInsertRowid: x.r }; },
    };
  }
  close() {}
}
