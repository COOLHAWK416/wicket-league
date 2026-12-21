import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync as Real } from 'node:sqlite';
import { sha256, randomBytes } from '../web/solo/node/crypto.ts';
import { DatabaseSync as Solo, prepare } from '../web/solo/node/sqlite.ts';
import { MIGRATIONS } from '../server/db/migrations.ts';

test('the preview hashes text exactly as Node does', () => {
  for (const s of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'विकेट 🏏', 'x'.repeat(5000)]) assert.equal(sha256(s).toString('hex'), createHash('sha256').update(s).digest('hex'), `length ${s.length}`);
  const t = randomBytes(32).toString('base64url'); assert.match(t, /^[A-Za-z0-9_-]{43}$/);
});

test('the preview database answers as node:sqlite does', async () => {
  await prepare(false); const dbs = [new Real(':memory:'), new Solo('')] as const;
  const run = (f: (db: Real) => unknown) => { const [a, b] = dbs.map((d) => { try { return JSON.stringify(f(d as unknown as Real)); } catch { return 'threw'; } }); assert.equal(b, a, String(f)); return a; };
  run((d) => { d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;'); for (const m of MIGRATIONS) d.exec(m); return d.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name").all(); });
  const add = (id: string, email: string) => (d: Real) => d.prepare('INSERT INTO users (id,email,password,google_sub,avatar,is_admin,created_at) VALUES (?,?,?,?,?,?,?)').run(id, email, null, null, '{"k":"é"}', 0, 1_797_000_000_000);
  run(add('u1', 'a@x.test')); run(add('u2', 'b@x.test')); assert.equal(run(add('u3', 'A@x.test')), run((d) => (d.prepare('SELECT count(*) n FROM users').get() ? 'x' : 'x')) && run(add('u4', 'a@x.test')) ? 'threw' : 'never', 'a repeated address is refused by both');
  run((d) => d.prepare('SELECT * FROM users ORDER BY id').all()); run((d) => d.prepare('SELECT * FROM users WHERE id = ?').get('nobody') ?? 'none'); run((d) => d.prepare('UPDATE users SET username = ? WHERE id IN (?,?)').run('same', 'u2', 'zz')); run((d) => d.prepare("SELECT json_extract(avatar, '$.k') k, 7 / 2.0 half, created_at * 4 big FROM users WHERE id = ?").get('u1'));
  run((d) => { d.exec('BEGIN IMMEDIATE'); d.prepare('DELETE FROM users').run(); d.exec('ROLLBACK'); return d.prepare('SELECT count(*) n FROM users').get(); });
  const s = dbs[1].prepare('SELECT id FROM users WHERE id = ?'); assert.equal(s.get('u1').id, 'u1'); assert.equal(s.get('u2').id, 'u2', 'a statement can be used again');
});
