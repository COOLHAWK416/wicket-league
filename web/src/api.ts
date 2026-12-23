import { QueryClient, useQuery } from '@tanstack/react-query';
import { request } from './link.ts';
import type { Player } from '../../shared/types.ts';
import type { Brand } from '../../shared/brand.ts';
export class ApiError extends Error { status: number; code: string; constructor(s: number, c: string, m: string) { super(m); this.status = s; this.code = c; } }
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let r: Response; try { r = await request(path, { method: opts.method ?? (opts.body ? 'POST' : 'GET'), headers: opts.body ? { 'content-type': 'application/json' } : undefined, body: opts.body ? JSON.stringify(opts.body) : undefined }); } catch { throw new ApiError(0, 'offline', 'You appear to be offline. Check your connection and try again.'); }
  const j = await r.json().catch(() => null); if (!r.ok) throw new ApiError(r.status, j?.error?.code ?? 'error', j?.error?.message ?? 'Something went wrong. Try again.'); return j;
}
export const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) } } });
export interface User { id: string; email: string; username: string | null; avatar: any; onboarded: boolean; prefs: Record<string, boolean>; admin: boolean; hasPassword: boolean }
export const useMe = () => { const q = useQuery({ queryKey: ['me'], queryFn: () => api<{ user: User | null }>('/me'), staleTime: 60_000 }); return { user: q.data?.user ?? null, loading: q.isPending }; };
export const useConfig = () => useQuery({ queryKey: ['config'], queryFn: () => api<{ brand: Brand; google: boolean; passwords?: 'browser' | 'server'; dataset: { fetchedAt: string }; feed: any }>('/config'), staleTime: Infinity }).data;
let index = new Map<string, Player>();
export const usePlayers = () => useQuery({ queryKey: ['index'], queryFn: async () => { const r = await api<{ players: Player[] }>('/players/index'); index = new Map(r.players.map((p) => [p.id, p])); return r.players; }, staleTime: Infinity });
/** A feed name we could not match to a player arrives as "?Name" and is shown as plain text. */
export const stranger = (id: string | null | undefined) => !!id?.startsWith('?');
export const P = (id: string): Player => index.get(id) ?? ({ id, name: stranger(id) ? id.slice(1) : id, team: 'MI', role: 'BAT', career: [], projection: 0, rating: 50, overseas: false, country: '', season2026: null } as unknown as Player);
export const surname = (n: string) => { const w = n.split(' '); return w.length > 1 ? w.slice(1).join(' ') : n; };
