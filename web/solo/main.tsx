import { createRoot } from 'react-dom/client';
import '@fontsource-variable/archivo/standard.css';
import '../src/styles.css';
import { Loading, Empty } from '../src/parts/ui.tsx';
import { start, stop } from './host.ts';

/** The preview keeps one saved game per browser, so only one tab may run it at a time. */
const root = createRoot(document.getElementById('root')!); const LOCK = 'wicket-league', chat = new BroadcastChannel(LOCK); let release = () => {};
const take = (opts: LockOptions) => new Promise<boolean>((ok) => { if (!navigator.locks) return ok(true); void navigator.locks.request(LOCK, opts, (l) => { if (!l) return ok(false); ok(true); return new Promise<void>((r) => { release = r; }); }).catch(() => ok(false)); });
const say = (title: string, body: string, label: string, go: () => void) => root.render(<div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}><Empty title={title} body={body} action={<button className="btn primary" onClick={go}>{label}</button>} /></div>);
const elsewhere = () => say('Your game is open in another tab', 'It can only run in one tab at a time, so that nothing gets lost.', 'Play here instead', async () => {
  root.render(<Loading />); chat.postMessage('hand over');
  const got = await Promise.race([take({}), new Promise<false>((r) => setTimeout(() => r(false), 5000))]); if (!got) await take({ steal: true }); await run();
});

async function run() {
  try { await start(); } catch (e) { console.error(e); return say('The game could not start', 'Your browser may be out of date, or the saved game may be damaged. Starting over clears the saved game in this browser and tries again.', 'Start over', async () => { await stop(true).catch(() => {}); location.reload(); }); }
  chat.onmessage = async (e) => { if (e.data !== 'hand over') return; await stop(); release(); location.reload(); };
  const [{ App }, { qc }, { QueryClientProvider }] = await Promise.all([import('../src/app.tsx'), import('../src/api.ts'), import('@tanstack/react-query')]);
  root.render(<QueryClientProvider client={qc}><App /></QueryClientProvider>);
}
root.render(<Loading />);
// A tab that is reloading lets go of the lock a moment late.
let mine = false; for (let i = 0; i < 6 && !mine; i++) { mine = await take({ ifAvailable: true }); if (!mine) await new Promise((r) => setTimeout(r, 250)); }
if (mine) await run(); else elsewhere();
