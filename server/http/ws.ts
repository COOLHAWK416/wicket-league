import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { config } from '../config.ts';
import { sessionUser, type UserRow } from '../modules/auth.ts';
import { join, leave, receive, relay, type Conn } from './hub.ts';
import { COOKIE } from './routes.ts';

const cookie = (h: string | undefined, n: string) => h?.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${n}=`))?.slice(n.length + 1);

export function sockets(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 }); const allowed = new Set([new URL(config.publicUrl).host, `localhost:${config.port}`, `127.0.0.1:${config.port}`]); const open = new Map<WebSocket, { conn: Conn; alive: boolean }>();
  server.on('upgrade', (req, socket, head) => { if (!req.url?.startsWith('/ws')) return; let ok = false; try { ok = allowed.has(new URL(req.headers.origin ?? '').host); } catch { /* refused below */ } if (!ok) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; } wss.handleUpgrade(req, socket, head, (ws) => start(ws, sessionUser(cookie(req.headers.cookie, COOKIE)))); });
  function start(ws: WebSocket, user: UserRow | null) {
    const x = { conn: join(user, (s) => { if (ws.readyState === 1 && ws.bufferedAmount < 1_000_000) ws.send(s); }), alive: true }; open.set(ws, x);
    ws.on('pong', () => (x.alive = true)); ws.on('error', () => ws.terminate());
    ws.on('close', () => { open.delete(ws); leave(x.conn); });
    ws.on('message', (raw) => { x.alive = true; receive(x.conn, String(raw)); });
  }
  const stop = relay(); const beat = setInterval(() => { for (const [ws, x] of open) { if (!x.alive) { ws.terminate(); continue; } x.alive = false; ws.ping(); } }, 30_000); beat.unref();
  return { close: () => { clearInterval(beat); stop(); for (const ws of open.keys()) ws.terminate(); wss.close(); } };
}
