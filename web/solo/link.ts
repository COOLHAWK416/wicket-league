/** Replaces web/src/link.ts in the preview build: requests and live messages go to the background thread instead of the network. */
import type { Socket as S } from '../src/link.ts';
import { call, keeps, line, stop } from './host.ts';
export type Socket = S;
export const SOLO: boolean = true;
export const request = async (path: string, init: RequestInit): Promise<Response> => { const r = await call(init.method ?? 'GET', `/api${path}`, init.body ? JSON.parse(init.body as string) : undefined); return new Response(r.body, { status: r.status }); };
export function socket(): Socket {
  let state = 0; const s = { get readyState() { return state; }, send: (x: string) => l.send(x), close: () => { state = 3; l.close(); }, onopen: null, onmessage: null, onclose: null } as Socket & { onopen: any; onmessage: any };
  const l = line((data) => s.onmessage?.({ data })); queueMicrotask(() => { if (state) return; state = 1; s.onopen?.({}); }); return s;
}
export const saves = () => keeps;
export const startOver = async () => { await stop(true); localStorage.removeItem('wl_league'); location.assign(import.meta.env.BASE_URL); };
