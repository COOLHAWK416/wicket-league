import { bus } from '../lib/bus.ts';
import { get } from '../db/index.ts';
import type { UserRow } from '../modules/auth.ts';
import { access } from '../modules/leagues.ts';
import { matchRow, REAL } from '../modules/seasons.ts';

/** Who gets which live message. It knows nothing about sockets, so the same rules hold for a WebSocket and for the in-browser preview. */
export interface Conn { user: UserRow | null; topics: Set<string>; send: (text: string) => void }
const byTopic = new Map<string, Set<Conn>>();
/** Drop every listener, for a fresh start of the server in the same process: those connections belonged to the old one. */
export const forgetAll = () => byTopic.clear();

/** Subscribing goes through the same access checks as the HTTP routes. */
function may(u: UserRow | null, topic: string): boolean {
  const [kind, id] = topic.split(':');
  if (kind === 'ticker') return true;
  if (!u) return false;
  if (kind === 'user') return id === u.id;
  try {
    if (kind === 'league' || kind === 'auction') { access(id, u.id); return true; }
    if (kind === 'match') {
      const m = matchRow(id); if (!m) return false; if (m.season_id === REAL) return true;
      const l = get<{ id: string }>('SELECT id FROM leagues WHERE season_id = ?', m.season_id); if (!l) return false;
      access(l.id, u.id); return true;
    }
  } catch { return false; }
  return false;
}
const send = (topic: string, type: string, data: unknown) => { const set = byTopic.get(topic); if (!set?.size) return; const s = JSON.stringify({ t: 'msg', topic, type, data }); for (const c of set) c.send(s); };
/** Tell an auction room who is in it right now. */
const roll = (topic: string) => { if (topic.startsWith('auction:')) send(topic, 'presence', { online: [...new Set([...(byTopic.get(topic) ?? [])].map((c) => c.user?.id).filter(Boolean))] }); };
const drop = (c: Conn, t: string) => { c.topics.delete(t); const s = byTopic.get(t); s?.delete(c); if (s && !s.size) byTopic.delete(t); roll(t); };

export const join = (user: UserRow | null, send: (text: string) => void): Conn => ({ user, topics: new Set(), send });
export const leave = (c: Conn) => { for (const t of [...c.topics]) drop(c, t); };
export function receive(c: Conn, raw: string) {
  let m: any; try { m = JSON.parse(raw); } catch { return; }
  if (m?.t === 'ping') return c.send(JSON.stringify({ t: 'pong', c: m.c, s: Date.now() }));
  if (typeof m?.topic !== 'string') return;
  if (m.t === 'unsub') return drop(c, m.topic);
  if (m.t !== 'sub' || c.topics.size >= 40 || !may(c.user, m.topic)) return;
  c.topics.add(m.topic); let s = byTopic.get(m.topic); if (!s) byTopic.set(m.topic, (s = new Set())); s.add(c);
  c.send(JSON.stringify({ t: 'subbed', topic: m.topic })); roll(m.topic);
}
/** Start passing on what the game publishes. Returns a stop function. */
export function relay() { const f = (e: { topic: string; type: string; data: unknown }) => send(e.topic, e.type, e.data); bus.on('msg', f); return () => { bus.off('msg', f); }; }
