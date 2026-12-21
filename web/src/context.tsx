import { createContext, useContext, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, usePlayers } from './api.ts';
import { Empty, Loading } from './parts/ui.tsx';

/** The league in view. It stays put as you move around, and survives a reload. */
export const useLeagueId = () => { const { id } = useParams(); return id ?? localStorage.getItem('wl_league'); };
export const useLeague = (id: string | null | undefined) => useQuery({ queryKey: ['league', id], queryFn: () => api(`/leagues/${id}`), enabled: !!id });
export const useLeagues = (on = true) => useQuery({ queryKey: ['leagues'], queryFn: () => api<{ leagues: any[] }>('/leagues'), enabled: on });
export const Ctx = createContext<any>(null); export const useL = () => useContext(Ctx) as any;
/** Open a player anywhere without losing your place: it lives in the URL as ?player=. */
export const useOpenPlayer = () => { const [q, set] = useSearchParams(); return (id: string) => { const n = new URLSearchParams(q); n.set('player', id); set(n, { preventScrollReset: true }); }; };

/** Loads the league for the pages inside it and explains itself when there is none. */
export function InLeague({ children }: { children: (l: any) => ReactNode }) {
  const { lid } = useL(); const { id } = useParams(); const q = useLeague(id ?? lid); const n = usePlayers();
  if (!(id ?? lid)) return <Empty title="Start with a league" body="Create one and invite friends, or join with a code. Everything else opens up from there." action={<div className="row"><Link className="btn primary" to="/leagues/new">Create a league</Link><Link className="btn" to="/leagues?join=1">Join a league</Link></div>} />;
  if (q.error) return <Empty title="That league did not open" body={q.error.message} action={<Link className="btn" to="/leagues">Go to my leagues</Link>} />; if (!q.data || !n.data) return <Loading />; return <>{children(q.data)}</>;
}
