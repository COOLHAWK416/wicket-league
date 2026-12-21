import type { FromWorker, ToWorker } from './worker.ts';

/** The page's side of the background game server. */
let w: Worker; let n = 0; const waiting = new Map<number, (r: { status: number; body: string }) => void>(); const lines = new Map<number, (text: string) => void>(); let done = () => {};
/** The screens may speak before the game is ready, so early messages wait their turn. */
let ready = false; const early: ToWorker[] = []; const send = (m: ToWorker) => { if (ready) w.postMessage(m); else early.push(m); };
export let keeps = false;

export function start(): Promise<void> {
  return new Promise((ok, no) => {
    w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onerror = (e) => no(new Error(e.message || 'The game could not be loaded.'));
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.t === 'ready') { keeps = m.saved; ready = true; for (const x of early.splice(0)) w.postMessage(x); ok(); } else if (m.t === 'failed') no(new Error(m.message));
      else if (m.t === 'res') { waiting.get(m.id)?.(m); waiting.delete(m.id); } else if (m.t === 'msg') lines.get(m.id)?.(m.text); else done();
    };
  });
}
export const call = (method: string, url: string, body?: unknown) => new Promise<{ status: number; body: string }>((ok) => { const id = ++n; waiting.set(id, ok); send({ t: 'req', id, method, url, body }); });
export function line(got: (text: string) => void) { const id = ++n; lines.set(id, got); send({ t: 'open', id }); return { send: (text: string) => send({ t: 'msg', id, text }), close: () => { lines.delete(id); send({ t: 'close', id }); } }; }
/** Close the database cleanly, wiping it first if asked, then end the thread. */
export async function stop(wipe = false) { await Promise.race([new Promise<void>((r) => { done = r; w.postMessage({ t: wipe ? 'wipe' : 'stop' } satisfies ToWorker); }), new Promise((r) => setTimeout(r, 4000))]); w.terminate(); }
