import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ROLE_NAME, type LeagueSettings, type Role, type Slot } from '../../../shared/types.ts';
import { money, stepAt } from '../../../shared/money.ts';
import { P } from '../api.ts';
import { live } from '../live.ts';
import { Fr, Icon, Mark, Oval } from './art.tsx';

// ---- toasts
interface Toast { id: number; title: string; body?: string; tone?: 'bad' | 'gold'; onClick?: () => void }
const ToastCtx = createContext<(t: Omit<Toast, 'id'>) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function Toasts({ children }: { children: ReactNode }) {
  const [list, set] = useState<Toast[]>([]); const n = useRef(0);
  const push = useCallback((t: Omit<Toast, 'id'>) => { const id = ++n.current; set((l) => [...l.slice(-2), { ...t, id }]); setTimeout(() => set((l) => l.filter((x) => x.id !== id)), t.tone === 'bad' ? 7000 : 4800); }, []);
  return <ToastCtx value={push}>{children}{createPortal(<div className="toasts" role="status" aria-live="polite">{list.map((t) => <button key={t.id} className={`toast ${t.tone ?? ''}`} onClick={() => { t.onClick?.(); set((l) => l.filter((x) => x.id !== t.id)); }}><span className="grow"><span className="b">{t.title}</span>{t.body && <span className="muted" style={{ display: 'block' }}>{t.body}</span>}</span></button>)}</div>, document.body)}</ToastCtx>;
}
/** Run an action once, show its error in words, and say when it is busy. */
export function useAct() {
  const toast = useToast(); const [busy, set] = useState(false); const lock = useRef(false);
  const act = useCallback(async (fn: () => Promise<unknown>, ok?: string) => { if (lock.current) return false; lock.current = true; set(true); try { await fn(); if (ok) toast({ title: ok }); return true; } catch (e: any) { toast({ title: e.message, tone: 'bad' }); return false; } finally { lock.current = false; set(false); } }, [toast]);
  return { act, busy };
}

