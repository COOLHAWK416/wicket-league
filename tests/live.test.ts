import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { agent, app, league } from './helpers.ts';
const hub = await import('../server/http/hub.ts'); const { publish } = await import('../server/lib/bus.ts'); const { userById } = await import('../server/modules/auth.ts');
const stop = hub.relay(); after(async () => { stop(); await app.close(); });
const open = (id: string | null) => { const got: any[] = []; const c = hub.join(id ? userById(id)! : null, (s) => got.push(JSON.parse(s))); return { c, got, sub: (topic: string) => hub.receive(c, JSON.stringify({ t: 'sub', topic })), of: (type: string) => got.filter((m) => m.type === type).map((m) => m.data) }; };

test('live messages reach league members and nobody else', async () => {
  const host = await agent(), stranger = await agent(); const id = await league(host); const a = open(host.id), b = open(stranger.id), nobody = open(null);
  for (const x of [a, b, nobody]) { x.sub(`league:${id}`); x.sub(`auction:${id}`); x.sub(`user:${host.id}`); x.sub('ticker'); }
  publish(`league:${id}`, 'chat', { text: 'hello' }); publish(`user:${host.id}`, 'notification', { title: 'private' }); publish('ticker', 'match', { id: 1 });
  assert.deepEqual(a.of('chat'), [{ text: 'hello' }]); assert.equal(a.of('notification').length, 1);
  for (const x of [b, nobody]) { assert.deepEqual(x.of('chat'), []); assert.deepEqual(x.of('notification'), []); assert.deepEqual(x.of('presence'), []); assert.equal(x.of('match').length, 1); }
});

test('an auction room knows who is in it, and forgets them when they leave', async () => {
  const host = await agent(), guest = await agent(); const id = await league(host); const { code } = (await host.call('GET', `/leagues/${id}`)).data; assert.equal((await guest.call('POST', `/invite/${code}`)).status, 200);
  const a = open(host.id), b = open(guest.id), second = open(guest.id); a.sub(`auction:${id}`); b.sub(`auction:${id}`); second.sub(`auction:${id}`);
  assert.deepEqual(a.of('presence').at(-1).online.toSorted(), [host.id, guest.id].toSorted(), 'two tabs count once');
  hub.leave(b.c); assert.equal(a.of('presence').at(-1).online.length, 2, 'the other tab is still open'); hub.leave(second.c); assert.deepEqual(a.of('presence').at(-1).online, [host.id]);
});

test('broken messages are ignored and pings are answered', () => {
  const x = open(null); for (const raw of ['', 'nope', 'null', '7', '{"t":"sub"}', '{"t":"sub","topic":5}', '{"t":"unsub","topic":"never"}']) hub.receive(x.c, raw); assert.equal(x.got.length, 0);
  hub.receive(x.c, '{"t":"ping","c":42}'); assert.equal(x.got[0].t, 'pong'); assert.equal(x.got[0].c, 42);
});
