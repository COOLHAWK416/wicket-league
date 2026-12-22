/// <reference lib="webworker" />
/** The game server, running in a background thread of the visitor's browser. Same rules, same database, no network. */
import { prepare, saved, wipe } from './node/sqlite.ts';
import { missing } from '../../server/lib/util.ts';

export type ToWorker = { t: 'req'; id: number; method: string; url: string; body?: unknown } | { t: 'open' | 'close'; id: number } | { t: 'msg'; id: number; text: string } | { t: 'wipe' | 'stop' };
export type FromWorker = { t: 'ready'; saved: boolean } | { t: 'failed'; message: string } | { t: 'res'; id: number; status: number; body: string } | { t: 'msg'; id: number; text: string } | { t: 'done' };
const post = (m: FromWorker) => postMessage(m);

async function boot() {
  await prepare();
  const [{ routes, COOKIE }, { router }, hub, auth, auction, practice, { get, run, sql }] = await Promise.all([import('../../server/http/routes.ts'), import('./router.ts'), import('../../server/http/hub.ts'), import('../../server/modules/auth.ts'), import('../../server/modules/auction.ts'), import('../../server/modules/practice.ts'), import('../../server/db/index.ts')]);
  const R = router(); const { app, handle, cookies } = R;
  Object.assign(cookies, JSON.parse(get<{ value: string }>("SELECT value FROM app_config WHERE key = 'preview_cookies'")?.value ?? '{}'));
  R.onCookies(() => run("INSERT INTO app_config VALUES ('preview_cookies',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(cookies)));

  // One guest per browser. There is nothing to sign up for, so no email or password is ever asked for.
  const guest = () => { const now = auth.sessionUser(cookies[COOKIE]); if (now) return now; const u = auth.insertUser('guest@this-browser.invalid', null, null); cookies[COOKIE] = auth.openSession(u.id, navigator.userAgent); return u; };
  const signedIn = (res: any) => { const u = guest(); res.setCookie(COOKIE, cookies[COOKIE]); return u; };
  app.post('/api/preview/enter', (_r: any, res: any) => ({ user: auth.publicUser(signedIn(res)) }));
  const call = async (method: string, path: string, body?: unknown) => { const r = await handle(method, `/api${path}`, body); const d = r.body ? JSON.parse(r.body) : null; if (r.status >= 400) throw new Error(`${method} ${path}: ${d?.error?.message}`); return d; };
  /** A league part-way through a season, so there is something to look at straight away. */
  app.post('/api/preview/sample', async (_r: any, res: any) => {
    const u = signedIn(res); if (!u.onboarded) await call('PATCH', '/me', { username: u.username ?? 'Guest', onboarded: true });
    const had = get<{ value: string }>("SELECT value FROM app_config WHERE key = 'preview_sample'")?.value; if (had && get('SELECT 1 FROM leagues WHERE id = ?', had)) return { id: had, user: auth.publicUser(auth.userById(u.id)!) };
    const { id } = await call('POST', '/leagues', { name: 'Sunday Night Cricket', privacy: 'private', season: 'practice', settings: {}, teamName: 'Cover Drive Co', crest: { shape: 'shield', a: '#B7F34A', b: '#17301A', mark: 'stumps' } });
    await call('PATCH', `/leagues/${id}/team`, { name: 'Cover Drive Co', crest: { shape: 'hex', a: '#5CC8FF', b: '#0C2A44', mark: 'bat' } });
    await call('POST', `/leagues/${id}/bots`); await call('POST', `/leagues/${id}/auction/control`, { action: 'finish' });
    for (let i = 0; i < 3; i++) await call('POST', `/leagues/${id}/practice`, { action: 'finish_round' }); for (let i = 0; i < 2; i++) await call('POST', `/leagues/${id}/practice`, { action: 'finish_match' });
    run("INSERT INTO app_config VALUES ('preview_sample',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", id); run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', Date.now(), u.id);
    return { id, user: auth.publicUser(auth.userById(u.id)!) };
  });
  // Anything to do with accounts, invites or running a public site has no meaning here.
  for (const [m, p] of [['post', '/api/auth/:x'], ['post', '/api/auth/reset/email'], ['get', '/api/auth/google'], ['get', '/api/auth/google/callback'], ['post', '/api/me/password'], ['post', '/api/webhooks/cricket']] as const) app[m](p, () => { throw missing('That is not part of the preview.'); });
  routes(app as any);

  auction.recoverAuctions('You left or reloaded the page, so the auction was paused. Resume when you are ready.'); hub.relay(); practice.resumePractice();
  const conns = new Map<number, ReturnType<typeof hub.join>>();
  onmessage = async (e: MessageEvent<ToWorker>) => {
    const m = e.data;
    if (m.t === 'req') { const r = await handle(m.method, m.url, m.body); post({ t: 'res', id: m.id, ...r }); }
    else if (m.t === 'open') conns.set(m.id, hub.join(auth.sessionUser(cookies[COOKIE]), (text) => post({ t: 'msg', id: m.id, text })));
    else if (m.t === 'msg') { const c = conns.get(m.id); if (c) hub.receive(c, m.text); }
    else if (m.t === 'close') { const c = conns.get(m.id); if (c) hub.leave(c); conns.delete(m.id); }
    else { try { sql.close(); if (m.t === 'wipe') await wipe(); } finally { post({ t: 'done' }); } }
  };
  post({ t: 'ready', saved });
}
/** If the saved game cannot be opened, the page still needs a way to clear it. */
boot().catch((e) => { console.error(e); onmessage = async (m: MessageEvent<ToWorker>) => { if (m.data.t === 'wipe' || m.data.t === 'stop') { try { if (m.data.t === 'wipe') await wipe(); } finally { post({ t: 'done' }); } } }; post({ t: 'failed', message: String(e?.message ?? e) }); });