// ---- overlay
export function Modal({ title, onClose, children, foot, wide, side }: { title: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean; side?: boolean }) {
  const ref = useRef<HTMLDivElement>(null); const close = useRef(onClose); close.current = onClose;
  useEffect(() => { const prev = document.activeElement as HTMLElement | null; const el = ref.current!; (el.querySelector<HTMLElement>('[autofocus],input:not([type=hidden])') ?? el).focus({ preventScroll: true }); const over = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current(); } if (e.key === 'Tab') { const f = [...el.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input,select,textarea,[tabindex="0"]')].filter((x) => x.offsetParent); if (!f.length) return; if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1)!.focus(); } else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); } } };
    el.addEventListener('keydown', key); return () => { el.removeEventListener('keydown', key); document.body.style.overflow = over; prev?.focus?.({ preventScroll: true }); }; }, []);
  return createPortal(<div className={`scrim ${side ? 'side' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} tabIndex={-1} ref={ref}><header><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><Icon n="x" /></button></header><div className="in">{children}</div>{foot && <footer>{foot}</footer>}</div></div>, document.body);
}
export function Confirm({ title, body, yes, danger, onYes, onClose }: { title: string; body: ReactNode; yes: string; danger?: boolean; onYes: () => void; onClose: () => void }) { return <Modal title={title} onClose={onClose} foot={<><button className="btn ghost" onClick={onClose}>Keep things as they are</button><button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={() => { onYes(); onClose(); }}>{yes}</button></>}><div className="muted">{body}</div></Modal>; }

// ---- inputs
export const Field = ({ label, hint, err, children, id }: { label: string; hint?: ReactNode; err?: string | null; children: ReactNode; id?: string }) => <div className="field"><label htmlFor={id}>{label}</label>{children}{err ? <span className="err" role="alert">{err}</span> : hint ? <span className="hint">{hint}</span> : null}</div>;
export const Switch = ({ on, set, label, disabled }: { on: boolean; set: (v: boolean) => void; label: string; disabled?: boolean }) => <button type="button" className="switch" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => set(!on)} />;
export const Seg = <T extends string>({ v, set, opts, label }: { v: T; set: (v: T) => void; opts: readonly (readonly [T, string])[]; label: string }) => <div className="seg" role="group" aria-label={label}>{opts.map(([k, t]) => <button type="button" key={k} aria-pressed={v === k} onClick={() => set(k)}>{t}</button>)}</div>;
export function Stepper({ v, set, min = 0, max = 999, step = 1, label, disabled }: { v: number; set: (n: number) => void; min?: number; max?: number; step?: number; label: string; disabled?: boolean }) {
  const [raw, setRaw] = useState<string | null>(null); const fit = (n: number) => Math.min(max, Math.max(min, n)); const nice = (n: number) => Math.round(n * 100) / 100;
  return <div className="stepper"><button type="button" aria-label={`Lower ${label}`} disabled={disabled || v <= min} onClick={() => set(fit(nice(v - step)))}>−</button><input aria-label={label} inputMode="decimal" type="number" disabled={disabled} value={raw ?? v} onChange={(e) => setRaw(e.target.value)} onBlur={() => { if (raw !== null && raw !== '' && !Number.isNaN(Number(raw))) set(fit(Number(raw))); setRaw(null); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /><button type="button" aria-label={`Raise ${label}`} disabled={disabled || v >= max} onClick={() => set(fit(nice(v + step)))}>+</button></div>;
}
/** Picks an amount of auction money: shown as ₹ lakh or crore in rupee leagues. Without a fixed step it follows the IPL ladder. */
export function MoneyStepper({ v, set, min, max, step, s, label }: { v: number; set: (n: number) => void; min: number; max: number; step?: number; s: Pick<LeagueSettings, 'currency' | 'increment'>; label: string }) {
  const up = (n: number) => n + (step ?? stepAt(n, s)); const down = (n: number) => n - (step ?? stepAt(n - 1, s)); const fit = (n: number) => Math.min(max, Math.max(min, n));
  return <div className="stepper money"><button type="button" aria-label={`Lower ${label}`} disabled={v <= min} onClick={() => set(fit(down(v)))}>−</button><output aria-label={label} aria-live="polite">{money(v, s)}</output><button type="button" aria-label={`Raise ${label}`} disabled={v >= max} onClick={() => set(fit(up(v)))}>+</button></div>;
}
export const SetRow = ({ t, hint, children }: { t: string; hint?: ReactNode; children: ReactNode }) => <div className="setrow"><div><div className="b">{t}</div>{hint && <div className="muted small">{hint}</div>}</div>{children}</div>;

// ---- display
export const Panel = ({ title, more, children, pad, className = '' }: { title?: ReactNode; more?: ReactNode; children: ReactNode; pad?: boolean; className?: string }) => <section className={`panel ${className}`}>{title && <header><h2>{title}</h2>{more}</header>}{pad ? <div className="in">{children}</div> : children}</section>;
export const Empty = ({ title, body, action, art = true }: { title: string; body: ReactNode; action?: ReactNode; art?: boolean }) => <div className="empty">{art && <div className="art"><Oval><path d="M0-10C30-60 55-70 84-54" fill="none" stroke="var(--lime)" strokeWidth="2.4" strokeDasharray="5 5" /><circle cx="84" cy="-54" r="6" fill="var(--lime)" /></Oval></div>}<h3>{title}</h3><p>{body}</p>{action}</div>;
export const Skel = ({ h = 90, n = 1 }: { h?: number; n?: number }) => <div className="stack">{Array.from({ length: n }, (_, i) => <div key={i} className="skel" style={{ height: h }} />)}</div>;
export const Loading = () => <div style={{ minHeight: '50vh', display: 'grid', placeItems: 'center' }}><div role="status" aria-label="Loading"><svg width="76" height="76" viewBox="-40 -40 80 80"><circle r="32" fill="none" stroke="var(--line-2)" strokeWidth="2" /><rect x="-3" y="-10" width="6" height="20" rx="1" fill="#C9B27C" /><g><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="1.1s" repeatCount="indefinite" /><path d="M0-32A32 32 0 0 1 27-17" fill="none" stroke="var(--lime)" strokeWidth="2.5" strokeLinecap="round" opacity=".5" /><circle cx="27" cy="-17" r="4.5" fill="var(--lime)" /></g></svg></div></div>;
export const Role_ = ({ r }: { r: Role }) => <span className="role">{ROLE_NAME[r]}</span>;
export const SLOT_SHORT: Record<Slot, string> = { WK: 'Keeper', BAT: 'Batter', AR: 'All-round', BOWL: 'Bowler', FLEX: 'Flex' };

/** The one way a player appears in a list: franchise chip, name, role and team. */
export function Pl({ id, sub, onClick, s = 36 }: { id: string; sub?: ReactNode; onClick?: () => void; s?: number }) {
  const p = P(id); const inner = <><Fr t={p.team} s={s} /><span className="grow"><span className="nmrow"><span className="nm cut">{p.name}</span>{p.overseas && <span className="os" title={`Overseas player (${p.country})`} aria-label="overseas"><Icon n="plane" s={12} /></span>}</span><span className="sub">{sub ?? <span className="nowrap">{ROLE_NAME[p.role]}</span>}</span></span></>;
  return onClick ? <button type="button" className="pl grow" onClick={onClick}>{inner}</button> : <span className="pl grow">{inner}</span>;
}
export const Ball = ({ b, fresh }: { b: string; fresh?: boolean }) => <span className={`ball ${b === 'W' ? 'w' : b === '4' ? 'x4' : b === '6' ? 'x6' : b === '0' ? 'dot' : /[a-z]/.test(b) ? 'e' : ''} ${fresh ? 'new' : ''}`}>{b === '0' ? '•' : b}</span>;

/** Counts towards its value; the final number is always exact. */
export function Roll({ v, dp = 1, fmt }: { v: number; dp?: number; fmt?: (n: number) => string }) {
  const [x, set] = useState(v); const from = useRef(v); useEffect(() => { const a = from.current; from.current = v; if (a === v || matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) { set(v); return; } let f = 0; const t0 = performance.now(); const go = (t: number) => { const k = Math.min(1, (t - t0) / 500); set(k === 1 ? v : a + (v - a) * (1 - (1 - k) ** 3)); if (k < 1) f = requestAnimationFrame(go); }; f = requestAnimationFrame(go); const end = setTimeout(() => set(v), 700); return () => { cancelAnimationFrame(f); clearTimeout(end); }; }, [v]);
  return <span className="num">{fmt ? fmt(x === v ? v : Math.round(x)) : x.toFixed(Number.isInteger(v) && dp === 0 ? 0 : dp)}</span>;
}
/** Re-render on a steady tick while something is counting down. */
export function useNow(ms = 1000, on = true) { const [, set] = useState(0); useEffect(() => { if (!on) return; const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms, on]); return live.now(); }
export const pts = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
export const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
const zone = 'Asia/Kolkata';
export const day = (t: number) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone }).format(t);
export const clock = (t: number) => new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone }).format(t);
export const ago = (t: number) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} hr ago` : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(t); };
export const until = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`; };
export const Wordmark = ({ name = 'Wicket League' }: { name?: string }) => <span className="row tight" style={{ gap: 10 }}><Mark /><span style={{ fontWeight: 800, fontStretch: '110%', fontSize: 18, letterSpacing: '-.015em' }}>{name}</span></span>;

/** Points per match. One series, so the title names it and there is no legend. */
export function Bars({ data, h = 130, avg }: { data: { v: number; label: string; tip: string }[]; h?: number; avg?: number }) {
  const [on, set] = useState<number | null>(null); if (!data.length) return null; const W = 520, max = Math.max(...data.map((d) => d.v), avg ?? 0, 10), min = Math.min(0, ...data.map((d) => d.v)); const y = (v: number) => 12 + (1 - (v - min) / (max - min)) * (h - 34); const bw = Math.min(46, W / data.length - 4), gap = W / data.length;
  return <div style={{ position: 'relative' }} onMouseLeave={() => set(null)}><svg className="chart" viewBox={`0 0 ${W} ${h}`}><line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="var(--line-2)" />{data.map((d, i) => <g key={i} onMouseEnter={() => set(i)}><rect x={gap * i} y="0" width={gap} height={h} fill="transparent" /><rect x={gap * i + (gap - bw) / 2} y={Math.min(y(d.v), y(0))} width={bw} height={Math.max(2, Math.abs(y(d.v) - y(0)))} rx="3" fill={d.v < 0 ? 'var(--red)' : on === i ? '#d3fb8b' : 'var(--lime)'} /><text x={gap * i + gap / 2} y={h - 4} textAnchor="middle">{d.label}</text></g>)}{avg != null && <><line x1="0" x2={W} y1={y(avg)} y2={y(avg)} stroke="var(--gold)" strokeDasharray="4 4" /><text x={W} y={y(avg) - 5} textAnchor="end" style={{ fill: 'var(--gold)' }}>average {avg.toFixed(0)}</text></>}</svg>{on != null && <div className="tip" style={{ left: `${((on + 0.5) / data.length) * 100}%`, top: `${(y(Math.max(0, data[on].v)) / h) * 100}%` }}>{data[on].tip}</div>}</div>;
}
export const Spark = ({ v, w = 84, h = 26 }: { v: number[]; w?: number; h?: number }) => { if (v.length < 2) return <span className="dim tiny">–</span>; const max = Math.max(...v, 1), min = Math.min(...v, 0); const p = v.map((x, i) => [3 + (i / (v.length - 1)) * (w - 6), 3 + (1 - (x - min) / (max - min || 1)) * (h - 6)]); return <svg width={w} height={h} aria-hidden="true"><polyline points={p.map((q) => q.join()).join(' ')} fill="none" stroke="var(--muted)" strokeWidth="1.6" strokeLinejoin="round" /><circle cx={p.at(-1)![0]} cy={p.at(-1)![1]} r="2.6" fill="var(--lime)" /></svg>; };
