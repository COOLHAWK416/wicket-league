import { useEffect, useRef, useSyncExternalStore } from 'react';
import { qc } from './api.ts';
import { socket, type Socket } from './link.ts';
type Handler = (type: string, data: any) => void;
/** One socket for the whole app. Reconnects with back-off, re-subscribes, then refetches so nothing missed stays stale. */
class Live {
  private ws: Socket | null = null; private subs = new Map<string, Set<Handler>>(); private tries = 0; private timer = 0; private beat = 0; offset = 0; state: 'on' | 'off' | 'connecting' = 'connecting'; private listeners = new Set<() => void>(); private best = Infinity;
  private set(s: Live['state']) { if (s !== this.state) { this.state = s; for (const l of this.listeners) l(); } }
  watch = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; }; now = () => Date.now() + this.offset;
  connect() {
    if (this.ws && this.ws.readyState <= 1) return; clearTimeout(this.timer); const ws = (this.ws = socket());
    ws.onopen = () => { const again = this.tries > 0; this.tries = 0; this.best = Infinity; this.set('on'); for (const t of this.subs.keys()) this.send({ t: 'sub', topic: t }); this.ping(); clearInterval(this.beat); this.beat = window.setInterval(() => this.ping(), 12_000); if (again) void qc.invalidateQueries(); };
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'pong') { const rtt = Date.now() - m.c; if (rtt <= this.best * 1.4) { this.best = Math.min(this.best, rtt); this.offset = m.s + rtt / 2 - Date.now(); } } else if (m.t === 'msg') for (const h of this.subs.get(m.topic) ?? []) h(m.type, m.data); };
    ws.onclose = () => { clearInterval(this.beat); if (this.ws !== ws) return; this.ws = null; this.tries++; this.set(this.tries > 1 ? 'off' : 'connecting'); this.timer = window.setTimeout(() => this.connect(), Math.min(15_000, 500 * 2 ** this.tries) * (0.7 + Math.random() * 0.6)); };
  }
  /** After signing in or out the socket has to be opened again to carry the new cookie. */
  reset() { const old = this.ws; this.ws = null; old?.close(); this.connect(); }
  private send(x: object) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(x)); } private ping() { this.send({ t: 'ping', c: Date.now() }); }
  on(topic: string, h: Handler) { let s = this.subs.get(topic); if (!s) { this.subs.set(topic, (s = new Set())); this.send({ t: 'sub', topic }); } s.add(h); return () => { s.delete(h); if (!s.size && this.subs.get(topic) === s) { this.subs.delete(topic); this.send({ t: 'unsub', topic }); } }; }
}
export const live = new Live(); live.connect(); addEventListener('online', () => live.connect()); document.addEventListener('visibilitychange', () => { if (!document.hidden) live.connect(); });
export function useTopic(topic: string | null, h: Handler) { const ref = useRef(h); ref.current = h; useEffect(() => (topic ? live.on(topic, (t, d) => ref.current(t, d)) : undefined), [topic]); }
export const useConn = () => useSyncExternalStore(live.watch, () => live.state);
/** Refetch, but at most once per interval however fast the events arrive. */
const pending = new Map<string, number>(); export function refresh(key: unknown[], ms = 1200) { const k = JSON.stringify(key); if (pending.has(k)) return; pending.set(k, window.setTimeout(() => { pending.delete(k); void qc.invalidateQueries({ queryKey: key }); }, ms)); }
