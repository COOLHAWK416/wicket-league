import { all, get, run } from '../db/index.ts';
import { DEFAULT_PREFS, type Prefs } from './auth.ts';
import { J } from '../lib/util.ts';
import { publish } from '../lib/bus.ts';

export function notify(userId: string | null | undefined, n: { league?: string; kind: keyof Prefs; title: string; body: string; link?: string }) {
  if (!userId) return; const u = get<{ prefs: string }>('SELECT prefs FROM users WHERE id = ?', userId); if (!u) return;
  if (!{ ...DEFAULT_PREFS, ...JSON.parse(u.prefs) }[n.kind]) return;
  const at = Date.now(); const r = run('INSERT INTO notifications (user_id,league_id,kind,title,body,link,at) VALUES (?,?,?,?,?,?,?)', userId, n.league, n.kind, n.title, n.body, n.link, at);
  publish(`user:${userId}`, 'notification', { id: Number(r.lastInsertRowid), kind: n.kind, title: n.title, body: n.body, link: n.link ?? null, at, read: false });
}
export const notifyLeague = (leagueId: string, n: Parameters<typeof notify>[1], except?: string | null) => { for (const t of all<{ user_id: string }>('SELECT user_id FROM teams WHERE league_id = ? AND user_id IS NOT NULL', leagueId)) if (t.user_id !== except) notify(t.user_id, { ...n, league: leagueId }); };
export const notifyTeam = (teamId: string, n: Parameters<typeof notify>[1]) => notify(get<{ user_id: string | null }>('SELECT user_id FROM teams WHERE id = ?', teamId)?.user_id, n);
export const listNotifications = (userId: string, before = Number.MAX_SAFE_INTEGER) => ({
  items: all<any>('SELECT * FROM notifications WHERE user_id = ? AND id < ? ORDER BY id DESC LIMIT 60', userId, before).map((n) => ({ id: n.id, leagueId: n.league_id, kind: n.kind, title: n.title, body: n.body, link: n.link, at: n.at, read: !!n.read_at })),
  unread: get<{ n: number }>('SELECT count(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL', userId)!.n });

/** Permanent league history. Everything a manager might want to look back on goes through here. */
export function record(leagueId: string, type: string, teamId: string | null, data: Record<string, unknown>) {
  const at = Date.now(); const r = run('INSERT INTO activity (league_id,type,team_id,data,at) VALUES (?,?,?,?,?)', leagueId, type, teamId, J(data), at);
  publish(`league:${leagueId}`, 'activity', { id: Number(r.lastInsertRowid), type, teamId, data, at });
}
export const activity = (leagueId: string, types?: string[], limit = 50) => all<any>(`SELECT * FROM activity WHERE league_id = ? ${types?.length ? `AND type IN (${types.map(() => '?').join(',')})` : ''} ORDER BY id DESC LIMIT ?`, leagueId, ...(types ?? []), limit).map((a) => ({ id: a.id, type: a.type, teamId: a.team_id, data: JSON.parse(a.data), at: a.at }));
