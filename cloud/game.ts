import { DurableObject } from 'cloudflare:workers';
import { bind, byQuery, tracing, usage } from './sqlite.ts';
import { cookie, router, sameSite } from './router.ts';
import { config } from './config.ts';

/**
 * The whole game in one Cloudflare Durable Object: the same server code as server/index.ts, its database
 * in the object's own SQLite storage, and everyone's live connection held here so a bid reaches every
 * screen at once. One object is plenty for leagues among friends, and it can never use more than a day's
 * worth of the free plan's computing time.
 */
export class Game extends DurableObject<Record<string, unknown>> {
  private game!: Awaited<ReturnType<typeof start>>;
  constructor(ctx: DurableObjectState, env: Record<string, unknown>) {
    super(ctx, env); bind(ctx.storage);
    void ctx.blockConcurrencyWhile(async () => { this.game = await start(ctx, env); });
  }
  fetch(req: Request) { return this.game.fetch(req); }
  alarm() { return this.game.alarm(); }
}

/** Undoes the last start in this process. Cloudflare may start a new copy of the object where an old one ran, and the modules keep their timers and listeners. */
let stopLast: (() => void) | null = null;

/** How often background work runs while there is any: trade deadlines, waivers, and the match feed. */
const BEAT = 60_000;

async function start(ctx: DurableObjectState, env: Record<string, unknown>) {
  // Server modules open the database as they load, so they are loaded only once the storage is bound.
  const [{ routes, COOKIE }, hub, auth, auction, practice, feed, { get, run }, { REAL }] = await Promise.all([import('../server/http/routes.ts'), import('../server/http/hub.ts'), import('../server/modules/auth.ts'), import('../server/modules/auction.ts'), import('../server/modules/practice.ts'), import('../server/modules/feed.ts'), import('../server/db/index.ts'), import('../server/modules/seasons.ts')]);
  if (stopLast) { console.log('game object started again in the same process'); try { stopLast(); } catch (e) { console.error('clearing the last start', e); } }
  const { app, handle } = router(); const counts = { requests: 0, sockets: 0, messages: 0, since: Date.now() };
  // Only for measuring the free-plan allowance on a test machine. Never set USAGE_REPORT on the real site.
  if (env.USAGE_REPORT === '1') { app.get('/api/_usage', () => ({ ...usage, ...counts })); app.get('/api/_usage/balls', () => ({ balls: get<{ n: number }>('SELECT count(*) n FROM deliveries')!.n })); app.post('/api/_usage/reset', () => { Object.assign(usage, { rowsRead: 0, rowsWritten: 0, queries: 0 }); Object.assign(counts, { requests: 0, sockets: 0, messages: 0, since: Date.now() }); return { ok: true }; }); app.post('/api/_usage/trace', (r: any) => { tracing.on = !!r.body?.on; const top = [...byQuery].map(([q, x]) => ({ q: q.replace(/\s+/g, ' ').slice(0, 150), ...x })); byQuery.clear(); return { byRead: top.toSorted((a, b) => b.read - a.read).slice(0, 12), byWrite: top.toSorted((a, b) => b.written - a.written).slice(0, 12) }; }); app.post('/api/_usage/upkeep', async () => { await feed.cycle(); feed.upkeepAll(); return { ...usage }; }); }
  // Cloudflare's free plan allows 100,000 rows written a day, reset at 00:00 UTC. Simulated practice matches write the most
  // (about 2,000 rows each), so they rest for the day once this many are used, keeping the rest for auctions and real leagues.
  let limit = Number(env.PRACTICE_WRITES_PER_DAY ?? 60_000);
  const date = () => new Date().toISOString().slice(0, 10); const kept = JSON.parse(get<{ value: string }>("SELECT value FROM app_config WHERE key = 'cloud_writes'")?.value ?? '{}');
  let day = { date: kept.date ?? date(), base: Number(kept.written ?? 0), mark: usage.rowsWritten }; let savedAt = 0, savedN = -1;
  const written = () => { if (day.date !== date()) day = { date: date(), base: 0, mark: usage.rowsWritten }; return day.base + usage.rowsWritten - day.mark; };
  const keep = () => { const n = written(); if (n === savedN || Date.now() - savedAt < 30_000) return; savedAt = Date.now(); savedN = n; run("INSERT INTO app_config VALUES ('cloud_writes', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ date: day.date, written: n })); };
  practice.practiceLimit.check = () => (written() >= limit ? 'Practice matches are resting until 00:00 UTC (5:30 am in India). This free site has nearly used its daily allowance for saving data, and the rest is kept for auctions and real leagues.' : null);
  if (env.USAGE_REPORT === '1') { app.get('/api/_usage/today', () => ({ written: written(), limit })); app.post('/api/_usage/limit', (r: any) => { limit = Number(r.body?.practice ?? limit); return { limit }; }); }
  routes(app as any);
  // A live auction has a timer running, which keeps this object awake. If it is ever restarted anyway, the auction waits, paused, for its commissioner.
  auction.recoverAuctions(); const unrelay = hub.relay(); practice.resumePractice();
  stopLast = () => { unrelay(); auction.dropAllRooms(); practice.forgetPractice(); hub.forgetAll(); };

  let beatAt = (await ctx.storage.getAlarm()) ?? 0;
  const live = () => { const t = Date.now(); return !!feed.feed.provider && !!get("SELECT 1 FROM matches WHERE season_id = ? AND external_id IS NOT NULL AND start_at < ? AND start_at > ? AND status NOT IN ('completed','abandoned') LIMIT 1", REAL, t + 30 * 6e4, t - 3 * 864e5); };
  const needed = () => !!feed.feed.provider || !!get("SELECT 1 FROM leagues l JOIN seasons s ON s.id = l.season_id WHERE l.status = 'active' AND s.kind = 'real' LIMIT 1");
  const beat = async (after: number) => { beatAt = Date.now() + after; await ctx.storage.setAlarm(beatAt); };
  if (!beatAt && needed()) await beat(1000);

  return {
    async fetch(req: Request): Promise<Response> {
      const url = new URL(req.url);
      if (url.pathname === '/ws') return socket(req);
      counts.requests++; const res = await handle(req); keep();
      // A league can need background work from now on, for example when its auction has just finished.
      if (req.method !== 'GET' && !beatAt && needed()) await beat(BEAT);
      return res;
    },
    async alarm() {
      beatAt = 0;
      try { await feed.cycle(); feed.upkeepAll(); keep(); } catch (e) { console.error('background work', e); }
      if (needed()) await beat(live() ? Math.max(5000, config.cricket.livePollMs) : BEAT);
    },
  };

  function socket(req: Request): Response {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket.', { status: 426 });
    if (!sameSite(req)) return new Response('Forbidden', { status: 403 });
    const pair = new WebSocketPair(); const [client, server] = [pair[0], pair[1]]; server.accept(); counts.sockets++;
    const conn = hub.join(auth.sessionUser(cookie(req.headers.get('cookie'), COOKIE)), (text) => { try { server.send(text); } catch { /* closing */ } });
    server.addEventListener('message', (e: MessageEvent) => { counts.messages++; const d = typeof e.data === 'string' ? e.data : ''; if (d.length > 4096) return server.close(1009, 'Message too big'); hub.receive(conn, d); });
    server.addEventListener('close', () => { hub.leave(conn); try { server.close(1000, 'Bye'); } catch { /* already closed */ } });
    server.addEventListener('error', () => hub.leave(conn));
    return new Response(null, { status: 101, webSocket: client });
  }
}
