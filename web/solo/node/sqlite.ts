import init, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';

/** node:sqlite's DatabaseSync on top of the official SQLite WebAssembly build. Call `prepare` once before any server code is imported. */
let lib: Sqlite3Static; let open: (() => Database) | null = null;
export let saved = false;
type Pool = Awaited<ReturnType<Sqlite3Static['installOpfsSAHPoolVfs']>>; let pool: Pool | null = null;
/** Without the last option (missing from the library's types) every retry would get the first failure back. */
const OPTS = { name: 'wicket-league', directory: '.wicket-league', initialCapacity: 4, forceReinitIfPreviouslyFailed: true };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function prepare(keep = true) {
  lib = await init();
  // The page that was open before a reload can hold the files for a moment, so try a few times before giving up on saving.
  if (keep) for (let i = 0; i < 10 && !pool; i++) try { pool = await lib.installOpfsSAHPoolVfs(OPTS); } catch (e) { if (!(e as Error)?.name?.match(/NoModificationAllowed|InvalidState/)) break; await wait(300); }
  saved = !!pool; open = () => (pool ? new pool.OpfsSAHPoolDb('/wicket.db') : new lib.oo1.DB(':memory:'));
}
export const wipe = async () => { await pool?.wipeFiles(); };

export class DatabaseSync {
  private db: Database;
  constructor(_path: string) { if (!open) throw new Error('SQLite is not ready.'); this.db = open(); }
  /** Write-ahead logging needs shared memory, which browsers lack. A kept journal still undoes a half-written change after a crash. */
  exec(q: string) { this.db.exec(q.replace('journal_mode = WAL', 'journal_mode = PERSIST').replace('synchronous = NORMAL', 'synchronous = OFF')); }
  prepare(q: string) {
    const db = this.db, s = db.prepare(q); const start = (a: any[]) => { s.clearBindings(); if (a.length) s.bind(a); };
    return {
      all: (...a: any[]) => { start(a); try { const rows: any[] = []; while (s.step()) rows.push(s.get({})); return rows; } finally { s.reset(); } },
      get: (...a: any[]) => { start(a); try { return s.step() ? (s.get({}) as any) : undefined; } finally { s.reset(); } },
      run: (...a: any[]) => { start(a); try { while (s.step()); } finally { s.reset(); } return { changes: Number(db.changes()), lastInsertRowid: Number(lib.capi.sqlite3_last_insert_rowid(db)) }; },
    };
  }
  close() { this.db.close(); }
}
