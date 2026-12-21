import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { api, qc, useMe } from '../api.ts';
import { saves, startOver } from '../link.ts';
import { Confirm, Empty, Loading, Panel } from '../parts/ui.tsx';
import { Frame, signedIn } from './auth.tsx';

/** Screens that only the GitHub Pages preview shows: getting in without an account, the sample league, and starting over. */
const inside = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : null);
export function Enter() {
  const { user, loading } = useMe(); const [q] = useSearchParams(); const next = inside(q.get('next')); const once = useRef(false); const [err, setE] = useState('');
  useEffect(() => { if (loading || user || once.current) return; once.current = true; api('/preview/enter', { method: 'POST' }).then((r) => signedIn(r.user), (e) => setE(e.message)); }, [loading, user]);
  if (err) return <Frame><h1 style={{ marginBottom: 12 }}>That did not work</h1><p className="muted" style={{ marginBottom: 22 }}>{err}</p><button className="btn primary" onClick={() => location.reload()}>Try again</button></Frame>;
  return user ? <Navigate to={user.onboarded ? (next ?? '/home') : `/welcome${next ? `?next=${encodeURIComponent(next)}` : ''}`} replace /> : <Loading />;
}
export function Sample() {
  const nav = useNavigate(); const once = useRef(false); const [err, setE] = useState('');
  useEffect(() => { if (once.current) return; once.current = true; api('/preview/sample', { method: 'POST' }).then(async (r) => { localStorage.setItem('wl_league', r.id); signedIn(r.user); await qc.invalidateQueries({ queryKey: ['leagues'] }); nav(`/league/${r.id}`, { replace: true }); }, (e) => setE(e.message)); }, []);
  return <Frame>{err ? <><h1 style={{ marginBottom: 12 }}>The sample league could not be set up</h1><p className="muted" style={{ marginBottom: 22 }}>{err}</p><Link className="btn primary" to="/">Back to the start</Link></> : <><h1 style={{ marginBottom: 12 }}>Playing three rounds for you</h1><p className="muted" role="status">We are holding an auction and simulating the first matches, so you arrive in the middle of a season. It takes a few seconds.</p><div style={{ marginTop: 26 }}><Loading /></div></>}</Frame>;
}
export function NoInvites() { return <Empty title="Invites need the full version" body="In this preview every visitor plays alone against computer managers, so there is no shared league to join." action={<Link className="btn primary" to="/leagues/new">Create your own league</Link>} />; }
export function SavedGame() {
  const [ask, set] = useState(false); const [busy, setB] = useState(false);
  return <Panel title="Your saved game" pad><p className="muted" style={{ marginBottom: 16 }}>{saves() ? 'Your leagues are saved in this browser, on this device. Clearing its site data removes them, and nobody else can see them.' : 'This browser is not letting us save, which is common in private windows. Your leagues will be gone when you close or reload this tab.'}</p><button className="btn danger" onClick={() => set(true)}>Start over</button>
    {ask && <Confirm title="Start over?" body="This deletes every league, squad and result saved in this browser. It cannot be undone." yes={busy ? 'Deleting…' : 'Delete and start over'} danger onClose={() => set(false)} onYes={() => { setB(true); void startOver(); }} />}</Panel>;
}
