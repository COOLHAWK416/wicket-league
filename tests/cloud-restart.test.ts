import test from 'node:test'; import assert from 'node:assert/strict';
import { bind, DatabaseSync } from '../cloud/sqlite.ts';

/** A stand-in for a Durable Object's storage that records which copy each query reached. */
const storage = (name: string, seen: string[]) => ({ transactionSync: <T>(f: () => T) => f(), sql: { exec: () => { seen.push(name); const rows = [{ c: 0, r: 0 }]; let i = 0; return { rowsRead: 0, rowsWritten: 0, toArray: () => rows, one: () => rows[0], next: () => (i < rows.length ? { done: false, value: rows[i++] } : { done: true, value: undefined }) }; } } }) as unknown as DurableObjectStorage;

test('a fresh copy of the Cloudflare game object uses its own storage, even through statements the old copy prepared', () => {
  const seen: string[] = []; bind(storage('old', seen)); const db = new DatabaseSync(':memory:'); const kept = db.prepare('SELECT 1'); kept.get();
  bind(storage('new', seen)); kept.get(); kept.all(); db.exec('SELECT 2'); db.prepare('SELECT 3').run();
  assert.deepEqual(seen, ['old', 'new', 'new', 'new', 'new', 'new']);
});
